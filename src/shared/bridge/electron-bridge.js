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
        return { success: true, cleaned: 0, thumbDeletedFiles: 0, thumbFreedBytes: 0 };
    },

    exportDiagnostics: async () => {
        if (window.electronAPI?.exportDiagnostics) return await window.electronAPI.exportDiagnostics();
        return { success: false, error: '浏览器预览模式不支持导出诊断报告' };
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

    updateProjectMeta: async (projectPath, patch) => {
        if (window.electronAPI?.updateProjectMeta) return await window.electronAPI.updateProjectMeta(projectPath, patch);
        return { success: true, projectPath, patch };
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
                capturedAt: '2026/05/18 14:32:18',
                camera: 'Sony A7R V',
                lens: 'FE 85mm F1.4 GM II',
                aperture: 'f/1.4',
                shutterSpeed: '1/1000s',
                iso: 400,
                focalLength: '85mm',
                focalLength35mm: '85mm',
                exposureBias: '+0.3 EV',
                whiteBalance: 'Auto',
                colorSpace: 'sRGB',
                width: 9504,
                height: 6336,
                fileSize: '36.8 MB',
            },
        };
    },

    getBatchCameraMetadata: async (projectPath, fileNames = []) => {
        if (window.electronAPI?.getBatchCameraMetadata) {
            return await window.electronAPI.getBatchCameraMetadata(projectPath, fileNames);
        }
        return { success: true, items: {} };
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
        return {
            success: true,
            files: Array.from({ length: 150 }, (_, i) => `photo_${i + 1}.jpg`),
            total: 150,
            rawCount: 0,
            jpgCount: 150,
        };
    },

    startProcess: (path, threshold, formatFilter, aiConfig, taskId, options = {}) => {
        const normalizedOptions = options && typeof options === 'object' ? {
            ...options,
            ...(Array.isArray(options.onlyFiles) ? { onlyFiles: options.onlyFiles } : {}),
            ...(options.inspectAllFaces === true ? { inspectAllFaces: true } : {}),
        } : {};
        if (window.electronAPI) {
            window.electronAPI.startProcess(path, threshold, formatFilter, aiConfig, taskId, normalizedOptions);
        } else {
            console.warn("Mock startProcess:", path, threshold, formatFilter, aiConfig, taskId, normalizedOptions);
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
        return { success: true, copied: fileNames.length, pairedCopied: 0, outputDir: options.outputDir || `${sourcePath}/VisionCull_Selected`, failed: [] };
    },

    checkXmpConflict: async (sourcePath, fileNames) => {
        if (window.electronAPI) return await window.electronAPI.checkXmpConflict(sourcePath, fileNames);
        return { conflict: false, conflictCount: 0 };
    },

    createXmp: async (sourcePath, results, overwrite) => {
        if (window.electronAPI) return await window.electronAPI.createXmp(sourcePath, results, overwrite);
        return { success: true, created: results.length, skipped: 0, failed: [], outputDir: sourcePath };
    },

    planCopyExport: async (sourcePath, items = [], options = {}) => {
        if (window.electronAPI?.planCopyExport) {
            return await window.electronAPI.planCopyExport(sourcePath, items, options);
        }
        const normalized = [];
        const seen = new Set();
        for (const item of items) {
            const fileName = typeof item === 'string' ? item : item?.fileName;
            if (!fileName || seen.has(fileName)) continue;
            seen.add(fileName);
            normalized.push({
                fileName,
                role: 'primary',
                pairedWith: null,
                sourceExists: true,
                targetExists: false,
                action: 'copy',
                conflictReason: null,
                conflictDetail: null,
                included: true,
            });
        }
        const folderName = (sourcePath || '').split(/[\\/]/).filter(Boolean).pop() || 'Photos';
        const outputDir = options.outputDir || (options.strategy === 'source-nearby'
            ? `${sourcePath}_Selected`
            : `${sourcePath}/${folderName}_Selected`);
        return {
            success: true,
            planId: `mock-copy-${Date.now()}`,
            sourcePath,
            outputDir,
            includePairedFiles: Boolean(options.includePairedFiles),
            overwrite: Boolean(options.overwrite),
            entries: normalized,
            conflicts: [],
            unmatchedPrimaryFiles: [],
            summary: {
                primaryCount: normalized.length,
                pairedCount: 0,
                totalFiles: normalized.length,
                willCopyCount: normalized.length,
                willSkipExistsCount: 0,
                conflictCount: 0,
                missingSourceCount: 0,
            },
        };
    },

    executeCopyPlan: async (plan, options = {}) => {
        if (window.electronAPI?.executeCopyPlan) {
            return await window.electronAPI.executeCopyPlan(plan, options);
        }
        const retrySet = Array.isArray(options.retryFileNames) && options.retryFileNames.length
            ? new Set(options.retryFileNames)
            : null;
        const targets = (plan?.entries || []).filter((entry) =>
            entry.included && (!retrySet || retrySet.has(entry.fileName))
        );
        const items = targets.map((entry) => ({
            fileName: entry.fileName,
            role: entry.role || 'primary',
            pairedWith: entry.pairedWith || null,
            targetPath: `${plan.outputDir}/${entry.fileName}`,
            status: entry.action === 'skip_exists' && !plan.overwrite ? 'skipped_exists' : 'copied',
            reason: entry.action === 'skip_exists' && !plan.overwrite ? '目标已有同名文件' : null,
        }));
        const copied = items.filter((item) => item.status === 'copied').length;
        const pairedCopied = items.filter((item) => item.status === 'copied' && item.role === 'paired').length;
        const skippedExists = items.filter((item) => item.status === 'skipped_exists').length;
        return {
            success: true,
            batchId: `batch-${Date.now().toString(36)}`,
            executedAt: new Date().toISOString(),
            sourcePath: plan.sourcePath,
            outputDir: plan.outputDir,
            directoryUnavailable: false,
            copied,
            pairedCopied,
            skippedExists,
            failedCount: 0,
            totalTargets: items.length,
            items,
            planManifest: {
                requested: Boolean(options.writePlanManifest),
                success: Boolean(options.writePlanManifest),
                path: options.writePlanManifest ? `${plan.outputDir}/VisionCull_Manifest.csv` : null,
                error: null,
            },
        };
    },

    saveExecutionManifest: async (outputDir, batchResult, options = {}) => {
        if (window.electronAPI?.saveExecutionManifest) {
            return await window.electronAPI.saveExecutionManifest(outputDir, batchResult, options);
        }
        const batchId = batchResult?.batchId || Date.now().toString(36);
        return {
            success: true,
            path: `${outputDir}/VisionCull_Execution_${batchId}.csv`,
            error: null,
        };
    },

    planXmpExport: async (sourcePath, results = [], options = {}) => {
        if (window.electronAPI?.planXmpExport) {
            return await window.electronAPI.planXmpExport(sourcePath, results, options);
        }
        const rawExts = new Set(['cr2', 'cr3', 'nef', 'nrw', 'arw', 'raf', 'dng']);
        const byBase = new Map();
        for (const item of results) {
            const fileName = item?.fileName;
            if (!fileName) continue;
            const dot = fileName.lastIndexOf('.');
            const base = dot > 0 ? fileName.slice(0, dot) : fileName;
            const ext = dot > 0 ? fileName.slice(dot + 1).toLowerCase() : '';
            const fmt = rawExts.has(ext) ? 'raw' : (ext === 'jpg' || ext === 'jpeg' ? 'jpg' : 'other');
            const key = base.toLowerCase();
            const existing = byBase.get(key);
            if (!existing) {
                byBase.set(key, {
                    xmpFileName: `${base}.xmp`,
                    xmpPath: `${sourcePath}/${base}.xmp`,
                    sourceFileName: fileName,
                    adoptedFormat: fmt,
                    dedupedFiles: [],
                    affectsUnselectedFiles: [],
                    existsOnDisk: false,
                    canSafelyMerge: true,
                    action: 'create',
                    reason: null,
                });
            } else if (fmt === 'raw' && existing.adoptedFormat !== 'raw') {
                existing.dedupedFiles.push(existing.sourceFileName);
                existing.sourceFileName = fileName;
                existing.adoptedFormat = fmt;
            } else {
                existing.dedupedFiles.push(fileName);
            }
        }
        const entries = [...byBase.values()];
        const dedupedCount = entries.reduce((sum, e) => sum + e.dedupedFiles.length, 0);
        return {
            success: true,
            sourcePath,
            overwrite: Boolean(options.overwrite),
            entries,
            summary: {
                matchedPhotos: results.length,
                uniqueXmpCount: entries.length,
                willCreateCount: entries.length,
                willMergeCount: 0,
                willSkipExistsCount: 0,
                unsafeMergeCount: 0,
                dedupedCount,
            },
        };
    },

    executeXmpPlan: async (sourcePath, results = [], options = {}) => {
        if (window.electronAPI?.executeXmpPlan) {
            return await window.electronAPI.executeXmpPlan(sourcePath, results, options);
        }
        const plan = await Bridge.planXmpExport(sourcePath, results, options);
        const retrySet = Array.isArray(options.retryFileNames) && options.retryFileNames.length
            ? new Set(options.retryFileNames)
            : null;
        const targets = plan.entries.filter((entry) => !retrySet || retrySet.has(entry.xmpFileName) || retrySet.has(entry.sourceFileName));
        const items = targets.map((entry) => ({
            xmpFileName: entry.xmpFileName,
            sourceFileName: entry.sourceFileName,
            adoptedFormat: entry.adoptedFormat,
            status: 'created',
            reason: null,
        }));
        return {
            success: true,
            batchId: `xmp-${Date.now().toString(36)}`,
            outputDir: sourcePath,
            created: items.length,
            merged: 0,
            skippedExists: 0,
            skippedUnsafe: 0,
            deduped: plan.summary.dedupedCount,
            failedCount: 0,
            totalTargets: items.length,
            items,
        };
    },

    trackAnalytics: (payload) => {
        try {
            if (window.electronAPI?.trackAnalytics && payload) {
                window.electronAPI.trackAnalytics(payload);
            }
        } catch {
            // Telemetry is best-effort and never blocks user workflow.
        }
    },

    getUpdateStatus: async () => {
        if (window.electronAPI?.getUpdateStatus) return await window.electronAPI.getUpdateStatus();
        return {
            status: 'idle',
            repo: 'YuChiHuaCheng/vision-cull-pro',
            currentVersion: '1.5.0',
            latestVersion: null,
            releaseName: null,
            releaseNotes: '',
            publishedAt: null,
            releaseUrl: 'https://github.com/YuChiHuaCheng/vision-cull-pro/releases',
            asset: null,
            platform: 'darwin',
            arch: 'arm64',
            checkedAt: null,
            noReleaseYet: false,
            progress: null,
            downloadedPath: null,
            error: null,
        };
    },

    checkForUpdates: async (options = {}) => {
        if (window.electronAPI?.checkForUpdates) return await window.electronAPI.checkForUpdates(options);
        return {
            ...(await Bridge.getUpdateStatus()),
            status: 'up-to-date',
            latestVersion: '1.5.0',
            checkedAt: new Date().toISOString(),
        };
    },

    downloadUpdate: async () => {
        if (window.electronAPI?.downloadUpdate) return await window.electronAPI.downloadUpdate();
        return { ...(await Bridge.getUpdateStatus()), status: 'error', error: '浏览器预览模式不支持下载安装包' };
    },

    cancelUpdateDownload: async () => {
        if (window.electronAPI?.cancelUpdateDownload) return await window.electronAPI.cancelUpdateDownload();
        return await Bridge.getUpdateStatus();
    },

    openUpdateInstaller: async () => {
        if (window.electronAPI?.openUpdateInstaller) return await window.electronAPI.openUpdateInstaller();
        return { success: false, error: '浏览器预览模式不支持打开安装器' };
    },

    revealUpdateInstaller: async () => {
        if (window.electronAPI?.revealUpdateInstaller) return await window.electronAPI.revealUpdateInstaller();
        return { success: false, error: '浏览器预览模式不支持打开目录' };
    },

    openUpdateReleasePage: async () => {
        if (window.electronAPI?.openUpdateReleasePage) return await window.electronAPI.openUpdateReleasePage();
        window.open('https://github.com/YuChiHuaCheng/vision-cull-pro/releases', '_blank', 'noopener,noreferrer');
        return { success: true };
    },

    onUpdateStatus: (callback) => {
        if (window.electronAPI?.onUpdateStatus) return window.electronAPI.onUpdateStatus(callback);
        return () => {};
    },
};
