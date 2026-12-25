import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { createAnalyticsService } from '../electron/services/analytics-service.js';
import { createDiagnosticsService, sanitizeText } from '../electron/services/diagnostics-service.js';
import { createExportService } from '../electron/services/export-service.js';
import { createPhotoMetadataService } from '../electron/services/photo-metadata-service.js';
import { createProcessService } from '../electron/services/process-service.js';
import { computeMultiDimensionalScore, upgradeLegacyLocalResult, SCORE_VERSION } from '../electron/services/photo-scoring.js';
import { formatCameraLabel, parseExifDateTimeMs } from '../electron/services/exif-fast.js';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { createProjectStateStore } from '../electron/project-state.js';
import { createThumbnailService } from '../electron/services/thumbnail-service.js';
import { createExportQueue } from '../electron/services/export-worker.js';
import { ExiftoolDaemon } from '../electron/exiftool-daemon.js';
import { listImageFiles } from '../electron/file-types.js';

// Load standalone renderer modules as ESM even on Node versions that assume .js is CommonJS.
const load = name => import('data:text/javascript;base64,' +
    fs.readFileSync(new URL('../src/shared/results/' + name + '.js', import.meta.url)).toString('base64'));
const { orderPhotos, indexDecisions, countDecisions, stackPhotos, reviewBucket, keepBucket, buildXmpResults, matchesPickFilter, normalizePickRole, PICK_ROLES } = await load('photo-results');
const { buildKeepBestBatchOverrides, buildBurstGroups } = await load('burst-groups');
const { matchFaceAcrossGroup, buildManualPointBox } = await load('cross-frame-faces');
const {
    DELIVERABLE_STATUS,
    createDeliverableItem,
    linkPhotosToDeliverable,
    evaluateDeliverables,
    recordCopiedPhotosOnDeliverables,
} = await load('deliverables');
const {
    buildRawJpgPairIndex,
    collapseRawJpgPairs,
    expandPairedFiles,
    inspectPairConflict,
} = await load('raw-jpg-pairs');
const {
    buildCameraRoster,
    suggestCameraOffsetSeconds,
    formatOffsetSeconds,
    normalizeCameraOffsets,
} = await load('timeline-sync');
const { clusterProjectFaces, normalizePersonOverrides } = await load('person-clusters');
const { buildSceneSegments, normalizeSceneOverrides } = await load('scene-segments');
const { suggestDeliverablesFromTimeline, planProtectedTargetAdjustment } = await load('smart-cull');

function fixture(t) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cull-check-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    return root;
}

test('explicit format filters preserve RAW/JPEG pairs and skip directories', t => {
    const dir = fixture(t);
    for (const name of ['a.CR3', 'a.jpeg', 'b.PNG', 'a.xmp']) fs.writeFileSync(path.join(dir, name), '');
    fs.mkdirSync(path.join(dir, 'dir.JPG'));
    assert.deepEqual(listImageFiles(fs, dir, ['jpg']), ['a.jpeg']);
    assert.deepEqual(listImageFiles(fs, dir, ['png']), ['b.PNG']);
    assert.deepEqual(listImageFiles(fs, dir, 'raw,jpg,png').sort(), ['a.CR3', 'a.jpeg', 'b.PNG']);
});

test('decision totals cover pending and failed separately and ignore hidden overrides', () => {
    const index = indexDecisions(['a', 'b', 'c'], new Map([['a', { verdict: 'failed' }], ['b', { verdict: 'review' }]]));
    assert.deepEqual(countDecisions(index, { b: 'keep', c: { verdict: 'reject' }, d: 'keep' }),
        { keep: 1, review: 0, reject: 1, failed: 1, unknown: 0, total: 3 });
    assert.equal(index.counts.unknown, 1);
});

test('capture time and numeric order are stable and stacks respect the filtered subset', () => {
    const names = ['p10', 'p2', 'p1'];
    const results = new Map([['p1', { capturedAtMs: 5 }], ['p2', { capturedAtMs: 0 }]]);
    assert.deepEqual(orderPhotos(names, results, 'time'), ['p2', 'p1', 'p10']);
    assert.deepEqual(orderPhotos(names, results, 'name'), ['p1', 'p2', 'p10']);
    const group = { bestFileName: 'hidden' };
    assert.deepEqual(stackPhotos(names, new Map(names.map((n, i) => [n, i])),
        new Map([['p2', group], ['p1', group]])).names, ['p10', 'p2']);
});

test('exposure-only queues exclude hand picks, mixed signals and partial analyses', () => {
    const result = {
        verdict: 'review', exposure: { status: 'underexposed', needs_review: true },
        engineResults: ['runtime', 'focus', 'blink'].map(id => ({ id, verdict: 'pass' })),
    };
    assert.equal(reviewBucket(result), 'underexposed');
    result.exposure.status = 'overexposed';
    assert.equal(reviewBucket(result), 'overexposed');
    assert.equal(reviewBucket(result, { verdict: 'review' }), 'priority');
    assert.equal(reviewBucket(undefined, 'review'), 'priority');
    for (const engine of result.engineResults) {
        engine.verdict = 'review';
        assert.equal(reviewBucket(result), 'priority');
        engine.verdict = 'pass';
    }
    result.engineResults.pop();
    assert.equal(reviewBucket(result), 'priority');
});

test('kept exposure notices stay filterable without displacing clean burst picks', () => {
    const dhash = '0123456789abcdef';
    assert.equal(keepBucket(undefined), 'unflagged');
    assert.equal(keepBucket({ exposure: { status: 'normal' } }), 'unflagged');
    for (const status of ['underexposed', 'overexposed']) {
        const a = { dhash, verdict: 'keep', exposure: { status, severity: 'notice', needs_review: false },
            sharpnessScore: 3000, faces: [{ eye_state: 'open' }] };
        const b = { dhash, verdict: 'keep', exposure: { status: 'normal' }, sharpnessScore: 180 };
        assert.equal(keepBucket(a), status);
        assert.equal(buildBurstGroups(['a', 'b'], { a, b }).groups[0].bestFileName, 'b');
    }
});

test('burst recommendation respects the verdict before individual quality signals', () => {
    const dhash = '0123456789abcdef';
    for (const [better, worse] of [['keep', 'review'], ['review', 'reject']]) {
        const frames = {
            a: { dhash, verdict: worse, sharpnessScore: 2000, faces: [{ eye_state: 'open' }] },
            b: { dhash, verdict: better, sharpnessScore: 80, faces: [{ eye_state: 'closed' }] },
        };
        assert.equal(buildBurstGroups(['a', 'b'], frames).groups[0].bestFileName, 'b');
    }
});

test('keep best never rejects a whole group when the recommended frame is locked out', () => {
    const group = { files: ['a', 'b', 'c'], bestFileName: 'b' };
    for (const b of ['reject', { verdict: 'review' }]) {
        assert.deepEqual(buildKeepBestBatchOverrides([group], { b }).changedFiles, []);
    }
    assert.deepEqual(buildKeepBestBatchOverrides([group], { a: 'keep' }).nextOverrides,
        { a: 'keep', b: 'keep', c: 'reject' });
});

test('project summaries omit frame data, cache invalidates, and relinking is atomic', t => {
    const dir = fixture(t);
    const app = { getPath: () => dir };
    const store = createProjectStateStore({ app });
    const from = path.join(dir, 'moved');
    const original = { projectMeta: { name: '摄影', photoCount: 1 }, photoFiles: ['a.jpg'],
        scanResults: [{ fileName: 'a.jpg' }], overrides: { 'a.jpg': 'keep' } };
    store.saveProjectState(from, original);
    const state = store.getAppState();
    assert.ok(!('scanResults' in state.projects[0]));
    assert.ok(!('photoFiles' in store.listProjects()[0]));
    assert.equal(store.getProjectState(from).directoryExists, false);
    assert.throws(() => store.relinkProject(from, dir, {}, ['different.jpg']));
    assert.equal(store.getProjectState(from).scanResults.length, 1);
    const other = createProjectStateStore({ app });
    other.relinkProject(from, dir, original.projectMeta, ['a.jpg']);
    assert.equal(store.getProjectState(from), null);
    assert.deepEqual(store.getProjectState(dir).overrides, original.overrides);
    assert.deepEqual(store.getProjectState(dir).scanResults, []);
    assert.throws(() => store.relinkProject('/mock/draft', dir, {}, []));
});

test('thumbnails cap concurrency, evict by bytes and refresh changed files', async () => {
    let peak = 0, active = 0, calls = 0;
    const service = createThumbnailService({ async createThumbnailFromPath() {
        peak = Math.max(peak, ++active);
        calls++;
        await wait(3);
        active--;
        return { isEmpty: () => false, toJPEG: () => Buffer.alloc(4) };
    } }, { concurrency: 2, budget: 8 });
    const get = (name, mtimeMs = 1) => service.get(name, { size: 4, mtimeMs });
    await Promise.all(['a', 'b', 'c'].map(name => get(name)));
    assert.equal(peak, 2);
    await get('c');
    assert.equal(calls, 3);
    await get('a');
    await get('c', 2);
    assert.equal(calls, 5);
});

test('concurrent RAW preview consumers share one extraction', async () => {
    const daemon = new ExiftoolDaemon({ app: {} });
    daemon.ready = true;
    let requests = 0, ready = false;
    daemon.execute = async () => { requests++; await wait(1); ready = true; };
    const get = () => daemon.extractPreview('/photos/photo.cr3', '/cache', { existsSync: () => ready });
    const [a, b] = await Promise.all([get(), get()]);
    assert.ok(a && a === b);
    assert.equal(requests, 1);
});

test('XMP queue prioritizes RAW over duplicate JPEG and skips existing files by default', async t => {
    const dir = fixture(t);
    const queue = createExportQueue();
    const raw = { fileName: 'A.cr3', rating: 4, verdict: 'keep' };
    const jpeg = { fileName: 'A.jpg', rating: 2, verdict: 'review' };
    const first = queue.createXmp(dir, [jpeg, raw]);
    const second = queue.createXmp(dir, [jpeg]);
    await queue.idle();
    assert.equal((await first).deduped, 1);
    assert.equal((await second).skipped, 1);
    assert.match(fs.readFileSync(path.join(dir, 'A.xmp'), 'utf8'), /Rating[^0-9]+4/);
});

test('photo URLs keep drive letters in the path and escape reserved characters', async () => {
    const { photoUrl } = await load('../bridge/photo-url');
    assert.equal(photoUrl('C:\\Photos #1\\a.jpg'), 'local:///C:/Photos%20%231/a.jpg');
    assert.equal(photoUrl('/shot/a?b%.png'), 'local:///shot/a%3Fb%25.png');
});

test('ExifTool optical fields preserve display metadata and normalize numeric and formatted values', async t => {
    const dir = fixture(t);
    const file = path.join(dir, 'shot.jpg');
    fs.writeFileSync(file, '');
    const daemon = new ExiftoolDaemon({ app: {} });
    daemon.ready = true;
    const service = createPhotoMetadataService({ exiftoolDaemon: daemon });
    let item = {
        DateTimeOriginal: '2026:12:20 14:10:00', Model: 'A7', LensModel: 'FE 85mm', ImageWidth: 6000,
        ImageHeight: 4000, FileSize: '28 MB', MIMEType: 'image/jpeg', FNumber: 1.4, ExposureTime: '1/1000',
        ISO: '400', FocalLength: '85.0 mm', FocalLengthIn35mmFormat: 85, ExposureCompensation: '+1/3',
        WhiteBalance: 'Auto', ColorSpace: 'sRGB',
    };
    let args;
    daemon.execute = async flags => { args = flags; return JSON.stringify([item]); };
    const { metadata } = await service.getMetadata(file);
    for (const field of Object.keys(item)) assert.ok(args.includes('-' + field));
    assert.deepEqual(metadata, {
        capturedAt: item.DateTimeOriginal, camera: 'A7', lens: 'FE 85mm', width: 6000, height: 4000,
        fileSize: '28 MB', mimeType: 'image/jpeg', aperture: 'f/1.4', shutterSpeed: '1/1000s', iso: 400,
        focalLength: '85mm', focalLength35mm: '85mm', exposureBias: '+0.3 EV', whiteBalance: 'Auto', colorSpace: 'sRGB',
    });
    item = { FNumber: 4, ExposureTime: 0.5, ExposureCompensation: '-2/3 EV' };
    const next = (await service.getMetadata(file)).metadata;
    assert.equal(next.aperture, 'f/4');
    assert.equal(next.shutterSpeed, '0.5s');
    assert.equal(next.exposureBias, '-0.7 EV');
    item = { ExposureCompensation: 0, ExposureTime: 0.001 };
    const numeric = await daemon.getMetadata(file);
    assert.equal(numeric.exposureBias, '0 EV');
    assert.equal(numeric.shutterSpeed, '1/1000s');
    item = {};
    const empty = (await service.getMetadata(file)).metadata;
    for (const key of ['aperture', 'shutterSpeed', 'iso', 'focalLength', 'focalLength35mm', 'exposureBias', 'whiteBalance', 'colorSpace']) {
        assert.equal(empty[key], null);
    }
});

