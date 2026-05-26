const fs = require('fs');
const path = require('path');

const STORE_FILE = 'project-state.json';

function ensureStoreDir(storePath) {
    const dir = path.dirname(storePath);
    if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
    }
}

function readStore(fsModule, storePath) {
    try {
        if (!fsModule.existsSync(storePath)) {
            return {
                recentProjectPath: '',
                projects: {},
            };
        }

        const raw = fsModule.readFileSync(storePath, 'utf8');
        const parsed = JSON.parse(raw);
        return {
            recentProjectPath: parsed.recentProjectPath || '',
            projects: parsed.projects && typeof parsed.projects === 'object' ? parsed.projects : {},
        };
    } catch (error) {
        return {
            recentProjectPath: '',
            projects: {},
        };
    }
}

function writeStore(fsModule, storePath, nextState) {
    ensureStoreDir(storePath);
    fsModule.writeFileSync(storePath, JSON.stringify(nextState, null, 2), 'utf8');
}

function createProjectStateStore({ app, fsModule = fs, pathModule = path }) {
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
            return { success: true };
        },

        getStorageInfo() {
            const state = readStore(fsModule, storePath);
            return {
                storePath,
                userDataPath: app.getPath('userData'),
                projectCount: Object.keys(state.projects || {}).length,
                recentProjectPath: state.recentProjectPath || '',
            };
        },
    };
}

module.exports = {
    createProjectStateStore,
};
