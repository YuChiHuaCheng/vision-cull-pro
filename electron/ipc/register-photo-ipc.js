const { ipcMain } = require('electron');

function registerPhotoIpc({ photoMetadataService, scanService }) {
    ipcMain.handle('photo:getMetadata', async (event, filePath) => photoMetadataService.getMetadata(filePath));
    ipcMain.handle('scan:files', async (event, targetPath, formatFilter) => scanService.scanFiles(targetPath, formatFilter));
}

module.exports = {
    registerPhotoIpc,
};
