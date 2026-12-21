const { ipcMain } = require('electron');

function registerProjectIpc({ projectStateStore }) {
    ipcMain.handle('state:getApp', async () => projectStateStore.getAppState());
    ipcMain.handle('state:listProjects', async () => projectStateStore.listProjects());
    ipcMain.handle('state:getProject', async (event, projectPath) => projectStateStore.getProjectState(projectPath));
    ipcMain.handle('state:saveProject', async (event, projectPath, projectState) => {
        projectStateStore.saveProjectState(projectPath, projectState || {});
        return { success: true };
    });
    ipcMain.handle('state:relinkProject', (event, from, to, projectMeta, files) =>
        projectStateStore.relinkProject(from, to, projectMeta, files));
    ipcMain.handle('state:deleteProject', async (event, projectPath) => projectStateStore.deleteProjectState(projectPath));
    ipcMain.handle('state:getStorageInfo', async () => projectStateStore.getStorageInfo());
}

module.exports = {
    registerProjectIpc,
};