test('project metadata updates are atomic, scoped to name/type, and retain the last open project', t => {
    const root = fixture(t);
    const app = { getPath: () => root };
    const store = createProjectStateStore({ app });
    const projA = path.join(root, 'missing-a');
    const projB = path.join(root, 'missing-b');
    const original = { projectMeta: { name: 'old', type: 'other', path: projA, photoCount: 1 },
        scanResults: [{ fileName: 'a.jpg' }], overrides: { 'a.jpg': 'keep' } };
    store.saveProjectState(projA, original);
    store.saveProjectState(projB, { name: 'legacy', photoCount: 4 });
    const result = store.updateProjectMeta(projA, {
        name: '  年会  ', type: 'event', path: '/bad', photoCount: 0, scanResults: [], overrides: {},
    });
    assert.equal(result.success, true);
    const fresh = createProjectStateStore({ app });
    const saved = fresh.getProjectState(projA);
    assert.deepEqual(saved.projectMeta, { ...original.projectMeta, name: '年会', type: 'event',
        updatedAt: saved.updatedAt, directoryExists: false });
    assert.ok(Number.isFinite(Date.parse(saved.updatedAt)));
    assert.deepEqual(saved.scanResults, original.scanResults);
    assert.deepEqual(saved.overrides, original.overrides);
    assert.equal(fresh.getAppState().recentProjectPath, projB);
    assert.equal(store.updateProjectMeta(projA, { name: ' ', type: 'other' }).success, false);
    assert.equal(store.updateProjectMeta('constructor', { name: 'bad' }).success, false);
    assert.deepEqual(fresh.getProjectState(projA), saved);
    store.updateProjectMeta(projB, { name: 'renamed' });
    assert.equal(fresh.getProjectState(projB).name, 'renamed');
    const broken = createProjectStateStore({ app, fsModule: { ...fs, renameSync() { throw new Error('rename failed'); } } });
    assert.throws(() => broken.updateProjectMeta(projA, { name: 'lost' }), /rename failed/);
    assert.deepEqual(broken.getProjectState(projA), saved);
    assert.deepEqual(fs.readdirSync(root).sort(), ['project-data', 'project-state.json']);
    assert.equal(fs.readdirSync(path.join(root, 'project-data')).some((f) => f.includes('.tmp')), false);
});

test('paired export is bidirectional, deduplicated, and writes an escaped UTF-8 BOM manifest', async t => {
    const source = fixture(t);
    const outputDir = path.join(source, 'selected');
    const files = ['A.JPG', 'a.ARW', 'A.dng', 'B.nef', 'b.jpeg', 'C.png'];
    for (const file of [...files, 'A.xmp', 'D.jpg']) fs.writeFileSync(path.join(source, file), file);
    fs.mkdirSync(path.join(source, 'B.cr3'));
    const options = { outputDir, includePairedFiles: true, writeManifest: true, manifestRows: [
        { fileName: 'A.JPG', verdict: 'keep', rating: 0, score: 95, capturedAt: '2026-12-22', reason: '清晰,"好"\n保留' },
        { fileName: 'B.nef', score: 0 },
    ] };
    const queue = createExportQueue();
    const selected = ['A.JPG', 'A.JPG', 'A.dng', 'B.nef', 'C.png'];
    const res = await queue.copyFiles(source, selected, options);
    assert.deepEqual(res.failed, []);
    assert.equal(res.skippedCount, 0);
    assert.equal(res.copied, files.length);
    assert.equal(res.pairedCopied, 2);
    for (const file of files) assert.equal(fs.readFileSync(path.join(outputDir, file), 'utf8'), file);
    assert.equal(res.manifestPath, path.join(outputDir, 'VisionCull_Manifest.csv'));
    assert.deepEqual(fs.readdirSync(outputDir).sort(), [...files, 'VisionCull_Manifest.csv'].sort());
    const expected = '\uFEFFfileName,verdict,rating,score,capturedAt,reason\r\n' +
        'A.JPG,keep,0,95,2026-12-22,"清晰,""好""\n保留"\r\nB.nef,,,0,,\r\n';
    assert.equal(fs.readFileSync(res.manifestPath, 'utf8'), expected);
    options.manifestRows = [];
    const repeat = await queue.copyFiles(source, selected, options);
    assert.equal(repeat.pairedCopied, 0);
    assert.equal(repeat.skippedCount, files.length + 1);
    assert.equal(fs.readFileSync(res.manifestPath, 'utf8'), expected);
    const legacy = await queue.copyFiles(source, ['A.JPG'], { strategy: 'project-output' });
    assert.deepEqual(fs.readdirSync(legacy.outputDir), ['A.JPG']);
    assert.deepEqual(legacy, { success: true, copied: 1, skipped: [], skippedCount: 0, failed: [], outputDir: legacy.outputDir });
});

// Exercise the real line protocol with controllable child lifetimes and response order.
function scanFixture(t, { extension = 'jpg', extractPreview, onRequest = ({ reply }) => reply(), photoTimeoutMs = 1000 } = {}) {
    const dir = fixture(t);
    const bin = path.join(dir, '.venv', 'bin');
    fs.mkdirSync(bin, { recursive: true });
    fs.writeFileSync(path.join(bin, 'python3'), '');
    const files = Array.from({ length: 8 }, (_, i) => `frame${i}.${extension}`);
    for (const file of files) fs.writeFileSync(path.join(dir, file), 'frame');
    const children = [], events = [], requests = [];
    function spawnProcess() {
        const child = new EventEmitter();
        children.push(child);
        child.stdout = new EventEmitter();
        child.stderr = new EventEmitter();
        child.stdin = new EventEmitter();
        child.kill = signal => { child.killed = signal; child.emit('close', null); };
        child.stdin.end = () => { child.ended = true; child.emit('close', 0); };
        child.stdin.write = line => {
            const payload = JSON.parse(line);
            const reply = (data = {}) => child.stdout.emit('data', JSON.stringify({
                req_id: payload.req_id, verdict: 'keep', ...data,
            }) + '\n');
            const request = { payload, child, reply };
            requests.push(request);
            onRequest(request, requests);
        };
        queueMicrotask(() => child.stdout.emit('data', 'READY\n'));
        return child;
    }
    const service = createProcessService({
        app: {}, appDir: dir, spawnProcess, photoTimeoutMs, startupTimeoutMs: 1000,
        cacheService: { ensureCacheDir: () => dir }, exiftoolDaemon: { extractPreview },
    });
    const run = options => service.runProcess({
        taskId: 'test', targetPath: dir, sendUpdate: event => events.push(event), ...options,
    });
    t.after(() => service.cancelProcess());
    return { dir, files, events, children, requests, run, cancel: service.cancelProcess };
}

test('workers overlap, keep RAW extraction serial, and replace only the failed analyzer', async t => {
    let extracting = 0, peak = 0;
    const focus = { verdict: 'pass', score: 251.25, threshold: 200, method: 'scene_global' };
    const histogram = { r: [100], g: [20], b: [0], luma: [50] };
    const scan = scanFixture(t, {
        extension: 'ARW',
        async extractPreview(file) {
            peak = Math.max(peak, ++extracting);
            await wait(1);
            extracting--;
            return file + '.jpg';
        },
        onRequest({ reply }, requests) {
            if (requests.length === 1) return;
            if (requests.length === 2) return reply({ verdict: 'failed', reason: 'bad image' });
            if (requests.length === 3) requests[0].reply({ focus, histogram });
            reply();
        },
    });
    await scan.run({ workerCount: 2 });
    assert.equal(peak, 1);
    const { events, children, requests, files } = scan;
    assert.equal(children.length, 3);
    assert.notEqual(requests[0].child, requests[1].child);
    assert.equal(requests[1].child.killed, 'SIGKILL');
    assert.equal(requests[2].child, children[2]);
    assert.ok(children[0].ended && children[2].ended);
    assert.ok(events.every(e => e.taskId === 'test' && e.projectPath === scan.dir));
    assert.equal(events.at(-1).type, 'done');
    const progress = events.filter(e => e.type === 'progress');
    assert.deepEqual(progress.map(e => e.current), files.map((_, i) => i + 1));
    assert.ok(progress.every(e => e.total === files.length && e.previewPath === e.originalPath + '.jpg'));
    assert.deepEqual(progress.map(e => e.fileName).sort(), files);
    assert.equal(progress[0].fileName, path.basename(requests[1].payload.file, '.jpg'));
    assert.deepEqual(progress.filter(e => e.verdict === 'failed'), [progress[0]]);
    assert.equal(progress[0].reason, 'bad image');
    const first = progress.find(e => e.previewPath === requests[0].payload.file);
    assert.deepEqual(first.focus, focus);
    assert.deepEqual(first.histogram, histogram);
});

test('a timeout and a child crash each fail one frame without cancelling the scan', async t => {
    const scan = scanFixture(t, {
        photoTimeoutMs: 40,
        onRequest({ child, reply }, requests) {
            if (requests.length === 1) return;
            if (requests.length === 2) return child.emit('close', 1);
            reply();
        },
    });
    await scan.run({ workerCount: 2 });
    const progress = scan.events.filter(e => e.type === 'progress');
    assert.equal(progress.length, scan.files.length);
    assert.equal(progress.filter(e => e.verdict === 'keep').length, scan.files.length - 2);
    assert.ok(progress.some(e => e.verdict === 'failed' && /超时/.test(e.reason)));
    assert.ok(progress.some(e => e.verdict === 'failed' && /异常退出/.test(e.reason)));
    assert.equal(scan.requests[0].child.killed, 'SIGKILL');
    assert.equal(scan.events.at(-1).type, 'done');
});

test('cancelling aborts every in-flight child and ignores late responses', async t => {
    const scan = scanFixture(t, {
        onRequest(_, requests) {
            if (requests.length === 3) scan.cancel();
        },
    });
    await scan.run({ workerCount: 3 });
    for (const request of scan.requests) request.reply();
    assert.equal(scan.children.length, 3);
    assert.ok(scan.children.every(child => child.killed === 'SIGKILL'));
    assert.deepEqual(scan.events.map(e => e.type), ['start', 'cancelled']);
});

test('targeted full-face inspection keeps completed frames and stops pending work on cancel', async t => {
    const onlyFiles = ['frame1.jpg', 'frame4.jpg', 'frame6.jpg'];
    const scan = scanFixture(t, {
        onRequest({ reply }, requests) {
            if (requests.length === 2) return scan.cancel();
            reply({
                faces: Array.from({ length: 18 }, (_, i) => ({ index: i + 1 })),
                face_coverage: { detected_total: 18, inspected_count: 18, uninspected_count: 0, truncated: false },
                uninspected_faces: [],
            });
        },
    });
    await scan.run({ onlyFiles, inspectAllFaces: true });
    assert.equal(scan.events[0].total, onlyFiles.length);
    assert.equal(scan.requests.length, 2);
    for (const { payload } of scan.requests) {
        assert.ok(onlyFiles.includes(path.basename(payload.file)));
        assert.equal(payload.inspect_all_faces, true);
    }
    assert.equal(scan.requests[1].child.killed, 'SIGKILL');
    scan.requests[1].reply();
    assert.deepEqual(scan.events.map(e => e.type), ['start', 'progress', 'cancelled']);
    const completed = scan.events[1];
    assert.equal(completed.fileName, path.basename(scan.requests[0].payload.file));
    assert.equal(completed.faceCoverage.inspectedCount, 18);
    assert.equal(completed.faces.length, 18);
    assert.deepEqual(completed.uninspectedFaces, []);
});

test('cancelling releases all blocked RAW consumers and clamps the pool to six', { timeout: 2000 }, async t => {
    const scan = scanFixture(t, {
        extension: 'CR3',
        extractPreview() {
            queueMicrotask(scan.cancel);
            return new Promise(() => {});
        },
    });
    await scan.run({ workerCount: 99 });
    assert.equal(scan.children.length, 6);
    assert.ok(scan.children.every(child => child.killed === 'SIGKILL'));
    assert.deepEqual(scan.events.map(e => e.type), ['start', 'extracting', 'cancelled']);
});

test('incremental scans intersect onlyFiles with the directory and keep small batches serial', async t => {
    const scan = scanFixture(t);
    fs.writeFileSync(path.join(scan.dir, 'frame0.ARW'), 'paired raw');
    await scan.run({ workerCount: 5, onlyFiles: ['frame0.jpg', 'frame4.jpg', 'frame0.jpg', '../other.jpg'] });
    assert.equal(scan.children.length, 1);
    assert.equal(scan.events[0].total, 2);
    assert.deepEqual(scan.requests.map(r => path.basename(r.payload.file)).sort(), ['frame0.jpg', 'frame4.jpg']);
    assert.ok(scan.requests.every(r => !('inspect_all_faces' in r.payload)));
    await scan.run({ onlyFiles: [] });
    assert.equal(scan.children.length, 1);
    assert.equal(scan.events.at(-2).total, 0);
    assert.equal(scan.events.at(-1).type, 'done');
});

test('worker defaults and environment override respect explicit scan options', async t => {
    const original = process.env.VISIONCULL_WORKERS;
    t.after(() => {
        if (original === undefined) delete process.env.VISIONCULL_WORKERS;
        else process.env.VISIONCULL_WORKERS = original;
    });
    delete process.env.VISIONCULL_WORKERS;
    const scan = scanFixture(t);
    await scan.run();
    const count = Math.min(Math.max(2, Math.floor(os.cpus().length / 2)), 4);
    assert.equal(scan.children.length, count);
    process.env.VISIONCULL_WORKERS = '3';
    await scan.run();
    assert.equal(scan.children.length, count + 3);
    await scan.run({ workerCount: 0 });
    assert.equal(scan.children.length, count + 4);
});

