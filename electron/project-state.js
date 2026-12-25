const fs = require('fs');
const path = require('path');
const { upgradeLegacyLocalResult } = require('./services/photo-scoring');

const STORE_FILE = 'project-state.json';

function readStore(fsModule, storePath) {
    const empty = { recentProjectPath: '', projects: {} };
    let raw;
    try {
        raw = fsModule.readFileSync(storePath, 'utf8');
    } catch (error) {
        if (error.code === 'ENOENT') return empty;
        throw error;
    }
    if (!raw) return empty;

    let parsed;
    try {
        parsed = JSON.parse(raw);
    } catch (error) {
        const backupPath = `${storePath}.corrupt-${Date.now()}.bak`;
        try {
            // Quarantine once so repeated reads cannot fill the disk with backups.
            if (fsModule.existsSync(backupPath)) throw new Error('Backup already exists');
            fsModule.renameSync(storePath, backupPath);
        } catch (cause) {
            console.error('[ProjectState] Corrupt JSON, backup failed:', storePath, cause);
            throw Object.assign(new Error('Project state backup failed', { cause }), {
                code: 'PROJECT_STATE_BACKUP_FAILED',
            });
        }
        console.error('[ProjectState] Corrupt JSON backed up to', backupPath, error.message);
        return { ...empty, corruptBackup: backupPath };
    }
    return {
        recentProjectPath: parsed.recentProjectPath || '',
        projects: parsed.projects && typeof parsed.projects === 'object' ? parsed.projects : {},
    };
}

function writeStore(fsModule, storePath, nextState) {
    fsModule.mkdirSync(path.dirname(storePath), { recursive: true });
    const tempPath = `${storePath}.tmp-${process.pid}-${Date.now()}`;
    const fd = fsModule.openSync(tempPath, 'wx', 0o600);
    try {
        try {
            fsModule.writeFileSync(fd, JSON.stringify(nextState), 'utf8');
            fsModule.fsyncSync?.(fd);
        } finally {
            fsModule.closeSync(fd);
        }
        fsModule.renameSync(tempPath, storePath);
    } catch (error) {
        try {
            fsModule.unlinkSync(tempPath);
        } catch (cleanupError) {
            console.warn('[ProjectState] Temp cleanup failed:', cleanupError.message);
        }
        throw error;
    }
}

