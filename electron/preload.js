const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
    getRuntimeStatus: () => ipcRenderer.invoke('runtime:status'),
    cleanupCache: () => ipcRenderer.invoke('runtime:cleanupCache'),
    exportDiagnostics: () => ipcRenderer.invoke('runtime:exportDiagnostics'),
    openRuntimePath: (target) => ipcRenderer.invoke('runtime:openPath', target),
    openFilePath: (pathToOpen) => ipcRenderer.invoke('runtime:openFilePath', pathToOpen),
    getAppState: () => ipcRenderer.invoke('state:getApp'),
    listProjects: () => ipcRenderer.invoke('state:listProjects'),
    getProjectState: (projectPath) => ipcRenderer.invoke('state:getProject', projectPath),
    saveProjectState: (projectPath, projectState) => ipcRenderer.invoke('state:saveProject', projectPath, projectState),
    updateProjectMeta: (projectPath, patch) => ipcRenderer.invoke('state:updateProjectMeta', projectPath, patch),
    relinkProject: (...args) => ipcRenderer.invoke('state:relinkProject', ...args),
    deleteProjectState: (projectPath) => ipcRenderer.invoke('state:deleteProject', projectPath),
    getStorageInfo: () => ipcRenderer.invoke('state:getStorageInfo'),
    getPhotoMetadata: (filePath) => ipcRenderer.invoke('photo:getMetadata', filePath),
    getBatchCameraMetadata: (projectPath, fileNames) => ipcRenderer.invoke('photo:batchCameraMeta', projectPath, fileNames),

    selectFolder: () => ipcRenderer.invoke('dialog:openDirectory'),
    resolveDroppedPath: (rawPath) => ipcRenderer.invoke('dialog:resolveDroppedPath', rawPath),
    selectExportDirectory: () => ipcRenderer.invoke('dialog:selectExportDirectory'),

    scanFiles: (path, formatFilter) => ipcRenderer.invoke('scan:files', path, formatFilter),

    startProcess: (path, blurThreshold, formatFilter, aiConfig, taskId, options = {}) =>
        ipcRenderer.send('process:start', path, blurThreshold, formatFilter, aiConfig, taskId, options),

    cancelProcess: () => ipcRenderer.send('process:cancel'),

    onProcessUpdate: (callback) =>
        ipcRenderer.on('process:update', (event, data) => callback(data)),

    removeProcessUpdateListeners: () =>
        ipcRenderer.removeAllListeners('process:update'),

    // Export actions
    copyFiles: (sourcePath, fileNames, options) =>
        ipcRenderer.invoke('action:copyFiles', sourcePath, fileNames, options),

    checkXmpConflict: (sourcePath, fileNames) =>
        ipcRenderer.invoke('action:checkXmpConflict', sourcePath, fileNames),

    createXmp: (sourcePath, results, overwrite) =>
        ipcRenderer.invoke('action:createXmp', sourcePath, results, overwrite),

    planCopyExport: (sourcePath, items, options) =>
        ipcRenderer.invoke('action:planCopyExport', sourcePath, items, options),
    executeCopyPlan: (plan, options) =>
        ipcRenderer.invoke('action:executeCopyPlan', plan, options),
    saveExecutionManifest: (outputDir, batchResult, options) =>
        ipcRenderer.invoke('action:saveExecutionManifest', outputDir, batchResult, options),
    planXmpExport: (sourcePath, results, options) =>
        ipcRenderer.invoke('action:planXmpExport', sourcePath, results, options),
    executeXmpPlan: (sourcePath, results, options) =>
        ipcRenderer.invoke('action:executeXmpPlan', sourcePath, results, options),

    trackAnalytics: (payload) =>
        ipcRenderer.send('analytics:track', payload),

    // GitHub Releases updater
    getUpdateStatus: () => ipcRenderer.invoke('updater:getStatus'),
    checkForUpdates: (options) => ipcRenderer.invoke('updater:check', options),
    downloadUpdate: () => ipcRenderer.invoke('updater:download'),
    cancelUpdateDownload: () => ipcRenderer.invoke('updater:cancelDownload'),
    openUpdateInstaller: () => ipcRenderer.invoke('updater:openInstaller'),
    revealUpdateInstaller: () => ipcRenderer.invoke('updater:revealInstaller'),
    openUpdateReleasePage: () => ipcRenderer.invoke('updater:openReleasePage'),
    onUpdateStatus: (callback) => {
        const listener = (_event, data) => callback(data);
        ipcRenderer.on('updater:status', listener);
        return () => ipcRenderer.removeListener('updater:status', listener);
    },
});