test('copy dry-run isolates 80/12/5 and empty scopes without creating output', t => {
    const dir = fixture(t);
    const service = createExportService();
    const names = Array.from({ length: 80 }, (_, i) => 'photo-' + i + '.JPG');
    for (const name of names) fs.writeFileSync(path.join(dir, name), name);
    for (const size of [80, 12, 5, 0]) {
        const selected = names.slice(0, size);
        const outputDir = path.join(dir, 'export-' + size);
        const plan = service.planCopyExport(dir, selected, { outputDir });
        assert.equal(plan.success, true);
        assert.equal(plan.summary.totalFiles, size);
        assert.equal(plan.summary.willCopyCount, size);
        assert.deepEqual(plan.entries.map(e => e.fileName), selected);
        assert.equal(fs.existsSync(outputDir), false);
        assert.equal(service.executeCopyPlan(plan).copied, size);
        if (size) assert.deepEqual(fs.readdirSync(outputDir).sort(), [...selected].sort());
        else assert.equal(fs.existsSync(outputDir), false);
    }
});

test('pair conflicts require explicit inclusion, and selected pairs are always primary', t => {
    const dir = fixture(t);
    const service = createExportService();
    const names = ['A.JPG', 'A.ARW', 'B.NEF', 'B.jpeg', 'C.JPG', 'C.ARW', 'C.DNG', 'D.JPG'];
    for (const name of names) fs.writeFileSync(path.join(dir, name), name);
    const items = [{ fileName: 'A.JPG', verdict: 'keep', manualLocked: true }, 'A.JPG', 'B.NEF', 'C.JPG', 'D.JPG'];
    const options = {
        includePairedFiles: true, strategy: 'project-output',
        verdictsByFile: { 'A.ARW': 'reject', 'B.jpeg': 'review' }, manualLockedByFile: { 'B.jpeg': true },
    };
    const plan = service.planCopyExport(dir, items, options);
    assert.deepEqual(plan.summary, { primaryCount: 4, pairedCount: 0, totalFiles: 4, willCopyCount: 4,
        willSkipExistsCount: 0, conflictCount: 4, missingSourceCount: 0 });
    assert.deepEqual(plan.unmatchedPrimaryFiles, ['D.JPG']);
    assert.ok(plan.conflicts.every(e => !e.included && e.action === 'conflict' && e.conflictDetail));
    assert.deepEqual(Object.fromEntries(plan.conflicts.map(e => [e.fileName, e.conflictReason])), {
        'A.ARW': 'paired_rejected', 'B.jpeg': 'manual_conflict', 'C.ARW': 'multiple_raw_pairs', 'C.DNG': 'multiple_raw_pairs',
    });
    const confirmed = service.planCopyExport(dir, items, { ...options,
        pairedDecisions: { 'A.ARW': 'include', 'B.jpeg': 'include', 'C.DNG': 'include', 'C.ARW': 'exclude' } });
    assert.equal(confirmed.summary.pairedCount, 3);
    assert.equal(confirmed.summary.willCopyCount, 7);
    assert.ok(confirmed.entries.filter(e => e.included).every(e => e.action === 'copy'));
    const both = service.planCopyExport(dir, ['A.ARW', 'A.JPG'], options);
    assert.equal(both.summary.primaryCount, 2);
    assert.equal(both.summary.pairedCount, 0);
    assert.ok(both.entries.every(e => e.included && e.role === 'primary' && e.pairedWith === null));
    assert.equal(service.planCopyExport(dir, ['A.JPG']).entries.length, 1);
    assert.deepEqual(fs.readdirSync(dir).sort(), names.sort());
    assert.equal(service.executeCopyPlan(confirmed).pairedCopied, 3);
    assert.equal(fs.existsSync(path.join(plan.outputDir, 'C.ARW')), false);
});

test('locked copy plan reports actual files, isolates CSV errors and retries only the failed target', t => {
    const dir = fixture(t);
    const service = createExportService();
    const outputDir = path.join(dir, 'selected');
    fs.mkdirSync(outputDir);
    for (const name of ['A.JPG', 'A.ARW', 'B.JPG', 'C.JPG']) fs.writeFileSync(path.join(dir, name), name);
    fs.writeFileSync(path.join(outputDir, 'B.JPG'), 'existing');
    const plan = service.planCopyExport(dir, ['A.JPG', 'B.JPG', 'C.JPG'], { outputDir, includePairedFiles: true });
    assert.equal(plan.summary.willSkipExistsCount, 1);
    assert.equal(plan.summary.willCopyCount, 3);
    assert.deepEqual(fs.readdirSync(outputDir), ['B.JPG']);
    fs.unlinkSync(path.join(dir, 'C.JPG'));
    fs.writeFileSync(path.join(dir, 'C.NEF'), 'late pair');
    assert.equal(service.planCopyExport(dir, ['C.JPG']).summary.missingSourceCount, 1);
    fs.mkdirSync(path.join(outputDir, 'VisionCull_Manifest.csv'));
    const batch = service.executeCopyPlan(plan, { writePlanManifest: true, manifestRows: [{ fileName: 'A.JPG' }] });
    assert.equal(batch.directoryUnavailable, false);
    assert.deepEqual([batch.totalTargets, batch.copied, batch.pairedCopied, batch.skippedExists, batch.failedCount], [4, 2, 1, 1, 1]);
    assert.ok(batch.planManifest.requested && !batch.planManifest.success && batch.planManifest.error);
    assert.deepEqual(batch.items.map(i => [i.fileName, i.status, i.pairedWith]), [
        ['A.JPG', 'copied', null], ['A.ARW', 'copied', 'A.JPG'], ['B.JPG', 'skipped_exists', null], ['C.JPG', 'failed', null],
    ]);
    assert.equal(batch.items.at(-1).reason, '找不到源文件');
    assert.equal(fs.readFileSync(path.join(outputDir, 'B.JPG'), 'utf8'), 'existing');
    fs.writeFileSync(path.join(dir, 'C.JPG'), 'restored');
    const retry = service.executeCopyPlan(plan, { retryFileNames: ['C.JPG'] });
    assert.equal(retry.copied, 1);
    assert.deepEqual(retry.items.map(i => i.fileName), ['C.JPG']);
    assert.equal(fs.existsSync(path.join(outputDir, 'C.NEF')), false);
    assert.equal(service.executeCopyPlan(plan, { retryFileNames: [] }).totalTargets, 0);
    assert.equal(service.executeCopyPlan(plan).skippedExists, 4);
    const blocked = service.executeCopyPlan({ ...plan, outputDir: path.join(dir, 'B.JPG') });
    assert.ok(!blocked.success && blocked.directoryUnavailable && blocked.error);
    assert.deepEqual(blocked.items, []);

    const failedSave = service.saveExecutionManifest(path.join(dir, 'B.JPG'), batch);
    assert.equal(failedSave.success, false);
    const saved = service.saveExecutionManifest(outputDir, batch);
    assert.equal(saved.success, true);
    assert.equal(saved.path, path.join(outputDir, 'VisionCull_Execution_' + batch.batchId + '.csv'));
    const csv = fs.readFileSync(saved.path, 'utf8').trim().split('\r\n');
    assert.equal(csv[0], 'batchId,executedAt,fileName,role,pairedWith,targetPath,status,reason');
    assert.equal(csv.length, 5);
    assert.equal(csv[2], [batch.batchId, batch.executedAt, 'A.ARW', 'paired', 'A.JPG',
        path.join(outputDir, 'A.ARW'), 'copied', ''].join(','));
    assert.match(csv[4], /C.JPG,primary,.*failed,找不到源文件/);
    assert.equal(service.saveExecutionManifest(outputDir, batch, { overwrite: true }).success, true);
    assert.equal(fs.readFileSync(path.join(outputDir, 'C.JPG'), 'utf8'), 'restored');
});

test('overwrite protects late targets and unavailable directories never produce per-file failures', t => {
    const dir = fixture(t);
    const outputDir = path.join(dir, 'out');
    const service = createExportService();
    fs.mkdirSync(outputDir);
    for (const name of ['A.JPG', 'B.JPG']) fs.writeFileSync(path.join(dir, name), 'new');
    fs.writeFileSync(path.join(outputDir, 'A.JPG'), 'original');
    const plan = service.planCopyExport(dir, ['A.JPG', 'B.JPG'], { outputDir, overwrite: true });
    assert.equal(plan.summary.willCopyCount, 2);
    fs.writeFileSync(path.join(outputDir, 'B.JPG'), 'late');
    const result = service.executeCopyPlan(plan);
    assert.deepEqual(result.items.map(i => i.status), ['copied', 'skipped_exists']);
    assert.equal(fs.readFileSync(path.join(outputDir, 'A.JPG'), 'utf8'), 'new');
    assert.equal(fs.readFileSync(path.join(outputDir, 'B.JPG'), 'utf8'), 'late');
    const denied = createExportService({ fsModule: { ...fs, accessSync() { throw new Error('read only'); } } });
    assert.deepEqual(denied.executeCopyPlan(plan), { success: false, directoryUnavailable: true, error: 'read only', items: [] });
    const invalid = service.planCopyExport(dir, ['A.JPG'], { outputDir: path.join(dir, 'A.JPG') });
    assert.equal(invalid.directoryUnavailable, true);
    assert.equal(service.planCopyExport(dir, ['../escape.JPG'], { outputDir }).success, false);
});

test('missing paired RAW retries without bringing back the successful primary or rewriting the plan manifest', t => {
    const dir = fixture(t);
    const service = createExportService();
    for (const name of ['A.JPG', 'A.CR3']) fs.writeFileSync(path.join(dir, name), name);
    const plan = service.planCopyExport(dir, ['A.JPG'], { strategy: 'project-output', includePairedFiles: true });
    fs.unlinkSync(path.join(dir, 'A.CR3'));
    const batch = service.executeCopyPlan(plan, { writePlanManifest: true, manifestRows: [{ fileName: 'A.JPG' }] });
    assert.equal(batch.planManifest.success, true);
    assert.match(fs.readFileSync(batch.planManifest.path, 'utf8'), /A.JPG/);
    assert.equal(batch.failedCount, 1);
    fs.writeFileSync(path.join(dir, 'A.CR3'), 'RAW');
    const retry = service.executeCopyPlan(plan, { retryFileNames: ['A.CR3'] });
    assert.equal(retry.totalTargets, 1);
    assert.equal(retry.pairedCopied, 1);
    assert.equal(retry.items[0].pairedWith, 'A.JPG');
    assert.equal(retry.planManifest.requested, false);
});

test('XMP plan only adopts in-scope verdicts and warns about unselected siblings without writing', t => {
    const dir = fixture(t);
    const service = createExportService();
    const jpg = { fileName: 'A.JPG', verdict: 'keep', rating: 5, tags: ['获选'] };
    const raw = { fileName: 'A.ARW', verdict: 'reject', rating: 1 };
    for (const file of [jpg, raw]) fs.writeFileSync(path.join(dir, file.fileName), '');
    const plan = service.planXmpExport(dir, [jpg], { allProjectFiles: ['A.JPG', 'A.DNG', 'B.CR3'] });
    assert.deepEqual(plan.entries[0].affectsUnselectedFiles.sort(), ['A.ARW', 'A.DNG']);
    assert.equal(plan.entries[0].adoptedFormat, 'jpg');
    assert.equal(plan.entries[0].sourceFileName, 'A.JPG');
    assert.equal(plan.entries[0].existsOnDisk, false);
    assert.equal(plan.summary.willCreateCount, 1);
    const both = service.planXmpExport(dir, [jpg, raw, { fileName: 'B.JPG', verdict: 'failed' }]);
    assert.deepEqual(both.summary, { matchedPhotos: 2, uniqueXmpCount: 1, willCreateCount: 1,
        willMergeCount: 0, willSkipExistsCount: 0, unsafeMergeCount: 0, dedupedCount: 1 });
    assert.equal(both.entries[0].adoptedFormat, 'raw');
    assert.deepEqual(both.entries[0].dedupedFiles, ['A.JPG']);
    assert.deepEqual(both.entries[0].affectsUnselectedFiles, []);
    assert.deepEqual(fs.readdirSync(dir).sort(), ['A.ARW', 'A.JPG']);
    const sidecar = path.join(dir, 'A.xmp');
    assert.equal(service.executeXmpPlan(dir, [jpg]).created, 1);
    const content = fs.readFileSync(sidecar, 'utf8');
    assert.match(content, /<xmp:Rating>5</);
    assert.match(content, /<xmp:Label>Green</);
    assert.match(content, /获选/);
    assert.equal(service.planXmpExport(dir, [raw]).entries[0].action, 'skip_exists');
    assert.equal(service.executeXmpPlan(dir, [raw]).skippedExists, 1);
    assert.equal(fs.readFileSync(sidecar, 'utf8'), content);
    const combined = service.executeXmpPlan(dir, [jpg, raw], { overwrite: true });
    assert.deepEqual([combined.merged, combined.created, combined.deduped, combined.totalTargets], [1, 0, 1, 1]);
    assert.match(fs.readFileSync(sidecar, 'utf8'), /<xmp:Rating>1</);
});

