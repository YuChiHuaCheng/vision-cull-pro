const { createHash } = require('crypto');
const fs = require('fs');
const path = require('path');
const { upgradeLegacyLocalResult } = require('./services/photo-scoring');

const STORE_FILE = 'project-state.json';
const DATA_DIR = 'project-data';
const SCHEMA_VERSION = 2;

const HEAVY_KEYS = [
    'scanResults',
    'photoFiles',
    'processedPhotos',
    'overrides',
    'photoMeta',
    'burstReviews',
    'deliverables',
    'cameraOffsets',
    'personOverrides',
    'sceneOverrides',
];

function projectFileHash(projectPath) {
    return createHash('sha1').update(String(projectPath || '')).digest('hex').slice(0, 24);
}

function hasHeavyPayload(project) {
    if (!project || typeof project !== 'object') return false;
    return HEAVY_KEYS.some((key) => project[key] !== undefined);
}

function extractSummary(project) {
    if (!project || typeof project !== 'object') return project;
    const { projectPath, projectMeta, updatedAt, importedAt } = project;
    if (projectMeta) {
        return {
            projectPath,
            projectMeta,
            ...(updatedAt !== undefined && { updatedAt }),
            ...(importedAt !== undefined && { importedAt }),
        };
    }
    const copy = { ...project };
    for (const key of HEAVY_KEYS) delete copy[key];
    return copy;
}

function readJsonFile(fsModule, filePath, { quarantineCorrupt = false } = {}) {
    let raw;
    try {
        raw = fsModule.readFileSync(filePath, 'utf8');
    } catch (error) {
        if (error.code === 'ENOENT') return { exists: false, data: null };
        throw error;
    }
    if (!raw) return { exists: true, data: null };

    try {
        return { exists: true, data: JSON.parse(raw) };
    } catch (error) {
        if (!quarantineCorrupt) {
            console.error('[ProjectState] Corrupt project data file:', filePath, error.message);
            return { exists: true, data: null, corrupt: true };
        }
        const backupPath = `${filePath}.corrupt-${Date.now()}.bak`;
        try {
            if (fsModule.existsSync(backupPath)) throw new Error('Backup already exists');
            fsModule.renameSync(filePath, backupPath);
        } catch (cause) {
            console.error('[ProjectState] Corrupt JSON, backup failed:', filePath, cause);
            throw Object.assign(new Error('Project state backup failed', { cause }), {
                code: 'PROJECT_STATE_BACKUP_FAILED',
            });
        }
        console.error('[ProjectState] Corrupt JSON backed up to', backupPath, error.message);
        return { exists: false, data: null, corruptBackup: backupPath };
    }
}

