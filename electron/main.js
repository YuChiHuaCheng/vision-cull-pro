const { app, BrowserWindow, nativeImage, net, protocol, shell } = require('electron');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { isRAW, isImage } = require('./file-types');
const { createThumbnailService } = require('./services/thumbnail-service');
const { ExiftoolDaemon } = require('./exiftool-daemon');
const { createProjectStateStore } = require('./project-state');
const { createAnalyticsService } = require('./services/analytics-service');
const { createCacheService } = require('./services/cache-service');
const { createDiagnosticsService } = require('./services/diagnostics-service');
const { createExportQueue } = require('./services/export-worker');
const { createPhotoMetadataService } = require('./services/photo-metadata-service');
const { createProcessService } = require('./services/process-service');
const { createRuntimeService } = require('./services/runtime-service');
const { createScanService } = require('./services/scan-service');
const { createUpdateService } = require('./services/update-service');
const { registerExportIpc } = require('./ipc/register-export-ipc');
const { registerPhotoIpc } = require('./ipc/register-photo-ipc');
const { registerProcessIpc } = require('./ipc/register-process-ipc');
const { registerProjectIpc } = require('./ipc/register-project-ipc');
const { registerRuntimeIpc } = require('./ipc/register-runtime-ipc');
const { registerUpdateIpc } = require('./ipc/register-update-ipc');

protocol.registerSchemesAsPrivileged([
    { scheme: 'local', privileges: { supportFetchAPI: true, secure: true } },
]);

const cacheService = createCacheService();
const exiftoolDaemon = new ExiftoolDaemon({ app, appDir: __dirname });
const authorizedDirs = new Set();
let projectDirs;
const projectStateStore = createProjectStateStore({
    app,
    onProjectsChanged: () => { projectDirs = undefined; },
});
const thumbnailService = createThumbnailService(nativeImage, {
    diskCacheDir: path.join(app.getPath('userData'), 'thumb-cache'),
    diskBudget: 500 * 1024 * 1024,
});
const runtimeService = createRuntimeService({
    app,
    exiftoolDaemon,
    appDir: __dirname,
    cacheService,
    thumbnailService,
    shellModule: shell,
});
const photoMetadataService = createPhotoMetadataService({ exiftoolDaemon });
const scanService = createScanService();
const processService = createProcessService({
    app,
    appDir: __dirname,
    exiftoolDaemon,
    cacheService,
});
const exportService = createExportQueue();
const analyticsService = createAnalyticsService({ app });
const updateService = createUpdateService({
    app,
    shellModule: shell,
    fetchImpl: (...args) => net.fetch(...args),
    onStatusChange: (status) => {
        for (const win of BrowserWindow.getAllWindows()) {
            if (!win.isDestroyed()) {
                win.webContents.send('updater:status', status);
            }
        }
    },
});
const diagnosticsService = createDiagnosticsService({
    app,
    runtimeService,
    updateService,
    projectStateStore,
    thumbnailService,
});
diagnosticsService.installConsoleTap();

function resolveAppIconPath(macDock = false) {
    const fileName = macDock ? 'mac-dock-icon.png' : 'app-icon.png';
    const candidates = [
        path.join(__dirname, '..', 'assets', fileName),
        path.join(__dirname, '..', 'build', 'icon.png'),
    ];
    return candidates.find((candidate) => fs.existsSync(candidate)) || null;
}

function createWindow() {
    const isMac = process.platform === 'darwin';
    const windowIconPath = resolveAppIconPath(false);
    const mainWindow = new BrowserWindow({
        title: 'LumiCull 择光',
        width: 1360,
        height: 860,
        minWidth: 1080,
        minHeight: 700,
        ...(windowIconPath ? { icon: windowIconPath } : {}),
        titleBarStyle: 'hiddenInset',
        ...(isMac ? {
            trafficLightPosition: { x: 15, y: 15 },
            // Solid calibrated darkroom background avoids unnecessary macOS WindowServer vibrancy blur overhead.
            backgroundColor: '#111113',
        } : {
            backgroundColor: '#0D0E11',
        }),
        webPreferences: {
            preload: path.join(__dirname, 'preload.js'),
            nodeIntegration: false,
            contextIsolation: true,
        },
    });

    const isDev = process.env.NODE_ENV === 'development';
    const devServerUrl = process.env.VITE_DEV_SERVER_URL || 'http://127.0.0.1:5173';

    if (isDev) {
        mainWindow.loadURL(devServerUrl);
        if (process.env.OPEN_DEVTOOLS === '1') {
            mainWindow.webContents.openDevTools();
        }
    } else {
        mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
    }
}