test('XMP merges preserve current edits and skip corrupt or non-editable structures byte for byte', t => {
    const dir = fixture(t);
    const service = createExportService();
    const original = '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">' +
        '<rdf:Description xmlns:crs="http://ns.adobe.com/camera-raw-settings/1.0/" crs:Exposure2012="+0.70" ' +
        'xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmp:Rating="2"><crs:CropTop>0.17</crs:CropTop></rdf:Description></rdf:RDF>';
    const corrupt = '<rdf:RDF><rdf:Description>broken';
    const complex = original.replace('<crs:CropTop>', '<xmp:Label><rdf:Bag/></xmp:Label><crs:CropTop>');
    const names = ['A', 'B', 'C', 'D'];
    const results = names.map(name => ({ fileName: name + '.JPG', verdict: 'keep', rating: 4 }));
    const sidecar = name => path.join(dir, name + '.xmp');
    for (const [name, xml] of Object.entries({ A: original, B: corrupt, C: complex })) fs.writeFileSync(sidecar(name), xml);
    const options = { overwrite: true };
    const plan = service.planXmpExport(dir, results, options);
    assert.deepEqual(plan.entries.map(e => [e.action, e.canSafelyMerge, e.existsOnDisk]), [
        ['merge', true, true], ['skip_unsafe_merge', false, true], ['skip_unsafe_merge', false, true], ['create', true, false],
    ]);
    assert.equal(plan.summary.unsafeMergeCount, 2);
    assert.equal(fs.readFileSync(sidecar('A'), 'utf8'), original);
    fs.writeFileSync(sidecar('A'), original.replace('+0.70', '+1.35'));
    const batch = service.executeXmpPlan(dir, results, options);
    assert.deepEqual([batch.created, batch.merged, batch.skippedUnsafe, batch.failedCount, batch.totalTargets], [1, 1, 2, 0, 4]);
    assert.deepEqual(batch.items.map(i => i.status), ['merged', 'skipped_unsafe', 'skipped_unsafe', 'created']);
    const xml = fs.readFileSync(sidecar('A'), 'utf8');
    assert.match(xml, /crs:Exposure2012="\+1.35"/);
    assert.match(xml, /<crs:CropTop>0.17<\/crs:CropTop>/);
    assert.match(xml, /xmp:Rating="4"/);
    assert.equal(fs.readFileSync(sidecar('B'), 'utf8'), corrupt);
    assert.equal(fs.readFileSync(sidecar('C'), 'utf8'), complex);
    assert.deepEqual(fs.readdirSync(dir).sort(), names.map(n => n + '.xmp'));
    const failing = createExportService({ fsModule: { ...fs, renameSync() { throw new Error('disk full'); } } });
    const failed = failing.executeXmpPlan(dir, results, { overwrite: true, retryFileNames: ['A.JPG'] });
    assert.equal(failed.failedCount, 1);
    assert.equal(fs.readFileSync(sidecar('A'), 'utf8'), xml);
    const retry = service.executeXmpPlan(dir, results, { overwrite: true, retryFileNames: ['A.xmp'] });
    assert.equal(retry.merged, 1);
    assert.deepEqual(retry.items.map(i => i.xmpFileName), ['A.xmp']);
    assert.equal(service.executeXmpPlan(dir, results, { retryFileNames: [] }).totalTargets, 0);
});

test('onlyFiles delivers coverage, numbered unchecked boxes, RAW limitations and legacy unknowns', async t => {
    const box = { index: 11, bounds: { x: 10, y: 20, width: 80, height: 60 }, confidence: 0.9, status: 'uninspected' };
    const coverage = {
        detected_total: 11, inspected_count: 10, uninspected_count: 1, uncertain_eye_count: 2, closed_eye_count: 1,
        soft_face_count: 3, small_region_count: 4, truncated: true, max_faces_budget: 10, limitations: ['max_faces_budget_exceeded'],
    };
    const scan = scanFixture(t, {
        extension: 'ARW', extractPreview: file => file + '.jpg',
        onRequest({ reply }, requests) {
            if (requests.length === 2) return reply({ faces: [{ eye_state: 'open' }] });
            reply({ face_coverage: coverage, uninspected_faces: [box], faces: [{ index: 1 }] });
        },
    });
    await scan.run({ onlyFiles: ['frame2.ARW', 'frame4.ARW'] });
    const results = scan.events.filter(e => e.type === 'progress');
    assert.deepEqual(results.map(e => e.fileName).sort(), ['frame2.ARW', 'frame4.ARW']);
    assert.deepEqual(results[0].faceCoverage, {
        detectedTotal: 11, inspectedCount: 10, uninspectedCount: 1, uncertainEyeCount: 2, closedEyeCount: 1,
        softFaceCount: 3, smallRegionCount: 4, truncated: true, maxFacesBudget: 10,
        limitations: ['max_faces_budget_exceeded', 'embedded_preview'],
    });
    assert.deepEqual(results[0].uninspectedFaces, [box]);
    assert.equal(results[0].faces[0].index, 1);
    assert.equal(results[1].faceCoverage, null);
    assert.deepEqual(results[1].uninspectedFaces, []);
    const jpg = scanFixture(t, { onRequest: ({ reply }) => reply({ isEmbeddedPreview: true,
        face_coverage: { ...coverage, limitations: ['embedded_preview', 'embedded_preview'] } }) });
    await jpg.run({ onlyFiles: ['frame0.jpg'] });
    assert.deepEqual(jpg.events.find(e => e.type === 'progress').faceCoverage.limitations, ['embedded_preview']);
});

test('burst reviews persist across reopen and older saves but stay out of both project summary formats', t => {
    const root = fixture(t);
    const app = { getPath: () => root };
    const store = createProjectStateStore({ app });
    const burstReviews = { 'a.jpg|b.jpg': { files: ['b.jpg', 'a.jpg'], status: 'discarded', updatedAt: '2026-12-25T00:00:00Z' } };
    const overrides = { 'a.jpg': 'reject', 'b.jpg': { verdict: 'reject', locked: true, source: 'group_review' } };
    store.saveProjectState('/legacy', { name: 'legacy', burstReviews, overrides });
    store.saveProjectState('/current', { projectMeta: { name: 'new' }, burstReviews, overrides });
    store.saveProjectState('/current', { projectMeta: { name: 'new' }, scanResults: [], overrides });
    const fresh = createProjectStateStore({ app });
    for (const project of [...fresh.listProjects(), ...fresh.getAppState().projects]) {
        assert.ok(!('burstReviews' in project) && !('overrides' in project));
        assert.deepEqual(fresh.getProjectState(project.projectPath).burstReviews, burstReviews);
        assert.deepEqual(fresh.getProjectState(project.projectPath).overrides, overrides);
    }
    fresh.saveProjectState('/current', { burstReviews: {} });
    assert.deepEqual(store.getProjectState('/current').burstReviews, {});
});

test('analytics accepts typed aggregates only and drops sensitive fields, free text and unknown event names', t => {
    const dir = fixture(t);
    const analytics = createAnalyticsService({ app: { getPath: () => dir } });
    const timestamp = '2026-12-25T00:00:00Z';
    const safe = { event: 'export_batch_executed', timestamp, copied: 2, mode: 'copy', scope: 'selected',
        failedCount: 1, skippedExists: 1, includePairedFiles: true, isRetry: false, durationMs: 23.5 };
    analytics.track({ ...safe, fileName: 'secret.JPG', files: ['secret'], path: '/secret', sourcePath: '/secret',
        targetPath: '/secret', outputDir: '/secret', faces: [{}], customer: 'secret', projectName: 'secret',
        customerCount: 2, reason: 'secret', properties: { customer: 'secret', copied: ['secret'] } });
    analytics.track({ event: 'burst_group_reviewed', timestamp, action: 'confirmed', groupSize: 4,
        reasonCode: '/secret', scope: 'secret', durationMs: 'secret', keepCount: { projectName: 'secret' } });
    analytics.track({ event: 'burst_keep_best_batch', timestamp, data: { eligibleGroups: 22, reviewGroups: 5, photo: 'secret' } });
    analytics.track({ event: 'secret.JPG', count: 3 });
    const entries = fs.readFileSync(path.join(dir, 'analytics.log'), 'utf8').trim().split('\n').map(line => JSON.parse(line));
    assert.deepEqual(entries, [safe, { event: 'burst_group_reviewed', timestamp, action: 'confirmed', groupSize: 4 },
        { event: 'burst_keep_best_batch', timestamp, data: { eligibleGroups: 22, reviewGroups: 5 } }]);
});

test('preload and IPC route targeted scans and all five export calls through the desktop queue', async t => {
    const dir = fixture(t);
    const require = createRequire(import.meta.url);
    const handlers = new Map();
    const electron = require.resolve('electron');
    const saved = require.cache[electron];
    const modules = ['../electron/preload', '../electron/ipc/register-process-ipc', '../electron/ipc/register-export-ipc'];
    let api, request;
    const register = (name, handler) => handlers.set(name, handler);
    const invoke = (name, ...args) => handlers.get(name)({}, ...args);
    require.cache[electron] = { exports: {
        contextBridge: { exposeInMainWorld(name, value) { assert.equal(name, 'electronAPI'); api = value; } },
        ipcMain: { on: register, handle: register }, ipcRenderer: { invoke, send: invoke },
    } };
    const queue = createExportQueue();
    try {
        require(modules[0]);
        require(modules[1]).registerProcessIpc({ processService: { runProcess(options) { request = options; } } });
        require(modules[2]).registerExportIpc({ exportService: queue });
    } finally {
        if (saved) require.cache[electron] = saved;
        else delete require.cache[electron];
        for (const file of modules) delete require.cache[require.resolve(file)];
    }
    await api.startProcess(dir, 200, 'all', {}, 'retry', { onlyFiles: ['B.JPG'], inspectAllFaces: true, workerCount: 99 });
    assert.deepEqual(request.onlyFiles, ['B.JPG']);
    assert.equal(request.inspectAllFaces, true);
    assert.equal(request.taskId, 'retry');
    assert.equal(request.workerCount, undefined);
    await api.startProcess(dir, 200, 'all', {}, 'invalid', { inspectAllFaces: 'true' });
    assert.equal(request.inspectAllFaces, false);
    await api.startProcess(dir, 200, 'all', {}, 'legacy');
    assert.equal(request.onlyFiles, undefined);
    assert.equal(request.inspectAllFaces, false);
    fs.writeFileSync(path.join(dir, 'A.JPG'), 'jpg');
    const results = [{ fileName: 'A.JPG', verdict: 'keep' }];
    const plan = await api.planCopyExport(dir, results, { strategy: 'project-output' });
    assert.ok(plan.success && !fs.existsSync(plan.outputDir));
    const copy = api.executeCopyPlan(plan);
    const repeat = api.copyFiles(dir, ['A.JPG'], { outputDir: plan.outputDir });
    await queue.idle();
    const batch = await copy;
    assert.equal(batch.copied, 1);
    assert.equal((await repeat).skippedCount, 1);
    const manifest = await api.saveExecutionManifest(plan.outputDir, batch);
    assert.ok(fs.existsSync(manifest.path));
    const xmp = await api.planXmpExport(dir, results);
    assert.equal(xmp.summary.willCreateCount, 1);
    const pending = api.executeXmpPlan(dir, results);
    await queue.idle();
    assert.ok(fs.existsSync(xmp.entries[0].xmpPath));
    assert.equal((await pending).created, 1);
});

test('custom keybindings separate mac and win profiles, lock fixed presets, swap conflicts, and match events accurately', async () => {
    const kb = await import('../src/shared/shortcuts/keybindings.js');
    const mac = kb.resolveKeybindings('lightroom', 'mac', {});
    const win = kb.resolveKeybindings('lightroom', 'win', {});
    assert.equal(mac.editable, false);
    assert.equal(mac.bindings.undo, 'Meta+Z');
    assert.equal(win.bindings.undo, 'Ctrl+Z');
    assert.equal(kb.formatBindingText(mac.bindings.undo, 'mac'), '⌘Z');
    assert.equal(kb.formatBindingText(win.bindings.undo, 'win'), 'Ctrl+Z');
    assert.equal(kb.matchesBinding({ key: 'z', metaKey: true, ctrlKey: false, altKey: false, shiftKey: false }, mac.bindings.undo), true);
    assert.equal(kb.matchesBinding({ key: 'z', metaKey: false, ctrlKey: true, altKey: false, shiftKey: false }, win.bindings.undo), true);

    // Fixed presets reject direct rebinding
    const lockedAttempt = kb.applyKeyRebind('keep', 'U', { scheme: 'lightroom', platform: 'mac', customKeybindings: { mac: {}, win: {} } });
    assert.equal(lockedAttempt.changed, false);
    assert.equal(lockedAttempt.locked, true);

    // Custom scheme defaults to Lightroom standard and allows free rebinding with conflict swap per platform
    const rebound = kb.applyKeyRebind('keep', 'U', { scheme: 'custom', platform: 'mac', customKeybindings: { mac: {}, win: {} } });
    assert.equal(rebound.changed, true);
    assert.equal(rebound.swappedWith?.id, 'review');
    const macCustom = kb.resolveKeybindings('custom', 'mac', rebound.nextCustomKeybindings);
    const winCustom = kb.resolveKeybindings('custom', 'win', rebound.nextCustomKeybindings);
    const macFixed = kb.resolveKeybindings('lightroom', 'mac', rebound.nextCustomKeybindings);
    assert.equal(macCustom.editable, true);
    assert.equal(macCustom.bindings.keep, 'U');
    assert.equal(macCustom.bindings.review, 'P');
    assert.equal(macCustom.isCustomized, true);
    assert.equal(winCustom.bindings.keep, 'P');
    assert.equal(winCustom.isCustomized, false);
    // Fixed preset ignores custom overrides while preserving them for custom mode
    assert.equal(macFixed.bindings.keep, 'P');
    assert.equal(macFixed.isCustomized, false);

    // Reserved keys rejected cleanly
    assert.ok(kb.recordBindingFromEvent({ key: '3', metaKey: false, ctrlKey: false, altKey: false, shiftKey: false }, 'mac').error);
    assert.equal(kb.recordBindingFromEvent({ key: 'Escape' }, 'mac').cancel, true);
});

