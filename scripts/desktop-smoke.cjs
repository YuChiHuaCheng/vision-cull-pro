// Run with Electron after building. Only copies in this temporary profile are modified.
const { app, dialog } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: wait } = require('node:timers/promises');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cull-test-'));
const source = path.join(root, '活动 #1 纪实');
const examples = path.resolve(__dirname, '../../test-photo-set');
fs.mkdirSync(source);
for (const folder of ['portraits', 'event_burst']) {
    for (const file of fs.readdirSync(path.join(examples, folder))) {
        if (/\.(jpg|png)$/i.test(file)) fs.copyFileSync(path.join(examples, folder, file), path.join(source, file));
    }
}
const total = fs.readdirSync(source).length;
assert.ok(total >= 3);
process.env.TMPDIR = process.env.TEMP = process.env.TMP = root;
process.env.NODE_ENV = 'production';
app.setPath('userData', root);
app.setPath('temp', root);
app.setPath('sessionData', root);
dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [source] });
app.once('browser-window-created', (_, window) => {
    window.hide();
    app.dock?.hide();
    window.webContents.once('did-finish-load', () => run(window).then(() => {
        console.log('Desktop smoke passed');
        app.quit();
    }).catch(error => {
        console.error(error);
        app.exit(1);
    }));
});
app.once('quit', () => fs.rmSync(root, { recursive: true, force: true }));
if (process.env.CULL_RESOURCES) {
    const resources = path.resolve(process.env.CULL_RESOURCES);
    Object.defineProperty(process, 'resourcesPath', { value: resources });
    Object.defineProperty(app, 'isPackaged', { value: true });
    require(path.join(resources, 'app.asar', 'electron', 'main.js'));
} else {
    require('../electron/main');
}

