const fs = require('fs');
const os = require('os');
const path = require('path');

const MAX_LOG_ENTRIES = 120;

function sanitizeText(value, homeDir = os.homedir()) {
    let text = String(value ?? '');
    if (homeDir) {
        const escapedHome = homeDir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        text = text.replace(new RegExp(escapedHome, 'gi'), '~');
    }
    // Redact macOS / Linux / Windows user home segments if present under a different mount
    text = text.replace(/\/Users\/[^/\s:"']+/g, '/Users/<redacted>');
    text = text.replace(/[A-Za-z]:\\Users\\[^\\\s:"']+/g, 'C:\\Users\\<redacted>');
    // Redact common photo file names to prevent leaking client names
    text = text.replace(/[^\s"'/\\]+\.(?:jpe?g|png|cr2|cr3|nef|nrw|arw|raf|dng|xmp)\b/gi, '<photo>');
    // Redact potential bearer tokens / API keys
    text = text.replace(/(Bearer\s+)[A-Za-z0-9._-]+/gi, '$1<redacted>');
    return text.slice(0, 800);
}

function createDiagnosticsService({
    app,
    runtimeService,
    updateService,
    projectStateStore,
    thumbnailService,
    fsModule = fs,
    osModule = os,
} = {}) {
    const logs = [];
    const homeDir = osModule.homedir?.() || '';

    function recordLog(level, args) {
        const raw = Array.isArray(args)
            ? args.map((item) => (item instanceof Error ? `${item.message}` : String(item ?? ''))).join(' ')
            : String(args ?? '');
        const message = sanitizeText(raw, homeDir).trim();
        if (!message) return;
        logs.push({
            at: new Date().toISOString(),
            level: String(level || 'info'),
            message,
        });
        if (logs.length > MAX_LOG_ENTRIES) {
            logs.splice(0, logs.length - MAX_LOG_ENTRIES);
        }
    }

    function installConsoleTap() {
        const origWarn = console.warn.bind(console);
        const origError = console.error.bind(console);
        console.warn = (...args) => {
            recordLog('warn', args);
            origWarn(...args);
        };
        console.error = (...args) => {
            recordLog('error', args);
            origError(...args);
        };
        return () => {
            console.warn = origWarn;
            console.error = origError;
        };
    }

    function buildReport() {
        const runtime = runtimeService?.getStatus?.() || null;
        const updater = updateService?.getStatus?.() || null;
        const storage = projectStateStore?.getStorageInfo?.() || null;
        const thumbs = thumbnailService?.getDiskStats?.() || null;

        return {
            schemaVersion: 1,
            generatedAt: new Date().toISOString(),
            privacyNotice: '本诊断报告已自动脱敏：不包含原图、照片文件名、项目路径或客户信息。',
            app: {
                name: 'LumiCull 择光',
                version: app?.getVersion?.() || '1.5.0',
                isPackaged: Boolean(app?.isPackaged),
                electron: process.versions?.electron || null,
                node: process.versions?.node || null,
            },
            system: {
                platform: process.platform,
                arch: process.arch,
                osRelease: osModule.release?.() || null,
                cpuCount: osModule.cpus?.()?.length || null,
                totalMemoryMB: Math.round((osModule.totalmem?.() || 0) / (1024 * 1024)),
                freeMemoryMB: Math.round((osModule.freemem?.() || 0) / (1024 * 1024)),
            },
            runtime: runtime ? {
                analyzer: {
                    available: Boolean(runtime.analyzer?.available),
                    mode: runtime.analyzer?.mode || null,
                    reason: runtime.analyzer?.reason ? sanitizeText(runtime.analyzer.reason, homeDir) : null,
                },
                exiftool: {
                    available: Boolean(runtime.exiftool?.available),
                    ready: Boolean(runtime.exiftool?.ready),
                    error: runtime.exiftool?.error ? sanitizeText(runtime.exiftool.error, homeDir) : null,
                },
                raw: runtime.raw || null,
            } : null,
            updater: updater ? {
                engine: updater.engine || null,
                status: updater.status || null,
                currentVersion: updater.currentVersion || null,
                latestVersion: updater.latestVersion || null,
                checkedAt: updater.checkedAt || null,
                error: updater.error ? sanitizeText(updater.error, homeDir) : null,
            } : null,
            storage: storage ? {
                storageMode: storage.storageMode || 'legacy',
                projectCount: Number(storage.projectCount) || 0,
                hasCorruptBackup: Boolean(storage.corruptBackup),
            } : null,
            thumbnailCache: thumbs ? {
                enabled: Boolean(thumbs.enabled),
                files: Number(thumbs.files) || 0,
                sizeMB: Number(((thumbs.bytes || 0) / (1024 * 1024)).toFixed(2)),
                budgetMB: Math.round((thumbs.budget || 0) / (1024 * 1024)),
            } : null,
            recentLogs: logs.slice(-80),
        };
    }

    function writeReport(targetPath) {
        if (!targetPath) return { success: false, error: '未指定保存路径' };
        const report = buildReport();
        fsModule.mkdirSync(path.dirname(targetPath), { recursive: true });
        fsModule.writeFileSync(targetPath, JSON.stringify(report, null, 2) + '\n', 'utf8');
        return { success: true, path: targetPath, report };
    }

    return {
        recordLog,
        installConsoleTap,
        buildReport,
        writeReport,
    };
}

module.exports = {
    sanitizeText,
    createDiagnosticsService,
};