test('GitHub Releases updater compares semver, picks arch DMG/EXE, verifies SHA-256, and opens installer cleanly', async (t) => {
    const req = createRequire(import.meta.url);
    const crypto = req('crypto');
    const {
        compareSemver,
        selectReleaseAsset,
        createUpdateService,
    } = req('../electron/services/update-service');

    assert.equal(compareSemver('v1.6.0', '1.5.0'), 1);
    assert.equal(compareSemver('1.5.0', 'v1.5.0'), 0);
    assert.equal(compareSemver('1.5.0-beta.1', '1.5.0'), -1);
    assert.equal(compareSemver('1.5.0', '1.4.9'), 1);

    const assets = [
        { name: 'VisionCull-Pro-1.6.0-macOS-arm64.dmg.blockmap', size: 100, browser_download_url: 'https://github.com/YuChiHuaCheng/vision-cull-pro/releases/download/v1.6.0/VisionCull-Pro-1.6.0-macOS-arm64.dmg.blockmap' },
        { name: 'VisionCull-Pro-1.6.0-macOS-arm64.dmg', size: 12, browser_download_url: 'https://github.com/YuChiHuaCheng/vision-cull-pro/releases/download/v1.6.0/VisionCull-Pro-1.6.0-macOS-arm64.dmg' },
        { name: 'VisionCull-Pro-1.6.0-Windows-x64.exe', size: 15, browser_download_url: 'https://github.com/YuChiHuaCheng/vision-cull-pro/releases/download/v1.6.0/VisionCull-Pro-1.6.0-Windows-x64.exe' },
    ];
    assert.equal(selectReleaseAsset(assets, 'darwin', 'arm64')?.name, 'VisionCull-Pro-1.6.0-macOS-arm64.dmg');
    assert.equal(selectReleaseAsset(assets, 'win32', 'x64')?.name, 'VisionCull-Pro-1.6.0-Windows-x64.exe');
    assert.equal(selectReleaseAsset([assets[1]], 'darwin', 'x64'), null);

    const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'vc-updater-'));
    t.after(() => fs.rmSync(userData, { recursive: true, force: true }));

    const dmgBytes = Buffer.from('fake-dmg-payload-v1.6.0');
    const dmgSha256 = crypto.createHash('sha256').update(dmgBytes).digest('hex');

    let mode = '404';
    const openedPaths = [];
    const fetchMock = async (url) => {
        if (mode === 'offline') throw new Error('network down');
        if (mode === '404') return { status: 404, ok: false };
        if (url.includes('/releases/latest')) {
            return {
                status: 200,
                ok: true,
                json: async () => ({
                    tag_name: 'v1.6.0',
                    name: 'VisionCull Pro 1.6.0',
                    body: '新增自动更新与粉碎动效',
                    published_at: '2026-12-25T05:00:00Z',
                    html_url: 'https://github.com/YuChiHuaCheng/vision-cull-pro/releases/tag/v1.6.0',
                    assets: [{
                        name: 'VisionCull-Pro-1.6.0-macOS-arm64.dmg',
                        size: dmgBytes.length,
                        digest: `sha256:${mode === 'badhash' ? '0'.repeat(64) : dmgSha256}`,
                        browser_download_url: 'https://github.com/YuChiHuaCheng/vision-cull-pro/releases/download/v1.6.0/VisionCull-Pro-1.6.0-macOS-arm64.dmg',
                    }],
                }),
            };
        }
        return {
            status: 200,
            ok: true,
            url: 'https://objects.githubusercontent.com/release-asset/VisionCull-Pro-1.6.0-macOS-arm64.dmg',
            headers: new Headers({ 'content-length': String(dmgBytes.length) }),
            body: new ReadableStream({
                start(controller) {
                    controller.enqueue(dmgBytes);
                    controller.close();
                },
            }),
        };
    };

    const updater = createUpdateService({
        app: { getVersion: () => '1.5.0', getPath: () => userData },
        shellModule: {
            openPath: async (p) => { openedPaths.push(p); return ''; },
            showItemInFolder: () => {},
            openExternal: async () => {},
        },
        fetchImpl: fetchMock,
        platform: 'darwin',
        arch: 'arm64',
    });

    // 1. 404 (no GitHub Release yet) resolves cleanly to up-to-date
    const noRelease = await updater.checkForUpdates({ manual: true });
    assert.equal(noRelease.status, 'up-to-date');
    assert.equal(noRelease.noReleaseYet, true);

    // 2. Silent auto-check ignores network errors; manual check surfaces error
    mode = 'offline';
    assert.equal((await updater.checkForUpdates({ manual: false })).status, 'idle');
    assert.equal((await updater.checkForUpdates({ manual: true })).status, 'error');

    // 3. SHA-256 mismatch rejects download cleanly
    mode = 'badhash';
    const availBad = await updater.checkForUpdates({ manual: true });
    assert.equal(availBad.status, 'available');
    const failedDl = await updater.downloadUpdate();
    assert.equal(failedDl.status, 'error');
    assert.match(failedDl.error, /SHA-256/);

    // 4. Valid release downloads, verifies SHA-256, caches file, and opens DMG
    mode = 'ok';
    const avail = await updater.checkForUpdates({ manual: true });
    assert.equal(avail.status, 'available');
    const done = await updater.downloadUpdate();
    assert.equal(done.status, 'downloaded');
    assert.ok(fs.existsSync(done.downloadedPath));
    const opened = await updater.openDownloadedInstaller();
    assert.equal(opened.success, true);
    assert.equal(openedPaths[0], done.downloadedPath);

    // 5. Re-checking when DMG is already cached jumps straight to downloaded
    const cached = await updater.checkForUpdates({ manual: true });
    assert.equal(cached.status, 'downloaded');
});

test('nested subfolders are scanned recursively, deduplicated per folder, indexed into a tree, and exported with subfolder structure + XMP', async (t) => {
    const dir = fixture(t);
    const out = fixture(t);
    fs.mkdirSync(path.join(dir, '01_接亲'), { recursive: true });
    fs.mkdirSync(path.join(dir, '02_仪式', '外景'), { recursive: true });
    fs.mkdirSync(path.join(dir, '.hidden'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'VisionCull_Selected'), { recursive: true });

    fs.writeFileSync(path.join(dir, 'root.jpg'), 'root');
    fs.writeFileSync(path.join(dir, '01_接亲', 'IMG_0001.CR3'), 'raw-1');
    fs.writeFileSync(path.join(dir, '01_接亲', 'IMG_0001.JPG'), 'jpg-1');
    fs.writeFileSync(path.join(dir, '02_仪式', '外景', 'IMG_0001.JPG'), 'jpg-2');
    fs.writeFileSync(path.join(dir, '.hidden', 'secret.jpg'), 'skip');
    fs.writeFileSync(path.join(dir, 'VisionCull_Selected', 'exported.jpg'), 'skip');

    // All-mode deduplicates RAW+JPEG within the same folder without colliding across folders
    const allFiles = listImageFiles(fs, dir, 'all').sort();
    assert.deepEqual(allFiles, [
        '01_接亲/IMG_0001.CR3',
        '02_仪式/外景/IMG_0001.JPG',
        'root.jpg',
    ]);

    // Folder tree builds nested hierarchy accurately
    const { buildFolderIndex, getFolderBreadcrumbs } = await import('../src/shared/results/folder-tree.js');
    const tree = buildFolderIndex(allFiles);
    assert.equal(tree.hasSubfolders, true);
    assert.equal(tree.subfolderCount, 3);
    assert.equal(tree.root.totalCount, 3);
    assert.equal(tree.root.directCount, 1);
    assert.equal(tree.byPath.get('02_仪式').totalCount, 1);
    assert.equal(tree.byPath.get('02_仪式').directCount, 0);
    assert.equal(tree.byPath.get('02_仪式/外景').directCount, 1);
    assert.deepEqual(getFolderBreadcrumbs('02_仪式/外景'), [
        { name: '02_仪式', path: '02_仪式' },
        { name: '外景', path: '02_仪式/外景' },
    ]);

    // Export copy preserves nested folder paths and pairs RAW+JPEG inside the same subfolder only
    const exportService = createExportService();
    const copyPlan = exportService.planCopyExport(dir, ['01_接亲/IMG_0001.CR3', '02_仪式/外景/IMG_0001.JPG'], {
        outputDir: out,
        includePairedFiles: true,
    });
    assert.equal(copyPlan.success, true);
    assert.equal(copyPlan.summary.primaryCount, 2);
    assert.equal(copyPlan.summary.pairedCount, 1);
    const copyBatch = exportService.executeCopyPlan(copyPlan);
    assert.equal(copyBatch.copied, 3);
    assert.ok(fs.existsSync(path.join(out, '01_接亲', 'IMG_0001.CR3')));
    assert.ok(fs.existsSync(path.join(out, '01_接亲', 'IMG_0001.JPG')));
    assert.ok(fs.existsSync(path.join(out, '02_仪式', '外景', 'IMG_0001.JPG')));

    // Traversal attempts are still rejected strictly
    const badPlan = exportService.planCopyExport(dir, ['../escape.jpg'], { outputDir: out });
    assert.equal(badPlan.success, false);

    // XMP writes alongside nested files in their own subfolder
    const xmpPlan = exportService.planXmpExport(dir, [
        { fileName: '01_接亲/IMG_0001.CR3', verdict: 'keep', rating: 5 },
        { fileName: '02_仪式/外景/IMG_0001.JPG', verdict: 'keep', rating: 4 },
    ]);
    assert.equal(xmpPlan.success, true);
    assert.equal(xmpPlan.summary.willCreateCount, 2);
    const xmpBatch = exportService.executeXmpPlan(dir, [
        { fileName: '01_接亲/IMG_0001.CR3', verdict: 'keep', rating: 5 },
        { fileName: '02_仪式/外景/IMG_0001.JPG', verdict: 'keep', rating: 4 },
    ]);
    assert.equal(xmpBatch.created, 2);
    assert.ok(fs.existsSync(path.join(dir, '01_接亲', 'IMG_0001.xmp')));
    assert.ok(fs.existsSync(path.join(dir, '02_仪式', '外景', 'IMG_0001.xmp')));
});

test('multi-dimensional scoring separates sharp frontal portraits from back-of-head, blink, and soft frames', () => {
    const normalExposure = { status: 'normal', severity: 'normal', needs_review: false, mean_luma: 122, shadow_clip: 0.04, highlight_clip: 0.01, near_black: 0, near_white: 0 };
    const richHist = { luma: Array.from({ length: 64 }, (_, i) => (i >= 4 && i <= 58 ? 25 : 0)) };

    const sharpOpen = computeMultiDimensionalScore({
        verdict: 'keep',
        threshold: 200,
        quality: 900,
        focus: { verdict: 'pass', score: 900, threshold: 200, method: 'face_min' },
        exposure: normalExposure,
        histogram: richHist,
        faces: [{ area_ratio: 0.03, laplacian: 900, eye_state: 'open', eye_confidence: 0.96, landmark_confidence: 1, face_confidence: 0.94, bbox_norm: { x: 0.3, y: 0.2, w: 0.15, h: 0.2 } }],
    });

    const backOfHeadSharp = computeMultiDimensionalScore({
        verdict: 'keep',
        threshold: 200,
        quality: 813,
        focus: { verdict: 'pass', score: 813, threshold: 200, method: 'face_min' },
        exposure: normalExposure,
        histogram: richHist,
        faces: [{ area_ratio: 0.0048, laplacian: 813, eye_state: 'uncertain', eye_confidence: 0, landmark_confidence: 0, face_confidence: 0.81, bbox_norm: { x: 0.4, y: 0.3, w: 0.046, h: 0.105 } }],
    });

    const subjectBlink = computeMultiDimensionalScore({
        verdict: 'review',
        threshold: 200,
        quality: 1200,
        focus: { verdict: 'pass', score: 1200, threshold: 200, method: 'face_min' },
        exposure: normalExposure,
        histogram: richHist,
        faces: [{ area_ratio: 0.04, laplacian: 1200, eye_state: 'closed', eye_confidence: 0.95, landmark_confidence: 1, face_confidence: 0.95 }],
    });

    const severeBlur = computeMultiDimensionalScore({
        verdict: 'reject',
        threshold: 200,
        quality: 12,
        focus: { verdict: 'fail', score: 12, threshold: 200, method: 'face_min' },
        exposure: normalExposure,
        histogram: richHist,
        faces: [{ area_ratio: 0.05, laplacian: 12, eye_state: 'open', eye_confidence: 0.9, landmark_confidence: 1, face_confidence: 0.9 }],
    });

    const cleanScene = computeMultiDimensionalScore({
        verdict: 'keep',
        threshold: 200,
        quality: 500,
        focus: { verdict: 'pass', score: 500, threshold: 200, method: 'scene_global' },
        exposure: normalExposure,
        histogram: richHist,
        faces: [],
    });

    assert.equal(sharpOpen.scoreVersion, SCORE_VERSION);
    assert.ok(sharpOpen.score >= 90, `expected sharp frontal portrait >= 90, got ${sharpOpen.score}`);
    assert.ok(backOfHeadSharp.score <= 76, `expected back-of-head with no landmarks <= 76, got ${backOfHeadSharp.score}`);
    assert.ok(sharpOpen.score - backOfHeadSharp.score >= 15, 'sharp frontal portrait should significantly outscore back-of-head');
    assert.ok(subjectBlink.score <= 60, `expected closed-eye review <= 60, got ${subjectBlink.score}`);
    assert.ok(severeBlur.score <= 28, `expected severe blur <= 28 via bottleneck gate, got ${severeBlur.score}`);
    assert.equal(cleanScene.scoreBreakdown.mode, 'scene');
    assert.equal(cleanScene.scoreBreakdown.dimensions.length, 3);
    assert.equal(cleanScene.engineResults.find((e) => e.id === 'blink')?.skipped, true);

    // Legacy local results upgrade transparently; synthetic/AI results stay untouched
    const legacy = {
        fileName: 'blurry_010.jpg',
        verdict: 'keep',
        score: 98,
        sharpnessScore: 813,
        focus: { verdict: 'pass', score: 813, threshold: 200, method: 'face_min' },
        exposure: normalExposure,
        faces: [{ area_ratio: 0.0048, laplacian: 813, eye_state: 'uncertain', eye_confidence: 0, landmark_confidence: 0, face_confidence: 0.81 }],
        engineResults: [{ id: 'focus', score: 98, verdict: 'pass' }],
    };
    const upgraded = upgradeLegacyLocalResult(legacy);
    assert.equal(upgraded.scoreVersion, SCORE_VERSION);
    assert.ok(upgraded.score <= 76);

    const aiOrMock = { fileName: 'A.JPG', verdict: 'keep', score: 95, engineResults: [{ id: 'gpt-4o', score: 95, verdict: 'pass' }] };
    assert.equal(upgradeLegacyLocalResult(aiOrMock), aiOrMock);
});