function writeJsonAtomic(fsModule, filePath, payload) {
    fsModule.mkdirSync(path.dirname(filePath), { recursive: true });
    const tempPath = `${filePath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const fd = fsModule.openSync(tempPath, 'wx', 0o600);
    try {
        try {
            fsModule.writeFileSync(fd, JSON.stringify(payload), 'utf8');
            fsModule.fsyncSync?.(fd);
        } finally {
            fsModule.closeSync(fd);
        }
        fsModule.renameSync(tempPath, filePath);
    } catch (error) {
        try {
            fsModule.unlinkSync(tempPath);
        } catch (cleanupError) {
            console.warn('[ProjectState] Temp cleanup failed:', cleanupError.message);
        }
        throw error;
    }
}

function readIndexStore(fsModule, storePath) {
    const empty = { schemaVersion: SCHEMA_VERSION, recentProjectPath: '', preferences: undefined, projects: {} };
    const { data, corruptBackup } = readJsonFile(fsModule, storePath, { quarantineCorrupt: true });
    if (!data || typeof data !== 'object') {
        return corruptBackup ? { ...empty, corruptBackup } : empty;
    }
    return {
        schemaVersion: Number(data.schemaVersion) || 1,
        recentProjectPath: data.recentProjectPath || '',
        preferences: data.preferences,
        projects: data.projects && typeof data.projects === 'object' ? data.projects : {},
    };
}

function createProjectStateStore({ app, fsModule = fs, pathModule = path, onProjectsChanged }) {
    const userDataDir = app.getPath('userData');
    const storePath = pathModule.join(userDataDir, STORE_FILE);
    const dataDir = pathModule.join(userDataDir, DATA_DIR);

    function projectDataPath(projectPath) {
        return pathModule.join(dataDir, `${projectFileHash(projectPath)}.json`);
    }

    // Only retain a parsed index snapshot while the atomic index file is unchanged.
    let cached, stamp;
    function readIndex() {
        if (!fsModule.statSync) return readIndexStore(fsModule, storePath);
        const stat = fsModule.statSync(storePath, { throwIfNoEntry: false });
        const version = stat && [stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join('/');
        if (version && version === stamp) return cached;
        const state = readIndexStore(fsModule, storePath);
        stamp = state.corruptBackup ? null : version;
        cached = state;
        return state;
    }

    function readFullProject(projectPath, indexEntry = null) {
        const filePath = projectDataPath(projectPath);
        const { exists, data } = readJsonFile(fsModule, filePath, { quarantineCorrupt: false });
        if (exists && data && typeof data === 'object') {
            return data;
        }
        return indexEntry;
    }

    function commitIndex(indexState) {
        const summaryProjects = {};
        for (const [key, entry] of Object.entries(indexState.projects || {})) {
            // Transparently split any legacy inline project payload into its own file on write.
            if (hasHeavyPayload(entry)) {
                const filePath = projectDataPath(key);
                if (!fsModule.existsSync(filePath)) {
                    writeJsonAtomic(fsModule, filePath, entry);
                }
            }
            summaryProjects[key] = extractSummary(entry);
        }
        const normalized = {
            schemaVersion: SCHEMA_VERSION,
            recentProjectPath: indexState.recentProjectPath || '',
            ...(indexState.preferences !== undefined && { preferences: indexState.preferences }),
            projects: summaryProjects,
        };
        writeJsonAtomic(fsModule, storePath, normalized);
        cached = normalized;
        const stat = fsModule.statSync?.(storePath, { throwIfNoEntry: false });
        stamp = stat && [stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join('/');
        onProjectsChanged?.();
    }

    function withDirectoryStatus(projectState) {
        const projectPath = projectState?.projectPath || projectState?.projectMeta?.path || '';
        const photoCount = projectState?.projectMeta?.photoCount || projectState?.photoCount || 0;
        const directoryExists = !projectPath || projectPath.startsWith('/mock/') || photoCount === 0 || fsModule.existsSync(projectPath);
        return {
            ...projectState,
            projectMeta: projectState?.projectMeta
                ? { ...projectState.projectMeta, directoryExists }
                : projectState?.projectMeta,
            directoryExists,
        };
    }

    function summary(project) {
        return withDirectoryStatus(extractSummary(project));
    }

    function unlinkQuietly(filePath) {
        try {
            if (fsModule.existsSync(filePath)) fsModule.unlinkSync(filePath);
        } catch (error) {
            console.warn('[ProjectState] Failed removing stale project file:', filePath, error.message);
        }
    }

    return {
        getAppState() {
            const state = readIndex();
            const recentFull = state.recentProjectPath && Object.hasOwn(state.projects, state.recentProjectPath)
                ? readFullProject(state.recentProjectPath, state.projects[state.recentProjectPath])
                : null;
            return {
                ...(state.corruptBackup && { corruptBackup: state.corruptBackup }),
                recentProjectPath: state.recentProjectPath || '',
                preferences: state.preferences ?? recentFull?.preferences,
                projects: Object.values(state.projects || {}).map(summary),
                storageInfo: {
                    storePath,
                    projectDataDir: dataDir,
                    storageMode: 'split-v2',
                    userDataPath: userDataDir,
                    projectCount: Object.keys(state.projects).length,
                },
            };
        },

        listProjects() {
            const state = readIndex();
            return Object.values(state.projects || {}).map(summary).sort((a, b) => {
                const left = new Date(b?.updatedAt || b?.importedAt || 0).getTime();
                const right = new Date(a?.updatedAt || a?.importedAt || 0).getTime();
                return left - right;
            });
        },

        getProjectState(projectPath) {
            if (!projectPath) return null;
            const state = readIndex();
            if (!Object.hasOwn(state.projects, projectPath)) return null;
            const project = readFullProject(projectPath, state.projects[projectPath]);
            if (!project) return null;
            const withStatus = withDirectoryStatus(project);
            if (!Array.isArray(withStatus.scanResults) || !withStatus.scanResults.length) {
                return withStatus;
            }
            const defaultThreshold = Number(withStatus.preferences?.blurThreshold) || 200;
            let upgraded = false;
            const scanResults = withStatus.scanResults.map((entry) => {
                const next = upgradeLegacyLocalResult(entry, defaultThreshold);
                if (next !== entry) upgraded = true;
                return next;
            });
            return upgraded ? { ...withStatus, scanResults } : withStatus;
        },

        saveProjectState(projectPath, projectState) {
            if (!projectPath) {
                throw new Error('projectPath is required');
            }

            const previous = readIndex();
            const priorProject = Object.hasOwn(previous.projects, projectPath)
                ? readFullProject(projectPath, previous.projects[projectPath])
                : null;

            const priorReviews = priorProject?.burstReviews;
            const priorDeliverables = priorProject?.deliverables;
            const priorCameraOffsets = priorProject?.cameraOffsets;
            const priorPersonOverrides = priorProject?.personOverrides;
            const priorSceneOverrides = priorProject?.sceneOverrides;

            const nextFull = {
                ...projectState,
                ...(projectState.burstReviews == null && priorReviews && { burstReviews: priorReviews }),
                ...(projectState.deliverables == null && priorDeliverables && { deliverables: priorDeliverables }),
                ...(projectState.cameraOffsets == null && priorCameraOffsets && { cameraOffsets: priorCameraOffsets }),
                ...(projectState.personOverrides == null && priorPersonOverrides && { personOverrides: priorPersonOverrides }),
                ...(projectState.sceneOverrides == null && priorSceneOverrides && { sceneOverrides: priorSceneOverrides }),
                projectPath,
                updatedAt: new Date().toISOString(),
            };

            writeJsonAtomic(fsModule, projectDataPath(projectPath), nextFull);

            const nextProjects = { ...previous.projects, [projectPath]: extractSummary(nextFull) };
            commitIndex({
                recentProjectPath: projectPath,
                preferences: projectState.preferences ?? previous.preferences,
                projects: nextProjects,
            });
            return nextFull;
        },

        updateProjectMeta(projectPath, patch = {}) {
            const previous = readIndex();
            if (typeof projectPath !== 'string' || !Object.hasOwn(previous.projects, projectPath)) {
                return { success: false, error: '项目不存在' };
            }
            const changes = {};
            for (const key of ['name', 'type']) {
                if (!patch || !Object.hasOwn(patch, key)) continue;
                const value = patch[key];
                if (typeof value !== 'string' || !value.trim() || /[\x00-\x1f\x7f]/.test(value)) {
                    return { success: false, error: '无效的项目名称或拍摄类型' };
                }
                changes[key] = value.trim();
            }
            if (!Object.keys(changes).length) return { success: false, error: '未指定可更新字段' };

            const original = readFullProject(projectPath, previous.projects[projectPath]);
            const updatedAt = new Date().toISOString();
            const updated = original.projectMeta
                ? { ...original, updatedAt, projectMeta: { ...original.projectMeta, ...changes, updatedAt } }
                : { ...original, ...changes, updatedAt };

            writeJsonAtomic(fsModule, projectDataPath(projectPath), updated);
            commitIndex({
                ...previous,
                projects: { ...previous.projects, [projectPath]: extractSummary(updated) },
            });
            return { success: true, updatedAt };
        },

        relinkProject(from, to, projectMeta, files) {
            const previous = readIndex();
            if (!from || !to || Object.hasOwn(previous.projects, to)) throw new Error('目标目录已有项目');
            const original = Object.hasOwn(previous.projects, from)
                ? readFullProject(from, previous.projects[from])
                : null;
            if (!from.startsWith('/mock/')) {
                if (!original || fsModule.existsSync(from)) throw new Error('原目录状态已改变，请重新打开项目');
                const names = new Set(files);
                const originals = original.photoFiles || original.processedPhotos || [];
                if (originals.length && !originals.some(name => names.has(name))) {
                    throw new Error('未找到同名照片，请重新选择原项目目录或单独导入');
                }
            }
            if (!original) throw new Error('原项目记录不存在');

            // Retain user decisions by filename. Recompute file-derived data at the new location.
            const moved = {
                ...original,
                projectPath: to,
                projectMeta,
                updatedAt: new Date().toISOString(),
                photoFiles: files,
                processedPhotos: [],
                scanResults: [],
            };
            writeJsonAtomic(fsModule, projectDataPath(to), moved);
            const projects = { ...previous.projects, [to]: extractSummary(moved) };
            delete projects[from];
            commitIndex({
                preferences: previous.preferences,
                projects,
                recentProjectPath: to,
            });
            unlinkQuietly(projectDataPath(from));
            return { success: true };
        },

        deleteProjectState(projectPath) {
            if (!projectPath) {
                throw new Error('projectPath is required');
            }

            const previous = readIndex();
            const projects = { ...previous.projects };
            delete projects[projectPath];
            const recentProjectPath = previous.recentProjectPath === projectPath ? '' : previous.recentProjectPath;
            commitIndex({
                preferences: previous.preferences,
                recentProjectPath,
                projects,
            });
            unlinkQuietly(projectDataPath(projectPath));
            return { success: true };
        },

        getStorageInfo() {
            const state = readIndex();
            return {
                storePath,
                projectDataDir: dataDir,
                storageMode: 'split-v2',
                userDataPath: userDataDir,
                projectCount: Object.keys(state.projects || {}).length,
                ...(state.corruptBackup && { corruptBackup: state.corruptBackup }),
                recentProjectPath: state.recentProjectPath || '',
            };
        },
    };
}

module.exports = {
    createProjectStateStore,
};
