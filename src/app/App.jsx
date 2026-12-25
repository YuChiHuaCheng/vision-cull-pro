import React, { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import Header from '../shared/layout/Header';
import Sidebar from '../shared/navigation/Sidebar';
import ProjectOverviewPage from '../features/project-overview/ProjectOverviewPage';
import PhotoCullingPage from '../features/photo-culling/PhotoCullingPage';
import PreferencesPage from '../features/preferences/PreferencesPage';
import RightDrawer from '../shared/motion/RightDrawer';
import {
    SHORTCUT_PRESETS,
    detectPlatform,
    formatBindingText,
    matchesBinding,
    resolveKeybindings,
} from '../shared/shortcuts/keybindings';
import { photoUrl } from '../shared/bridge/photo-url';
import { Bridge } from '../shared/bridge/electron-bridge';
import { buildStats, mergeScanResultsBatch, normalizeScanResult, resolveVerdict, resultMapFromScanResults, VERDICTS } from '../shared/results/photo-results';
import { buildFolderIndex } from '../shared/results/folder-tree';
import { normalizeDeliverablesList } from '../shared/results/deliverables';
import { normalizeCameraOffsets } from '../shared/results/timeline-sync';
import { normalizePersonOverrides } from '../shared/results/person-clusters';
import { normalizeSceneOverrides } from '../shared/results/scene-segments';

const STORAGE_KEYS = {
    preferences: 'visioncull-preferences',
};

const DEFAULT_PREFERENCES = {
    general: {
        shortcutScheme: 'lightroom',
        shortcutPlatform: detectPlatform(),
        customKeybindings: { mac: {}, win: {} },
        overviewSort: 'updated_desc',
        autoOpenOnImport: true,
        autoCheckUpdates: true,
        clearGlass: false,
        focusMode: false,
        themeSyncMode: 'manual',
        defaultScorePreset: 'balanced',
    },
    storage: {
        defaultExportStrategy: 'manual',
        defaultExportDir: '',
        autoCleanupTempCache: true,
    },
};

const DEFAULT_FILTER_CONFIG = {
    scoreRange: { min: 70, max: 200 },
    fileTypes: ['raw', 'jpg', 'png'],
};

function loadPreferences() {
    try {
        const prefs = JSON.parse(localStorage.getItem(STORAGE_KEYS.preferences));
        if (prefs) {
            const rawStrategy = prefs.storage?.defaultExportStrategy;
            const normalizedStrategy = rawStrategy === 'default' || rawStrategy === 'manual' ? rawStrategy : 'manual';
            return {
                general: {
                    ...DEFAULT_PREFERENCES.general,
                    ...prefs.general,
                    customKeybindings: {
                        mac: { ...(prefs.general?.customKeybindings?.mac || {}) },
                        win: { ...(prefs.general?.customKeybindings?.win || {}) },
                    },
                },
                storage: {
                    ...DEFAULT_PREFERENCES.storage,
                    ...prefs.storage,
                    defaultExportStrategy: normalizedStrategy,
                    defaultExportDir: typeof prefs.storage?.defaultExportDir === 'string' ? prefs.storage.defaultExportDir : '',
                },
            };
        }
    } catch { /* Use defaults if local preferences cannot be read. */ }
    return DEFAULT_PREFERENCES;
}

function scoreRangeForPreset(preset) {
    if (preset === 'strict') return { min: 78, max: 230 };
    if (preset === 'loose') return { min: 58, max: 160 };
    return { min: 70, max: 200 };
}

function createProjectId(input) {
    return `project-${encodeURIComponent(input || Date.now())}`;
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
    const folderName = projectPath.split(/[\\/]/).filter(Boolean).pop() || '未命名项目';
    const importedAt = existingProject?.importedAt || new Date().toISOString();
    return {
        id: createProjectId(projectPath),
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
    const activePageRef = useRef('overview');
    activePageRef.current = activePage;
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
    const [burstReviews, setBurstReviews] = useState({});
    const [deliverables, setDeliverables] = useState([]);
    const [cameraOffsets, setCameraOffsets] = useState({});
    const [personOverrides, setPersonOverrides] = useState(() => normalizePersonOverrides(null));
    const [sceneOverrides, setSceneOverrides] = useState(() => normalizeSceneOverrides(null));
    const [isBackfillingCameraMeta, setIsBackfillingCameraMeta] = useState(false);
    const [pageToast, setPageToast] = useState(null); // { id, page, text, tone }
    const showPageToast = (text, { page, tone = 'info' } = {}) => {
        if (!text) { setPageToast(null); return; }
        setPageToast({ id: `${Date.now()}-${Math.random()}`, page: page || activePageRef.current, text, tone });
    };
    const setStorageError = (text, page) => {
        if (!text) { setPageToast(null); return; }
        showPageToast(text, { page, tone: 'danger' });
    };
    const navigateToPage = (nextPage) => {
        setPageToast(null);
        setActivePage(nextPage);
    };
    const activeScanTaskIdRef = useRef(null);
    const activeScanProjectRef = useRef(null);
    const activeScanOnlyFilesRef = useRef(null);
    const activeScanModeRef = useRef(null); // 'full' | 'retry' | 'deep_faces' | null
    const processedPhotosRef = useRef([]);
    const deepInspectCompletedFilesRef = useRef(new Set());
    const deepInspectStartedAtRef = useRef(0);
    const [deepInspectingFiles, setDeepInspectingFiles] = useState([]);
    const [deepInspectCompletedFiles, setDeepInspectCompletedFiles] = useState([]);
    const [deepInspectEvent, setDeepInspectEvent] = useState(null);
    const isDeepInspecting = deepInspectingFiles.length > 0;
    const hasUnsavedBurstDraftsRef = useRef(0);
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
    const [preferences, setPreferences] = useState(loadPreferences);
    const metadataCache = useRef(new Map());
    const [filterConfig, setFilterConfig] = useState(() => ({ ...DEFAULT_FILTER_CONFIG, scoreRange: scoreRangeForPreset(preferences.general.defaultScorePreset) }));
    const [photoMetadata, setPhotoMetadata] = useState(null);
    const [scanProgress, setScanProgress] = useState(0);
    const [isFileDragging, setIsFileDragging] = useState(false);
    const dragDepthRef = useRef(0);
    const [projectStateHydrated, setProjectStateHydrated] = useState(false);
    const [loadedProjectPath, setLoadedProjectPath] = useState('');
    const [storageInfo, setStorageInfo] = useState(null);
    const [showShortcuts, setShowShortcuts] = useState(false);
    const [updateState, setUpdateState] = useState(null);
    const notifiedUpdateVersionRef = useRef('');
    const [activeFolder, setActiveFolder] = useState(null); // null = all photos; '' = root; 'sub/path' = subfolder

    const currentProject = useMemo(
        () => projects.find((project) => project.id === currentProjectId) || null,
        [projects, currentProjectId]
    );

    const shouldAutoOpenCulling = preferences.general?.autoOpenOnImport !== false;

    useEffect(() => {
        const isMacElectron = Bridge.isElectron() && detectPlatform() === 'mac';
        document.documentElement.classList.toggle('mac-vibrancy', isMacElectron);
        return () => document.documentElement.classList.remove('mac-vibrancy');
    }, []);

    useEffect(() => {
        const media = window.matchMedia('(prefers-color-scheme: light)');
        const update = () => {
            const light = preferences.general.themeSyncMode === 'light'
                || (preferences.general.themeSyncMode === 'system' && media.matches);
            document.documentElement.classList.toggle('light', light);
            document.documentElement.classList.toggle('dark', !light);
        };
        update();
        media.addEventListener('change', update);
        return () => media.removeEventListener('change', update);
    }, [preferences.general.themeSyncMode]);

    const prefsHydratedRef = useRef(false);
    const savePreferences = () => {
        try {
            localStorage.setItem(STORAGE_KEYS.preferences, JSON.stringify(preferences));
        } catch {
            showPageToast('无法保存设置，请检查本机存储空间', { tone: 'danger' });
        }
    };
    useEffect(() => {
        if (!prefsHydratedRef.current) {
            prefsHydratedRef.current = true;
            return;
        }
        savePreferences();
    }, [preferences]);

    useEffect(() => {
        let mounted = true;

        Promise.all([Bridge.getRuntimeStatus(), Bridge.getAppState()]).then(([status, appState]) => {
            const storedProjects = appState?.projects;
            const nextStorageInfo = appState?.storageInfo;
            if (appState?.corruptBackup) setStorageError(`项目记录无法读取，已备份至 ${appState.corruptBackup}`);
            if (!mounted) return;
            setRuntimeStatus(status);
            setStorageInfo({ ...nextStorageInfo, recentProjectPath: appState?.recentProjectPath });

            const hydratedProjects = Array.isArray(storedProjects)
                ? storedProjects.map((item) => projectModelFromStoredState(item)).filter(Boolean)
                : [];

            if (hydratedProjects.length > 0) {
                setProjects(hydratedProjects);
            }

            if (appState?.preferences && !localStorage.getItem(STORAGE_KEYS.preferences)) {
                setPreferences(prev => ({
                    general: { ...prev.general, ...appState.preferences.general },
                    storage: { ...prev.storage, ...appState.preferences.storage },
                }));
            }

            setProjectStateHydrated(true);
        }).catch((error) => {
            if (!mounted) return;
            setStorageError(`读取本机项目失败：${error.message}`);
            setRuntimeStatus(null);
            setProjectStateHydrated(true);
        });

        return () => {
            mounted = false;
        };
    }, []);

    // GitHub Releases updater subscription + optional silent startup check
    useEffect(() => {
        let mounted = true;
        Bridge.getUpdateStatus().then((status) => {
            if (mounted && status) setUpdateState(status);
        }).catch(() => {});

        const unsubscribe = Bridge.onUpdateStatus((nextStatus) => {
            if (!mounted || !nextStatus) return;
            setUpdateState(nextStatus);
            if (
                nextStatus.status === 'available'
                && nextStatus.latestVersion
                && notifiedUpdateVersionRef.current !== nextStatus.latestVersion
            ) {
                notifiedUpdateVersionRef.current = nextStatus.latestVersion;
                if (activePageRef.current !== 'preferences') {
                    showPageToast(`发现新版本 v${nextStatus.latestVersion}，前往「偏好设置」查看更新`);
                }
            }
        });

        let timer = null;
        if (Bridge.isElectron() && preferences.general?.autoCheckUpdates !== false) {
            timer = setTimeout(() => {
                Bridge.checkForUpdates({ manual: false }).catch(() => {});
            }, 3500);
        }

        return () => {
            mounted = false;
            if (timer) clearTimeout(timer);
            unsubscribe?.();
        };
    }, []);

    // The library needs only summaries. Hydrate the last project when the workbench is opened.
    const recentProject = useMemo(() => projects.find(project => project.path === storageInfo?.recentProjectPath),
        [projects, storageInfo]);
    useEffect(() => {
        if (activePage !== 'culling' || currentProjectPath || !recentProject) return;
        setCurrentProjectId(recentProject.id);
        setCurrentProjectPath(recentProject.path);
    }, [activePage, currentProjectPath, recentProject]);

    useEffect(() => {
        if (activeScanTaskIdRef.current) {
            activeScanTaskIdRef.current = null;
            activeScanProjectRef.current = null;
            activeScanOnlyFilesRef.current = null;
            activeScanModeRef.current = null;
            deepInspectCompletedFilesRef.current = new Set();
            Bridge.cancelProcess();
        }
        setIsScanning(false);
        setDeepInspectingFiles([]);
        setDeepInspectCompletedFiles([]);
        setDeepInspectEvent(null);
        setStatusMessage('等待执行指令...');
        lastSnapshot.current = null;
        metadataCache.current.clear();
        setScanProgress(0);
        setPhotoMeta({});
        setBurstReviews({});
        setDeliverables([]);
        setCameraOffsets({});
        setPersonOverrides(normalizePersonOverrides(null));
        setSceneOverrides(normalizeSceneOverrides(null));
        setIsBackfillingCameraMeta(false);
        hasUnsavedBurstDraftsRef.current = 0;
        setPreviewPaths({});
        setListing((prev) => prev?.path === currentProjectPath ? prev : null);
        let mounted = true;
        setLoadedProjectPath('');
        setScanResults([]);
        setPhotoFiles([]);
        setProcessedPhotos([]);
        setActiveFolder(null);
        processedPhotosRef.current = [];
        setSelectedPhoto('');
        setOverrides({});
        setPhotoMetadata(null);

        if (!currentProjectPath) return;
        setFilterConfig({ ...DEFAULT_FILTER_CONFIG, scoreRange: scoreRangeForPreset(preferences.general.defaultScorePreset) });

        Bridge.getProjectState(currentProjectPath).then((savedProject) => {
            if (!mounted) return;
            if (!savedProject) {
                setLoadedProjectPath(currentProjectPath);
                return;
            }

            const savedResults = Array.isArray(savedProject.scanResults)
                ? savedProject.scanResults.map(normalizeScanResult).filter(Boolean) : [];
            setScanResults(savedResults);
            const nextPhotoFiles = Array.isArray(savedProject.photoFiles)
                ? savedProject.photoFiles
                : (Array.isArray(savedProject.processedPhotos) ? savedProject.processedPhotos : []);
            setPhotoFiles(nextPhotoFiles);
            const nextProcessedPhotos = Array.isArray(savedProject.processedPhotos) ? savedProject.processedPhotos : [];
            setProcessedPhotos(nextProcessedPhotos);
            processedPhotosRef.current = nextProcessedPhotos;
            const edits = readManualEdits(savedProject);
            // A user can already be reviewing the directory while the saved project loads.
            setOverrides((prev) => ({ ...edits.overrides, ...prev }));
            setBurstReviews((prev) => ({ ...(savedProject.burstReviews || {}), ...prev }));
            setDeliverables(normalizeDeliverablesList(savedProject.deliverables));
            setCameraOffsets(normalizeCameraOffsets(savedProject.cameraOffsets));
            setPersonOverrides(normalizePersonOverrides(savedProject.personOverrides));
            setSceneOverrides(normalizeSceneOverrides(savedProject.sceneOverrides));
            setPhotoMeta((prev) => {
                const merged = { ...edits.photoMeta };
                for (const [file, meta] of Object.entries(prev)) merged[file] = { ...merged[file], ...meta };
                return merged;
            });

            const savedPreferences = savedProject.preferences;
            if (savedPreferences && !localStorage.getItem(STORAGE_KEYS.preferences)) {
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
                    fileTypes: savedFilter.fileTypes?.length ? savedFilter.fileTypes : DEFAULT_FILTER_CONFIG.fileTypes,
                }));
            }

            setProjects((prev) => prev.map((project) => {
                if (project.path !== currentProjectPath) return project;
                return mergeProjectMeta(project, { ...savedProject.projectMeta, id: project.id, path: project.path });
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
            if (scan?.files?.length) setListing({ path: currentProjectPath, files: scan.files });
            else setStorageError(scan?.error || '目录中没有照片，已保留上次选片记录。');
        }).catch(() => {
            if (!cancelled) setStorageError('读取照片目录失败，已保留上次选片记录。');
        });
        return () => { cancelled = true; };
    }, [activePage, currentProjectPath, listedFiles]);

    const visibleFiles = listedFiles || photoFiles;
    useEffect(() => {
        if (!listedFiles || loadedProjectPath !== currentProjectPath) return;
        const visible = new Set(listedFiles);
        setScanResults(prev => prev.every(item => visible.has(item.fileName))
            ? prev : prev.filter(item => visible.has(item.fileName)));
    }, [listedFiles, loadedProjectPath, currentProjectPath]);

    // Flush the previous project's captured snapshot before loading another one.
    useEffect(() => {
        const onBeforeUnload = (event) => {
            pendingSave.current?.save();
            if (hasUnsavedBurstDraftsRef.current > 0) {
                event.preventDefault();
                event.returnValue = '';
            }
        };
        window.addEventListener('beforeunload', onBeforeUnload);
        return () => {
            window.removeEventListener('beforeunload', onBeforeUnload);
            pendingSave.current?.save();
        };
    }, [currentProjectPath]);

    useEffect(() => {
        if (!projectStateHydrated || !currentProjectPath || loadedProjectPath !== currentProjectPath
            || currentProject?.path !== currentProjectPath) return;

        const save = async () => {
            clearTimeout(pendingSave.current?.timer);
            pendingSave.current = null;
            const snapshot = [currentProjectPath, currentProject.name, currentProject.lastOpenedAt, isScanning,
                preferences, filterConfig, photoFiles, listedFiles, processedPhotos, scanResults, overrides, photoMeta,
                burstReviews, deliverables, cameraOffsets, personOverrides, sceneOverrides];
            if (snapshot.every((item, i) => item === lastSnapshot.current?.[i])) return;
            const resultsByFile = resultMapFromScanResults(scanResults);
            const visiblePhotos = listedFiles || (photoFiles.length ? photoFiles : processedPhotos);
            const stats = buildStats(visiblePhotos, resultsByFile, overrides);
            const unknown = visiblePhotos.filter((file) => resolveVerdict(file, resultsByFile, overrides) === VERDICTS.UNKNOWN).length;
            const totalPhotoCount = visiblePhotos.length || currentProject.photoCount || 0;
            const analyzedCount = visiblePhotos.reduce((n, file) => n + Number(resultsByFile.has(file)), 0);
            const completed = totalPhotoCount > 0 && analyzedCount >= totalPhotoCount;
            const nextStatus = isScanning ? 'processing' : completed ? 'completed' : 'not_started';
            const projectMeta = {
                ...currentProject,
                status: nextStatus,
                processedCount: analyzedCount,
                photoCount: totalPhotoCount,
                updatedAt: undefined,
                coverPreview: visiblePhotos[0]
                    ? photoUrl(`${currentProjectPath}/${visiblePhotos[0]}`) + '?thumb'
                    : currentProject.coverPreview,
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

            const state = {
                projectMeta, preferences, filterConfig, photoFiles: visiblePhotos, processedPhotos,
                scanResults, overrides, photoMeta, burstReviews, deliverables,
                cameraOffsets, personOverrides, sceneOverrides,
            };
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
    }, [projectStateHydrated, loadedProjectPath, currentProjectPath, currentProject, isScanning, preferences, filterConfig, photoFiles, listedFiles, processedPhotos, scanResults, overrides, photoMeta, burstReviews, deliverables, cameraOffsets, personOverrides, sceneOverrides]);

    const metadataPath = activePage === 'culling' && currentProjectPath && selectedPhoto
        ? `${currentProjectPath}/${selectedPhoto}` : '';
    useEffect(() => {
        if (!metadataPath) return;
        const cache = metadataCache.current;
        if (cache.has(metadataPath)) {
            setPhotoMetadata(cache.get(metadataPath));
            return;
        }
        let cancelled = false;
        const timer = setTimeout(async () => {
            try {
                const result = await Bridge.getPhotoMetadata(metadataPath);
                if (cancelled || !result?.success) return;
                const entry = { path: metadataPath, value: result.metadata };
                if (cache.size >= 128) cache.delete(cache.keys().next().value);
                cache.set(metadataPath, entry);
                setPhotoMetadata(entry);
            } catch { /* Metadata is optional, never display the previous photo's values. */ }
        }, 90);
        return () => { cancelled = true; clearTimeout(timer); };
    }, [metadataPath]);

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
            const isDeepMode = activeScanModeRef.current === 'deep_faces';
            if (batch.previews.size) {
                const paths = Object.fromEntries(batch.previews);
                setPreviewPaths((prev) => ({ ...prev, ...paths }));
            }
            if (batch.message) setStatusMessage(batch.message);
            if (!batch.results.size) return;
            const results = [...batch.results.values()];
            // Incremental merge only: never clear existing scanResults, photoFiles, or manual overrides.
            setScanResults((prev) => mergeScanResultsBatch(prev, results));
            for (const name of batch.results.keys()) {
                processed.add(name);
                if (isDeepMode) deepInspectCompletedFilesRef.current.add(name);
            }
            const names = [...processed];
            processedPhotosRef.current = names;
            setProcessedPhotos(names);
            if (isDeepMode) {
                const completedNames = [...deepInspectCompletedFilesRef.current];
                setDeepInspectCompletedFiles(completedNames);
                const targetTotal = activeScanOnlyFilesRef.current?.size || completedNames.length;
                setStatusMessage(`正在细查剩余人脸 (${completedNames.length}/${targetTotal})...`);
                return;
            }
            setScanProgress(names.length);
            setSelectedPhoto((prev) => prev || names[0]);
            setProjects((prev) => prev.map((project) => project.id === currentProjectId
                ? { ...project, status: 'processing', processedCount: names.length } : project));
        };

        const handleProcessUpdate = (data) => {
            if (!matchesTask(data)) return;
            const isDeepMode = activeScanModeRef.current === 'deep_faces';
            if (['preview', 'progress', 'extracting'].includes(data.type)) {
                if (!data.fileName) return;
                const batch = pendingUpdatesRef.current ??= {
                    taskId: data.taskId, projectPath: data.projectPath, timer: setTimeout(flush, 80),
                    previews: new Map(), results: new Map(),
                };
                if (data.previewPath && data.type === 'preview') batch.previews.set(data.fileName, data.previewPath);
                if (data.type === 'progress') {
                    batch.results.set(data.fileName, data);
                    batch.message = isDeepMode
                        ? `细查剩余人脸: ${data.fileName}`
                        : `分析: ${data.fileName}`;
                } else if (data.type === 'extracting') {
                    batch.message = isDeepMode
                        ? `提取预览以细查人脸: ${data.fileName}`
                        : `提取预览: ${data.fileName} (${data.current}/${data.total})`;
                }
                return;
            }
            if (data.type === 'start') {
                clearPendingUpdates();
                processed.clear();
                if (activeScanOnlyFilesRef.current) {
                    for (const name of processedPhotosRef.current) processed.add(name);
                }
                if (isDeepMode) {
                    deepInspectCompletedFilesRef.current = new Set();
                    setDeepInspectCompletedFiles([]);
                    const targetTotal = activeScanOnlyFilesRef.current?.size || data.total || 0;
                    setStatusMessage(`正在细查剩余人脸 (0/${targetTotal})...`);
                    return;
                }
                // A fast cancellation can otherwise leave a 'processing' card without a changed result.
                lastSnapshot.current = null;
                setStatusMessage(activeScanOnlyFilesRef.current ? '正在重试读取失败帧...' : '开始分析...');
                setScanProgress(processed.size);
                // Keep prior decisions visible until replacement results arrive.
                setIsScanning(true);
                setProjects((prev) => prev.map((project) => (
                    project.id === currentProjectId
                        ? { ...project, status: 'processing', processedCount: processed.size }
                        : project
                )));
                return;
            }

            if (!['done', 'complete', 'cancelled', 'error'].includes(data.type)) return;
            flush();
            const requestedFiles = activeScanOnlyFilesRef.current ? [...activeScanOnlyFilesRef.current] : [];
            const completedFiles = [...deepInspectCompletedFilesRef.current];
            const durationMs = deepInspectStartedAtRef.current ? Date.now() - deepInspectStartedAtRef.current : 0;

            activeScanTaskIdRef.current = null;
            activeScanProjectRef.current = null;
            activeScanOnlyFilesRef.current = null;
            activeScanModeRef.current = null;

            if (isDeepMode) {
                deepInspectCompletedFilesRef.current = new Set();
                deepInspectStartedAtRef.current = 0;
                setDeepInspectingFiles([]);
                setDeepInspectCompletedFiles([]);
                const status = data.type === 'cancelled'
                    ? 'cancelled'
                    : data.type === 'error'
                        ? 'error'
                        : 'done';
                setDeepInspectEvent({
                    id: Date.now(),
                    status,
                    requestedCount: requestedFiles.length,
                    completedCount: completedFiles.length,
                    requestedFiles,
                    completedFiles,
                    message: data.message || '',
                });
                Bridge.trackAnalytics({
                    event: 'face_deep_inspect',
                    status,
                    requestedCount: requestedFiles.length,
                    completedCount: completedFiles.length,
                    durationMs,
                });
                if (status === 'done') {
                    setStatusMessage(`已完成 ${completedFiles.length} 张照片的剩余人脸细查`);
                } else if (status === 'cancelled') {
                    setStatusMessage('已停止补查，已完成的结果已保留');
                } else {
                    setStatusMessage(`补查失败：${data.message || '请稍后重试'}`);
                }
                return;
            }

            if (data.type === 'done' || data.type === 'complete') {
                setIsScanning(false);
                setStatusMessage('筛选完成，可继续人工复核');
                return;
            }

            if (data.type === 'cancelled') {
                setIsScanning(false);
                setStatusMessage('筛选任务已中断，可继续处理');
                showPageToast('筛选任务已中断，可继续处理', { page: 'culling', tone: 'warning' });
                return;
            }

            if (data.type === 'error') {
                setIsScanning(false);
                setStatusMessage(`错误: ${data.message}`);
                showPageToast(`错误: ${data.message}`, { page: 'culling', tone: 'danger' });
            }
        };

        Bridge.onProcessUpdate(handleProcessUpdate);
        return () => {
            clearPendingUpdates();
            Bridge.removeProcessUpdateListeners();
        };
    }, [currentProjectId, currentProjectPath]);



    const selectProjectById = (projectId) => {
        const project = projects.find((item) => item.id === projectId);
        if (!project) return;
        if (project.id !== currentProjectId && hasUnsavedBurstDraftsRef.current > 0) {
            if (!window.confirm(`当前项目有 ${hasUnsavedBurstDraftsRef.current} 组未提交的连拍复核草稿，切换项目将丢弃这些草稿。继续切换吗？`)) {
                return;
            }
            hasUnsavedBurstDraftsRef.current = 0;
        }
        const lastOpenedAt = new Date().toISOString();
        setProjects((prev) => prev.map((item) => (
            item.id === projectId ? { ...item, lastOpenedAt, updatedAt: lastOpenedAt } : item
        )));
        setCurrentProjectId(project.id);
        setCurrentProjectPath(project.path);
    };

    const openProject = (projectId, jump = true, folderPath = null) => {
        selectProjectById(projectId);
        setActiveFolder(folderPath);
        if (jump) setActivePage('culling');
    };

    const resetProjectContext = () => {
        setScanResults([]);
        setPhotoFiles([]);
        setProcessedPhotos([]);
        processedPhotosRef.current = [];
        setSelectedPhoto('');
        setOverrides({});
        setBurstReviews({});
        hasUnsavedBurstDraftsRef.current = 0;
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
            setBurstReviews({});
            hasUnsavedBurstDraftsRef.current = 0;
            setPhotoMetadata(null);
        }
        setStatusMessage(`已删除项目记录：${target.name}`);
    };

    const handleUpdateProjectMeta = async (projectId, patch) => {
        const target = projects.find((project) => project.id === projectId);
        if (!target) return;
        const cleanPatch = {
            ...(patch.name ? { name: patch.name.trim() } : {}),
            ...(patch.type ? { type: patch.type } : {}),
        };
        if (!cleanPatch.name && !cleanPatch.type) return;
        try {
            if (!target.path.startsWith('/mock/')) {
                await Bridge.updateProjectMeta(target.path, cleanPatch);
            }
            setProjects((prev) => prev.map((project) => (
                project.id === projectId
                    ? { ...project, ...cleanPatch, updatedAt: new Date().toISOString() }
                    : project
            )));
            setStatusMessage(`已更新项目信息：${cleanPatch.name || target.name}`);
        } catch (error) {
            setStorageError(`更新项目失败：${error?.message || '请稍后重试'}`);
        }
    };

    const resolvedShortcuts = useMemo(
        () => resolveKeybindings(
            preferences.general?.shortcutScheme,
            preferences.general?.shortcutPlatform,
            preferences.general?.customKeybindings
        ),
        [
            preferences.general?.shortcutScheme,
            preferences.general?.shortcutPlatform,
            preferences.general?.customKeybindings,
        ]
    );

    useEffect(() => {
        const onKey = (event) => {
            if (event.isComposing) return;
            if ((event.metaKey || event.ctrlKey) && event.key === '\\') {
                event.preventDefault();
                setSidebarCollapsed((v) => !v);
                return;
            }
            if (activePage === 'culling') return;
            if (event.target?.closest?.('input, textarea, select, [contenteditable="true"], [data-keybind-trigger="true"]')) return;
            if (matchesBinding(event, resolvedShortcuts.bindings.shortcuts)) {
                event.preventDefault();
                setShowShortcuts((v) => !v);
            } else if (event.key === 'Escape' && showShortcuts) {
                event.preventDefault();
                setShowShortcuts(false);
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [showShortcuts, activePage, resolvedShortcuts]);

    const importFolderPath = async (folderPath, targetProject = null) => {
        if (!folderPath) return;

        const scan = await Bridge.scanFiles(folderPath, ['raw', 'jpg', 'png']).catch(error => ({ error: error.message }));
        if (!Array.isArray(scan?.files)) {
            setStorageError(scan?.error || '读取照片目录失败');
            return;
        }
        if (!scan.files.length) {
            setStorageError('此目录中没有支持的照片，请选择含 RAW、JPG 或 PNG 的文件夹。');
            return;
        }
        const existing = projects.find(project => project.path === folderPath);
        if (existing) {
            setListing({ path: folderPath, files: scan.files });
            selectProjectById(existing.id);
            setActivePage(shouldAutoOpenCulling ? 'culling' : 'overview');
            return;
        }
        const nextTargetProject = targetProject || ensureProjectForPath(folderPath);
        const updatedProject = {
            ...nextTargetProject,
            id: createProjectId(folderPath),
            path: folderPath,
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

        if (targetProject) {
            if (!targetProject.path.startsWith('/mock/') &&
                !window.confirm(`重新关联「${targetProject.name}」到 ${folderPath}？同名照片将沿用人工判定和星级，并重新质检。`)) return;
            try {
                if (targetProject.path === currentProjectPath) await pendingSave.current?.save();
                await Bridge.relinkProject(targetProject.path, folderPath, updatedProject, scan.files);
            } catch (error) {
                setStorageError(`关联失败，原项目已保留。
${error.message}`);
                return;
            }
        }
        setListing({ path: folderPath, files: scan.files });
        setProjects(prev => prev.map(project => project.path === nextTargetProject.path ? updatedProject : project));
        setCurrentProjectId(updatedProject.id);
        setCurrentProjectPath(updatedProject.path);
        setActivePage(shouldAutoOpenCulling ? 'culling' : 'overview');
        setStatusMessage(`已为 ${updatedProject.name} 导入 ${scan?.total || 0} 张照片`);
    };

    const importPhotosIntoProject = async (targetProject = null) => {
        const result = await Bridge.selectFolder();
        if (!result?.success || !result.path) return;
        await importFolderPath(result.path, targetProject);
    };

    const handleGlobalDragEnter = (event) => {
        if (!event.dataTransfer?.types?.includes('Files')) return;
        event.preventDefault();
        dragDepthRef.current += 1;
        setIsFileDragging(true);
    };

    const handleGlobalDragOver = (event) => {
        if (!event.dataTransfer?.types?.includes('Files')) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'copy';
    };

    const handleGlobalDragLeave = (event) => {
        if (!event.dataTransfer?.types?.includes('Files')) return;
        event.preventDefault();
        dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
        if (dragDepthRef.current === 0) setIsFileDragging(false);
    };

    const handleGlobalDrop = async (event) => {
        if (!event.dataTransfer?.types?.includes('Files')) return;
        event.preventDefault();
        dragDepthRef.current = 0;
        setIsFileDragging(false);
        const firstFile = event.dataTransfer.files?.[0];
        const rawPath = firstFile?.path;
        if (!rawPath) return;
        const resolved = await Bridge.resolveDroppedPath(rawPath);
        if (resolved?.success && resolved.path) {
            await importFolderPath(resolved.path, null);
        } else {
            setStorageError(resolved?.reason || '无法识别拖入的目录');
        }
    };

    const handleImportPhotos = async (projectId = null) => {
        const targetProject = projectId
            ? projects.find((project) => project.id === projectId)
            : null;
        if (targetProject?.directoryExists && !targetProject.path.startsWith('/mock/')) {
            await importFolderPath(targetProject.path);
            return;
        }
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
        setPreferences({ ...DEFAULT_PREFERENCES });
        setFilterConfig((prev) => ({
            ...prev,
            scoreRange: scoreRangeForPreset(DEFAULT_PREFERENCES.general.defaultScorePreset),
        }));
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

    const handleStartScan = (path, threshold, formatFilter, aiConfig, options = {}) => {
        if (!currentProject || path !== loadedProjectPath || path !== currentProjectPath || activeScanTaskIdRef.current) return;
        if (!Bridge.isElectron()) {
            setStatusMessage('请在桌面应用中启动扫描');
            return;
        }
        const taskId = `scan-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        const onlyFiles = Array.isArray(options?.onlyFiles) && options.onlyFiles.length ? options.onlyFiles : null;
        clearPendingUpdates();
        activeScanTaskIdRef.current = taskId;
        activeScanProjectRef.current = path;
        activeScanOnlyFilesRef.current = onlyFiles ? new Set(onlyFiles) : null;
        activeScanModeRef.current = onlyFiles ? 'retry' : 'full';
        setStatusMessage(onlyFiles ? `正在重试读取 ${onlyFiles.length} 个文件...` : '正在初始化...');
        setIsScanning(true);
        try {
            Bridge.startProcess(path, threshold, formatFilter, aiConfig, taskId, onlyFiles ? { ...options, onlyFiles } : options);
        } catch (error) {
            clearPendingUpdates();
            setStatusMessage(`无法启动扫描：${error.message}`);
            setIsScanning(false);
            activeScanTaskIdRef.current = null;
            activeScanProjectRef.current = null;
            activeScanOnlyFilesRef.current = null;
            activeScanModeRef.current = null;
        }
    };

    const handleInspectRemainingFaces = (fileNames = []) => {
        const targetFiles = [...new Set((Array.isArray(fileNames) ? fileNames : [fileNames]).filter((name) => typeof name === 'string' && name.trim()))];
        if (!targetFiles.length) return false;
        if (!currentProject || !currentProjectPath || currentProjectPath !== loadedProjectPath) return false;
        if (activeScanTaskIdRef.current) return false;
        if (!Bridge.isElectron()) {
            setDeepInspectEvent({
                id: Date.now(),
                status: 'error',
                requestedCount: targetFiles.length,
                completedCount: 0,
                requestedFiles: targetFiles,
                completedFiles: [],
                message: '请在桌面应用中继续细查剩余人脸',
            });
            return false;
        }
        const taskId = `deep-faces-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        clearPendingUpdates();
        activeScanTaskIdRef.current = taskId;
        activeScanProjectRef.current = currentProjectPath;
        activeScanOnlyFilesRef.current = new Set(targetFiles);
        activeScanModeRef.current = 'deep_faces';
        deepInspectCompletedFilesRef.current = new Set();
        deepInspectStartedAtRef.current = Date.now();
        setDeepInspectingFiles(targetFiles);
        setDeepInspectCompletedFiles([]);
        setStatusMessage(`正在细查剩余人脸 (0/${targetFiles.length})...`);
        try {
            Bridge.startProcess(
                currentProjectPath,
                filterConfig.scoreRange.max,
                DEFAULT_FILTER_CONFIG.fileTypes,
                null,
                taskId,
                { onlyFiles: targetFiles, inspectAllFaces: true }
            );
            return true;
        } catch (error) {
            clearPendingUpdates();
            activeScanTaskIdRef.current = null;
            activeScanProjectRef.current = null;
            activeScanOnlyFilesRef.current = null;
            activeScanModeRef.current = null;
            deepInspectCompletedFilesRef.current = new Set();
            deepInspectStartedAtRef.current = 0;
            setDeepInspectingFiles([]);
            setDeepInspectCompletedFiles([]);
            setStatusMessage(`补查失败：${error.message}`);
            setDeepInspectEvent({
                id: Date.now(),
                status: 'error',
                requestedCount: targetFiles.length,
                completedCount: 0,
                requestedFiles: targetFiles,
                completedFiles: [],
                message: error.message || '无法启动补查',
            });
            return false;
        }
    };

    const handleCancelDeepInspect = () => {
        if (activeScanModeRef.current !== 'deep_faces') return;
        Bridge.cancelProcess();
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

    const applyBurstReviewsBatch = (patchReviews) => {
        setBurstReviews((prev) => {
            const next = { ...prev };
            for (const [fingerprint, value] of Object.entries(patchReviews)) {
                if (value == null) delete next[fingerprint];
                else next[fingerprint] = value;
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
        defaultExportStrategy: preferences.storage?.defaultExportStrategy || 'manual',
        defaultExportDir: preferences.storage?.defaultExportDir || '',
    }), [filterConfig, preferences]);

    const currentPhotosList = useMemo(
        () => listedFiles || (loadedProjectPath === currentProjectPath ? photoFiles : []),
        [listedFiles, loadedProjectPath, currentProjectPath, photoFiles]
    );

    const handleBackfillCameraMetadata = async () => {
        if (!currentProjectPath || currentProjectPath.startsWith('/mock/') || !currentPhotosList.length || isBackfillingCameraMeta) return;
        setIsBackfillingCameraMeta(true);
        try {
            const res = await Bridge.getBatchCameraMetadata(currentProjectPath, currentPhotosList);
            if (!res?.success) {
                showPageToast(res?.error || '读取机身 EXIF 失败', { page: 'culling', tone: 'danger' });
                return;
            }
            const items = res.items || {};
            const camerasFound = new Set();
            let updatedCount = 0;
            setScanResults((prev) => prev.map((entry) => {
                const meta = items[entry.fileName];
                if (!meta) return entry;
                if (meta.camera) camerasFound.add(meta.camera);
                const nextCaptured = Number.isFinite(meta.capturedAtMs) ? meta.capturedAtMs : entry.capturedAtMs;
                if (
                    meta.camera === entry.camera
                    && meta.cameraSerial === entry.cameraSerial
                    && meta.lens === entry.lens
                    && nextCaptured === entry.capturedAtMs
                ) {
                    return entry;
                }
                updatedCount += 1;
                return {
                    ...entry,
                    camera: meta.camera || entry.camera || null,
                    cameraSerial: meta.cameraSerial || entry.cameraSerial || null,
                    lens: meta.lens || entry.lens || null,
                    capturedAtMs: nextCaptured,
                };
            }));
            showPageToast(
                camerasFound.size > 0
                    ? `已更新 ${updatedCount} 张照片的机身与时间线信息（识别到 ${camerasFound.size} 台机身）`
                    : `已扫描 ${Object.keys(items).length} 张照片，未检出相机型号 EXIF`,
                { page: 'culling', tone: 'info' }
            );
        } catch (error) {
            showPageToast(`读取机身 EXIF 失败：${error?.message || '请稍后重试'}`, { page: 'culling', tone: 'danger' });
        } finally {
            setIsBackfillingCameraMeta(false);
        }
    };

    const resultsByFileMap = useMemo(
        () => resultMapFromScanResults(scanResults),
        [scanResults]
    );

    const folderIndex = useMemo(
        () => buildFolderIndex(currentPhotosList, resultsByFileMap, overrides),
        [currentPhotosList, resultsByFileMap, overrides]
    );

    useEffect(() => {
        if (
            activeFolder !== null &&
            loadedProjectPath === currentProjectPath &&
            currentPhotosList.length > 0 &&
            !folderIndex.byPath.has(activeFolder)
        ) {
            setActiveFolder(null);
        }
    }, [activeFolder, folderIndex, loadedProjectPath, currentProjectPath, currentPhotosList.length]);

    const clearGlass = Boolean(preferences.general?.clearGlass);
    const isMacElectron = Bridge.isElectron() && detectPlatform() === 'mac';
    const [sidebarCollapsed, setSidebarCollapsed] = useState(false);

    return (
        <div
            className={`relative flex h-screen overflow-hidden text-app-text ${isMacElectron && clearGlass ? 'bg-transparent' : 'bg-page'}`}
            onDragEnter={handleGlobalDragEnter}
            onDragOver={handleGlobalDragOver}
            onDragLeave={handleGlobalDragLeave}
            onDrop={handleGlobalDrop}
        >
            {isFileDragging && (
                <div className="pointer-events-none fixed inset-0 z-[70] flex items-center justify-center bg-[#09090B]/85 backdrop-blur-sm">
                    <div className="relative flex flex-col items-center justify-center rounded-[6px] border border-accent/55 bg-card px-12 py-10 text-center shadow-2xl">
                        <span className="absolute left-2.5 top-2.5 h-3.5 w-3.5 border-l-[1.5px] border-t-[1.5px] border-accent" />
                        <span className="absolute right-2.5 top-2.5 h-3.5 w-3.5 border-r-[1.5px] border-t-[1.5px] border-accent" />
                        <span className="absolute bottom-2.5 left-2.5 h-3.5 w-3.5 border-b-[1.5px] border-l-[1.5px] border-accent" />
                        <span className="absolute bottom-2.5 right-2.5 h-3.5 w-3.5 border-b-[1.5px] border-r-[1.5px] border-accent" />
                        <div className="font-mono text-[10px] uppercase tracking-[0.2em] text-accent">DROP FOLDER TO IMPORT</div>
                        <div className="mt-2 text-base font-semibold text-app-text">松手即刻导入照片目录</div>
                        <div className="mt-1 text-xs text-app-text-secondary">支持 RAW / JPG / PNG · 导入后立即可选，后台多核离线质检</div>
                    </div>
                </div>
            )}

            {activePage !== 'culling' && (
                <RightDrawer
                    open={showShortcuts}
                    onClose={() => setShowShortcuts(false)}
                    title="暗房快捷键速查"
                    subtitle={`${resolvedShortcuts.platform === 'mac' ? 'macOS' : 'Windows'} · ${SHORTCUT_PRESETS[resolvedShortcuts.scheme]?.name || 'Lightroom 标准'}${resolvedShortcuts.isCustomized ? '（已自定义）' : ''}`}
                    ariaLabel="快捷键速查"
                    width={380}
                >
                    <div className="divide-y divide-app-border/60 rounded-[5px] border border-app-border bg-input px-3">
                        {[
                            [
                                `${formatBindingText(resolvedShortcuts.bindings.keep, resolvedShortcuts.platform)} / ${formatBindingText(resolvedShortcuts.bindings.review, resolvedShortcuts.platform)} / ${formatBindingText(resolvedShortcuts.bindings.reject, resolvedShortcuts.platform)}`,
                                '保留 / 待定 / 淘汰',
                            ],
                            ['1 - 5 / 0', '打星 / 清除星级'],
                            [formatBindingText(resolvedShortcuts.bindings.flag, resolvedShortcuts.platform), '切换旗标'],
                            [formatBindingText(resolvedShortcuts.bindings.undo, resolvedShortcuts.platform), '撤销最近一次判定'],
                            [formatBindingText(resolvedShortcuts.bindings.grid, resolvedShortcuts.platform), '切换接触印相网格与单张'],
                            [formatBindingText(resolvedShortcuts.bindings.lightbox, resolvedShortcuts.platform), '打开 / 关闭全屏灯箱'],
                            [formatBindingText(resolvedShortcuts.bindings.zoom, resolvedShortcuts.platform), '1:1 原始像素放大 / 还原'],
                            [formatBindingText(resolvedShortcuts.bindings.faceCycle, resolvedShortcuts.platform), '轮切聚焦合影人脸眼部'],
                            [formatBindingText(resolvedShortcuts.bindings.faceBoxes, resolvedShortcuts.platform), '开关画面 AF 人脸对焦框'],
                            [formatBindingText(resolvedShortcuts.bindings.deepMatte, resolvedShortcuts.platform), '切换中性暗灰 / 纯黑遮幅'],
                            [formatBindingText(resolvedShortcuts.bindings.compare, resolvedShortcuts.platform), '进入 / 退出双图同步对比'],
                            [`Shift / ${resolvedShortcuts.platform === 'mac' ? '⌘' : 'Ctrl'} 点击`, '区间连选 / 跳选批量判片'],
                        ].map(([k, desc]) => (
                            <div key={desc} className="flex items-center justify-between gap-2 py-2 text-xs">
                                <span className="text-app-text-secondary">{desc}</span>
                                <kbd className="kbd-cap text-app-text">{k}</kbd>
                            </div>
                        ))}
                    </div>
                </RightDrawer>
            )}

            <Sidebar
                activePage={activePage}
                onNavigate={navigateToPage}
                onOpenShortcuts={() => setShowShortcuts(true)}
                hasUpdateAvailable={updateState?.status === 'available' || updateState?.status === 'downloaded'}
                clearGlass={clearGlass}
                collapsed={sidebarCollapsed}
                onToggleCollapse={() => setSidebarCollapsed((v) => !v)}
                projects={projects}
                currentProjectId={currentProjectId}
                onSelectProject={(projectId) => {
                    selectProjectById(projectId);
                    navigateToPage('culling');
                }}
                onQuickImport={handleCreateProjectAndImport}
                folderIndex={folderIndex}
                activeFolder={activeFolder}
                onSelectFolder={(folderPath) => {
                    setActiveFolder(folderPath);
                    if (activePage !== 'culling') navigateToPage('culling');
                }}
            />

            <div className="flex min-w-0 flex-1 flex-col overflow-hidden bg-page">
                {activePage !== 'culling' ? (
                    <Header
                        runtimeStatus={runtimeStatus}
                        sidebarCollapsed={sidebarCollapsed}
                        onToggleSidebar={() => setSidebarCollapsed((v) => !v)}
                        isMacElectron={isMacElectron}
                    />
                ) : null}

                <div className="min-w-0 flex-1 overflow-hidden bg-page">
                    {activePage === 'overview' ? (
                        <ProjectOverviewPage
                            projects={projects}
                            currentProjectId={currentProjectId}
                            defaultSort={preferences.general?.overviewSort || 'updated_desc'}
                            onChangeSort={(overviewSort) => handleChangeGeneralPreference({ overviewSort })}
                            onCreateProject={handleCreateProject}
                            onCreateProjectAndImport={handleCreateProjectAndImport}
                            onImportToProject={handleImportPhotos}
                            onOpenProject={openProject}
                            onDeleteProject={handleDeleteProject}
                            onUpdateProjectMeta={handleUpdateProjectMeta}
                            pageToast={pageToast?.page === 'overview' ? pageToast : null}
                            onDismissToast={() => setPageToast(null)}
                        />
                    ) : null}

                    {activePage === 'culling' ? (
                        <PhotoCullingPage
                            key={currentProjectPath}
                            projectLoaded={loadedProjectPath === currentProjectPath}
                            shortcutScheme={preferences.general.shortcutScheme}
                            shortcutPlatform={resolvedShortcuts.platform}
                            keybindings={resolvedShortcuts.bindings}
                            customKeybindings={preferences.general.customKeybindings}
                            shortcutsCustomized={resolvedShortcuts.isCustomized}
                            themeSyncMode={preferences.general.themeSyncMode}
                            onChangeGeneralPreference={handleChangeGeneralPreference}
                            onChangeStoragePreference={handleChangeStoragePreference}
                            shortcutsOpen={showShortcuts}
                            onSetShortcutsOpen={setShowShortcuts}
                            pageToast={pageToast?.page === 'culling' ? pageToast : null}
                            onDismissPageToast={() => setPageToast(null)}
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
                            photos={currentPhotosList}
                            folderIndex={folderIndex}
                            activeFolder={activeFolder}
                            onSelectFolder={setActiveFolder}
                            selectedPhoto={selectedPhoto}
                            onSelectPhoto={setSelectedPhoto}
                            overrides={overrides}
                            applyOverridesBatch={applyOverridesBatch}
                            burstReviews={burstReviews}
                            applyBurstReviewsBatch={applyBurstReviewsBatch}
                            deliverables={deliverables}
                            setDeliverables={setDeliverables}
                            cameraOffsets={cameraOffsets}
                            setCameraOffsets={setCameraOffsets}
                            personOverrides={personOverrides}
                            setPersonOverrides={setPersonOverrides}
                            sceneOverrides={sceneOverrides}
                            setSceneOverrides={setSceneOverrides}
                            isBackfillingCameraMeta={isBackfillingCameraMeta}
                            onBackfillCameraMetadata={handleBackfillCameraMetadata}
                            onDraftCountChange={(count) => { hasUnsavedBurstDraftsRef.current = count; }}
                            onStartScan={handleStartScan}
                            onInspectRemainingFaces={handleInspectRemainingFaces}
                            onCancelDeepInspect={handleCancelDeepInspect}
                            deepInspectingFiles={deepInspectingFiles}
                            deepInspectCompletedFiles={deepInspectCompletedFiles}
                            isDeepInspecting={isDeepInspecting}
                            deepInspectEvent={deepInspectEvent}
                            scanProgress={scanProgress}
                            onCancelScan={() => Bridge.cancelProcess()}
                            onImportFolder={() => handleImportPhotos(currentProject?.path.startsWith('/mock/') ? currentProject.id : null)}
                            isScanning={isScanning}
                            statusMessage={statusMessage}
                            photoMetadata={photoMetadata?.path === metadataPath ? photoMetadata.value : null}
                            sidebarCollapsed={sidebarCollapsed}
                            onToggleSidebar={() => setSidebarCollapsed((v) => !v)}
                            isMacElectron={isMacElectron}
                        />
                    ) : null}

                    {activePage === 'preferences' ? (
                        <PreferencesPage
                            preferences={preferences}
                            runtimeStatus={runtimeStatus}
                            updateState={updateState}
                            storageInfo={{ ...storageInfo, projectCount: projects.length, recentProjectPath: currentProjectPath || recentProject?.path }}
                            onChangeGeneralPreference={handleChangeGeneralPreference}
                            onChangeStoragePreference={handleChangeStoragePreference}
                            onRestoreDefaults={handleRestorePreferences}
                            pageToast={pageToast?.page === 'preferences' ? pageToast : null}
                            onDismissToast={() => setPageToast(null)}
                        />
                    ) : null}
                </div>
            </div>
        </div>
    );
}
