const fs = require('fs');
const path = require('path');

function createAnalyticsService({ app, fsModule = fs, pathModule = path }) {
    return {
        track(payload) {
            try {
                const appDataPath = app.getPath('userData');
                const logPath = pathModule.join(appDataPath, 'analytics.log');
                const logEntry = JSON.stringify(payload) + '\n';
                fsModule.appendFileSync(logPath, logEntry, 'utf8');
            } catch (error) {
                console.error('Analytics writing error:', error);
            }
        },
    };
}

module.exports = {
    createAnalyticsService,
};
