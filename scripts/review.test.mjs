import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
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
const { orderPhotos, indexDecisions, countDecisions, stackPhotos, reviewBucket, keepBucket } = await load('photo-results');
const { buildKeepBestBatchOverrides, buildBurstGroups } = await load('burst-groups');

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
