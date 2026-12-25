// Renderer benchmark. Simulated IPC and repeated local JPEGs isolate keyboard handling from disk speed.
const { app, BrowserWindow, ipcMain, protocol, net } = require('electron');
const { pathToFileURL } = require('node:url');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: wait } = require('node:timers/promises');

const root = path.resolve(__dirname, '..');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cull-bench-'));
app.setPath('userData', profile);
app.setPath('sessionData', profile);
app.once('quit', () => fs.rmSync(profile, { recursive: true, force: true }));
const folder = path.resolve(root, '../test-photo-set/event_burst');
const samples = fs.readdirSync(folder).filter(f => f.endsWith('.jpg'));
assert.ok(samples.length, 'JPEG samples required');
const files = Array.from({ length: 10000 }, (_, i) => 'IMG_' + String(i + 1).padStart(5, '0') + '.jpg');
const project = {
    projectPath: folder, photoFiles: files, processedPhotos: files,
    projectMeta: {
        name: '夏日婚礼 · 纪实', id: 'test', photoCount: files.length, status: 'completed',
        coverPreview: 'local://' + folder + '/' + files[0], processedCount: files.length,
        result: { selectedCount: 6000, rejectedCount: 2000, reviewCount: 2000 },
    },
    scanResults: files.map((fileName, i) => ({
        fileName, score: 91 - i % 32, reason: '画面清晰，曝光正常',
        verdict: ['keep', 'review', 'keep', 'reject', 'keep'][i % 5],
        dhash: i < 3 ? '0000000000000000' : null, capturedAtMs: i * 500,
    })),
};
let metadataRequests = 0, projectLoads = 0;
const handlers = {
    'state:getApp': () => ({ recentProjectPath: folder, projects: [project] }),
    'state:listProjects': () => [project],
    'state:getProject': () => { projectLoads++; return project; },
    'state:saveProject': () => ({ success: true }),
    'scan:files': () => ({ files, total: files.length }),
    'state:getStorageInfo': () => ({ projectCount: 1 }),
    'runtime:status': () => ({ analyzer: { available: true }, exiftool: { available: true, ready: true } }),
    'photo:getMetadata': () => {
        metadataRequests++;
        return { success: true, metadata: { camera: 'Sony A7R IV', lens: 'FE 85mm F1.4 GM',
            width: 2048, height: 1365, fileSize: '547 KB', capturedAt: '2026-05-18 12:45:02' } };
    },
};
for (const [channel, handler] of Object.entries(handlers)) ipcMain.handle(channel, handler);
protocol.registerSchemesAsPrivileged([{ scheme: 'local', privileges: { supportFetchAPI: true, secure: true } }]);

async function measure(key) {
    const times = [];
    for (let i = 0; i < 45; i++) {
        await new Promise(resolve => requestAnimationFrame(resolve));
        const start = performance.now();
        document.body.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
        await new Promise(resolve => setTimeout(resolve, 0));
        void document.body.offsetHeight;
        times.push(performance.now() - start);
    }
    times.sort((a, b) => a - b);
    return { median: times[22], p95: times[42], max: times[44] };
}

app.whenReady().then(async () => {
    app.dock?.hide();
    protocol.handle('local', req => {
        const index = Number(req.url.match(/IMG_(\d+)/)?.[1] || 1) - 1;
        return net.fetch(pathToFileURL(path.join(folder, samples[index % samples.length])).href);
    });
    const window = new BrowserWindow({
        width: 1360, height: 860, show: false, frame: false,
        webPreferences: { preload: path.join(root, 'electron/preload.js'), backgroundThrottling: false },
    });
    const js = code => window.webContents.executeJavaScript(code);
    const dist = process.env.CULL_DIST || path.join(root, 'dist');
    await window.loadFile(path.resolve(dist, 'index.html'));
    await wait(1600);
    const loadsInLibrary = projectLoads;
    await js('document.querySelector("nav button[title=照片筛选]").click()');
    await wait(800);
    const nav = await js(`(${measure})('ArrowRight')`);
    const pick = await js(`(${measure})('p')`);
    await wait(600);
    const text = await js('document.body.innerText');
    // IMG_00001..00003 form a burst: first ArrowRight in AutoBurstArena picks IMG_00002 and advances to IMG_00004.
    assert.match(text, /IMG_00093\.jpg/);
    assert.match(text, /6,?017/);
    assert.equal(projectLoads, 1);
    assert.ok(nav.median < 50, `nav median ${nav.median}ms must be < 50ms`);
    assert.ok(pick.median < 50, `pick median ${pick.median}ms must be < 50ms`);
    console.log(JSON.stringify({ dist, nav, pick, metadataRequests, loadsInLibrary }));
    app.quit();
}).catch(error => { console.error(error); app.exit(1); });