async function run(window) {
    const web = window.webContents;
    web.setBackgroundThrottling(false);
    const js = code => web.executeJavaScript(code);
    const body = () => js('document.body.innerText');
    const shot = async name => {
        if (!process.env.CULL_SHOTS) return;
        await wait(400);
        const image = (await web.capturePage()).resize({ width: window.getContentSize()[0] });
        fs.writeFileSync(path.join(process.env.CULL_SHOTS, name + '.png'), image.toPNG());
    };
    const until = async (fn, label, timeout = 5000) => {
        const start = Date.now();
        while (!await fn()) {
            if (Date.now() - start > timeout) throw Error(label + '\n' + await body());
            await wait(80);
        }
    };
    const click = async text => {
        await js(`[...document.querySelectorAll('button')].find(b => b.innerText.startsWith(${JSON.stringify(text)})).click()`);
        await wait(100);
    };
    const key = async (key, metaKey = false) => {
        await js(`document.body.dispatchEvent(new KeyboardEvent('keydown', {key:${JSON.stringify(key)},metaKey:${metaKey},bubbles:true,cancelable:true}))`);
        await wait(80);
    };
    const readState = () => JSON.parse(fs.readFileSync(path.join(root, 'project-state.json'))).projects[source];
    await until(async () => (await body()).includes('本地引擎就绪'), 'runtime');
    await shot('00-empty');
    await click('新建空白项目');
    await js(`(() => {
        const input = document.querySelector('input[aria-label="项目名称"]');
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '活动 #1 纪实');
        input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await click('创建项目');
    await wait(400);
    await click('导入目录');
    await until(async () => (await body()).includes('重新质检'), 'scan', 60000);
    await wait(600);
    const scan = readState().scanResults;
    assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(path.join(root, 'project-state.json'))).projects), [source]);
    assert.equal(scan.length, total);
    for (const frame of scan) {
        for (const face of frame.faces || []) {
            if (face.eye_results?.some(eye => eye.state === 'open')) assert.notEqual(face.eye_state, 'closed');
        }
    }
    assert.ok(!scan.some(item => item.verdict === 'failed'));
    console.log('scan', total, scan.map(item => item.verdict));
    await until(() => js('document.querySelector("main img")?.naturalWidth > 0'), 'preview');
    const portrait = scan.find(item => item.fileName === 'IMG_0103_portrait_png.png');
    if (portrait) {
        assert.equal(portrait.verdict, 'review');
        assert.equal(portrait.engineResults.find(check => check.id === 'focus').verdict, 'pass');
        assert.equal(portrait.engineResults.find(check => check.id === 'blink').verdict, 'review');
    }
    for (const fileName of ['IMG_0005_wedding_underexposed.jpg', 'IMG_0004_wedding_overexposed.jpg']) {
        const item = scan.find(frame => frame.fileName === fileName);
        assert.equal(item.verdict, 'keep');
        assert.equal(item.exposure.severity, 'notice');
        assert.match(item.scoreReason, /曝光提示/);
        assert.ok(item.score >= 70 && item.score < 85);
    }
    await click('保留');
    await click('偏亮提示');
    await until(async () => (await body()).includes('IMG_0004_wedding_overexposed'), 'bright keep');
    await click('偏暗提示');
    await until(async () => (await body()).includes('IMG_0005_wedding_underexposed'), 'dark keep');
    await shot('08-exposure');
    await click('导出');
    assert.match(await body(), /含 2 张有曝光提示/);
    await key('Escape');
    await key('u');
    await wait(450);
    assert.equal(readState().overrides['IMG_0005_wedding_underexposed.jpg'].verdict, 'review');
    await key('z', true);
    await click('复核');
    await click('优先检查');
    await until(async () => (await body()).includes('IMG_0006_event_crowd') ||
        (await body()).includes('IMG_010'), 'priority queue');
    await click('全部');
    await key('g');
    await until(() => js('[...document.querySelectorAll("main img")].filter(i => i.naturalWidth).length >= 3'), 'grid');
    console.log('thumbnails', await js('[...document.querySelectorAll("main img")].map(i=>i.naturalWidth)'));
    await js("document.querySelector('.filmstrip-item button').click()");
    await wait(180);
    await shot('02-grid');
    await js(`document.querySelectorAll('.filmstrip-item button')[2].dispatchEvent(new MouseEvent('click',{bubbles:true,shiftKey:true}))`);
    await wait(90);
    assert.match(await body(), /已选中 3 张/);
    await key('x');
    await wait(450);
    assert.equal(Object.keys(readState().overrides).length, 3);
    await key('z', true);
    await key('g');
    await wait(450);
    assert.equal(Object.keys(readState().overrides).length, 0);
    await js(`document.querySelector('button[aria-label^="IMG_0101"]')?.click()`);
    await until(async () => !(await body()).includes('已撤销'), 'undo feedback');
    await shot('03-review');
    await key(' ');
    assert.equal(await js('!!document.querySelector("dialog[open]")'), true);
    await key('z');
    await key('Escape');
    assert.equal(await js('!!document.querySelector("dialog[open]")'), true);
    await key('Escape');
    assert.equal(await js('!!document.querySelector("dialog[open]")'), false);
    await key('c');
    await shot('04-compare');
    await key('ArrowLeft');
    await key('p');
    await wait(450);
    assert.equal(readState().overrides['IMG_0101_portrait_keep.jpg'].verdict, 'keep');
    await key('z', true);
    await wait(450);
    assert.equal(Object.keys(readState().overrides).length, 0);
    await key('Escape');
    await key('b');
    await key('4');
    await key('p');
    await wait(500);
    const current = readState();
    const file = Object.keys(current.overrides)[0];
    assert.equal(current.overrides[file].verdict, 'keep');
    assert.equal(current.photoMeta[file].rating, 4);
    assert.equal(current.photoMeta[file].flagged, true);
    await click('筛选');
    await js(`(() => {
        const input = document.querySelector('input[type=search]');
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'no-such-photo');
        input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await until(async () => (await body()).includes('没有符合条件的照片'), 'empty search');
    await click('重置筛选');
    await click('JPG');
    await until(async () => (await body()).includes('png'), 'format filter');
    assert.equal(await js('document.querySelectorAll(".filmstrip-item").length'), 1);
    await key('Escape');
    await click('重置筛选');
    await click('导出');
    await click('导出 ');
    await until(() => fs.existsSync(path.join(source, 'VisionCull_Selected', file)), 'copy');
    await click('写入 XMP');
    const sidecar = path.join(source, path.parse(file).name + '.xmp');
    await until(() => fs.existsSync(sidecar), 'xmp');
    assert.match(fs.readFileSync(sidecar, 'utf8'), /Rating[^0-9]+4/);
    await shot('05-export');
    const previous = fs.statSync(sidecar).mtimeMs;
    await click('写入 XMP');
    await until(async () => /跳过 \d+ 个已有文件/.test(await body()), 'skip existing sidecars');
    assert.equal(fs.statSync(sidecar).mtimeMs, previous);
    await key('Escape');
    await click('项目');
    await shot('01-library');
    await click('设置');
    await click('工作习惯');
    await shot('06-settings');
    await js(`(() => {
        const select = document.querySelector('option[value=light]').parentElement;
        select.value = 'light';
        select.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    web.reload();
    await until(async () => (await body()).includes('活动 #1'), 'reload');
    await click('选片');
    window.setContentSize(1080, 700);
    await wait(700);
    assert.equal(await js('document.documentElement.classList.contains("light")'), true);
    await click('筛选');
    await shot('07-compact');
    await key('Escape');
    assert.equal(readState().photoMeta[file].rating, 4);
    assert.equal(readState().overrides[file].verdict, 'keep');
    await click('重新质检');
    await click('停止');
    await until(async () => (await body()).includes('已中断'), 'cancel rescan');
    await wait(450);
    assert.equal(readState().scanResults.length, total);
    assert.equal(readState().overrides[file].verdict, 'keep');
    await click('项目');
    assert.match(await body(), /已完成\s+1/);
}
