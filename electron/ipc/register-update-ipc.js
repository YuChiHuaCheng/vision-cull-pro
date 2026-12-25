const { ipcMain } = require('electron');

function registerUpdateIpc({ updateService }) {
    ipcMain.handle('updater:getStatus', async () => updateService.getStatus());
    ipcMain.handle('updater:check', async (event, options) => updateService.checkForUpdates(options || {}));
    ipcMain.handle('updater:download', async () => updateService.downloadUpdate());
    ipcMain.handle('updater:cancelDownload', async () => updateService.cancelDownload());
    ipcMain.handle('updater:openInstaller', async () => updateService.openDownloadedInstaller());
    ipcMain.handle('updater:revealInstaller', async () => updateService.revealDownloadedInstaller());
    ipcMain.handle('updater:openReleasePage', async () => updateService.openReleasePage());
}

module.exports = {
    registerUpdateIpc,
};