test('v1.6 cross-frame face matcher handles shift, crowded ambiguity, occlusion, and manual overrides conservatively', () => {
    const f1 = {
        imageSize: { width: 1000, height: 1000 },
        faces: [
            { index: 1, bbox_norm: { x: 0.20, y: 0.30, w: 0.10, h: 0.12 }, eye_state: 'closed', laplacian: 620 },
            { index: 2, bbox_norm: { x: 0.55, y: 0.30, w: 0.10, h: 0.12 }, eye_state: 'open', laplacian: 700 },
        ],
    };
    // Frame 2: slight global handheld shift (+0.03, +0.01); person #1 opens eyes
    const f2 = {
        imageSize: { width: 1000, height: 1000 },
        faces: [
            { index: 1, bbox_norm: { x: 0.23, y: 0.31, w: 0.10, h: 0.12 }, eye_state: 'open', laplacian: 780 },
            { index: 2, bbox_norm: { x: 0.58, y: 0.31, w: 0.10, h: 0.12 }, eye_state: 'open', laplacian: 710 },
        ],
    };
    // Frame 3: two faces crowd near #1 -> must flag ambiguous rather than force-match
    const f3 = {
        imageSize: { width: 1000, height: 1000 },
        faces: [
            { index: 1, bbox_norm: { x: 0.18, y: 0.30, w: 0.10, h: 0.12 }, eye_state: 'open', laplacian: 500 },
            { index: 2, bbox_norm: { x: 0.22, y: 0.30, w: 0.10, h: 0.12 }, eye_state: 'closed', laplacian: 510 },
            { index: 3, bbox_norm: { x: 0.55, y: 0.30, w: 0.10, h: 0.12 }, eye_state: 'open', laplacian: 690 },
        ],
    };
    // Frame 4: person #1 is occluded / missing -> must report unmatched, not snap to person #2 far away
    const f4 = {
        imageSize: { width: 1000, height: 1000 },
        faces: [
            { index: 1, bbox_norm: { x: 0.56, y: 0.30, w: 0.10, h: 0.12 }, eye_state: 'open', laplacian: 680 },
        ],
    };

    const resultsByFile = new Map([['1.jpg', f1], ['2.jpg', f2], ['3.jpg', f3], ['4.jpg', f4]]);
    const matches = matchFaceAcrossGroup({
        groupFiles: ['1.jpg', '2.jpg', '3.jpg', '4.jpg'],
        anchorFile: '1.jpg',
        anchorBox: f1.faces[0].bbox_norm,
        anchorFaceKey: 'inspected-1-0',
        resultsByFile,
    });

    assert.equal(matches[0].status, 'anchor');
    assert.equal(matches[1].status, 'matched');
    assert.equal(matches[1].face.eyeState, 'open');
    assert.equal(matches[2].status, 'ambiguous');
    assert.equal(matches[3].status, 'unmatched');
    assert.equal(matches[3].face, null);

    // Photographer manual override resolves ambiguous/occluded frames cleanly
    const manualBox = buildManualPointBox(0.21, 0.36, f1.faces[0].bbox_norm);
    const overridden = matchFaceAcrossGroup({
        groupFiles: ['1.jpg', '2.jpg', '3.jpg', '4.jpg'],
        anchorFile: '1.jpg',
        anchorBox: f1.faces[0].bbox_norm,
        anchorFaceKey: 'inspected-1-0',
        resultsByFile,
        manualOverrides: {
            '3.jpg': { faceKey: 'inspected-2-1', box: f3.faces[1].bbox_norm },
            '4.jpg': { box: manualBox },
        },
    });
    assert.equal(overridden[2].status, 'manual');
    assert.equal(overridden[2].face.fixedIndex, 2);
    assert.equal(overridden[3].status, 'manual');
    assert.equal(overridden[3].face, null);
    assert.deepEqual(overridden[3].cropBox, manualBox);
});

test('v1.6 primary/backup pick roles filter independently and emit Lightroom keywords in XMP results', () => {
    const photoMeta = {
        'A.jpg': { rating: 5, pickRole: PICK_ROLES.PRIMARY },
        'B.jpg': { rating: 4, pickRole: PICK_ROLES.BACKUP },
        'C.jpg': { rating: 3 },
    };
    assert.equal(normalizePickRole(photoMeta['A.jpg']), 'primary');
    assert.equal(normalizePickRole(photoMeta['B.jpg']), 'backup');
    assert.equal(normalizePickRole(photoMeta['C.jpg']), null);

    const files = ['A.jpg', 'B.jpg', 'C.jpg'];
    assert.deepEqual(files.filter((f) => matchesPickFilter(photoMeta[f], 'primary')), ['A.jpg']);
    assert.deepEqual(files.filter((f) => matchesPickFilter(photoMeta[f], 'backup')), ['B.jpg']);
    assert.deepEqual(files.filter((f) => matchesPickFilter(photoMeta[f], 'picked')), ['A.jpg', 'B.jpg']);
    assert.deepEqual(files.filter((f) => matchesPickFilter(photoMeta[f], 'all')), files);

    const resultsByFile = new Map(files.map((f) => [f, { fileName: f, verdict: 'keep', score: 90, tags: [] }]));
    const xmp = buildXmpResults(files, resultsByFile, {}, photoMeta);
    assert.ok(xmp[0].tags.includes('快选片_主选'));
    assert.ok(xmp[1].tags.includes('快选片_备选'));
    assert.equal(xmp[2].tags.length, 0);
});

test('Sparkle 2 dual-track updater delegates macOS checks/installs to native bridge and falls back cleanly on init failure', async () => {
    const { createUpdateService } = await import('../electron/services/update-service.js');
    let listener = null;
    const calls = [];
    const mockBridge = {
        init(feedUrl, onEvent) {
            calls.push(['init', feedUrl]);
            listener = onEvent;
            return { ok: true };
        },
        checkForUpdates(manual) {
            calls.push(['check', manual]);
            return true;
        },
    };
    const events = [];
    const service = createUpdateService({
        app: { isPackaged: true, getVersion: () => '1.5.0', getPath: () => os.tmpdir() },
        platform: 'darwin',
        arch: 'arm64',
        sparkleBridge: mockBridge,
        onStatusChange: (s) => events.push(s),
    });

    assert.equal(service.getStatus().engine, 'sparkle');
    assert.match(service.getStatus().feedUrl, /appcast\.xml$/);

    const checking = await service.checkForUpdates({ manual: true });
    assert.equal(checking.status, 'checking');
    assert.deepEqual(calls.at(-1), ['check', true]);

    listener({ type: 'available', version: '1.6.0' });
    assert.equal(service.getStatus().status, 'available');
    assert.equal(service.getStatus().latestVersion, '1.6.0');

    await service.downloadUpdate();
    assert.deepEqual(calls.at(-1), ['check', true]);

    listener({ type: 'up-to-date' });
    assert.equal(service.getStatus().status, 'up-to-date');

    // Declined Sparkle init gracefully falls back to GitHub Releases engine
    const fallback = createUpdateService({
        app: { isPackaged: true, getVersion: () => '1.5.0', getPath: () => os.tmpdir() },
        platform: 'darwin',
        arch: 'arm64',
        sparkleBridge: { init: () => ({ ok: false, error: 'missing key' }) },
    });
    assert.equal(fallback.getStatus().engine, 'github-releases');
});

test('v1.6 deliverables checklist distinguishes all 5 gap states, scopes teaser promises, tracks copied files, and persists cleanly', (t) => {
    const photos = ['p1.jpg', 'p2.jpg', 'p3.jpg', 'p4.jpg', 'p5.jpg'];
    const resultsByFile = new Map([
        ['p1.jpg', { fileName: 'p1.jpg', verdict: 'review' }],
        ['p2.jpg', { fileName: 'p2.jpg', verdict: 'keep' }],
        ['p3.jpg', { fileName: 'p3.jpg', verdict: 'keep' }],
        ['p4.jpg', { fileName: 'p4.jpg', verdict: 'keep' }],
        ['p5.jpg', { fileName: 'p5.jpg', verdict: 'reject' }],
    ]);
    const photoMeta = {
        'p2.jpg': { pickRole: 'primary' },
        'p3.jpg': { pickRole: 'backup' },
        'p4.jpg': { pickRole: 'primary' },
    };

    const unlinked = createDeliverableItem({ title: '主桌敬酒', minCount: 2, teaserPromised: false });
    const noKeep = linkPhotosToDeliverable(
        createDeliverableItem({ title: '进场花絮', minCount: 1, teaserPromised: false }),
        ['p1.jpg', 'p5.jpg']
    );
    const insufficient = linkPhotosToDeliverable(
        createDeliverableItem({ title: '交换戒指', minCount: 2, requirePrimary: true, teaserPromised: true }),
        ['p2.jpg']
    );
    const readyButOmitted = linkPhotosToDeliverable(
        createDeliverableItem({ title: '双方父母合影', minCount: 2, requirePrimary: true, requireBackup: true, teaserPromised: true }),
        ['p2.jpg', 'p3.jpg']
    );
    const fullyInBatch = linkPhotosToDeliverable(
        createDeliverableItem({ title: '仪式主舞台', minCount: 1, requirePrimary: true, teaserPromised: true }),
        ['p4.jpg']
    );

    const list = [unlinked, noKeep, insufficient, readyButOmitted, fullyInBatch];

    // Full export batch omits p3.jpg -> readyButOmitted becomes NOT_IN_BATCH
    const fullCheck = evaluateDeliverables(list, {
        photos,
        resultsByFile,
        overrides: {},
        photoMeta,
        batchFiles: ['p2.jpg', 'p4.jpg'],
        checkScope: 'all',
    });
    assert.equal(fullCheck.entries[0].status, DELIVERABLE_STATUS.UNLINKED);
    assert.equal(fullCheck.entries[1].status, DELIVERABLE_STATUS.NO_KEEP);
    assert.equal(fullCheck.entries[2].status, DELIVERABLE_STATUS.INSUFFICIENT);
    assert.equal(fullCheck.entries[3].status, DELIVERABLE_STATUS.NOT_IN_BATCH);
    assert.equal(fullCheck.entries[3].jumpFile, 'p3.jpg');
    assert.equal(fullCheck.entries[4].status, DELIVERABLE_STATUS.READY);
    assert.equal(fullCheck.counts.gaps, 4);

    // Teaser export ONLY checks teaserPromised items (ignores unlinked '主桌敬酒' and noKeep '进场花絮')
    const teaserCheck = evaluateDeliverables(list, {
        photos,
        resultsByFile,
        overrides: {},
        photoMeta,
        batchFiles: ['p2.jpg', 'p3.jpg', 'p4.jpg'],
        checkScope: 'teaser',
    });
    assert.equal(teaserCheck.counts.total, 3);
    assert.equal(teaserCheck.counts.ready, 2);
    assert.equal(teaserCheck.counts.gaps, 1);
    assert.equal(teaserCheck.gaps[0].item.title, '交换戒指');

    // Recording actually copied files updates copiedFiles separately from keptFiles
    const afterCopy = recordCopiedPhotosOnDeliverables(list, ['p4.jpg']);
    const afterCheck = evaluateDeliverables(afterCopy, { photos, resultsByFile, overrides: {}, photoMeta });
    assert.deepEqual(afterCheck.entries[4].copiedFiles, ['p4.jpg']);
    assert.equal(afterCheck.counts.copiedDone, 1);

    // Project state store persists deliverables without leaking into lightweight summaries
    const dir = fixture(t);
    const store = createProjectStateStore({ app: { getPath: () => dir } });
    const projectPath = path.join(dir, 'wedding');
    fs.mkdirSync(projectPath);
    store.saveProjectState(projectPath, { projectMeta: { name: '婚礼', photoCount: 5 }, deliverables: afterCopy });
    assert.equal(store.listProjects()[0].deliverables, undefined);
    assert.equal(store.getProjectState(projectPath).deliverables.length, 5);
    // Older save omitting deliverables preserves prior items
    store.saveProjectState(projectPath, { projectMeta: { name: '婚礼', photoCount: 5 } });
    assert.equal(store.getProjectState(projectPath).deliverables.length, 5);
});

