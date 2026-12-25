const fs = require('fs');
const path = require('path');

// Accept only known field names AND typed values. Free text can leak names
// even under innocuous keys such as "scope", "event" or "durationMs".
const events = new Set(['burst_keep_best_batch', 'burst_group_reviewed', 'export_batch_executed']);
const counts = new Set([
    'eligibleGroups', 'reviewGroups', 'manualDoneGroups', 'skippedGroups', 'totalGroups', 'riskGroups',
    'groupSize', 'keepCount', 'rejectCount', 'keptCount', 'rejectedCount', 'changedCount', 'recoveredCount',
    'retryCount', 'recheckedCount', 'copied', 'pairedCopied', 'created', 'merged', 'skippedExists',
    'skippedUnsafe', 'failedCount', 'totalTargets', 'deduped', 'matchedPhotos', 'selectedCount', 'count',
]);
const flags = new Set(['includePairedFiles', 'overwrite', 'isRetry']);
const enums = new Map([
    ['mode', ['copy', 'xmp']],
    ['scope', ['all', 'project', 'filtered', 'selected', 'selection', 'current', 'group']],
    ['action', ['confirm', 'confirmed', 'discard', 'discarded', 'defer', 'skip', 'retry', 'keep_left', 'keep_right', 'keep_both']],
    ['reasonCode', ['scanning', 'partial_scan', 'failed_frame', 'best_rejected_manual', 'partial_manual',
        'no_reliable_keep', 'face_uninspected', 'face_coverage_unknown', 'eye_uncertain', 'incomplete_check',
        'has_draft', 'manual_done', 'already_applied']],
]);

function metrics(payload) {
    const result = {};
    for (const [key, value] of Object.entries(payload)) {
        if ((counts.has(key) && Number.isSafeInteger(value) && value >= 0)
            || (key === 'durationMs' && Number.isFinite(value) && value >= 0)
            || (flags.has(key) && typeof value === 'boolean')
            || enums.get(key)?.includes(value)) result[key] = value;
    }
    return result;
}

function cleanEvent(payload) {
    if (!payload || typeof payload !== 'object') return null;
    const key = ['event', 'eventName', 'name', 'type'].find(k => events.has(payload[k]));
    if (!key) return null;
    const clean = { [key]: payload[key], ...metrics(payload) };
    for (const field of ['data', 'properties', 'payload', 'params']) {
        if (payload[field] && typeof payload[field] === 'object') {
            const values = metrics(payload[field]);
            if (Object.keys(values).length) clean[field] = values;
        }
    }
    const ts = payload.timestamp;
    if (Number.isSafeInteger(ts) && ts >= 0) clean.timestamp = ts;
    else if (typeof ts === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(ts)
        && Number.isFinite(Date.parse(ts))) clean.timestamp = ts;
    else clean.timestamp = new Date().toISOString();
    return clean;
}

function createAnalyticsService({ app, fsModule = fs, pathModule = path }) {
    return {
        track(payload) {
            try {
                const entry = cleanEvent(payload);
                if (!entry) return;
                const appDataPath = app.getPath('userData');
                const logPath = pathModule.join(appDataPath, 'analytics.log');
                const logEntry = JSON.stringify(entry) + '\n';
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
