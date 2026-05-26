const { ipcMain } = require('electron');

function registerProcessIpc({ processService }) {
    ipcMain.on('process:start', async (event, targetPath, blurThreshold, formatFilter = 'all', aiConfig = { enabled: false }) => {
        await processService.runProcess({
            targetPath,
            blurThreshold,
            formatFilter,
            aiConfig,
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