test('v1.6 RAW+JPG pairing collapses same-folder pairs to one card, isolates subfolders, flags conflicts, and keeps deliverables intact across format switches', () => {
    const files = [
        '01_接亲/IMG_0001.CR3',
        '01_接亲/IMG_0001.JPG',
        '02_仪式/IMG_0001.CR3', // different subfolder: must NOT pair with 01_接亲
        '01_接亲/IMG_0002.JPG',
        '01_接亲/IMG_0003.PNG',
    ];

    const pairIndex = buildRawJpgPairIndex(files, 'jpg');
    assert.equal(pairIndex.pairedCount, 1);
    assert.equal(pairIndex.pairByFile.has('02_仪式/IMG_0001.CR3'), false);

    // One card per pair by default (JPG preferred)
    const collapsed = collapseRawJpgPairs(files, pairIndex, { enabled: true, allowedTypes: ['raw', 'jpg', 'png'] });
    assert.deepEqual(collapsed, [
        '01_接亲/IMG_0001.JPG',
        '02_仪式/IMG_0001.CR3',
        '01_接亲/IMG_0002.JPG',
        '01_接亲/IMG_0003.PNG',
    ]);

    // Switching format filter to RAW-only cleanly selects the RAW side of the pair
    const rawOnly = collapseRawJpgPairs(files, pairIndex, { enabled: true, allowedTypes: ['raw'] });
    assert.deepEqual(rawOnly, ['01_接亲/IMG_0001.CR3', '02_仪式/IMG_0001.CR3']);

    // Synchronized actions expand to both sides of the pair
    assert.deepEqual(
        expandPairedFiles('01_接亲/IMG_0001.JPG', pairIndex, true).sort(),
        ['01_接亲/IMG_0001.CR3', '01_接亲/IMG_0001.JPG']
    );
    assert.deepEqual(expandPairedFiles('01_接亲/IMG_0001.JPG', pairIndex, false), ['01_接亲/IMG_0001.JPG']);

    // Existing verdict conflict between RAW and JPG is surfaced for manual resolution
    const resultsByFile = new Map([
        ['01_接亲/IMG_0001.CR3', { fileName: '01_接亲/IMG_0001.CR3', verdict: 'reject' }],
        ['01_接亲/IMG_0001.JPG', { fileName: '01_接亲/IMG_0001.JPG', verdict: 'keep' }],
    ]);
    const pairInfo = pairIndex.pairByFile.get('01_接亲/IMG_0001.JPG');
    const conflict = inspectPairConflict(pairInfo, resultsByFile, {});
    assert.equal(conflict.hasConflict, true);
    assert.match(conflict.summary, /JPG 保留/);
    assert.match(conflict.summary, /RAW 淘汰/);

    // Once unified via override, conflict clears
    const resolved = inspectPairConflict(pairInfo, resultsByFile, {
        '01_接亲/IMG_0001.CR3': { verdict: 'keep', source: 'manual', locked: true },
        '01_接亲/IMG_0001.JPG': { verdict: 'keep', source: 'manual', locked: true },
    });
    assert.equal(resolved.hasConflict, false);

    // Deliverable linked to JPG remains counted ONCE and stays valid even if batch exports the RAW sibling
    const item = linkPhotosToDeliverable(
        createDeliverableItem({ title: '双方父母合影', minCount: 1, teaserPromised: true }),
        ['01_接亲/IMG_0001.JPG', '01_接亲/IMG_0001.CR3']
    );
    const check = evaluateDeliverables([item], {
        photos: files,
        resultsByFile,
        overrides: { '01_接亲/IMG_0001.CR3': 'keep', '01_接亲/IMG_0001.JPG': 'keep' },
        photoMeta: {},
        batchFiles: ['01_接亲/IMG_0001.CR3'],
        checkScope: 'all',
        pairByFile: pairIndex.pairByFile,
    });
    assert.equal(check.entries[0].linkedFiles.length, 1);
    assert.equal(check.entries[0].keptFiles.length, 1);
    assert.equal(check.entries[0].status, DELIVERABLE_STATUS.READY);
});

test('v1.7 flatten export safely disambiguates cross-directory duplicate filenames while preserving RAW+JPG pair stem alignment', t => {
    const dir = fixture(t);
    const outDir = path.join(dir, 'flat-out');
    fs.mkdirSync(path.join(dir, 'CardA'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'CardB'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'CardA/IMG_0001.JPG'), 'A-JPG');
    fs.writeFileSync(path.join(dir, 'CardA/IMG_0001.CR3'), 'A-CR3');
    fs.writeFileSync(path.join(dir, 'CardB/IMG_0001.JPG'), 'B-JPG');
    fs.writeFileSync(path.join(dir, 'CardB/IMG_0002.JPG'), 'B-0002');

    const service = createExportService();
    const plan = service.planCopyExport(dir, ['CardA/IMG_0001.JPG', 'CardB/IMG_0001.JPG', 'CardB/IMG_0002.JPG'], {
        outputDir: outDir,
        pathStrategy: 'flatten',
        includePairedFiles: true,
    });
    assert.equal(plan.success, true);
    assert.equal(plan.pathStrategy, 'flatten');
    assert.equal(plan.summary.crossDirDuplicateCount, 1);
    assert.equal(plan.summary.renamedCount, 3);

    const targetsBySource = Object.fromEntries(plan.entries.map((e) => [e.fileName, e.targetFileName]));
    assert.equal(targetsBySource['CardA/IMG_0001.JPG'], 'CardA__IMG_0001.JPG');
    assert.equal(targetsBySource['CardA/IMG_0001.CR3'], 'CardA__IMG_0001.CR3');
    assert.equal(targetsBySource['CardB/IMG_0001.JPG'], 'CardB__IMG_0001.JPG');
    assert.equal(targetsBySource['CardB/IMG_0002.JPG'], 'IMG_0002.JPG');

    const execRes = service.executeCopyPlan(plan);
    assert.equal(execRes.success, true);
    assert.equal(execRes.copied, 4);
    assert.equal(execRes.failedCount, 0);
    assert.equal(fs.readFileSync(path.join(outDir, 'CardA__IMG_0001.JPG'), 'utf8'), 'A-JPG');
    assert.equal(fs.readFileSync(path.join(outDir, 'CardA__IMG_0001.CR3'), 'utf8'), 'A-CR3');
    assert.equal(fs.readFileSync(path.join(outDir, 'CardB__IMG_0001.JPG'), 'utf8'), 'B-JPG');
    assert.equal(fs.readFileSync(path.join(outDir, 'IMG_0002.JPG'), 'utf8'), 'B-0002');
});

test('v1.7 multi-camera roster, serial disambiguation, clock offset sync, and unified timeline sorting', () => {
    assert.equal(formatCameraLabel('SONY', 'ILCE-7M4'), 'SONY ILCE-7M4');
    assert.equal(formatCameraLabel('Canon', 'Canon EOS R5'), 'Canon EOS R5');
    assert.ok(Number.isFinite(parseExifDateTimeMs('2026:05:18 14:32:18')));

    const files = ['a1.jpg', 'a2.jpg', 'b1.jpg', 'c1.jpg'];
    const t0 = new Date(2026, 4, 18, 14, 0, 0).getTime();
    const resultsByFile = new Map([
        ['a1.jpg', { fileName: 'a1.jpg', camera: 'SONY ILCE-7M4', cameraSerial: '00001001', lens: '35mm', capturedAtMs: t0, dhash: '0000000000000000' }],
        ['a2.jpg', { fileName: 'a2.jpg', camera: 'SONY ILCE-7M4', cameraSerial: '00001001', lens: '35mm', capturedAtMs: t0 + 10_000, dhash: 'ffffffffffffffff' }],
        // Second identical Sony body with a different serial, clock 120s behind!
        ['b1.jpg', { fileName: 'b1.jpg', camera: 'SONY ILCE-7M4', cameraSerial: '00002002', lens: '85mm', capturedAtMs: t0 - 115_000, dhash: '0f0f0f0f0f0f0f0f' }],
        ['c1.jpg', { fileName: 'c1.jpg', camera: 'Canon EOS R5', lens: '50mm', capturedAtMs: t0 + 20_000, dhash: 'f0f0f0f0f0f0f0f0' }],
    ]);

    const roster = buildCameraRoster(files, resultsByFile, {});
    assert.equal(roster.knownCameraCount, 3);
    assert.equal(roster.hasMultiCamera, true);
    assert.equal(roster.cameraByFile.get('a1.jpg'), 'SONY ILCE-7M4 #1001');
    assert.equal(roster.cameraByFile.get('b1.jpg'), 'SONY ILCE-7M4 #2002');
    assert.equal(roster.cameraByFile.get('c1.jpg'), 'Canon EOS R5');

    // Sync b1.jpg (5s after a1.jpg in reality, currently recorded at t0 - 115s) to match a1.jpg -> +115s
    const suggestion = suggestCameraOffsetSeconds('a1.jpg', 'b1.jpg', resultsByFile, {}, roster.cameraByFile);
    assert.equal(suggestion.targetCamera, 'SONY ILCE-7M4 #2002');
    assert.equal(suggestion.offsetSeconds, 115);
    assert.equal(formatOffsetSeconds(115), '+1m 55s');

    const offsets = normalizeCameraOffsets({ 'SONY ILCE-7M4 #2002': 120 });
    const ordered = orderPhotos(files, resultsByFile, 'time', null, offsets, roster.cameraByFile);
    // b1 adjusted time = t0 - 115s + 120s = t0 + 5s -> slots right between a1 (t0) and a2 (t0 + 10s)!
    assert.deepEqual(ordered, ['a1.jpg', 'b1.jpg', 'a2.jpg', 'c1.jpg']);
});

test('v1.7 person clustering enforces same-photo must-not-link, identifies protagonists, and applies manual overrides', () => {
    const unit = (arr) => {
        const norm = Math.hypot(...arr);
        return arr.map((v) => v / norm);
    };
    const vecA1 = unit([1, 0.1, 0, 0, 0.2, 0, 0, 0]);
    const vecA2 = unit([0.99, 0.11, 0.01, 0, 0.19, 0, 0, 0]);
    const vecATwin = unit([0.88, 0.35, 0.15, 0, 0.25, 0, 0, 0]); // sim > 0.85 to vecA1, in same photo as vecA1
    const vecB1 = unit([0, 0, 1, 0.1, 0, 0.2, 0, 0]);

    const files = ['p1.jpg', 'p2.jpg', 'p3.jpg', 'p4.jpg'];
    const resultsByFile = new Map([
        ['p1.jpg', {
            fileName: 'p1.jpg',
            verdict: 'keep',
            faces: [
                { index: 1, face_confidence: 0.95, area_ratio: 0.08, eye_state: 'open', laplacian: 300, descriptor: vecA1 },
                // High-similarity face in SAME photo must NOT merge into the same cluster
                { index: 2, face_confidence: 0.94, area_ratio: 0.07, eye_state: 'open', laplacian: 280, descriptor: vecATwin },
            ],
        }],
        ['p2.jpg', {
            fileName: 'p2.jpg',
            verdict: 'keep',
            faces: [{ index: 1, face_confidence: 0.92, area_ratio: 0.07, eye_state: 'open', laplacian: 260, descriptor: vecA2 }],
        }],
        ['p3.jpg', {
            fileName: 'p3.jpg',
            verdict: 'keep',
            faces: [{ index: 1, face_confidence: 0.91, area_ratio: 0.07, eye_state: 'open', laplacian: 250, descriptor: vecA1 }],
        }],
        ['p4.jpg', {
            fileName: 'p4.jpg',
            verdict: 'review',
            faces: [{ index: 1, face_confidence: 0.90, area_ratio: 0.06, eye_state: 'open', laplacian: 220, descriptor: vecB1 }],
        }],
    ]);

    const idx = clusterProjectFaces(files, resultsByFile, {}, {});
    assert.equal(idx.hasDescriptors, true);
    assert.equal(idx.clusters.length, 3);
    // p1#1 and p1#2 are guaranteed to belong to separate clusters
    assert.equal(idx.byPhoto.get('p1.jpg').length, 2);
    assert.equal(idx.clusters[0].photoCount, 3);
    assert.equal(idx.clusters[0].isProtagonist, true);

    // Verify manual rename, protagonist pin, and cluster merge
    const [top, second] = idx.clusters;
    const overridden = clusterProjectFaces(files, resultsByFile, {}, normalizePersonOverrides({
        names: { [top.id]: '新娘' },
        pinned: { [second.id]: true },
        mergedInto: { [idx.clusters[2].id]: second.id },
    }));
    assert.equal(overridden.clusters.length, 2);
    assert.equal(overridden.byId.get(top.id).name, '新娘');
    assert.equal(overridden.byId.get(second.id).isProtagonist, true);
});

