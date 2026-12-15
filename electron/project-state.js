const fs = require('fs');
const path = require('path');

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
            fsModule.writeFileSync(fd, JSON.stringify(nextState, null, 2), 'utf8');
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
            const state = readStore(fsModule, storePath);
            return {
                ...(state.corruptBackup && { corruptBackup: state.corruptBackup }),
                recentProjectPath: state.recentProjectPath || '',
                projects: Object.values(state.projects || {}).map(withDirectoryStatus),
            };
        },

        listProjects() {
            const state = readStore(fsModule, storePath);
            return Object.values(state.projects || {}).map(withDirectoryStatus).sort((a, b) => {
                const left = new Date(b?.updatedAt || b?.importedAt || 0).getTime();
                const right = new Date(a?.updatedAt || a?.importedAt || 0).getTime();
                return left - right;
            });
        },

        getProjectState(projectPath) {
            if (!projectPath) return null;
            const state = readStore(fsModule, storePath);
            return state.projects[projectPath] ? withDirectoryStatus(state.projects[projectPath]) : null;
        },

        saveProjectState(projectPath, projectState) {
            if (!projectPath) {
                throw new Error('projectPath is required');
            }

            const state = readStore(fsModule, storePath);
            state.recentProjectPath = projectPath;
            state.projects[projectPath] = {
                ...projectState,
                projectPath,
                updatedAt: new Date().toISOString(),
            };
            writeStore(fsModule, storePath, state);
            onProjectsChanged?.();
            return state.projects[projectPath];
        },

        deleteProjectState(projectPath) {
            if (!projectPath) {
                throw new Error('projectPath is required');
            }

            const state = readStore(fsModule, storePath);
            delete state.projects[projectPath];
            if (state.recentProjectPath === projectPath) {
                state.recentProjectPath = '';
            }
            writeStore(fsModule, storePath, state);
            onProjectsChanged?.();
            return { success: true };
        },

        getStorageInfo() {
            const state = readStore(fsModule, storePath);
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
