const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
    getRuntimeStatus: () => ipcRenderer.invoke('runtime:status'),
    cleanupCache: () => ipcRenderer.invoke('runtime:cleanupCache'),
    openRuntimePath: (target) => ipcRenderer.invoke('runtime:openPath', target),
    openFilePath: (pathToOpen) => ipcRenderer.invoke('runtime:openFilePath', pathToOpen),
    getAppState: () => ipcRenderer.invoke('state:getApp'),
    listProjects: () => ipcRenderer.invoke('state:listProjects'),
    getProjectState: (projectPath) => ipcRenderer.invoke('state:getProject', projectPath),
    saveProjectState: (projectPath, projectState) => ipcRenderer.invoke('state:saveProject', projectPath, projectState),
    relinkProject: (...args) => ipcRenderer.invoke('state:relinkProject', ...args),
    deleteProjectState: (projectPath) => ipcRenderer.invoke('state:deleteProject', projectPath),
    getStorageInfo: () => ipcRenderer.invoke('state:getStorageInfo'),
    getPhotoMetadata: (filePath) => ipcRenderer.invoke('photo:getMetadata', filePath),

    selectFolder: () => ipcRenderer.invoke('dialog:openDirectory'),
    resolveDroppedPath: (rawPath) => ipcRenderer.invoke('dialog:resolveDroppedPath', rawPath),
    selectExportDirectory: () => ipcRenderer.invoke('dialog:selectExportDirectory'),

    scanFiles: (path, formatFilter) => ipcRenderer.invoke('scan:files', path, formatFilter),

    startProcess: (path, blurThreshold, formatFilter, aiConfig, taskId) =>
        ipcRenderer.send('process:start', path, blurThreshold, formatFilter, aiConfig, taskId),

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

    trackAnalytics: (payload) =>
        ipcRenderer.send('analytics:track', payload),
});