test('v1.7 scene segmentation splits on time gaps and visual shifts and suggests deliverables safely', () => {
    const t0 = new Date(2026, 4, 18, 10, 0, 0).getTime();
    const outdoor = [1, 0, 0, 0, 0, 0, 0, 0];
    const indoor = [0, 0, 0, 0, 1, 0, 0, 0];
    const files = ['s1.jpg', 's2.jpg', 's3.jpg', 's4.jpg', 's5.jpg'];
    const resultsByFile = new Map([
        ['s1.jpg', { fileName: 's1.jpg', verdict: 'keep', score: 90, capturedAtMs: t0, sceneSignature: outdoor, faces: [{ index: 1 }, { index: 2 }, { index: 3 }, { index: 4 }, { index: 5 }] }],
        ['s2.jpg', { fileName: 's2.jpg', verdict: 'keep', score: 88, capturedAtMs: t0 + 30_000, sceneSignature: outdoor, faces: [{ index: 1 }, { index: 2 }, { index: 3 }, { index: 4 }] }],
        // Visual shift after 2 minutes (below 8-minute time gap) splits into Scene 2
        ['s3.jpg', { fileName: 's3.jpg', verdict: 'keep', score: 85, capturedAtMs: t0 + 150_000, sceneSignature: indoor, faces: [{ index: 1 }] }],
        // Large 15-minute gap splits into Scene 3
        ['s4.jpg', { fileName: 's4.jpg', verdict: 'keep', score: 80, capturedAtMs: t0 + 1_100_000, sceneSignature: indoor, faces: [] }],
        ['s5.jpg', { fileName: 's5.jpg', verdict: 'review', score: 70, capturedAtMs: t0 + 1_110_000, sceneSignature: indoor, faces: [] }],
    ]);

    const segs = buildSceneSegments(files, resultsByFile, { overrides: {} });
    assert.equal(segs.segments.length, 3);
    assert.equal(segs.segments[0].inferredKind, 'large_group');
    assert.equal(segs.segments[2].inferredKind, 'ambient');

    // Merge Scene 3 into Scene 2 via override
    const merged = buildSceneSegments(files, resultsByFile, {
        sceneOverrides: normalizeSceneOverrides({
            names: { [segs.segments[0].id]: '草坪大合影' },
            mergedWithPrev: [segs.segments[2].id],
        }),
    });
    assert.equal(merged.segments.length, 2);
    assert.equal(merged.segments[0].title, '草坪大合影');

    // Suggest deliverables pre-fills unlinked existing item first
    const unlinkedGroupDeliv = createDeliverableItem({ title: '双方父母合影', minCount: 2, requirePrimary: true });
    const suggestions = suggestDeliverablesFromTimeline({
        segments: segs.segments,
        existingDeliverables: [unlinkedGroupDeliv],
    });
    assert.equal(suggestions[0].action, 'link_existing');
    assert.equal(suggestions[0].targetDeliverableId, unlinkedGroupDeliv.id);
    assert.deepEqual(suggestions[0].photoFiles, ['s1.jpg', 's2.jpg']);
});

test('v1.7 protected target-count adjustment enforces manual locks, primary picks, and deliverable floors and persists v1.7 project state', t => {
    const files = ['f1.jpg', 'f2.jpg', 'f3.jpg', 'f4.jpg', 'f5.jpg', 'f6.jpg'];
    const resultsByFile = new Map([
        ['f1.jpg', { fileName: 'f1.jpg', verdict: 'keep', score: 95 }],
        ['f2.jpg', { fileName: 'f2.jpg', verdict: 'keep', score: 90 }],
        ['f3.jpg', { fileName: 'f3.jpg', verdict: 'keep', score: 85 }],
        ['f4.jpg', { fileName: 'f4.jpg', verdict: 'keep', score: 78 }],
        ['f5.jpg', { fileName: 'f5.jpg', verdict: 'review', score: 72 }],
        ['f6.jpg', { fileName: 'f6.jpg', verdict: 'reject', score: 40 }],
    ]);
    const overrides = {
        'f1.jpg': { verdict: 'keep', source: 'manual', locked: true }, // manually locked keep
        'f6.jpg': { verdict: 'reject', source: 'manual', locked: true }, // manually locked reject
    };
    const photoMeta = {
        'f2.jpg': { pickRole: 'primary' }, // primary pick
    };
    const deliverables = [
        linkPhotosToDeliverable(
            createDeliverableItem({ title: '仪式合影', minCount: 1 }),
            ['f3.jpg'] // f3 is sole keeper for this deliverable -> protected floor!
        ),
    ];

    // Trying to reduce 4 keepers down to 1 must clamp at 3 (protecting f1 manual, f2 primary, f3 deliverable) and demote only f4
    const shrinkPlan = planProtectedTargetAdjustment({
        scopeFiles: files,
        targetKeepCount: 1,
        resultsByFile,
        overrides,
        photoMeta,
        deliverables,
        demoteTo: 'review',
    });
    assert.equal(shrinkPlan.protectedFloorCount, 3);
    assert.equal(shrinkPlan.clampedByProtection, true);
    assert.equal(shrinkPlan.effectiveTargetCount, 3);
    assert.deepEqual(shrinkPlan.demoteFiles, ['f4.jpg']);
    assert.equal(shrinkPlan.nextOverrides['f4.jpg'].source, 'smart_adjust');
    assert.equal(shrinkPlan.nextOverrides['f4.jpg'].locked, false);

    // Trying to expand to all 6 must promote f5 (review) but NEVER override manually locked reject f6
    const growPlan = planProtectedTargetAdjustment({
        scopeFiles: files,
        targetKeepCount: 6,
        resultsByFile,
        overrides,
        photoMeta,
        deliverables,
    });
    assert.deepEqual(growPlan.promoteFiles, ['f5.jpg']);
    assert.equal(growPlan.effectiveTargetCount, 5);
    assert.equal(growPlan.clampedByProtection, true);

    // Persistence of cameraOffsets, personOverrides, sceneOverrides in project-state.js
    const dir = fixture(t);
    const store = createProjectStateStore({ app: { getPath: () => dir } });
    const projectPath = path.join(dir, 'multi-cam');
    fs.mkdirSync(projectPath);
    store.saveProjectState(projectPath, {
        projectMeta: { name: '双机位婚礼', photoCount: 6 },
        cameraOffsets: { 'SONY ILCE-7M4': 120 },
        personOverrides: { names: { 'person:f1.jpg#1': '新娘' }, pinned: {}, mergedInto: {}, excludedFaces: [] },
        sceneOverrides: { names: { 'scene:f1.jpg': '仪式' }, mergedWithPrev: [] },
    });
    const summaryItem = store.listProjects()[0];
    assert.equal(summaryItem.cameraOffsets, undefined);
    assert.equal(summaryItem.personOverrides, undefined);
    assert.equal(summaryItem.sceneOverrides, undefined);
    const reloaded = store.getProjectState(projectPath);
    assert.deepEqual(reloaded.cameraOffsets, { 'SONY ILCE-7M4': 120 });
    assert.equal(reloaded.personOverrides.names['person:f1.jpg#1'], '新娘');
    assert.equal(reloaded.sceneOverrides.names['scene:f1.jpg'], '仪式');
    // Older save omitting v1.7 fields preserves them
    store.saveProjectState(projectPath, { projectMeta: { name: '双机位婚礼', photoCount: 6 } });
    assert.deepEqual(store.getProjectState(projectPath).cameraOffsets, { 'SONY ILCE-7M4': 120 });
});

test('beta readiness: split project storage migrates legacy single-file state seamlessly and cleans deleted files', t => {
    const dir = fixture(t);
    const app = { getPath: () => dir };
    const legacyPath = path.join(dir, 'project-state.json');
    const projA = path.join(dir, 'proj-a');
    const projB = path.join(dir, 'proj-b');
    fs.mkdirSync(projA);
    fs.mkdirSync(projB);

    // Write a legacy monolithic v1 project-state.json with inline heavy scanResults
    fs.writeFileSync(legacyPath, JSON.stringify({
        recentProjectPath: projA,
        projects: {
            [projA]: {
                projectPath: projA,
                projectMeta: { name: '旧婚礼', photoCount: 2 },
                photoFiles: ['a.jpg', 'b.jpg'],
                scanResults: [{ fileName: 'a.jpg', verdict: 'keep', score: 90 }],
                overrides: { 'a.jpg': 'keep' },
            },
        },
    }));

    const store = createProjectStateStore({ app });
    // Legacy state is immediately readable before any write
    assert.equal(store.getProjectState(projA).scanResults.length, 1);
    assert.equal(store.getAppState().storageInfo.storageMode, 'split-v2');

    // Saving a second project triggers split migration: index shrinks to summaries only
    store.saveProjectState(projB, {
        projectMeta: { name: '新活动', photoCount: 1 },
        photoFiles: ['c.jpg'],
        scanResults: [{ fileName: 'c.jpg', verdict: 'keep', score: 88 }],
    });
    const rawIndex = JSON.parse(fs.readFileSync(legacyPath, 'utf8'));
    assert.equal(rawIndex.schemaVersion, 2);
    assert.equal('scanResults' in rawIndex.projects[projA], false);
    assert.equal('scanResults' in rawIndex.projects[projB], false);
    // Both full project payloads remain intact in split files
    assert.equal(store.getProjectState(projA).overrides['a.jpg'], 'keep');
    assert.equal(store.getProjectState(projB).scanResults[0].fileName, 'c.jpg');
    assert.equal(fs.readdirSync(path.join(dir, 'project-data')).length, 2);

    // Deleting a project removes its split data file
    store.deleteProjectState(projA);
    assert.equal(store.getProjectState(projA), null);
    assert.equal(fs.readdirSync(path.join(dir, 'project-data')).length, 1);
});

test('beta readiness: persistent disk thumbnail cache survives restarts and clears cleanly', async t => {
    const dir = fixture(t);
    const cacheDir = path.join(dir, 'thumb-cache');
    let generated = 0;
    const fakeNative = {
        async createThumbnailFromPath() {
            generated += 1;
            return { isEmpty: () => false, toJPEG: () => Buffer.from(`thumb-${generated}-payload`) };
        },
    };

    const first = createThumbnailService(fakeNative, { diskCacheDir: cacheDir, diskBudget: 1024 * 1024 });
    const bytes1 = await first.get('/photos/a.jpg', { size: 100, mtimeMs: 1000 });
    assert.equal(generated, 1);
    await wait(30); // allow async write-through to finish
    assert.equal(first.getDiskStats().files, 1);

    // Fresh service instance hits disk cache without calling nativeImage again
    const second = createThumbnailService(fakeNative, { diskCacheDir: cacheDir, diskBudget: 1024 * 1024 });
    const bytes2 = await second.get('/photos/a.jpg', { size: 100, mtimeMs: 1000 });
    assert.equal(generated, 1);
    assert.deepEqual(bytes2, bytes1);

    const cleared = second.clearDiskCache();
    assert.equal(cleared.deletedFiles, 1);
    assert.equal(second.getDiskStats().files, 0);
});

test('beta readiness: diagnostics report sanitizes user home paths, photo filenames, and tokens', t => {
    const dir = fixture(t);
    assert.equal(
        sanitizeText('Failed /Users/alice/Photos/Bride_001.CR3 with Bearer secret123', '/Users/alice'),
        'Failed ~/Photos/<photo> with Bearer <redacted>'
    );

    const diag = createDiagnosticsService({
        app: { getVersion: () => '1.7.0', isPackaged: true },
        runtimeService: {
            getStatus: () => ({
                analyzer: { available: true, mode: 'packaged', reason: null },
                exiftool: { available: true, ready: true, error: null },
                raw: { preview: true, metadata: true, sidecarXmp: true, mode: 'full' },
            }),
        },
        updateService: { getStatus: () => ({ engine: 'sparkle', status: 'idle', currentVersion: '1.7.0' }) },
        projectStateStore: { getStorageInfo: () => ({ storageMode: 'split-v2', projectCount: 3 }) },
        thumbnailService: { getDiskStats: () => ({ enabled: true, files: 12, bytes: 1024 * 1024, budget: 500 * 1024 * 1024 }) },
    });
    diag.recordLog('warn', ['Exiftool error on /Users/dylan/Wedding/IMG_8899.ARW']);
    const outPath = path.join(dir, 'diag.json');
    const res = diag.writeReport(outPath);
    assert.equal(res.success, true);
    const saved = JSON.parse(fs.readFileSync(outPath, 'utf8'));
    assert.equal(saved.app.version, '1.7.0');
    assert.equal(saved.storage.storageMode, 'split-v2');
    assert.match(saved.recentLogs[0].message, /<redacted>.*<photo>/);
    assert.doesNotMatch(JSON.stringify(saved), /IMG_8899\.ARW/);
});

test('beta readiness: SFace 128-dim clustering uses calibrated threshold and isolates incompatible dimensions', () => {
    const sfaceVec = (seed) => {
        const arr = Array.from({ length: 128 }, (_, i) => Math.sin((i + 1) * seed));
        const norm = Math.hypot(...arr);
        return arr.map((v) => v / norm);
    };
    const v1 = sfaceVec(1.0);
    // Construct v2 with cosine similarity ~0.55 to v1 (above SFace 0.40 threshold, below lab48 0.80)
    const orth = sfaceVec(3.7);
    const mixed = v1.map((x, i) => x * 0.55 + orth[i] * 0.835);
    const mNorm = Math.hypot(...mixed);
    const v2 = mixed.map((x) => x / mNorm);
    const vOther = sfaceVec(9.3);

    const results = new Map([
        ['a.jpg', { fileName: 'a.jpg', verdict: 'keep', faces: [{ index: 1, face_confidence: 0.9, area_ratio: 0.05, descriptor: v1, descriptor_model: 'sface' }] }],
        ['b.jpg', { fileName: 'b.jpg', verdict: 'keep', faces: [{ index: 1, face_confidence: 0.9, area_ratio: 0.05, descriptor: v2, descriptor_model: 'sface' }] }],
        ['c.jpg', { fileName: 'c.jpg', verdict: 'keep', faces: [{ index: 1, face_confidence: 0.9, area_ratio: 0.05, descriptor: vOther, descriptor_model: 'sface' }] }],
    ]);
    const clustered = clusterProjectFaces(['a.jpg', 'b.jpg', 'c.jpg'], results);
    assert.equal(clustered.clusters.length, 2);
    assert.equal(clustered.clusters[0].photoCount, 2);
});
