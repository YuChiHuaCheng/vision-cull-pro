export const Bridge = {
    isElectron: () => !!window.electronAPI,

    getRuntimeStatus: async () => {
        if (window.electronAPI) return await window.electronAPI.getRuntimeStatus();
        return {
            analyzer: { available: false, mode: 'web-mock', reason: 'Browser preview mode' },
            exiftool: { available: false, ready: false, error: 'Browser preview mode' },
            raw: { preview: false, metadata: false, sidecarXmp: true, mode: 'degraded' },
            cache: { cacheDir: '/mock/tmp/visioncull-cache', tempDir: '/mock/tmp', cachePrefix: 'visioncull-' },
        };
    },

    cleanupCache: async () => {
        if (window.electronAPI) return await window.electronAPI.cleanupCache();
        return { success: true, cleaned: 0 };
    },

    openRuntimePath: async (target) => {
        if (window.electronAPI) return await window.electronAPI.openRuntimePath(target);
        return { success: true, path: `/mock/${target}` };
    },

    openFilePath: async (pathToOpen) => {
        if (window.electronAPI) return await window.electronAPI.openFilePath(pathToOpen);
        return { success: true, path: pathToOpen };
    },

    getAppState: async () => {
        if (window.electronAPI) return await window.electronAPI.getAppState();
        return { recentProjectPath: '' };
    },

    listProjects: async () => {
        if (window.electronAPI) return await window.electronAPI.listProjects();
        return [];
    },

    getStorageInfo: async () => {
        if (window.electronAPI) return await window.electronAPI.getStorageInfo();
        return {
            storePath: '/mock/Application Support/VisionCull/project-state.json',
            userDataPath: '/mock/Application Support/VisionCull',
            projectCount: 0,
            recentProjectPath: '',
        };
    },

    getProjectState: async (projectPath) => {
        if (window.electronAPI) return await window.electronAPI.getProjectState(projectPath);
        return null;
    },

    saveProjectState: async (projectPath, projectState) => {
        if (window.electronAPI) return await window.electronAPI.saveProjectState(projectPath, projectState);
        return { ...projectState, projectPath };
    },

    relinkProject: async (from, to, projectMeta, files) =>
        window.electronAPI?.relinkProject(from, to, projectMeta, files),

    deleteProjectState: async (projectPath) => {
        if (window.electronAPI) return await window.electronAPI.deleteProjectState(projectPath);
        return { success: true, projectPath };
    },

    getPhotoMetadata: async (filePath) => {
        if (window.electronAPI) return await window.electronAPI.getPhotoMetadata(filePath);
        return {
            success: true,
            metadata: {
                capturedAt: '2024/05/18 14:32:18',
                camera: 'Sony A7R IV',
                lens: 'FE 85mm F1.4 GM',
                width: 9504,
                height: 6336,
                fileSize: '36.8 MB',
            },
        };
    },

    selectFolder: async () => {
        if (window.electronAPI) return await window.electronAPI.selectFolder();
        return { success: true, path: "/mock/macOS/Photos/Event" };
    },

    resolveDroppedPath: async (rawPath) => {
        if (window.electronAPI?.resolveDroppedPath) return await window.electronAPI.resolveDroppedPath(rawPath);
        return rawPath ? { success: true, path: rawPath } : { success: false };
    },

    selectExportDirectory: async () => {
        if (window.electronAPI) return await window.electronAPI.selectExportDirectory();
        return { success: true, path: "/mock/macOS/Photos/Event_Selected" };
    },

    scanFiles: async (path, formatFilter) => {
        if (window.electronAPI) return await window.electronAPI.scanFiles(path, formatFilter);
        // Mock response for web dev mode
        return {
            success: true,
            files: Array.from({ length: 150 }, (_, i) => `photo_${i + 1}.jpg`),
            total: 150,
            rawCount: 0,
            jpgCount: 150,
        };
    },

    startProcess: (path, threshold, formatFilter, aiConfig, taskId) => {
        if (window.electronAPI) {
            window.electronAPI.startProcess(path, threshold, formatFilter, aiConfig, taskId);
        } else {
            console.warn("Mock startProcess:", path, threshold, formatFilter, aiConfig, taskId);
        }
    },

    cancelProcess: () => {
        if (window.electronAPI) {
            window.electronAPI.cancelProcess();
        }
    },

    onProcessUpdate: (callback) => {
        if (window.electronAPI) {
            window.electronAPI.onProcessUpdate(callback);
        }
    },

    removeProcessUpdateListeners: () => {
        if (window.electronAPI) {
            window.electronAPI.removeProcessUpdateListeners();
        }
    },

    copyFiles: async (sourcePath, fileNames, options = {}) => {
        if (window.electronAPI) return await window.electronAPI.copyFiles(sourcePath, fileNames, options);
        return { success: true, copied: fileNames.length, outputDir: options.outputDir || `${sourcePath}/VisionCull_Selected`, failed: [] };
    },

    checkXmpConflict: async (sourcePath, fileNames) => {
        if (window.electronAPI) return await window.electronAPI.checkXmpConflict(sourcePath, fileNames);
        return { conflict: false, conflictCount: 0 };
    },

    createXmp: async (sourcePath, results, overwrite) => {
        if (window.electronAPI) return await window.electronAPI.createXmp(sourcePath, results, overwrite);
        return { success: true, created: results.length, skipped: 0, failed: [], outputDir: sourcePath };
    },
};
