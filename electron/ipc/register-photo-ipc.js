const { ipcMain } = require('electron');

function registerPhotoIpc({ photoMetadataService, scanService }) {
    ipcMain.handle('photo:getMetadata', async (event, filePath) => photoMetadataService.getMetadata(filePath));
    ipcMain.handle('photo:batchCameraMeta', async (event, projectPath, fileNames) =>
        photoMetadataService.getBatchCameraMetadata(projectPath, fileNames));
    ipcMain.handle('scan:files', async (event, targetPath, formatFilter) => scanService.scanFiles(targetPath, formatFilter));
}

module.exports = {
    registerPhotoIpc,
};