function createProjectStateStore({ app, fsModule = fs, pathModule = path, onProjectsChanged }) {
    const storePath = pathModule.join(app.getPath('userData'), STORE_FILE);

    // Only retain a parsed snapshot while the atomic store file is unchanged.
    let cached, stamp;
    function read() {
        if (!fsModule.statSync) return readStore(fsModule, storePath);
        const stat = fsModule.statSync(storePath, { throwIfNoEntry: false });
        const version = stat && [stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join('/');
        if (version && version === stamp) return cached;
        const state = readStore(fsModule, storePath);
        stamp = state.corruptBackup ? null : version;
        cached = state;
        return state;
    }

    function commit(state) {
        writeStore(fsModule, storePath, state);
        cached = state;
        const stat = fsModule.statSync?.(storePath, { throwIfNoEntry: false });
        stamp = stat && [stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join('/');
        onProjectsChanged?.();
    }

    function summary(project) {
        const { projectPath, projectMeta, updatedAt, importedAt } = project;
        if (projectMeta) return withDirectoryStatus({ projectPath, projectMeta, updatedAt, importedAt });
        const {
            scanResults, photoFiles, processedPhotos, overrides, photoMeta, burstReviews,
            deliverables, cameraOffsets, personOverrides, sceneOverrides, ...legacy
        } = project;
        return withDirectoryStatus(legacy);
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

    return {
        getAppState() {
            const state = read();
            return {
                ...(state.corruptBackup && { corruptBackup: state.corruptBackup }),
                recentProjectPath: state.recentProjectPath || '',
                preferences: state.projects[state.recentProjectPath]?.preferences,
                projects: Object.values(state.projects || {}).map(summary),
                storageInfo: { storePath, userDataPath: app.getPath('userData'), projectCount: Object.keys(state.projects).length },
            };
        },

        listProjects() {
            const state = read();
            return Object.values(state.projects || {}).map(summary).sort((a, b) => {
                const left = new Date(b?.updatedAt || b?.importedAt || 0).getTime();
                const right = new Date(a?.updatedAt || a?.importedAt || 0).getTime();
                return left - right;
            });
        },

        getProjectState(projectPath) {
            if (!projectPath) return null;
            const state = read();
            const project = state.projects[projectPath];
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

            const previous = read();
            const state = { recentProjectPath: '', projects: { ...previous.projects } };
            state.recentProjectPath = projectPath;
            const priorProject = previous.projects[projectPath];
            const priorReviews = priorProject?.burstReviews;
            const priorDeliverables = priorProject?.deliverables;
            const priorCameraOffsets = priorProject?.cameraOffsets;
            const priorPersonOverrides = priorProject?.personOverrides;
            const priorSceneOverrides = priorProject?.sceneOverrides;
            state.projects[projectPath] = {
                ...projectState,
                ...(projectState.burstReviews == null && priorReviews && { burstReviews: priorReviews }),
                ...(projectState.deliverables == null && priorDeliverables && { deliverables: priorDeliverables }),
                ...(projectState.cameraOffsets == null && priorCameraOffsets && { cameraOffsets: priorCameraOffsets }),
                ...(projectState.personOverrides == null && priorPersonOverrides && { personOverrides: priorPersonOverrides }),
                ...(projectState.sceneOverrides == null && priorSceneOverrides && { sceneOverrides: priorSceneOverrides }),
                projectPath,
                updatedAt: new Date().toISOString(),
            };
            commit(state);
            return state.projects[projectPath];
        },

        updateProjectMeta(projectPath, patch = {}) {
            const previous = read();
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

            const original = previous.projects[projectPath];
            const updatedAt = new Date().toISOString();
            // Legacy projects keep their metadata at the top level.
            const updated = original.projectMeta
                ? { ...original, updatedAt, projectMeta: { ...original.projectMeta, ...changes, updatedAt } }
                : { ...original, ...changes, updatedAt };
            commit({ ...previous, projects: { ...previous.projects, [projectPath]: updated } });
            return { success: true, updatedAt };
        },

        relinkProject(from, to, projectMeta, files) {
            const previous = read();
            if (!from || !to || previous.projects[to]) throw new Error('目标目录已有项目');
            const original = previous.projects[from];
            if (!from.startsWith('/mock/')) {
                if (!original || fsModule.existsSync(from)) throw new Error('原目录状态已改变，请重新打开项目');
                const names = new Set(files);
                const originals = original.photoFiles || original.processedPhotos || [];
                if (originals.length && !originals.some(name => names.has(name))) {
                    throw new Error('未找到同名照片，请重新选择原项目目录或单独导入');
                }
            }
            // Retain user decisions by filename. Recompute file-derived data at the new location.
            const moved = {
                ...original, projectPath: to, projectMeta, updatedAt: new Date().toISOString(),
                photoFiles: files, processedPhotos: [], scanResults: [],
            };
            const projects = { ...previous.projects, [to]: moved };
            delete projects[from];
            commit({ projects, recentProjectPath: to });
            return { success: true };
        },

        deleteProjectState(projectPath) {
            if (!projectPath) {
                throw new Error('projectPath is required');
            }

            const previous = read();
            const state = { recentProjectPath: previous.recentProjectPath, projects: { ...previous.projects } };
            delete state.projects[projectPath];
            if (state.recentProjectPath === projectPath) {
                state.recentProjectPath = '';
            }
            commit(state);
            return { success: true };
        },

        getStorageInfo() {
            const state = read();
            return {
                storePath,
                userDataPath: app.getPath('userData'),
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
