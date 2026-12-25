const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const DEFAULT_UPDATE_REPO = 'YuChiHuaCheng/vision-cull-pro';
const ALLOWED_DOWNLOAD_HOSTS = new Set([
    'github.com',
    'api.github.com',
    'objects.githubusercontent.com',
    'release-assets.githubusercontent.com',
    'github-releases.githubusercontent.com',
    'codeload.github.com',
]);

function parseSemver(raw) {
    if (typeof raw !== 'string') return null;
    const cleaned = raw.trim().replace(/^v/i, '');
    const match = cleaned.match(/^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+.*)?$/);
    if (!match) return null;
    return {
        major: Number(match[1]),
        minor: Number(match[2]),
        patch: Number(match[3]),
        prerelease: match[4] ? match[4].split('.') : [],
        normalized: `${match[1]}.${match[2]}.${match[3]}${match[4] ? `-${match[4]}` : ''}`,
    };
}

function compareSemver(a, b) {
    const pa = parseSemver(a);
    const pb = parseSemver(b);
    if (!pa && !pb) return 0;
    if (!pa) return -1;
    if (!pb) return 1;

    for (const key of ['major', 'minor', 'patch']) {
        if (pa[key] !== pb[key]) return pa[key] > pb[key] ? 1 : -1;
    }

    const aPre = pa.prerelease;
    const bPre = pb.prerelease;
    if (!aPre.length && !bPre.length) return 0;
    if (!aPre.length) return 1;
    if (!bPre.length) return -1;

    const len = Math.max(aPre.length, bPre.length);
    for (let i = 0; i < len; i += 1) {
        if (aPre[i] === undefined) return -1;
        if (bPre[i] === undefined) return 1;
        const aNum = /^\d+$/.test(aPre[i]);
        const bNum = /^\d+$/.test(bPre[i]);
        if (aNum && bNum) {
            const diff = Number(aPre[i]) - Number(bPre[i]);
            if (diff !== 0) return diff > 0 ? 1 : -1;
        } else if (aNum !== bNum) {
            return aNum ? -1 : 1;
        } else if (aPre[i] !== bPre[i]) {
            return aPre[i] > bPre[i] ? 1 : -1;
        }
    }
    return 0;
}

function selectReleaseAsset(assets = [], platform = process.platform, arch = process.arch) {
    if (!Array.isArray(assets) || !assets.length) return null;

    const candidates = assets.filter((asset) => {
        const name = String(asset?.name || '').toLowerCase();
        const url = String(asset?.browser_download_url || '');
        if (!name || !url || name.endsWith('.blockmap') || name.endsWith('.sha256') || name.endsWith('.yml')) {
            return false;
        }
        if (platform === 'darwin') return name.endsWith('.dmg');
        if (platform === 'win32') return name.endsWith('.exe');
        return name.endsWith('.appimage') || name.endsWith('.deb') || name.endsWith('.tar.gz');
    });

    if (!candidates.length) return null;

    const archTokens = arch === 'arm64'
        ? ['arm64', 'aarch64', 'apple-silicon']
        : arch === 'x64'
            ? ['x64', 'x86_64', 'amd64', 'intel']
            : [String(arch || '').toLowerCase()];

    const otherArchTokens = arch === 'arm64'
        ? ['x64', 'x86_64', 'amd64', 'intel']
        : ['arm64', 'aarch64'];

    const scoreAsset = (asset) => {
        const name = String(asset.name || '').toLowerCase();
        let score = 0;
        if (platform === 'darwin' && name.endsWith('.dmg')) score += 20;
        if (platform === 'win32' && name.endsWith('.exe')) score += 20;
        if (archTokens.some((tok) => tok && name.includes(tok))) score += 10;
        if (name.includes('universal')) score += 6;
        if (otherArchTokens.some((tok) => name.includes(tok))) score -= 12;
        return score;
    };

    candidates.sort((a, b) => scoreAsset(b) - scoreAsset(a));
    const best = candidates[0];
    if (scoreAsset(best) < 10 && candidates.length === 1 && otherArchTokens.some((tok) => String(best.name || '').toLowerCase().includes(tok))) {
        // Only mismatching architecture is published; do not auto-select wrong arch installer.
        return null;
    }

    return {
        name: best.name,
        size: Number(best.size) || 0,
        downloadUrl: best.browser_download_url,
        digest: typeof best.digest === 'string' && best.digest.trim() ? best.digest.trim() : null,
    };
}

