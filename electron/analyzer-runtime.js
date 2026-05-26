const fs = require('fs');
const path = require('path');

function resolveAnalyzerCommand({ app, appDir, resourcesPath = process.resourcesPath }) {
    if (app.isPackaged) {
        return {
            executable: path.join(resourcesPath, 'bin', 'analyzer'),
            args: [],
            mode: 'packaged',
            available: true,
        };
    }

    const venvCandidates = [
        path.join(appDir, '.venv', 'bin', 'python3'),
        path.join(appDir, 'venv311', 'bin', 'python3'),
        path.join(appDir, 'venv', 'bin', 'python3'),
        path.join(appDir, '..', '.venv', 'bin', 'python3'),
    ];
    const foundPython = venvCandidates.find((candidate) => fs.existsSync(candidate));

    if (!foundPython) {
        return {
            executable: null,
            args: [],
            mode: 'unavailable',
            available: false,
            reason: 'No compatible Python virtual environment found',
        };
    }

    return {
        executable: foundPython,
        args: ['python/analyzer.py'],
        mode: 'python',
        available: true,
    };
}

module.exports = {
    resolveAnalyzerCommand,
};
