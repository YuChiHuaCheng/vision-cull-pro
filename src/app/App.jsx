import React, { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import Header from '../shared/layout/Header';
import Sidebar from '../shared/navigation/Sidebar';
import ProjectOverviewPage from '../features/project-overview/ProjectOverviewPage';
import PhotoCullingPage from '../features/photo-culling/PhotoCullingPage';
import PreferencesPage from '../features/preferences/PreferencesPage';
import { Bridge } from '../shared/bridge/electron-bridge';
import { buildStats, mergeScanResultsBatch, normalizeScanResult, resolveVerdict, resultMapFromScanResults, VERDICTS } from '../shared/results/photo-results';

const STORAGE_KEYS = {
    theme: 'visioncull-theme',
};

const DEFAULT_PREFERENCES = {
    general: {
        shortcutScheme: 'lightroom',
        overviewSort: 'updated_desc',
        autoOpenOnImport: true,
        themeSyncMode: 'manual',
        defaultScorePreset: 'balanced',
    },
    storage: {
        defaultExportStrategy: 'project-output',
        autoCleanupTempCache: true,
    },
};

const DEFAULT_FILTER_CONFIG = {
    scoreRange: { min: 70, max: 200 },
    fileTypes: ['raw', 'jpg', 'png'],
};

function scoreRangeForPreset(preset) {
    if (preset === 'strict') return { min: 78, max: 230 };
    if (preset === 'loose') return { min: 58, max: 160 };
    return { min: 70, max: 200 };
}

function createProjectId(input) {
    return `project-${String(input || Date.now()).replace(/[^a-zA-Z0-9]+/g, '-').toLowerCase()}`;
}

function createDraftProjectPath(name) {
    const slug = createProjectId(name).replace(/^project-/, '') || 'untitled';
    return `/mock/${slug}-${Date.now().toString(36)}`;
}

function formatProjectDate(value) {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return value;
    return date.toLocaleDateString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' });
}

function createProjectModel(projectPath, existingProject) {
    const folderName = projectPath.split('/').filter(Boolean).pop() || '未命名项目';
    const importedAt = existingProject?.importedAt || new Date().toISOString();
    return {
        id: existingProject?.id || createProjectId(projectPath),
        path: projectPath,
        name: existingProject?.name || folderName,
        type: existingProject?.type || 'other',
        status: existingProject?.status || 'not_started',
        importedAt,
        dateLabel: formatProjectDate(importedAt),
        photoCount: existingProject?.photoCount || 0,
        processedCount: existingProject?.processedCount || 0,
        coverPreview: existingProject?.coverPreview || null,
        result: existingProject?.result || null,
        updatedAt: existingProject?.updatedAt || importedAt,
        lastOpenedAt: existingProject?.lastOpenedAt || null,
        directoryExists: existingProject?.directoryExists !== false,
    };
}

function projectModelFromStoredState(storedProject = {}) {
    const projectPath = storedProject.projectPath || storedProject.projectMeta?.path || '';
    if (!projectPath) return null;
    return createProjectModel(projectPath, storedProject.projectMeta || storedProject);
}

function normalizeProjectName(name = '') {
    return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

function mergeProjectMeta(project, patch = {}) {
    return {
        ...project,
        ...patch,
        dateLabel: formatProjectDate(patch.importedAt || project.importedAt),
    };
}

function readManualEdits(saved) {
    const photoMeta = { ...saved.photoMeta };
    const overrides = {};
    for (const [file, value] of Object.entries(saved.overrides || {})) {
        if (typeof value === 'string') {
            overrides[file] = value;
        } else if (value) {
            // Older projects stored stars and flags alongside the verdict.
            const { starred, flagged, ...decision } = value;
            if (starred || flagged) photoMeta[file] = { starred, flagged, ...photoMeta[file] };
            if (decision.verdict && decision.verdict !== VERDICTS.UNKNOWN) overrides[file] = decision;
        }
    }
    return { overrides, photoMeta };
}

function getResultScore(result) {
    if (typeof result?.score === 'number') return result.score;
    if (typeof result?.keep === 'boolean') return result.keep ? 76 : 38;
    return 0;
}

export default function App() {
    const [activePage, setActivePage] = useState('overview');
    const [isScanning, setIsScanning] = useState(false);
    const [runtimeStatus, setRuntimeStatus] = useState(null);
    const [statusMessage, setStatusMessage] = useState('等待执行指令...');
    const [projects, setProjects] = useState([]);
    const [currentProjectId, setCurrentProjectId] = useState('');
    const [currentProjectPath, setCurrentProjectPath] = useState('');
    const [scanResults, setScanResults] = useState([]);
    const [photoFiles, setPhotoFiles] = useState([]);
    const [processedPhotos, setProcessedPhotos] = useState([]);
    const [selectedPhoto, setSelectedPhoto] = useState('');
    const [overrides, setOverrides] = useState({});
    const [photoMeta, setPhotoMeta] = useState({});
    const [storageError, setStorageError] = useState('');
    const activeScanTaskIdRef = useRef(null);
    const activeScanProjectRef = useRef(null);
    const pendingUpdatesRef = useRef(null);
    const clearPendingUpdates = () => {
        clearTimeout(pendingUpdatesRef.current?.timer);
        pendingUpdatesRef.current = null;
    };
    const pendingSave = useRef(null);
    const lastSnapshot = useRef(null);
    const [listing, setListing] = useState(null);
    const [previewPaths, setPreviewPaths] = useState({});
    const checkedListing = useRef(null);
    const listedFiles = listing?.path === currentProjectPath ? listing.files : null;
    const [preferences, setPreferences] = useState(DEFAULT_PREFERENCES);
    const [filterConfig, setFilterConfig] = useState(DEFAULT_FILTER_CONFIG);
    const [photoMetadata, setPhotoMetadata] = useState(null);
    const [theme, setTheme] = useState(() => localStorage.getItem(STORAGE_KEYS.theme) || 'dark');
    const [projectStateHydrated, setProjectStateHydrated] = useState(false);
    const [loadedProjectPath, setLoadedProjectPath] = useState('');
    const [storageInfo, setStorageInfo] = useState(null);

    const currentProject = useMemo(
        () => projects.find((project) => project.id === currentProjectId) || null,
        [projects, currentProjectId]
    );

    const shouldAutoOpenCulling = preferences.general?.autoOpenOnImport !== false;

    useEffect(() => {
        document.documentElement.classList.toggle('dark', theme === 'dark');
        localStorage.setItem(STORAGE_KEYS.theme, theme);
    }, [theme]);

    useEffect(() => {
        let mounted = true;

        Promise.all([Bridge.getRuntimeStatus(), Bridge.getAppState(), Bridge.listProjects(), Bridge.getStorageInfo()]).then(([status, appState, storedProjects, nextStorageInfo]) => {
            if (!mounted) return;
            setRuntimeStatus(status);
            setStorageInfo(nextStorageInfo || null);

            const hydratedProjects = Array.isArray(storedProjects)
                ? storedProjects.map((item) => projectModelFromStoredState(item)).filter(Boolean)
                : [];

            if (hydratedProjects.length > 0) {
                setProjects(hydratedProjects);
            }

            if (appState?.recentProjectPath) {
                const recentProject = hydratedProjects.find((project) => project.path === appState.recentProjectPath)
                    || createProjectModel(appState.recentProjectPath);
                setProjects((prev) => {
                    if (prev.some((project) => project.path === recentProject.path)) return prev;
                    return [recentProject, ...prev];
                });
                setCurrentProjectId(recentProject.id);
                setCurrentProjectPath(recentProject.path);
            }

            setProjectStateHydrated(true);
        }).catch(() => {
            if (!mounted) return;
            setRuntimeStatus(null);
            setProjectStateHydrated(true);
        });

        return () => {
            mounted = false;
        };
    }, []);

    useEffect(() => {
        if (activeScanTaskIdRef.current) {
            activeScanTaskIdRef.current = null;
            activeScanProjectRef.current = null;
            Bridge.cancelProcess();
        }
        setIsScanning(false);
        setStatusMessage('等待执行指令...');
        lastSnapshot.current = null;
        setPhotoMeta({});
        setPreviewPaths({});
        setListing((prev) => prev?.path === currentProjectPath ? prev : null);
        let mounted = true;
        setLoadedProjectPath('');
        setScanResults([]);
        setPhotoFiles([]);
        setProcessedPhotos([]);
        setSelectedPhoto('');
        setOverrides({});
        setPhotoMetadata(null);

        if (!currentProjectPath) return;

        Bridge.getProjectState(currentProjectPath).then((savedProject) => {
            if (!mounted) return;
            if (!savedProject) {
                setLoadedProjectPath(currentProjectPath);
                return;
            }

            const savedResults = Array.isArray(savedProject.scanResults)
                ? savedProject.scanResults.map(normalizeScanResult).filter(Boolean) : [];
            setScanResults(savedResults);
            setPreviewPaths(Object.fromEntries(savedResults.filter((item) => item.previewPath)
                .map((item) => [item.fileName, item.previewPath])));
            const nextPhotoFiles = Array.isArray(savedProject.photoFiles)
                ? savedProject.photoFiles
                : (Array.isArray(savedProject.processedPhotos) ? savedProject.processedPhotos : []);
            setPhotoFiles(nextPhotoFiles);
            const nextProcessedPhotos = Array.isArray(savedProject.processedPhotos) ? savedProject.processedPhotos : [];
            setProcessedPhotos(nextProcessedPhotos);
            const edits = readManualEdits(savedProject);
            // A user can already be reviewing the directory while the saved project loads.
            setOverrides((prev) => ({ ...edits.overrides, ...prev }));
            setPhotoMeta((prev) => {
                const merged = { ...edits.photoMeta };
                for (const [file, meta] of Object.entries(prev)) merged[file] = { ...merged[file], ...meta };
                return merged;
            });

            const savedPreferences = savedProject.preferences;
            if (savedPreferences) {
                setPreferences((prev) => ({
                    general: {
                        ...prev.general,
                        ...(savedPreferences.general || {}),
                    },
                    storage: {
                        ...prev.storage,
                        ...(savedPreferences.storage || {}),
                    },
                }));
            }

            const savedFilter = savedProject.filterConfig;
            if (savedFilter) {
                setFilterConfig((prev) => ({
                    ...prev,
                    ...savedFilter,
                }));
            }

            setProjects((prev) => prev.map((project) => {
                if (project.path !== currentProjectPath) return project;
                return mergeProjectMeta(project, savedProject.projectMeta);
            }));
            setLoadedProjectPath(currentProjectPath);
        }).catch((error) => {
            if (!mounted) return;
            setStorageError(`项目读取失败，已暂停保存（${currentProjectPath}）：${error?.message || '请重新打开项目'}`);
        });

        return () => { mounted = false; };
    }, [currentProjectPath]);

    useEffect(() => {
        if (activePage !== 'culling' || !currentProjectPath || listedFiles
            || currentProjectPath.startsWith('/mock/') || !Bridge.isElectron()) return;
        let cancelled = false;
        Bridge.scanFiles(currentProjectPath, DEFAULT_FILTER_CONFIG.fileTypes).then((scan) => {
            if (cancelled) return;
            if (Array.isArray(scan?.files)) setListing({ path: currentProjectPath, files: scan.files });
            else setStatusMessage(scan?.error || '读取照片目录失败');
        }).catch(() => {
            if (!cancelled) setStatusMessage('读取照片目录失败');
        });
        return () => { cancelled = true; };
    }, [activePage, currentProjectPath, listedFiles]);

    const visibleFiles = listedFiles || photoFiles;

    // Flush the previous project's captured snapshot before loading another one.
    useEffect(() => {
        const flush = () => pendingSave.current?.save();
        window.addEventListener('beforeunload', flush);
        return () => {
            window.removeEventListener('beforeunload', flush);
            flush();
        };
    }, [currentProjectPath]);

    useEffect(() => {
        if (!projectStateHydrated || !currentProjectPath || loadedProjectPath !== currentProjectPath
            || currentProject?.path !== currentProjectPath) return;

        const save = async () => {
            clearTimeout(pendingSave.current?.timer);
            pendingSave.current = null;
            const resultsByFile = resultMapFromScanResults(scanResults);
            const visiblePhotos = listedFiles || (photoFiles.length ? photoFiles : processedPhotos);
            const stats = buildStats(visiblePhotos, resultsByFile, overrides);
            const unknown = visiblePhotos.filter((file) => resolveVerdict(file, resultsByFile, overrides) === VERDICTS.UNKNOWN).length;
            const totalPhotoCount = visiblePhotos.length || currentProject.photoCount || 0;
            const analyzedCount = scanResults.length;
            const completed = totalPhotoCount > 0 && analyzedCount >= totalPhotoCount;
            const nextStatus = isScanning ? 'processing' : completed ? 'completed' : 'not_started';
            const projectMeta = {
                ...currentProject,
                status: nextStatus,
                processedCount: analyzedCount,
                photoCount: totalPhotoCount,
                updatedAt: undefined,
                coverPreview: currentProject.coverPreview
                    || (scanResults[0]?.previewPath ? `local://${scanResults[0].previewPath}` : null)
                    || (visiblePhotos[0] ? `local://${currentProjectPath}/${visiblePhotos[0]}` : null),
                result: {
                    selectedCount: stats.keep,
                    rejectedCount: stats.reject,
                    reviewCount: stats.review,
                    failedCount: stats.failed - unknown,
                    pendingCount: stats.review + unknown,
                    averageScore: Math.round(scanResults.reduce((sum, item) => sum + getResultScore(item), 0) / Math.max(1, scanResults.length)),
                    retentionRate: stats.total ? Math.round((stats.keep / stats.total) * 100) : 0,
                },
            };

            const state = { projectMeta, preferences, filterConfig, photoFiles: visiblePhotos, processedPhotos, scanResults, overrides, photoMeta };
            const snapshot = JSON.stringify(state);
            if (lastSnapshot.current === snapshot) return;
            lastSnapshot.current = snapshot;
            projectMeta.updatedAt = new Date().toISOString();
            try {
                const saved = await Bridge.saveProjectState(currentProjectPath, state);
                if (saved?.success === false) throw new Error(saved.error || saved.message || '写入失败');
                setProjects((prev) => prev.map((project) => project === currentProject ? projectMeta : project));
            } catch (error) {
                if (lastSnapshot.current === snapshot) lastSnapshot.current = null;
                setStorageError(`项目「${currentProject.name}」保存失败：${error?.message || '请检查磁盘空间和权限'}`);
            }
        };
        const timer = setTimeout(save, 300);
        pendingSave.current = { timer, save };
        return () => clearTimeout(timer);
    }, [projectStateHydrated, loadedProjectPath, currentProjectPath, currentProject, isScanning, preferences, filterConfig, photoFiles, listedFiles, processedPhotos, scanResults, overrides, photoMeta]);

    useEffect(() => {
        if (!currentProjectPath || !selectedPhoto) {
            setPhotoMetadata(null);
            return;
        }

        let mounted = true;
        const filePath = `${currentProjectPath}/${selectedPhoto}`;
        Bridge.getPhotoMetadata(filePath).then((result) => {
            if (!mounted) return;
            setPhotoMetadata(result?.success ? result.metadata : null);
        }).catch(() => {
            if (mounted) setPhotoMetadata(null);
        });

        return () => {
            mounted = false;
        };
    }, [currentProjectPath, selectedPhoto]);

    useEffect(() => {
        if (visibleFiles.length === 0) {
            setSelectedPhoto('');
            return;
        }

        setSelectedPhoto((prev) => {
            if (prev && visibleFiles.includes(prev)) return prev;
            return visibleFiles[0];
        });
    }, [visibleFiles]);

    useEffect(() => {
        if (!Bridge.isElectron()) return;

        const processed = new Set();
        const matchesTask = (data) => activeScanTaskIdRef.current
            && data.taskId === activeScanTaskIdRef.current
            && data.projectPath === activeScanProjectRef.current
            && data.projectPath === currentProjectPath;

        const flush = () => {
            const batch = pendingUpdatesRef.current;
            clearPendingUpdates();
            if (!batch || !matchesTask(batch)) return;
            if (batch.previews.size) {
                const paths = Object.fromEntries(batch.previews);
                setPreviewPaths((prev) => ({ ...prev, ...paths }));
            }
            if (batch.message) setStatusMessage(batch.message);
            if (!batch.results.size) return;
            const results = [...batch.results.values()];
            setScanResults((prev) => mergeScanResultsBatch(prev, results));
            for (const name of batch.results.keys()) processed.add(name);
            const names = [...processed];
            setProcessedPhotos(names);
            setSelectedPhoto((prev) => prev || names[0]);
            setProjects((prev) => prev.map((project) => project.id === currentProjectId
                ? { ...project, status: 'processing', processedCount: names.length } : project));
        };

        const handleProcessUpdate = (data) => {
            if (!matchesTask(data)) return;
            if (['preview', 'progress', 'extracting'].includes(data.type)) {
                if (!data.fileName) return;
                const batch = pendingUpdatesRef.current ??= {
                    taskId: data.taskId, projectPath: data.projectPath, timer: setTimeout(flush, 80),
                    previews: new Map(), results: new Map(),
                };
                if (data.previewPath) batch.previews.set(data.fileName, data.previewPath);
                if (data.type === 'progress') {
                    batch.results.set(data.fileName, data);
                    batch.message = `分析: ${data.fileName}`;
                } else if (data.type === 'extracting') {
                    batch.message = `提取预览: ${data.fileName} (${data.current}/${data.total})`;
                }
                return;
            }
            if (data.type === 'start') {
                clearPendingUpdates();
                processed.clear();
                setStatusMessage('开始分析...');
                setProcessedPhotos([]);
                setScanResults([]);
                setIsScanning(true);
                setProjects((prev) => prev.map((project) => (
                    project.id === currentProjectId
                        ? { ...project, status: 'processing', processedCount: 0 }
                        : project
                )));
                return;
            }

            if (!['done', 'complete', 'cancelled', 'error'].includes(data.type)) return;
            flush();
            activeScanTaskIdRef.current = null;
            activeScanProjectRef.current = null;
            if (data.type === 'done' || data.type === 'complete') {
                setIsScanning(false);
                setStatusMessage('筛选完成，可继续人工复核');
                return;
            }

            if (data.type === 'cancelled') {
                setIsScanning(false);
                setStatusMessage('筛选任务已中断，可继续处理');
                return;
            }

            if (data.type === 'error') {
                setIsScanning(false);
                setStatusMessage(`错误: ${data.message}`);
            }
        };

        Bridge.onProcessUpdate(handleProcessUpdate);
        return () => {
            clearPendingUpdates();
            Bridge.removeProcessUpdateListeners();
        };
    }, [currentProjectId, currentProjectPath]);

    const toggleTheme = () => {
        setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
    };

    const selectProjectById = (projectId) => {
        const project = projects.find((item) => item.id === projectId);
        if (!project) return;
        const lastOpenedAt = new Date().toISOString();
        setProjects((prev) => prev.map((item) => (
            item.id === projectId ? { ...item, lastOpenedAt, updatedAt: lastOpenedAt } : item
        )));
        setCurrentProjectId(project.id);
        setCurrentProjectPath(project.path);
    };

    const openProject = (projectId, jump = true) => {
        selectProjectById(projectId);
        if (jump) setActivePage('culling');
    };

    const resetProjectContext = () => {
        setScanResults([]);
        setPhotoFiles([]);
        setProcessedPhotos([]);
        setSelectedPhoto('');
        setOverrides({});
        setPhotoMetadata(null);
    };

    const createProjectFromDraft = (draft = {}, { activate = true } = {}) => {
        const nextName = (draft.name || `新项目 ${projects.length + 1}`).trim();
        const existingByName = projects.find((project) => normalizeProjectName(project.name) === normalizeProjectName(nextName));
        if (existingByName) {
            if (activate) {
                setCurrentProjectId(existingByName.id);
                setCurrentProjectPath(existingByName.path);
                setActivePage('overview');
            }
            setStatusMessage(`已打开现有项目：${existingByName.name}`);
            return existingByName;
        }

        const path = createDraftProjectPath(nextName);
        const project = createProjectModel(path, {
            name: nextName,
            type: draft.type || 'other',
            importedAt: draft.date ? new Date(`${draft.date}T12:00:00`).toISOString() : new Date().toISOString(),
            status: 'not_started',
            photoCount: 0,
            updatedAt: new Date().toISOString(),
            lastOpenedAt: new Date().toISOString(),
        });

        setProjects((prev) => [project, ...prev]);
        if (activate) {
            resetProjectContext();
            setCurrentProjectId(project.id);
            setCurrentProjectPath(project.path);
            setActivePage('overview');
        }
        return project;
    };

    const handleCreateProject = (draft = {}) => {
        createProjectFromDraft(draft, { activate: true });
    };

    const ensureProjectForPath = (path) => {
        const existing = projects.find((project) => project.path === path);
        if (existing) {
            setStatusMessage(`已打开现有项目：${existing.name}`);
            return existing;
        }

        const nextProject = createProjectModel(path, {
            importedAt: new Date().toISOString(),
            status: 'not_started',
            photoCount: 0,
            updatedAt: new Date().toISOString(),
        });
        setProjects((prev) => [nextProject, ...prev]);
        return nextProject;
    };

    const handleDeleteProject = async (projectId) => {
        const target = projects.find((project) => project.id === projectId);
        if (!target) return;

        if (target.path === currentProjectPath) await pendingSave.current?.save();
        await Bridge.deleteProjectState(target.path);

        setProjects((prev) => prev.filter((project) => project.id !== projectId));
        if (currentProjectId === projectId) {
            setCurrentProjectId('');
            setCurrentProjectPath('');
            setScanResults([]);
            setPhotoFiles([]);
            setProcessedPhotos([]);
            setSelectedPhoto('');
            setOverrides({});
            setPhotoMetadata(null);
        }
        setStatusMessage(`已删除项目记录：${target.name}`);
    };

    const importPhotosIntoProject = async (targetProject = null) => {
        const result = await Bridge.selectFolder();
        if (!result?.success || !result.path) return;

        const scan = await Bridge.scanFiles(result.path, ['raw', 'jpg', 'png']);
        if (!Array.isArray(scan?.files)) {
            setStatusMessage(scan?.error || '读取照片目录失败');
            return;
        }
        setListing({ path: result.path, files: scan.files });
        const knownProjects = targetProject
            ? [targetProject, ...projects.filter((project) => project.id !== targetProject.id)]
            : projects;
        const existingForPath = knownProjects.find((project) => project.path === result.path);
        const nextTargetProject = targetProject || existingForPath || ensureProjectForPath(result.path);

        if (!nextTargetProject) return;

        if (existingForPath && existingForPath.id !== nextTargetProject.id) {
            setCurrentProjectId(existingForPath.id);
            setCurrentProjectPath(existingForPath.path);
            setActivePage(shouldAutoOpenCulling ? 'culling' : 'overview');
            setStatusMessage(`已打开使用该照片目录的项目：${existingForPath.name}`);
            return;
        }

        const updatedProject = {
            ...nextTargetProject,
            path: result.path,
            photoCount: scan?.total || 0,
            status: 'not_started',
            processedCount: 0,
            coverPreview: null,
            result: null,
            directoryExists: true,
            importedAt: nextTargetProject.importedAt || new Date().toISOString(),
            dateLabel: formatProjectDate(nextTargetProject.importedAt || new Date().toISOString()),
            updatedAt: new Date().toISOString(),
            lastOpenedAt: new Date().toISOString(),
        };

        setProjects((prev) => {
            const exists = prev.some((project) => project.id === updatedProject.id);
            if (!exists) return [updatedProject, ...prev];
            return prev.map((project) => (project.id === updatedProject.id ? updatedProject : project));
        });
        setCurrentProjectId(updatedProject.id);
        setCurrentProjectPath(updatedProject.path);
        setActivePage(shouldAutoOpenCulling ? 'culling' : 'overview');
        setStatusMessage(`已为 ${updatedProject.name} 导入 ${scan?.total || 0} 张照片`);
    };

    const handleImportPhotos = async (projectId = null) => {
        const targetProject = projectId
            ? projects.find((project) => project.id === projectId)
            : null;
        await importPhotosIntoProject(targetProject);
    };

    const handleCreateProjectAndImport = async (draft = {}) => {
        const project = createProjectFromDraft(draft, { activate: false });
        if (!project) return;
        await importPhotosIntoProject(project);
    };

    const handleFilterConfigChange = (nextConfig) => {
        setFilterConfig(nextConfig);
    };

    const handleRestorePreferences = () => {
        setPreferences(DEFAULT_PREFERENCES);
        setFilterConfig((prev) => ({
            ...prev,
            scoreRange: scoreRangeForPreset(DEFAULT_PREFERENCES.general.defaultScorePreset),
        }));
    };

    const handleSavePreferences = () => {
        setStatusMessage('偏好设置已保存到本地');
    };

    const handleChangeGeneralPreference = (patch = {}) => {
        setPreferences((prev) => ({
            ...prev,
            general: {
                ...prev.general,
                ...patch,
            },
        }));
        if (patch.defaultScorePreset) {
            setFilterConfig((prev) => ({
                ...prev,
                scoreRange: scoreRangeForPreset(patch.defaultScorePreset),
            }));
        }
    };

    const handleChangeStoragePreference = (patch = {}) => {
        setPreferences((prev) => ({
            ...prev,
            storage: {
                ...prev.storage,
                ...patch,
            },
        }));
    };

    const handleStartScan = (path, threshold, formatFilter, aiConfig) => {
        if (!currentProject || path !== loadedProjectPath || path !== currentProjectPath || activeScanTaskIdRef.current) return;
        if (!Bridge.isElectron()) {
            setStatusMessage('请在桌面应用中启动扫描');
            return;
        }
        const taskId = `scan-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        clearPendingUpdates();
        activeScanTaskIdRef.current = taskId;
        activeScanProjectRef.current = path;
        setStatusMessage('正在初始化...');
        setIsScanning(true);
        try {
            Bridge.startProcess(path, threshold, formatFilter, aiConfig, taskId);
        } catch (error) {
            clearPendingUpdates();
            setStatusMessage(`无法启动扫描：${error.message}`);
            setIsScanning(false);
            activeScanTaskIdRef.current = null;
            activeScanProjectRef.current = null;
        }
    };

    const startBackgroundScan = useEffectEvent(() => {
        const completed = resultMapFromScanResults(scanResults);
        if (listedFiles.some((file) => !completed.has(file))) {
            handleStartScan(currentProjectPath, filterConfig.scoreRange.max, DEFAULT_FILTER_CONFIG.fileTypes, null);
        }
    });

    useEffect(() => {
        if (!listedFiles?.length || loadedProjectPath !== currentProjectPath || !Bridge.isElectron()
            || checkedListing.current === listing) return;
        checkedListing.current = listing;
        startBackgroundScan();
    }, [listing, listedFiles, loadedProjectPath, currentProjectPath]);

    const applyOverridesBatch = (patchOverrides) => {
        setOverrides((prev) => {
            const next = { ...prev };
            for (const [name, value] of Object.entries(patchOverrides)) {
                if (value == null) delete next[name];
                else next[name] = value;
            }
            return next;
        });
    };

    const setPhotoRating = (fileName, rating) => {
        if (!fileName || !Number.isInteger(rating) || rating < 0 || rating > 5) return;
        setPhotoMeta((prev) => ({ ...prev, [fileName]: { ...prev[fileName], rating } }));
    };

    const cullingConfig = useMemo(() => ({
        ...filterConfig,
        defaultExportStrategy: preferences.storage?.defaultExportStrategy || 'project-output',
    }), [filterConfig, preferences]);

    return (
        <div className="h-screen overflow-hidden bg-page text-app-text">
            {storageError && (
                <div role="alert" className="fixed inset-x-4 top-3 z-[60] flex justify-between rounded-lg bg-danger px-4 py-3 text-sm text-white">
                    {storageError}
                    <button type="button" onClick={() => setStorageError('')}>关闭</button>
                </div>
            )}
            <Header theme={theme} toggleTheme={toggleTheme} runtimeStatus={runtimeStatus} />

            <div className="flex h-[calc(100vh-52px)] overflow-hidden">
                <Sidebar activePage={activePage} onNavigate={setActivePage} />

                <div className="min-w-0 flex-1 overflow-hidden bg-page">
                    {activePage === 'overview' ? (
                        <ProjectOverviewPage
                            projects={projects}
                            defaultSort={preferences.general?.overviewSort || 'updated_desc'}
                            onCreateProject={handleCreateProject}
                            onCreateProjectAndImport={handleCreateProjectAndImport}
                            onImportToProject={handleImportPhotos}
                            onOpenProject={openProject}
                            onDeleteProject={handleDeleteProject}
                        />
                    ) : null}

                    {activePage === 'culling' ? (
                        <PhotoCullingPage
                            key={currentProjectPath}
                            projectLoaded={loadedProjectPath === currentProjectPath}
                            shortcutScheme={preferences.general.shortcutScheme}
                            previewPaths={previewPaths}
                            setPhotoRating={setPhotoRating}
                            photoMeta={photoMeta}
                            setPhotoMeta={setPhotoMeta}
                            projects={projects}
                            currentProject={currentProject}
                            currentProjectId={currentProjectId}
                            runtimeStatus={runtimeStatus}
                            onSelectProject={selectProjectById}
                            config={cullingConfig}
                            onConfigChange={handleFilterConfigChange}
                            scanResults={scanResults}
                            photos={listedFiles || (loadedProjectPath === currentProjectPath ? photoFiles : [])}
                            selectedPhoto={selectedPhoto}
                            onSelectPhoto={setSelectedPhoto}
                            overrides={overrides}
                            applyOverridesBatch={applyOverridesBatch}
                            onStartScan={handleStartScan}
                            isScanning={isScanning}
                            statusMessage={statusMessage}
                            photoMetadata={photoMetadata}
                        />
                    ) : null}

                    {activePage === 'preferences' ? (
                        <PreferencesPage
                            preferences={preferences}
                            runtimeStatus={runtimeStatus}
                            storageInfo={storageInfo}
                            onChangeGeneralPreference={handleChangeGeneralPreference}
                            onChangeStoragePreference={handleChangeStoragePreference}
                            onRestoreDefaults={handleRestorePreferences}
                            onSavePreferences={handleSavePreferences}
                        />
                    ) : null}
                </div>
            </div>
        </div>
    );
}
