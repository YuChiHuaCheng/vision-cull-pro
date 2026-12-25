// Run with Electron after building. Only copies in this temporary profile are modified.
const { app, dialog } = require('electron');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: wait } = require('node:timers/promises');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cull-test-'));
const source = path.join(root, '活动 #1 纪实');
const nestedSource = path.join(root, '婚礼分场');
const exportTarget = path.join(root, '导出目录');
const examples = path.resolve(__dirname, '../../test-photo-set');
fs.mkdirSync(source);
for (const folder of ['portraits', 'event_burst']) {
    for (const file of fs.readdirSync(path.join(examples, folder))) {
        if (/\.(jpg|png)$/i.test(file)) fs.copyFileSync(path.join(examples, folder, file), path.join(source, file));
    }
}
// Create a nested-subfolder project to verify Library FolderShelf (single-click inspect, double-click enter culling)
fs.mkdirSync(path.join(nestedSource, '01_人像'), { recursive: true });
fs.mkdirSync(path.join(nestedSource, '02_活动', '合影'), { recursive: true });
for (const file of fs.readdirSync(path.join(examples, 'portraits'))) {
    if (/\.(jpg|png)$/i.test(file)) fs.copyFileSync(path.join(examples, 'portraits', file), path.join(nestedSource, '01_人像', file));
}
for (const file of fs.readdirSync(path.join(examples, 'event_burst')).slice(0, 3)) {
    if (/\.(jpg|png)$/i.test(file)) fs.copyFileSync(path.join(examples, 'event_burst', file), path.join(nestedSource, '02_活动', '合影', file));
}
const total = fs.readdirSync(source).length;
assert.ok(total >= 3);
process.env.TMPDIR = process.env.TEMP = process.env.TMP = root;
process.env.NODE_ENV = 'production';
app.setPath('userData', root);
app.setPath('temp', root);
app.setPath('sessionData', root);
let dialogCallCount = 0;
dialog.showOpenDialog = async () => {
    dialogCallCount += 1;
    const chosen = dialogCallCount === 1 ? source : (dialogCallCount === 2 ? exportTarget : nestedSource);
    return { canceled: false, filePaths: [chosen] };
};
app.once('browser-window-created', (_, window) => {
    window.hide();
    app.dock?.hide();
    window.webContents.on('console-message', (_, level, message) => {
        if (level >= 2) console.error('[Renderer]', message);
    });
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
        const clicked = await js(`(() => {
            const btn = [...document.querySelectorAll('button')].find(b => !b.disabled && b.innerText.trim().startsWith(${JSON.stringify(text)}));
            if (!btn) return false;
            btn.click();
            return true;
        })()`);
        if (!clicked) throw Error(`Button not found or disabled: ${text}\n` + await body());
        await wait(120);
    };
    const key = async (key, metaKey = false) => {
        await js(`document.body.dispatchEvent(new KeyboardEvent('keydown', {key:${JSON.stringify(key)},metaKey:${metaKey},bubbles:true,cancelable:true}))`);
        await wait(80);
    };
    const clickAria = async label => {
        const clicked = await js(`(() => {
            const btn = document.querySelector('button[aria-label=' + ${JSON.stringify(label)} + ']');
            if (!btn || btn.disabled) return false;
            btn.click();
            return true;
        })()`);
        if (!clicked) throw Error(`Aria button not found or disabled: ${label}\n` + await body());
        await wait(120);
    };
    const ensureSidebarOpen = async () => {
        const hasExpand = await js(`!!document.querySelector('button[aria-label="展开侧边栏"]')`);
        if (hasExpand) await clickAria('展开侧边栏');
    };
    const readState = () => {
        const hash = createHash('sha1').update(String(source)).digest('hex').slice(0, 24);
        const splitPath = path.join(root, 'project-data', `${hash}.json`);
        if (fs.existsSync(splitPath)) {
            return JSON.parse(fs.readFileSync(splitPath, 'utf8'));
        }
        const statePath = path.join(root, 'project-state.json');
        if (!fs.existsSync(statePath)) return null;
        return JSON.parse(fs.readFileSync(statePath, 'utf8')).projects?.[source] || null;
    };
    await until(async () => (await body()).includes('新建空白项目'), 'runtime');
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
    await until(async () => readState()?.scanResults?.length === total && !(await body()).includes('停止 ·'), 'scan', 60000);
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
    assert.ok(scan.every(item => item.faceCoverage && typeof item.faceCoverage.detectedTotal === 'number'), 'v1.5 faceCoverage present');
    console.log('scan', total, scan.map(item => item.verdict));
    await until(() => js('document.querySelector("main img")?.naturalWidth > 0'), 'preview');
    const portraitKeep = scan.find(item => item.fileName === 'IMG_0101_portrait_keep.jpg');
    if (portraitKeep) {
        assert.equal(portraitKeep.verdict, 'keep');
        assert.equal(portraitKeep.engineResults.find(check => check.id === 'focus').verdict, 'pass');
        assert.equal(portraitKeep.engineResults.find(check => check.id === 'blink').verdict, 'pass');
    }
    const portrait = scan.find(item => item.fileName === 'IMG_0103_portrait_png.png');
    if (portrait) {
        assert.equal(portrait.engineResults.find(check => check.id === 'focus').verdict, 'pass');
        assert.equal(portrait.engineResults.find(check => check.id === 'blink').verdict, 'pass');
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
    await until(async () => (await body()).includes('IMG_0004_wedding_overexposed') || (await body()).includes('IMG_0101_portrait_keep'), 'bright keep');
    await click('偏暗提示');
    await until(async () => (await body()).includes('IMG_0005_wedding_underexposed'), 'dark keep');
    await shot('08-exposure');
    // v1.5: under active filter, Export defaults to Current Filter (1 dark keep) rather than whole project.
    await click('导出');
    assert.match(await body(), /当前筛选/);
    assert.match(await body(), /核对 1 张保留照/);
    await key('Escape');
    await key('u');
    await wait(450);
    assert.equal(readState().overrides['IMG_0005_wedding_underexposed.jpg'].verdict, 'review');
    await key('z', true);
    await click('待定');
    await click('优先检查');
    await until(async () => (await body()).includes('IMG_0006_event_crowd') ||
        (await body()).includes('IMG_010'), 'priority queue');
    await click('全部');
    // v1.5: preview high-risk burst modal via overflow menu (⋯) if burst groups are present
    await clickAria('更多操作');
    const hasKeepBest = await js(`[...document.querySelectorAll('button')].some(b => b.innerText.trim().startsWith('全项目留最佳'))`);
    if (hasKeepBest) {
        await click('全项目留最佳');
        await until(async () => (await body()).includes('仅修改判定，原片不动'), 'burst preview modal');
        await shot('09-burst-preview');
        const hasReviewBtn = await js(`[...document.querySelectorAll('button')].some(b => b.innerText.trim().startsWith('先看 '))`);
        if (hasReviewBtn) {
            await click('先看 ');
            await until(async () => (await body()).includes('稍后看'), 'burst review queue');
            await shot('10-burst-review-queue');
            await click('退出');
            await wait(150);
        } else {
            await click('取消');
        }
    } else {
        await key('Escape');
    }
    await key('g');
    await until(() => js('[...document.querySelectorAll("main img")].filter(i => i.naturalWidth).length >= 3'), 'grid');
    console.log('thumbnails', await js('[...document.querySelectorAll("main img")].map(i=>i.naturalWidth)'));
    await js("document.querySelectorAll('.filmstrip-item')[0].querySelector('button').click()");
    await wait(180);
    await shot('02-grid');
    await js(`document.querySelectorAll('.filmstrip-item')[2].querySelector('button').dispatchEvent(new MouseEvent('click',{bubbles:true,shiftKey:true}))`);
    await wait(90);
    assert.match(await body(), /已选 3 张/);
    await key('x');
    await wait(450);
    assert.equal(Object.keys(readState().overrides).length, 3);
    await key('z', true);
    await key('g');
    await wait(450);
    assert.equal(Object.keys(readState().overrides).length, 0);
    await js(`document.querySelector('button[aria-label^="IMG_0101"]')?.click()`);
    await until(async () => !(await body()).includes('已撤销'), 'undo feedback');
    // UI Reset invariants: Single view never mounts AutoBurstArena, no duplicate burst micro-strip, ArrowRight only navigates
    assert.equal(await js('!!document.querySelector("[aria-label=\\"连拍擂台\\"]")'), false, 'single view must not auto-mount burst arena');
    assert.equal(await js('!!document.querySelector("[aria-label=\\"当前连拍组\\"]")'), false, 'no duplicate floating burst micro-strip above filmstrip');
    await shot('03-review');
    // v1.7: verify Smart Organize Drawer (Multi-camera, People, Scenes & Protected Quota) + Deliverables Drawer
    await clickAria('更多操作');
    await click('多机位与智能整理');
    await until(async () => (await body()).includes('多机位时间线') && (await body()).includes('场景与配额'), 'smart organize drawer');
    await shot('12-smart-organize');
    await click('人物与主角');
    await until(async () => (await body()).includes('位人物'), 'smart organize people tab');
    await shot('12b-smart-people');
    await click('场景与配额');
    await until(async () => (await body()).includes('按范围微调保留张数'), 'smart organize scenes tab');
    await shot('13-smart-scenes');
    await key('Escape');
    await wait(260);
    await clickAria('更多操作');
    await click('必交环节清单');
    await until(async () => (await body()).includes('必交环节清单'), 'deliverables drawer');
    const hasWeddingPreset = await js(`[...document.querySelectorAll('button')].some(b => b.innerText.includes('婚礼跟拍模板'))`);
    if (hasWeddingPreset) {
        await click('+ 婚礼跟拍模板');
        await wait(220);
    }
    await shot('14-deliverables');
    await key('Escape');
    await wait(260);
    await key('ArrowRight');
    await wait(150);
    assert.equal(Object.keys(readState().overrides).length, 0, 'ArrowRight in single view must not write verdicts');
    await key('ArrowLeft');
    await wait(150);
    await key(' ');
    assert.equal(await js('!!document.querySelector("dialog[open]")'), true);
    await key('z');
    await key('Escape');
    assert.equal(await js('!!document.querySelector("dialog[open]")'), true);
    await key('Escape');
    assert.equal(await js('!!document.querySelector("dialog[open]")'), false);
    await key('c');
    // Unified CompareView invariant: uses 留左/留右/都留, never 选左汰右
    assert.equal((await body()).includes('留左'), true, 'CompareView uses unified 留左 action');
    assert.equal((await body()).includes('选左汰右'), false, 'CompareView must not contain legacy 选左汰右');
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
    // v1.5: scoped export drawer -> manual dir pick -> dry-run review modal -> execute -> save execution manifest
    await click('导出');
    await shot('05-export');
    await click('核对 ');
    await until(async () => {
        const text = await body();
        return !text.includes('正在核对目标文件') && text.includes('预计写入');
    }, 'copy review modal', 15000);
    assert.equal(fs.existsSync(exportTarget), false, 'dry-run must not create output dir');
    await shot('05b-export-review');
    await click('复制 ');
    await until(() => fs.existsSync(path.join(exportTarget, file)), 'copy', 15000);
    await until(async () => (await body()).includes('已复制'), 'copy result', 15000);
    await click('保存执行明细');
    await until(async () => fs.readdirSync(exportTarget).some(name => /^VisionCull_Execution_.*\.csv$/.test(name)), 'execution manifest', 15000);
    await key('Escape');
    // v1.5: XMP dry-run review -> execute -> verify skip existing on second pass
    await click('导出');
    await click('写入 XMP');
    await click('核对 ');
    await until(async () => {
        const text = await body();
        return !text.includes('正在核对目标文件') && /写入\s+[1-9]\d*\s+个\s+XMP/.test(text);
    }, 'xmp review modal', 15000);
    await click('写入 ');
    const sidecar = path.join(source, path.parse(file).name + '.xmp');
    await until(() => fs.existsSync(sidecar), 'xmp', 15000);
    assert.match(fs.readFileSync(sidecar, 'utf8'), /Rating[^0-9]+4/);
    await key('Escape');
    const previous = fs.statSync(sidecar).mtimeMs;
    await click('导出');
    await click('写入 XMP');
    await click('核对 ');
    await until(async () => {
        const text = await body();
        return !text.includes('正在核对目标文件') && (text.includes('已存在') || text.includes('无需写入'));
    }, 'skip existing sidecars', 15000);
    assert.equal(fs.statSync(sidecar).mtimeMs, previous);
    await key('Escape');
    await ensureSidebarOpen();
    await click('项目');
    await shot('01-library');
    await click('设置');
    await until(async () => (await body()).includes('导出诊断报告'), 'preferences diagnostics button');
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
    await clickAria('更多操作');
    await click('重新质检');
    await click('停止');
    await until(async () => (await body()).includes('已中断'), 'cancel rescan');
    await wait(450);
    assert.equal(readState().scanResults.length, total);
    assert.equal(readState().overrides[file].verdict, 'keep');
    await ensureSidebarOpen();
    await click('项目');
    assert.match(await body(), /已完成\s+1/);

    // Verify Sidebar folder list is shown both for single-folder projects (1 个目录) and nested-subfolder projects,
    // and that Project Library does NOT show the bottom FolderShelf panel.
    window.setContentSize(1360, 860);
    await wait(300);
    await js(`(() => {
        const html = document.documentElement;
        html.classList.remove('light');
        html.classList.add('dark');
    })()`);
    assert.equal((await body()).includes('项目文件夹'), false, 'Library must not render bottom FolderShelf');
    await click('直接导入目录');
    await until(async () => (await body()).includes('婚礼分场') && (await body()).includes('01_人像'), 'nested project imported with sidebar folder tree', 15000);
    await click('01_人像');
    await wait(250);
    await shot('12-folder-culling');
}
