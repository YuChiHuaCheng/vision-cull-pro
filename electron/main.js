const { app, BrowserWindow, net, protocol, shell } = require('electron');
const path = require('path');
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
    { scheme: 'local', privileges: { bypassCSP: true, supportFetchAPI: true, secure: true } },
]);

const cacheService = createCacheService();
const exiftoolDaemon = new ExiftoolDaemon({ app, appDir: __dirname });
const projectStateStore = createProjectStateStore({ app });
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
        mainWindow.loadFile(path.join(__dirname, 'dist', 'index.html'));
    }
}

function registerLocalProtocol() {
    protocol.handle('local', (request) => {
        let filePath = request.url.slice('local://'.length);
        if (process.platform === 'win32' && filePath.startsWith('/')) {
            filePath = filePath.slice(1);
        }
        filePath = decodeURI(filePath);
        return net.fetch(`file://${filePath}`);
    });
}

function registerIpc() {
    registerRuntimeIpc({ runtimeService });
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
