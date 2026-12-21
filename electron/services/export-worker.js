const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads');
const { createExportService } = require('./export-service');

// Keep synchronous copies and atomic XMP merges off Electron's UI thread.
// Serialize jobs so overlapping exports cannot race a read/merge/write cycle.
function createExportQueue() {
    let tail = Promise.resolve();
    function enqueue(method, args) {
        const job = tail.then(() => new Promise((resolve, reject) => {
            const worker = new Worker(__filename, { workerData: { method, args } });
            worker.once('message', resolve);
            worker.once('error', reject);
            worker.once('exit', code => reject(new Error('导出进程已退出 (' + code + ')')));
        }));
        tail = job.catch(() => {});
        return job;
    }
    return {
        copyFiles: (...args) => enqueue('copyFiles', args),
        checkXmpConflict: (...args) => enqueue('checkXmpConflict', args),
        createXmp: (...args) => enqueue('createXmp', args),
        idle: () => tail,
    };
}

if (!isMainThread) {
    const { method, args } = workerData;
    parentPort.postMessage(createExportService()[method](...args));
}
module.exports = { createExportQueue };