function sanitizeReleaseNotes(body = '') {
    if (typeof body !== 'string') return '';
    return body
        .replace(/\r\n/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim()
        .slice(0, 4000);
}

function isAllowedGithubUrl(rawUrl) {
    try {
        const parsed = new URL(rawUrl);
        if (parsed.protocol !== 'https:') return false;
        const host = parsed.hostname.toLowerCase();
        if (ALLOWED_DOWNLOAD_HOSTS.has(host)) return true;
        return host.endsWith('.githubusercontent.com');
    } catch {
        return false;
    }
}

function safeFileName(name) {
    const base = path.basename(String(name || '')).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_');
    return base && base !== '.' && base !== '..' ? base : 'VisionCull-Pro-Update';
}

function extractSha256(digest) {
    if (typeof digest !== 'string') return null;
    const match = digest.trim().match(/^(?:sha256:)?([a-f0-9]{64})$/i);
    return match ? match[1].toLowerCase() : null;
}

function loadPackagedSparkleBridge({ app, platform }) {
    if (platform !== 'darwin' || !app?.isPackaged) return null;
    const resourcesPath = process.resourcesPath;
    if (!resourcesPath) return null;
    const addonPath = path.join(resourcesPath, 'native', 'sparkle-bridge.node');
    const frameworkPath = path.resolve(resourcesPath, '..', 'Frameworks', 'Sparkle.framework');
    if (!fs.existsSync(addonPath) || !fs.existsSync(frameworkPath)) return null;
    try {
        // eslint-disable-next-line global-require, import/no-dynamic-require
        return require(addonPath);
    } catch (error) {
        console.warn('[Updater] Failed to load Sparkle native bridge, falling back to GitHub Releases:', error.message);
        return null;
    }
}

function createUpdateService({
    app,
    shellModule,
    fetchImpl,
    repo = DEFAULT_UPDATE_REPO,
    platform = process.platform,
    arch = process.arch,
    onStatusChange,
    sparkleBridge,
    sparkleFeedUrl,
} = {}) {
    const effectiveRepo = process.env.VISIONCULL_UPDATE_REPO || repo || DEFAULT_UPDATE_REPO;
    const releasesPageUrl = `https://github.com/${effectiveRepo}/releases`;
    const latestApiUrl = `https://api.github.com/repos/${effectiveRepo}/releases/latest`;
    const effectiveSparkleFeedUrl = process.env.LUMICULL_SPARKLE_FEED_URL
        || sparkleFeedUrl
        || `https://github.com/${effectiveRepo}/releases/latest/download/appcast.xml`;
    const getFetch = () => fetchImpl || globalThis.fetch;

    const currentVersion = (() => {
        try {
            const v = app?.getVersion?.();
            if (v && v !== '0.0.0' && v !== process.versions?.electron) return v;
        } catch { /* fallback below */ }
        try {
            // eslint-disable-next-line global-require
            const pkg = require('../../package.json');
            return pkg.version || '1.5.0';
        } catch {
            return '1.5.0';
        }
    })();

    const getUpdatesRoot = () => path.join(app.getPath('userData'), 'updates');

    let state = {
        status: 'idle',
        engine: 'github-releases',
        feedUrl: null,
        repo: effectiveRepo,
        currentVersion,
        latestVersion: null,
        releaseName: null,
        releaseNotes: '',
        publishedAt: null,
        releaseUrl: releasesPageUrl,
        asset: null,
        platform,
        arch,
        checkedAt: null,
        noReleaseYet: false,
        progress: null,
        downloadedPath: null,
        error: null,
    };

    let activeCheckController = null;
    let activeDownloadController = null;
    let activeSparkle = null;
    let sparkleInitAttempted = false;

    const emit = (patch = {}) => {
        state = { ...state, ...patch };
        try {
            onStatusChange?.({ ...state });
        } catch { /* ignore listener errors */ }
        return { ...state };
    };

    const ensureSparkle = () => {
        if (sparkleInitAttempted) return activeSparkle;
        sparkleInitAttempted = true;
        const candidate = sparkleBridge !== undefined
            ? sparkleBridge
            : loadPackagedSparkleBridge({ app, platform });
        if (!candidate || typeof candidate.init !== 'function') return null;

        try {
            const initRes = candidate.init(effectiveSparkleFeedUrl, (evt) => {
                if (!evt || typeof evt !== 'object') return;
                const checkedAt = new Date().toISOString();
                if (evt.type === 'available') {
                    const nextVer = String(evt.version || '').trim().replace(/^v/i, '');
                    emit({
                        status: 'available',
                        latestVersion: nextVer || state.latestVersion,
                        releaseName: nextVer ? `LumiCull 择光 v${nextVer}` : state.releaseName,
                        checkedAt,
                        error: null,
                    });
                } else if (evt.type === 'up-to-date') {
                    emit({
                        status: 'up-to-date',
                        latestVersion: currentVersion,
                        checkedAt,
                        error: null,
                    });
                } else if (evt.type === 'error') {
                    emit({
                        status: 'error',
                        checkedAt,
                        error: evt.message || 'Sparkle 检查更新失败',
                    });
                } else if (evt.type === 'cycle-finished' && state.status === 'checking') {
                    emit({
                        status: state.latestVersion && compareSemver(state.latestVersion, currentVersion) > 0 ? 'available' : 'up-to-date',
                        checkedAt,
                        error: null,
                    });
                }
            });
            if (initRes?.ok) {
                activeSparkle = candidate;
                state = { ...state, engine: 'sparkle', feedUrl: effectiveSparkleFeedUrl };
            } else {
                console.warn('[Updater] Sparkle init declined, using GitHub Releases fallback:', initRes?.error || 'unknown');
            }
        } catch (error) {
            console.warn('[Updater] Sparkle init threw, using GitHub Releases fallback:', error.message);
        }
        return activeSparkle;
    };

    // Initialize eagerly for unit-test injected bridges; packaged Electron calls initialize() inside app.whenReady().
    if (sparkleBridge !== undefined) {
        ensureSparkle();
    }

    const initialize = () => {
        ensureSparkle();
        return getStatus();
    };

    const getStatus = () => ({ ...state });

    const cleanupStaleFiles = () => {
        try {
            const root = getUpdatesRoot();
            if (!fs.existsSync(root)) return;
            for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
                if (!entry.isDirectory()) continue;
                const dirPath = path.join(root, entry.name);
                // Remove versions older than or equal to currentVersion, and leftover .part files
                if (compareSemver(entry.name, currentVersion) <= 0) {
                    fs.rmSync(dirPath, { recursive: true, force: true });
                    continue;
                }
                for (const file of fs.readdirSync(dirPath)) {
                    if (file.endsWith('.part')) {
                        fs.rmSync(path.join(dirPath, file), { force: true });
                    }
                }
            }
        } catch {
            // Best-effort cleanup only.
        }
    };

    const resolveExistingDownload = (version, asset) => {
        if (!version || !asset?.name) return null;
        const target = path.join(getUpdatesRoot(), safeFileName(version), safeFileName(asset.name));
        try {
            const stat = fs.statSync(target);
            if (!stat.isFile() || stat.size <= 0) return null;
            if (asset.size > 0 && stat.size !== asset.size) return null;
            return target;
        } catch {
            return null;
        }
    };

    const checkForUpdates = async ({ manual = false } = {}) => {
        const sparkle = ensureSparkle();
        if (sparkle) {
            emit({
                status: 'checking',
                engine: 'sparkle',
                feedUrl: effectiveSparkleFeedUrl,
                error: null,
                noReleaseYet: false,
            });
            try {
                const triggered = sparkle.checkForUpdates(Boolean(manual));
                if (!triggered && !manual) {
                    return emit({ status: 'idle', error: null });
                }
                return getStatus();
            } catch (err) {
                return emit({
                    status: manual ? 'error' : 'idle',
                    error: manual ? (err?.message || 'Sparkle 更新检查启动失败') : null,
                });
            }
        }

        if (state.status === 'downloading') return getStatus();
        if (activeCheckController) {
            try { activeCheckController.abort(); } catch { /* ignore */ }
        }

        const controller = new AbortController();
        activeCheckController = controller;
        const timeout = setTimeout(() => controller.abort(), 12000);

        emit({
            status: 'checking',
            error: null,
            noReleaseYet: false,
        });

        try {
            const fetchFn = getFetch();
            if (typeof fetchFn !== 'function') {
                throw new Error('当前环境不支持网络请求');
            }

            const res = await fetchFn(latestApiUrl, {
                method: 'GET',
                headers: {
                    Accept: 'application/vnd.github+json',
                    'User-Agent': `VisionCull-Pro/${currentVersion}`,
                },
                signal: controller.signal,
            });

            if (res.status === 404) {
                return emit({
                    status: 'up-to-date',
                    latestVersion: currentVersion,
                    releaseName: null,
                    releaseNotes: '',
                    publishedAt: null,
                    releaseUrl: releasesPageUrl,
                    asset: null,
                    noReleaseYet: true,
                    checkedAt: new Date().toISOString(),
                    error: null,
                });
            }

            if (res.status === 403 || res.status === 429) {
                throw new Error('GitHub 接口请求受限，请稍后再试或前往 Releases 页面查看');
            }

            if (!res.ok) {
                throw new Error(`检查更新失败（HTTP ${res.status}）`);
            }

            const release = await res.json();
            const rawTag = String(release?.tag_name || release?.name || '').trim();
            const parsedLatest = parseSemver(rawTag);
            const latestVersion = parsedLatest ? parsedLatest.normalized : rawTag.replace(/^v/i, '');
            const releaseUrl = isAllowedGithubUrl(release?.html_url) ? release.html_url : releasesPageUrl;
            const releaseNotes = sanitizeReleaseNotes(release?.body || '');
            const publishedAt = release?.published_at || null;
            const releaseName = release?.name || (latestVersion ? `v${latestVersion}` : null);
            const checkedAt = new Date().toISOString();

            if (!latestVersion || compareSemver(latestVersion, currentVersion) <= 0) {
                return emit({
                    status: 'up-to-date',
                    latestVersion: latestVersion || currentVersion,
                    releaseName,
                    releaseNotes,
                    publishedAt,
                    releaseUrl,
                    asset: null,
                    checkedAt,
                    progress: null,
                    downloadedPath: null,
                    error: null,
                });
            }

            const asset = selectReleaseAsset(release?.assets || [], platform, arch);
            const existingPath = resolveExistingDownload(latestVersion, asset);

            return emit({
                status: existingPath ? 'downloaded' : 'available',
                latestVersion,
                releaseName,
                releaseNotes,
                publishedAt,
                releaseUrl,
                asset,
                checkedAt,
                progress: existingPath && asset?.size
                    ? { transferred: asset.size, total: asset.size, percent: 100, speedBps: 0 }
                    : null,
                downloadedPath: existingPath,
                error: null,
            });
        } catch (err) {
            if (!manual) {
                return emit({
                    status: 'idle',
                    error: null,
                });
            }
            const isAbort = err?.name === 'AbortError';
            const message = isAbort
                ? '连接 GitHub 超时，请检查网络或稍后重试'
                : (err?.message && /GitHub|HTTP|网络/.test(err.message)
                    ? err.message
                    : '无法连接 GitHub Releases，请检查网络或直接前往网页下载');
            return emit({
                status: 'error',
                checkedAt: new Date().toISOString(),
                error: message,
            });
        } finally {
            clearTimeout(timeout);
            if (activeCheckController === controller) {
                activeCheckController = null;
            }
        }
    };

    const downloadUpdate = async () => {
        const sparkle = ensureSparkle();
        if (sparkle) {
            // Sparkle 2 drives interactive download, EdDSA verification, in-place install and relaunch natively.
            sparkle.checkForUpdates(true);
            return getStatus();
        }
        if (state.status === 'downloading') return getStatus();
        if (!state.latestVersion || !state.asset?.downloadUrl) {
            return emit({
                status: 'error',
                error: '未找到适用于当前系统的安装包，请前往 GitHub Releases 手动下载',
            });
        }

        if (!isAllowedGithubUrl(state.asset.downloadUrl)) {
            return emit({
                status: 'error',
                error: '下载地址不在受信任的 GitHub 域名范围内',
            });
        }

        const existingPath = resolveExistingDownload(state.latestVersion, state.asset);
        if (existingPath) {
            return emit({
                status: 'downloaded',
                downloadedPath: existingPath,
                progress: {
                    transferred: state.asset.size || 0,
                    total: state.asset.size || 0,
                    percent: 100,
                    speedBps: 0,
                },
                error: null,
            });
        }

        const controller = new AbortController();
        activeDownloadController = controller;

        const targetDir = path.join(getUpdatesRoot(), safeFileName(state.latestVersion));
        const finalPath = path.join(targetDir, safeFileName(state.asset.name));
        const partPath = `${finalPath}.part`;

        fs.mkdirSync(targetDir, { recursive: true });
        try { fs.rmSync(partPath, { force: true }); } catch { /* ignore */ }

        emit({
            status: 'downloading',
            downloadedPath: null,
            error: null,
            progress: { transferred: 0, total: state.asset.size || 0, percent: 0, speedBps: 0 },
        });

        let writeStream = null;
        try {
            const fetchFn = getFetch();
            const res = await fetchFn(state.asset.downloadUrl, {
                method: 'GET',
                redirect: 'follow',
                headers: {
                    'User-Agent': `VisionCull-Pro/${currentVersion}`,
                },
                signal: controller.signal,
            });

            if (res.url && !isAllowedGithubUrl(res.url)) {
                throw new Error('下载重定向地址不受信任');
            }
            if (!res.ok || !res.body) {
                throw new Error(`安装包下载失败（HTTP ${res.status}）`);
            }

            const total = Number(res.headers?.get?.('content-length')) || state.asset.size || 0;
            const hash = crypto.createHash('sha256');
            writeStream = fs.createWriteStream(partPath);

            const reader = res.body.getReader();
            let transferred = 0;
            const startedAt = Date.now();
            let lastEmitAt = 0;

            while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                const chunk = Buffer.from(value);
                hash.update(chunk);
                transferred += chunk.length;

                if (!writeStream.write(chunk)) {
                    await new Promise((resolve, reject) => {
                        writeStream.once('drain', resolve);
                        writeStream.once('error', reject);
                    });
                }

                const now = Date.now();
                if (now - lastEmitAt >= 120) {
                    lastEmitAt = now;
                    const elapsedSec = Math.max((now - startedAt) / 1000, 0.1);
                    const percent = total > 0 ? Math.min(99, Math.round((transferred / total) * 100)) : 0;
                    emit({
                        status: 'downloading',
                        progress: {
                            transferred,
                            total,
                            percent,
                            speedBps: Math.round(transferred / elapsedSec),
                        },
                    });
                }
            }

            await new Promise((resolve, reject) => {
                writeStream.end(() => resolve());
                writeStream.once('error', reject);
            });
            writeStream = null;

            const expectedSha256 = extractSha256(state.asset.digest);
            if (expectedSha256) {
                const actualSha256 = hash.digest('hex').toLowerCase();
                if (actualSha256 !== expectedSha256) {
                    throw new Error('安装包 SHA-256 校验未通过，已放弃安装');
                }
            }

            if (total > 0 && transferred !== total) {
                throw new Error('安装包下载不完整，请重试');
            }

            fs.renameSync(partPath, finalPath);

            return emit({
                status: 'downloaded',
                downloadedPath: finalPath,
                progress: {
                    transferred,
                    total: total || transferred,
                    percent: 100,
                    speedBps: 0,
                },
                error: null,
            });
        } catch (err) {
            if (writeStream) {
                try { writeStream.destroy(); } catch { /* ignore */ }
            }
            try { fs.rmSync(partPath, { force: true }); } catch { /* ignore */ }

            if (controller.signal.aborted) {
                return emit({
                    status: 'available',
                    progress: null,
                    downloadedPath: null,
                    error: null,
                });
            }

            return emit({
                status: 'error',
                progress: null,
                downloadedPath: null,
                error: err?.message || '安装包下载失败，请重试或前往 GitHub 下载',
            });
        } finally {
            if (activeDownloadController === controller) {
                activeDownloadController = null;
            }
        }
    };

    const cancelDownload = () => {
        if (activeDownloadController) {
            try { activeDownloadController.abort(); } catch { /* ignore */ }
            activeDownloadController = null;
        }
        if (state.status === 'downloading') {
            return emit({
                status: state.asset ? 'available' : 'idle',
                progress: null,
                error: null,
            });
        }
        return getStatus();
    };

    const openDownloadedInstaller = async () => {
        if (!state.downloadedPath || !fs.existsSync(state.downloadedPath)) {
            return { success: false, error: '安装包文件不存在，请重新下载' };
        }
        const root = path.resolve(getUpdatesRoot());
        const resolved = path.resolve(state.downloadedPath);
        if (!resolved.startsWith(`${root}${path.sep}`)) {
            return { success: false, error: '无效的安装包路径' };
        }
        const errMsg = await shellModule.openPath(resolved);
        if (errMsg) {
            return { success: false, error: `无法打开安装包：${errMsg}` };
        }
        return { success: true, path: resolved };
    };

    const revealDownloadedInstaller = () => {
        if (!state.downloadedPath || !fs.existsSync(state.downloadedPath)) {
            return { success: false, error: '安装包文件不存在' };
        }
        shellModule.showItemInFolder(state.downloadedPath);
        return { success: true, path: state.downloadedPath };
    };

    const openReleasePage = async () => {
        const target = isAllowedGithubUrl(state.releaseUrl) ? state.releaseUrl : releasesPageUrl;
        await shellModule.openExternal(target);
        return { success: true, url: target };
    };

    return {
        initialize,
        getStatus,
        cleanupStaleFiles,
        checkForUpdates,
        downloadUpdate,
        cancelDownload,
        openDownloadedInstaller,
        revealDownloadedInstaller,
        openReleasePage,
    };
}

module.exports = {
    DEFAULT_UPDATE_REPO,
    compareSemver,
    createUpdateService,
    isAllowedGithubUrl,
    parseSemver,
    sanitizeReleaseNotes,
    selectReleaseAsset,
};
