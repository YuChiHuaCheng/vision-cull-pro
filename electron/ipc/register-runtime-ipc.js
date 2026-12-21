const { BrowserWindow, dialog, ipcMain } = require('electron');
const fs = require('fs');
const path = require('path');

function registerRuntimeIpc({ runtimeService, onAuthorizeDirectory }) {
    ipcMain.handle('runtime:status', async () => runtimeService.getStatus());
    ipcMain.handle('runtime:cleanupCache', async () => runtimeService.cleanupCache());
    ipcMain.handle('runtime:openPath', async (event, target) => runtimeService.openPath(target));
    ipcMain.handle('runtime:openFilePath', async (event, pathToOpen) => runtimeService.openFilePath(pathToOpen));

    ipcMain.handle('dialog:resolveDroppedPath', async (event, rawPath) => {
        if (typeof rawPath !== 'string' || !path.isAbsolute(rawPath)) {
            return { success: false, reason: '无效路径' };
        }
        try {
            const stat = fs.statSync(rawPath);
            const dirPath = stat.isDirectory() ? rawPath : path.dirname(rawPath);
            onAuthorizeDirectory?.(dirPath);
            return { success: true, path: dirPath };
        } catch {
            return { success: false, reason: '路径不存在或无法读取' };
        }
    });

    ipcMain.handle('dialog:openDirectory', async (event) => {
        const window = BrowserWindow.fromWebContents(event.sender);
        const { canceled, filePaths } = await dialog.showOpenDialog(window, {
            properties: ['openDirectory', 'dontAddToRecent'],
            title: '选择照片文件夹',
            buttonLabel: '选择此文件夹',
        });

        if (canceled || !filePaths?.[0]) {
            return { success: false, reason: '用户取消了选择' };
        }

        onAuthorizeDirectory?.(filePaths[0]);
        return { success: true, path: filePaths[0] };
    });

    ipcMain.handle('dialog:selectExportDirectory', async (event) => {
        const window = BrowserWindow.fromWebContents(event.sender);
        const { canceled, filePaths } = await dialog.showOpenDialog(window, {
            properties: ['openDirectory', 'createDirectory', 'dontAddToRecent'],
            title: '选择导出目录',
            buttonLabel: '导出到此目录',
        });

        if (canceled) {
            return { success: false, reason: '用户取消了选择' };
        }

        return { success: true, path: filePaths[0] };
    });
}

module.exports = {
    registerRuntimeIpc,
};