function insideDirectory(root, target) {
    if (!root || !path.isAbsolute(root)) return false;
    try {
        const realRoot = fs.realpathSync(root);
        const relative = path.relative(realRoot, target);
        return relative && !relative.startsWith('..') && !path.isAbsolute(relative);
    } catch {
        return false;
    }
}

function authorizeDirectory(dir) {
    if (typeof dir !== 'string' || !dir || !path.isAbsolute(dir)) return;
    authorizedDirs.add(path.normalize(dir));
}

function isAuthorized(target) {
    for (const dir of authorizedDirs) {
        if (insideDirectory(dir, target)) return true;
    }

    if (insideDirectory(cacheService.getCacheInfo().cacheDir, target)
        || insideDirectory(app.getPath('userData'), target)) return true;

    // Avoid parsing the full project JSON for every thumbnail. Writes invalidate this list.
    projectDirs ??= projectStateStore.listProjects()
        .map(project => project.projectPath || project.projectMeta?.path)
        .filter(dir => typeof dir === 'string' && path.isAbsolute(dir));
    return projectDirs.some(dir => insideDirectory(dir, target));
}

function registerLocalProtocol() {
    protocol.handle('local', async (request) => {
        const forbidden = () => new Response(null, { status: 403 });
        try {
            let filePath = decodeURIComponent(request.url.slice('local://'.length).split(/[?#]/, 1)[0]);
            if (process.platform === 'win32') {
                filePath = filePath.replace(/^\/(?=[a-z]:[\\/])/i, '');
                if (!/^[a-z]:[\\/]/i.test(filePath)) return forbidden();
            }
            if (!path.isAbsolute(filePath) || filePath.split(/[\\/]/).includes('..')) return forbidden();

            let target;
            try {
                target = fs.realpathSync(filePath);
            } catch (error) {
                if (error.code !== 'ENOENT') return forbidden();
                const parent = fs.realpathSync(path.dirname(filePath));
                const missing = path.join(parent, path.basename(filePath));
                return isAuthorized(missing) ? new Response(null, { status: 404 }) : forbidden();
            }
            if (!isAuthorized(target) || !isImage(target)) return forbidden();
            const stat = await fs.promises.stat(target);
            if (!stat.isFile()) return forbidden();
            if (isRAW(target)) {
                if (/[\r\n]/.test(target)) return forbidden();
                const dir = cacheService.ensureProjectCacheDir(path.dirname(target));
                target = await exiftoolDaemon.extractPreview(target, dir, fs);
                if (!target || !insideDirectory(cacheService.getCacheInfo().cacheDir, fs.realpathSync(target))) {
                    return new Response(null, { status: 404 });
                }
            }
            if (request.url.endsWith('?thumb') && process.platform === 'darwin' && stat.size > 256 * 1024) {
                const bytes = await thumbnailService.get(target, stat, request.signal);
                if (bytes) return new Response(bytes, { headers: { 'Content-Type': 'image/jpeg' } });
                if (request.signal.aborted) return new Response(null, { status: 410 });
            }
            return net.fetch(pathToFileURL(target).href);
        } catch {
            return forbidden();
        }
    });
}

function registerIpc() {
    registerRuntimeIpc({ app, runtimeService, diagnosticsService, shellModule: shell, onAuthorizeDirectory: authorizeDirectory });
    registerProjectIpc({ projectStateStore });
    registerPhotoIpc({ photoMetadataService, scanService });
    registerProcessIpc({ processService });
    registerExportIpc({ exportService, analyticsService });
    registerUpdateIpc({ updateService });
}

app.whenReady().then(() => {
    if (process.platform === 'darwin' && app.dock) {
        const dockIconPath = resolveAppIconPath(true);
        if (dockIconPath) {
            const dockImg = nativeImage.createFromPath(dockIconPath);
            if (!dockImg.isEmpty()) app.dock.setIcon(dockImg);
        }
    }
    registerLocalProtocol();
    cacheService.cleanupOrphanedCaches();
    updateService.cleanupStaleFiles();
    updateService.initialize?.();
    exiftoolDaemon.start();
    registerIpc();
    createWindow();

    app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) {
            createWindow();
        }
    });
});

let readyToQuit = false;
app.on('before-quit', (event) => {
    if (!readyToQuit) {
        event.preventDefault();
        exportService.idle().then(() => { readyToQuit = true; app.quit(); });
        return;
    }
    updateService.cancelDownload();
    processService.cancelProcess();
    exiftoolDaemon.stop();
    cacheService.cleanupSessionCache();
});

app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
        app.quit();
    }
});
