import React, { useEffect, useMemo, useState } from 'react';
import Header from '../shared/layout/Header';
import Sidebar from '../shared/navigation/Sidebar';
import ProjectOverviewPage from '../features/project-overview/ProjectOverviewPage';
import PhotoCullingPage from '../features/photo-culling/PhotoCullingPage';
import PreferencesPage from '../features/preferences/PreferencesPage';
import { Bridge } from '../shared/bridge/electron-bridge';
import { addProcessedFile, buildStats, mergeScanResult, resultMapFromScanResults } from '../shared/results/photo-results';

const STORAGE_KEYS = {
    theme: 'visioncull-theme',
};

const DEFAULT_PREFERENCES = {
    general: {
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

function projectMetaEquals(a, b) {
    return a.id === b.id
        && a.path === b.path
        && a.name === b.name
        && a.type === b.type
        && a.status === b.status
        && a.importedAt === b.importedAt
        && a.dateLabel === b.dateLabel
        && a.photoCount === b.photoCount
        && a.processedCount === b.processedCount
        && a.coverPreview === b.coverPreview
        && a.updatedAt === b.updatedAt
        && a.lastOpenedAt === b.lastOpenedAt
        && a.directoryExists === b.directoryExists
        && JSON.stringify(a.result || null) === JSON.stringify(b.result || null);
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
        if (!currentProjectPath) {
            setScanResults([]);
            setPhotoFiles([]);
            setProcessedPhotos([]);
            setSelectedPhoto('');
            setOverrides({});
            setPhotoMetadata(null);
            setLoadedProjectPath('');
            return;
        }

        let mounted = true;
        setLoadedProjectPath('');
        setScanResults([]);
        setPhotoFiles([]);
        setProcessedPhotos([]);
        setSelectedPhoto('');
        setOverrides({});
        setPhotoMetadata(null);

        Bridge.getProjectState(currentProjectPath).then((savedProject) => {
            if (!mounted) return;
            if (!savedProject) {
                setLoadedProjectPath(currentProjectPath);
                return;
            }

            setScanResults(Array.isArray(savedProject.scanResults) ? savedProject.scanResults : []);
            const nextPhotoFiles = Array.isArray(savedProject.photoFiles)
                ? savedProject.photoFiles
                : (Array.isArray(savedProject.processedPhotos) ? savedProject.processedPhotos : []);
            setPhotoFiles(nextPhotoFiles);
            const nextProcessedPhotos = Array.isArray(savedProject.processedPhotos) ? savedProject.processedPhotos : [];
            setProcessedPhotos(nextProcessedPhotos);
            setSelectedPhoto((prev) => {
                if (prev && nextPhotoFiles.includes(prev)) return prev;
                return nextPhotoFiles[0] || '';
            });
            setOverrides(savedProject.overrides && typeof savedProject.overrides === 'object' ? savedProject.overrides : {});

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
        }).catch(() => {
            if (!mounted) return;
            setScanResults([]);
            setPhotoFiles([]);
            setProcessedPhotos([]);
            setSelectedPhoto('');
            setOverrides({});
            setPhotoMetadata(null);
            setLoadedProjectPath(currentProjectPath);
        });

        return () => {
            mounted = false;
        };
    }, [currentProjectPath]);

    useEffect(() => {
        if (!projectStateHydrated || !currentProjectPath || loadedProjectPath !== currentProjectPath || isScanning || !currentProject) return;

        const resultsByFile = resultMapFromScanResults(scanResults);
        const visiblePhotos = photoFiles.length ? photoFiles : processedPhotos;
        const stats = buildStats(visiblePhotos, resultsByFile, overrides);
        const totalPhotoCount = visiblePhotos.length || currentProject.photoCount || 0;
        const analyzedCount = scanResults.length;
        const nextStatus = analyzedCount === 0
            ? currentProject.status
            : (totalPhotoCount > 0 && analyzedCount >= totalPhotoCount ? 'completed' : currentProject.status);
        const projectMeta = {
            ...currentProject,
            status: nextStatus,
            processedCount: analyzedCount,
            photoCount: totalPhotoCount,
            updatedAt: new Date().toISOString(),
            coverPreview: currentProject.coverPreview
                || (scanResults[0]?.previewPath ? `local://${scanResults[0].previewPath}` : null)
                || (visiblePhotos[0] ? `local://${currentProjectPath}/${visiblePhotos[0]}` : null),
            result: {
                selectedCount: stats.keep,
                rejectedCount: stats.reject,
                pendingCount: Math.max(0, stats.total - stats.keep - stats.reject),
                averageScore: Math.round(scanResults.reduce((sum, item) => sum + getResultScore(item), 0) / Math.max(1, scanResults.length)),
                retentionRate: stats.total ? Math.round((stats.keep / stats.total) * 100) : 0,
            },
        };

        setProjects((prev) => prev.map((project) => {
            if (project.id !== currentProject.id) return project;
            return projectMetaEquals(project, projectMeta) ? project : projectMeta;
        }));

        void Bridge.saveProjectState(currentProjectPath, {
            projectMeta,
            preferences,
            filterConfig,
            photoFiles,
            processedPhotos,
            scanResults,
            overrides,
        });
    }, [projectStateHydrated, loadedProjectPath, currentProjectPath, currentProject, isScanning, preferences, filterConfig, photoFiles, processedPhotos, scanResults, overrides]);

    useEffect(() => {
        if (!currentProject || !selectedPhoto) {
            setPhotoMetadata(null);
            return;
        }

        let mounted = true;
        const filePath = `${currentProject.path}/${selectedPhoto}`;
        Bridge.getPhotoMetadata(filePath).then((result) => {
            if (!mounted) return;
            setPhotoMetadata(result?.success ? result.metadata : null);
        }).catch(() => {
            if (mounted) setPhotoMetadata(null);
        });

        return () => {
            mounted = false;
        };
    }, [currentProject, selectedPhoto]);

    useEffect(() => {
        if (photoFiles.length === 0) {
            setSelectedPhoto('');
            return;
        }

        setSelectedPhoto((prev) => {
            if (prev && photoFiles.includes(prev)) return prev;
            return photoFiles[0];
        });
    }, [photoFiles]);

    useEffect(() => {
        if (!Bridge.isElectron()) return;

        const handleProcessUpdate = (data) => {
            if (data.type === 'start') {
                setStatusMessage('开始分析...');
                setProcessedPhotos([]);
                setSelectedPhoto('');
                setScanResults([]);
                setOverrides({});
                setIsScanning(true);
                setProjects((prev) => prev.map((project) => (
                    project.id === currentProjectId
                        ? { ...project, status: 'processing', processedCount: 0 }
                        : project
                )));
                return;
            }

            if (data.type === 'extracting') {
                setStatusMessage(`提取预览: ${data.fileName} (${data.current}/${data.total})`);
                return;
            }

            if (data.type === 'progress') {
                setScanResults((prev) => mergeScanResult(prev, data));
                setProcessedPhotos((prev) => {
                    const nextPhotos = addProcessedFile(prev, data.fileName);
                    setSelectedPhoto((currentSelectedPhoto) => currentSelectedPhoto || data.fileName);
                    return nextPhotos;
                });
                setStatusMessage(`分析: ${data.fileName}`);
                setProjects((prev) => prev.map((project) => (
                    project.id === currentProjectId
                        ? { ...project, status: 'processing', processedCount: Math.min(project.photoCount || 0, (project.processedCount || 0) + 1) }
                        : project
                )));
                return;
            }

            if (data.type === 'done') {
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
        return () => Bridge.removeProcessUpdateListeners();
    }, [currentProjectId]);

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
        resetProjectContext();
        setPhotoFiles(Array.isArray(scan?.files) ? scan.files : []);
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
        if (!currentProject) return;

        setStatusMessage('正在初始化...');
        setCurrentProjectPath(path);
        Bridge.startProcess(path, threshold, formatFilter, aiConfig);
    };

    const cullingConfig = useMemo(() => ({
        ...filterConfig,
        defaultExportStrategy: preferences.storage?.defaultExportStrategy || 'project-output',
    }), [filterConfig, preferences]);

    return (
        <div className="h-screen overflow-hidden bg-page text-app-text">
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
                            projects={projects}
                            currentProject={currentProject}
                            currentProjectId={currentProjectId}
                            runtimeStatus={runtimeStatus}
                            onSelectProject={selectProjectById}
                            config={cullingConfig}
                            onConfigChange={handleFilterConfigChange}
                            scanResults={scanResults}
                            photos={photoFiles}
                            selectedPhoto={selectedPhoto}
                            onSelectPhoto={setSelectedPhoto}
                            overrides={overrides}
                            setOverrides={setOverrides}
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
