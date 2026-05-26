const { ipcMain } = require('electron');

function registerExportIpc({ exportService, analyticsService }) {
    ipcMain.handle('action:copyFiles', async (event, sourcePath, fileNames, options) => exportService.copyFiles(sourcePath, fileNames, options || {}));
    ipcMain.handle('action:checkXmpConflict', async (event, sourcePath, fileNames) => exportService.checkXmpConflict(sourcePath, fileNames));
    ipcMain.handle('action:createXmp', async (event, sourcePath, results, overwrite) => exportService.createXmp(sourcePath, results, overwrite));

    ipcMain.on('analytics:track', (event, payload) => {
        analyticsService.track(payload);
    });
}

module.exports = {
    registerExportIpc,
};
