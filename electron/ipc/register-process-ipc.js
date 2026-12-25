const { ipcMain } = require('electron');

function registerProcessIpc({ processService }) {
    ipcMain.on('process:start', async (event, targetPath, blurThreshold, formatFilter = 'all', aiConfig = { enabled: false }, taskId, options = {}) => {
        await processService.runProcess({
            targetPath,
            blurThreshold,
            formatFilter,
            aiConfig,
            taskId,
            ...(Array.isArray(options?.onlyFiles) && { onlyFiles: options.onlyFiles }),
            inspectAllFaces: options?.inspectAllFaces === true,
            sendUpdate: (payload) => {
                event.sender.send('process:update', payload);
            },
        });
    });

    ipcMain.on('process:cancel', () => {
        processService.cancelProcess();
    });
}

module.exports = {
    registerProcessIpc,
};
