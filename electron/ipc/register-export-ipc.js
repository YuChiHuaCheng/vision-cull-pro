const { ipcMain } = require('electron');
const { Worker } = require('node:worker_threads');

// The existing queue exposes only the three legacy methods. Its worker already
// accepts a service method and arguments, so reuse it for the new channels.
function runExportWorker(method, args) {
    return new Promise((resolve, reject) => {
        const worker = new Worker(require.resolve('../services/export-worker'), { workerData: { method, args } });
        worker.once('message', resolve);
        worker.once('error', reject);
        worker.once('exit', code => reject(new Error(`导出进程已退出 (${code})`)));
    });
}

function registerExportIpc({ exportService, analyticsService }) {
    // Share ordering and the before-quit barrier across old and new exports.
    let tail = exportService.idle?.() ?? Promise.resolve();
    if (exportService.idle) exportService.idle = () => tail;
    for (const method of ['copyFiles', 'checkXmpConflict', 'createXmp', 'planCopyExport', 'executeCopyPlan',
        'saveExecutionManifest', 'planXmpExport', 'executeXmpPlan']) {
        ipcMain.handle(`action:${method}`, (_event, ...args) => {
            if (method === 'copyFiles') args[2] ||= {};
            const job = tail.then(() => typeof exportService[method] === 'function'
                ? exportService[method](...args) : runExportWorker(method, args));
            tail = job.catch(() => {});
            return job;
        });
    }

    ipcMain.on('analytics:track', (event, payload) => {
        analyticsService.track(payload);
    });
}

module.exports = {
    registerExportIpc,
};
