const fs = require('fs');
const path = require('path');

function resolveAnalyzerCommand({ app, appDir, resourcesPath = process.resourcesPath }) {
    if (app.isPackaged) {
        const executable = path.join(resourcesPath, 'bin', 'analyzer',
            process.platform === 'win32' ? 'analyzer.exe' : 'analyzer');
        const available = fs.existsSync(executable);
        return {
            executable,
            args: [],
            mode: 'packaged',
            available,
            reason: available ? null : '未找到内置分析器',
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
