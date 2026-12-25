const { BrowserWindow, dialog, ipcMain } = require('electron');
const fs = require('fs');
const path = require('path');

function registerRuntimeIpc({ app, runtimeService, diagnosticsService, shellModule, onAuthorizeDirectory }) {
    ipcMain.handle('runtime:status', async () => runtimeService.getStatus());
    ipcMain.handle('runtime:cleanupCache', async () => runtimeService.cleanupCache());
    ipcMain.handle('runtime:openPath', async (event, target) => runtimeService.openPath(target));
    ipcMain.handle('runtime:openFilePath', async (event, pathToOpen) => runtimeService.openFilePath(pathToOpen));
    ipcMain.handle('runtime:exportDiagnostics', async (event) => {
        if (!diagnosticsService) return { success: false, error: '诊断服务不可用' };
        const window = BrowserWindow.fromWebContents(event.sender);
        const version = app?.getVersion?.() || '1.5.0';
        const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
        const defaultName = `LumiCull-diagnostics-v${version}-${stamp}.json`;
        const defaultDir = app?.getPath?.('downloads') || app?.getPath?.('desktop') || '';
        const { canceled, filePath } = await dialog.showSaveDialog(window, {
            title: '导出公测脱敏诊断报告',
            defaultPath: defaultDir ? path.join(defaultDir, defaultName) : defaultName,
            filters: [{ name: 'JSON 诊断报告', extensions: ['json'] }],
            buttonLabel: '保存报告',
        });
        if (canceled || !filePath) return { success: false, canceled: true };
        try {
            const res = diagnosticsService.writeReport(filePath);
            if (res.success) shellModule?.showItemInFolder?.(filePath);
            return { success: res.success, path: res.path, error: res.error || null };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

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
