const { app, BrowserWindow, net, protocol, shell } = require('electron');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { ExiftoolDaemon } = require('./exiftool-daemon');
const { createProjectStateStore } = require('./project-state');
const { createAnalyticsService } = require('./services/analytics-service');
const { createCacheService } = require('./services/cache-service');
const { createExportService } = require('./services/export-service');
const { createPhotoMetadataService } = require('./services/photo-metadata-service');
const { createProcessService } = require('./services/process-service');
const { createRuntimeService } = require('./services/runtime-service');
const { createScanService } = require('./services/scan-service');
const { registerExportIpc } = require('./ipc/register-export-ipc');
const { registerPhotoIpc } = require('./ipc/register-photo-ipc');
const { registerProcessIpc } = require('./ipc/register-process-ipc');
const { registerProjectIpc } = require('./ipc/register-project-ipc');
const { registerRuntimeIpc } = require('./ipc/register-runtime-ipc');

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
const runtimeService = createRuntimeService({ app, exiftoolDaemon, appDir: __dirname, cacheService, shellModule: shell });
const photoMetadataService = createPhotoMetadataService({ exiftoolDaemon });
const scanService = createScanService();
const processService = createProcessService({
    app,
    appDir: __dirname,
    exiftoolDaemon,
    cacheService,
});
const exportService = createExportService();
const analyticsService = createAnalyticsService({ app });

function createWindow() {
    const mainWindow = new BrowserWindow({
        width: 1200,
        height: 800,
        minWidth: 1000,
        minHeight: 700,
        titleBarStyle: 'hiddenInset',
        backgroundColor: '#111111',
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
        mainWindow.webContents.openDevTools();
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
    protocol.handle('local', (request) => {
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
            if (!isAuthorized(target) || !fs.statSync(target).isFile()) return forbidden();
            return net.fetch(pathToFileURL(target).href);
        } catch {
            return forbidden();
        }
    });
}

function registerIpc() {
    registerRuntimeIpc({ runtimeService, onAuthorizeDirectory: authorizeDirectory });
    registerProjectIpc({ projectStateStore });
    registerPhotoIpc({ photoMetadataService, scanService });
    registerProcessIpc({ processService });
    registerExportIpc({ exportService, analyticsService });
}

app.whenReady().then(() => {
    registerLocalProtocol();
    cacheService.cleanupOrphanedCaches();
    exiftoolDaemon.start();
    registerIpc();
    createWindow();

    app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) {
            createWindow();
        }
    });
});

app.on('before-quit', () => {
    processService.cancelProcess();
    exiftoolDaemon.stop();
    cacheService.cleanupSessionCache();
});

app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
        app.quit();
    }
});
