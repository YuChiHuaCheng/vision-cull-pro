const { randomUUID } = require('node:crypto');
const { StringDecoder } = require('node:string_decoder');
const fs = require('fs');
const os = require('node:os');
const path = require('path');
const { spawn } = require('child_process');
const { net } = require('electron');
const { isJPG, isRAW, listImageFiles, normalizeFormatFilter } = require('../file-types');
const { resolveAnalyzerCommand } = require('../analyzer-runtime');
const { computeMultiDimensionalScore, summarizeScoreReason } = require('./photo-scoring');
const { readFastExif } = require('./exif-fast');

const CLOUD_AI_ENABLED = false;
const PREFETCH_WINDOW = 2;

function extractCapturedAtMs(filePath, fsModule) {
    if (isJPG(filePath)) {
        try {
            const header = Buffer.allocUnsafe(64 * 1024);
            const fd = fsModule.openSync(filePath, 'r');
            let bytesRead;
            try {
                bytesRead = fsModule.readSync(fd, header, 0, header.length, 0);
            } finally {
                fsModule.closeSync(fd);
            }
            const dates = header.toString('latin1', 0, bytesRead)
                .matchAll(/(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})/g);
            for (const match of dates) {
                const [, year, month, day, hour, minute, second] = match.map(Number);
                const date = new Date(year, month - 1, day, hour, minute, second);
                if (date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day
                    && hour < 24 && minute < 60 && second < 60) return date.getTime();
            }
        } catch {
            // A missing or unreadable JPEG header can still have a usable mtime.
        }
    }
    try {
        return fsModule.statSync(filePath).mtimeMs ?? null;
    } catch {
        return null;
    }
}

function burstMetadata(result, filePath, fsModule, exifEntry = null) {
    const fast = exifEntry || readFastExif(filePath, fsModule);
    let capturedAtMs = fast?.capturedAtMs ?? null;
    if (capturedAtMs == null) {
        capturedAtMs = extractCapturedAtMs(filePath, fsModule);
    }
    return {
        dhash: result.dhash || null,
        sharpnessScore: typeof result.sharpness_score === 'number' ? result.sharpness_score : null,
        capturedAtMs,
        camera: fast?.camera || null,
        cameraSerial: fast?.cameraSerial || null,
        lens: fast?.lens || null,
    };
}

function formatFileSize(bytes = 0) {
    if (!bytes) return '0 KB';
    const units = ['B', 'KB', 'MB', 'GB'];
    let value = bytes;
    let unitIndex = 0;
    while (value >= 1024 && unitIndex < units.length - 1) {
        value /= 1024;
        unitIndex += 1;
    }
    return `${value.toFixed(unitIndex === 0 ? 0 : 1)} ${units[unitIndex]}`;
}

function extractQualityNumber(reason = '', faces = []) {
    const faceScores = faces
        .map((face) => Number(face.laplacian))
        .filter((value) => Number.isFinite(value));
    if (faceScores.length) return Math.max(...faceScores);

    const match = String(reason).match(/方差:\s*(\d+(?:\.\d+)?)/);
    return match ? Number(match[1]) : null;
}

function createProcessService({
    app,
    appDir,
    exiftoolDaemon,
    cacheService,
    fsModule = fs,
    pathModule = path,
    spawnProcess = spawn,
    fetchImpl = net?.fetch,
    workerCount: defaultWorkerCount,
    startupTimeoutMs = app?.isPackaged ? 60000 : 20000,
    photoTimeoutMs = 30000,
}) {
    let activeScan = null;

    async function runProcess(options) {
        const { targetPath, sendUpdate } = options;
        const taskId = options.taskId ?? `scan-${randomUUID()}`;
        activeScan?.abort();
        const scan = new AbortController();
        activeScan = scan;
        const emit = (payload) => sendUpdate({ ...payload, taskId, projectPath: targetPath });
        scan.signal.addEventListener('abort', () => emit({ type: 'cancelled' }), { once: true });
        const update = (payload) => {
            if (scan.signal.aborted) return;
            if (activeScan === scan && ['done', 'error'].includes(payload.type)) activeScan = null;
            emit(payload);
        };
        try {
            await runScan({ ...options, taskId, sendUpdate: update, signal: scan.signal });
        } catch (error) {
            update({ type: 'error', message: error.message });
        } finally {
            if (activeScan === scan) activeScan = null;
        }
    }

    async function runScan({
        targetPath, blurThreshold = 200, formatFilter = 'all', aiConfig, taskId, sendUpdate, signal,
        workerCount = defaultWorkerCount, onlyFiles, inspectAllFaces,
    }) {
        if (!targetPath || !fsModule.existsSync(targetPath)) {
            sendUpdate({ type: 'error', message: '提供的路径不存在或为空' });
            return;
        }

        const previewDir = cacheService.ensureProjectCacheDir
            ? cacheService.ensureProjectCacheDir(targetPath)
            : cacheService.ensureCacheDir();

        let files;
        try {
            const requested = Array.isArray(onlyFiles) ? new Set(onlyFiles) : null;
            // An explicitly requested JPEG must not be hidden by its same-stem RAW.
            const filter = requested && normalizeFormatFilter(formatFilter).includes('all')
                ? ['raw', 'jpg', 'png'] : formatFilter;
            files = listImageFiles(fsModule, targetPath, filter);
            if (requested) files = files.filter(file => requested.has(file));
        } catch {
            sendUpdate({ type: 'error', message: '读取图片列表失败。' });
            return;
        }

        const total = files.length;
        sendUpdate({ type: 'start', total });

        if (total === 0) {
            sendUpdate({ type: 'done' });
            return;
        }

        const analyzerCommand = resolveAnalyzerCommand({ app, appDir });
        if (analyzerCommand.available) {
            console.log(`[Analyzer] Using ${analyzerCommand.mode}: ${analyzerCommand.executable}`);
        } else {
            console.log(`[Analyzer] ${analyzerCommand.reason}; local analysis unavailable`);
        }

        if (signal.aborted) return;
        const previews = createPreviewQueue({
            files, targetPath, previewDir, exiftoolDaemon, fsModule, pathModule, sendUpdate, signal,
        });

        if (aiConfig && aiConfig.enabled) {
            console.log('[Analyzer] Cloud AI config was provided but local engine mode is locked for this build.');
        }

        try {
            if (CLOUD_AI_ENABLED && aiConfig && aiConfig.enabled) {
                await runAiProcess({
                    files,
                    targetPath,
                    aiConfig,
                    previews,
                    sendUpdate,
                    wasAborted: () => signal.aborted,
                    fsModule,
                    pathModule,
                    fetchImpl,
                });
                return;
            }

            await runLocalProcess({
                files,
                targetPath,
                blurThreshold,
                analyzerCommand,
                workerCount,
                inspectAllFaces,
                exiftoolDaemon,
                previews,
                sendUpdate,
                signal,
                taskId,
                startupTimeoutMs,
                photoTimeoutMs,
                fsModule,
                pathModule,
                spawnProcess,
            });
        } finally {
            previews.close();
        }
    }

    return {
        runProcess,
        cancelProcess() {
            activeScan?.abort();
        },
    };
}

function createPreviewQueue({ files, targetPath, previewDir, exiftoolDaemon, fsModule, pathModule, sendUpdate, signal }) {
    const queue = [];
    let nextIndex = 0;
    let closed = false;
    let tail = Promise.resolve();
    const waiters = new Set();

    async function prepare(index) {
        if (closed || signal.aborted) return null;
        const fileName = files[index];
        const originalPath = pathModule.join(targetPath, fileName);
        if (!isRAW(fileName)) return originalPath;

        sendUpdate({ type: 'extracting', current: index + 1, total: files.length, fileName });
        if (signal.aborted) return null;
        let previewPath;
        try {
            previewPath = await exiftoolDaemon?.extractPreview(originalPath, previewDir, fsModule);
        } catch (error) {
            console.error(`[Preview] Failed for ${fileName}:`, error.message);
        }
        if (!previewPath || closed || signal.aborted) return null;
        sendUpdate({ type: 'preview', fileName, previewPath, originalPath });
        return previewPath;
    }

    // Serialize ExifTool calls. Only the consumer can release a window slot.
    function fill() {
        while (queue.length < PREFETCH_WINDOW && nextIndex < files.length) {
            const index = nextIndex++;
            // Capture errors immediately, even while Python is still starting.
            tail = tail.then(() => prepare(index)).then(
                (previewPath) => ({ previewPath }),
                (error) => ({ error }),
            );
            queue.push(tail);
        }
    }

    function close() {
        closed = true;
        signal.removeEventListener('abort', close);
        for (const resolve of waiters) resolve({ previewPath: null });
        waiters.clear();
    }

    signal.addEventListener('abort', close, { once: true });
    fill();
    return {
        close,
        async take() {
            if (closed) return null;
            fill();
            let waiter;
            try {
                const item = await new Promise((resolve) => {
                    waiter = resolve;
                    waiters.add(resolve);
                    queue.shift().then(resolve);
                });
                if (item.error) throw item.error;
                return item.previewPath;
            } finally {
                waiters.delete(waiter);
            }
        },
    };
}

async function runAiProcess({
    files,
    targetPath,
    aiConfig,
    previews,
    sendUpdate,
    wasAborted,
    fsModule,
    pathModule,
    fetchImpl,
}) {
    console.log(`[Analyzer] Using AI Vision API (${aiConfig.model})`);

    for (let index = 0; index < files.length; index += 1) {
        if (wasAborted()) {
            sendUpdate({ type: 'cancelled' });
            return;
        }

        const file = files[index];
        const previewPath = await previews.take();
        if (wasAborted()) return;
        const originalPath = pathModule.join(targetPath, file);
        const analysisPath = previewPath || originalPath;
        let aiResult = {};
        let keep = false;
        let reason = 'AI分析超时或失败';
        let tags = [];
        let score = 0;
        let engineResults = [];
        let scoreReason = '';

        try {
            if (!fsModule.existsSync(analysisPath) || fsModule.statSync(analysisPath).size === 0) {
                throw new Error('预览图提取失败或文件为空');
            }

            const base64Image = fsModule.readFileSync(analysisPath).toString('base64');
            const response = await fetchImpl(`${aiConfig.apiUrl}/chat/completions`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${aiConfig.apiKey}`,
                },
                body: JSON.stringify({
                    model: aiConfig.model,
                    messages: [
                        {
                            role: 'user',
                            content: [
                                { type: 'text', text: aiConfig.prompt },
                                { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${base64Image}` } },
                            ],
                        },
                    ],
                    response_format: { type: 'json_object' },
                    temperature: 0.2,
                }),
            });

            if (!response.ok) {
                throw new Error(`API 错误: ${response.status} ${response.statusText}`);
            }

            const data = await response.json();
            let resultText = data.choices[0].message.content;
            resultText = resultText.replace(/```json/g, '').replace(/```/g, '').trim();

            aiResult = JSON.parse(resultText) ?? {};
            keep = aiResult.keep === true;
            reason = aiResult.reason || 'AI 判定完成';
            tags = Array.isArray(aiResult.tags) ? aiResult.tags : [];
            score = typeof aiResult.score === 'number' ? aiResult.score : (keep ? 80 : 20);
            engineResults = Array.isArray(aiResult.engineResults) ? aiResult.engineResults : [
                {
                    id: aiConfig.model || 'ai',
                    name: aiConfig.model || 'AI 视觉模型',
                    score,
                    verdict: keep ? 'pass' : 'fail',
                    reason,
                },
            ];
            scoreReason = aiResult.scoreReason || summarizeScoreReason({ score, verdict: keep ? 'keep' : 'reject', reason, engineResults });

            console.log(`[AI] ${file}: keep=${keep}, score=${score}, tags=[${tags.join(',')}]`);
        } catch (error) {
            console.error(`[AI] Failed for ${file}:`, error.message);
            reason = `AI API 错误: ${error.message}`;
            scoreReason = `建议复核：${reason}`;
            engineResults = [
                { id: aiConfig.model || 'ai', name: aiConfig.model || 'AI 视觉模型', score: 0, verdict: 'fail', reason },
            ];
        }

        sendUpdate({
            type: 'progress',
            current: index + 1,
            fileName: file,
            keep,
            reason,
            tags,
            score,
            scoreReason,
            engineResults,
            faces: [],
            ...burstMetadata(aiResult, originalPath, fsModule),
            originalPath,
            previewPath,
            fileSize: formatFileSize(fsModule.statSync(originalPath).size),
        });
    }

    sendUpdate({ type: 'done' });
}

function createAnalyzer(command, spawnProcess, signal, startupTimeoutMs, photoTimeoutMs) {
    const child = spawnProcess(command.executable, command.args, { windowsHide: true });
    const decoder = new StringDecoder('utf8');
    let buffer = '';
    let pending = null;
    let stopped = null;
    let exitTimer;

    function settle(error, result) {
        if (!pending) return;
        const request = pending;
        pending = null;
        clearTimeout(request.timer);
        if (error) request.reject(error);
        else request.resolve(result);
    }

    function stop(error) {
        if (stopped) return;
        stopped = error || new Error('分析已结束');
        signal.removeEventListener('abort', cancel);
        settle(stopped);
        if (!error && child.stdin.end) {
            // A stuck native runtime must not outlive a completed scan.
            exitTimer = setTimeout(() => child.kill('SIGKILL'), 2000);
            exitTimer.unref();
            child.stdin.end('exit\n');
        } else {
            child.kill('SIGKILL');
        }
    }

    function cancel() {
        stop(new Error('扫描已取消'));
    }

    // Only one request may be outstanding. A null ID denotes the startup handshake.
    function waitFor(reqId, timeoutMs) {
        if (stopped) return Promise.reject(stopped);
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                const stage = reqId === null ? '分析引擎启动' : '单张照片分析';
                stop(new Error(`${stage}超时（${timeoutMs} ms）`));
            }, timeoutMs);
            pending = { reqId, timer, resolve, reject };
        });
    }

    const ready = waitFor(null, startupTimeoutMs);
    signal.addEventListener('abort', cancel, { once: true });
    child.on('error', stop);
    child.stdin.on('error', stop);
    child.on('close', (code) => {
        clearTimeout(exitTimer);
        stop(new Error(`分析引擎异常退出 (代码 ${code})`));
    });
    child.stderr.on('data', (data) => console.warn('[Analyzer]', data.toString()));
    child.stdout.on('data', (chunk) => {
        if (stopped) return;
        buffer += typeof chunk === 'string' ? chunk : decoder.write(chunk);
        const lines = buffer.split('\n');
        buffer = lines.pop();
        for (const raw of lines) {
            const line = raw.replace(/\r$/, '');
            if (pending?.reqId === null && line === 'READY') {
                settle(null);
                continue;
            }
            let result;
            try {
                result = JSON.parse(line);
            } catch {
                console.warn('[Analyzer] Ignoring non-JSON output:', line.slice(0, 160));
                continue;
            }
            if (!pending || pending.reqId === null || !result || typeof result !== 'object'
                || Array.isArray(result) || result.req_id !== pending.reqId) {
                console.warn('[Analyzer] Ignoring unexpected response:', line.slice(0, 160));
                continue;
            }
            settle(null, result);
        }
    });

    return {
        ready,
        stop,
        analyze(payload) {
            const response = waitFor(payload.req_id, photoTimeoutMs);
            if (!stopped) {
                try {
                    child.stdin.write(`${JSON.stringify(payload)}\n`);
                } catch (error) {
                    stop(error);
                }
            }
            return response;
        },
    };
}

function localVerdict(result) {
    if (['keep', 'review', 'reject', 'failed'].includes(result.verdict)) return result.verdict;
    if (result.needs_review || result.needsReview) return 'review';
    if (result.keep === true) return 'keep';
    return result.keep === false ? 'reject' : 'failed';
}

function localResult(result, threshold, embeddedPreview) {
    const verdict = localVerdict(result);
    const keep = verdict === 'keep';
    const needsReview = verdict === 'review';
    const reason = result.reason || (verdict === 'failed' ? '分析器未返回有效结果' : '');
    const faces = Array.isArray(result.faces) ? result.faces.filter(Boolean) : [];
    const coverage = result.face_coverage;
    const limitations = new Set(Array.isArray(coverage?.limitations) ? coverage.limitations : []);
    if (embeddedPreview || result.isEmbeddedPreview === true) limitations.add('embedded_preview');
    const faceCoverage = coverage ? {
        detectedTotal: coverage.detected_total,
        inspectedCount: coverage.inspected_count,
        uninspectedCount: coverage.uninspected_count,
        uncertainEyeCount: coverage.uncertain_eye_count,
        closedEyeCount: coverage.closed_eye_count,
        softFaceCount: coverage.soft_face_count,
        smallRegionCount: coverage.small_region_count,
        truncated: coverage.truncated,
        maxFacesBudget: coverage.max_faces_budget,
        limitations: [...limitations],
    } : null;
    const uninspectedFaces = coverage && Array.isArray(result.uninspected_faces)
        ? result.uninspected_faces.filter(Boolean).map(({ index, bounds, confidence }) =>
            ({ index, bounds, confidence, status: 'uninspected' })) : [];
    const modelStatus = result.model_status || null;
    const exposure = result.exposure || null;
    // Older analyzers only provided the variance in the reason or face list.
    const quality = Number.isFinite(result.sharpness_score)
        ? result.sharpness_score : extractQualityNumber(reason, faces);
    const scored = computeMultiDimensionalScore({
        verdict,
        reason,
        faces,
        threshold,
        modelStatus,
        exposure,
        focus: result.focus || null,
        quality,
        faceCoverage,
        histogram: result.histogram || null,
    });
    const score = verdict === 'failed'
        ? 0
        : (Number.isFinite(result.score) ? result.score : scored.score);
    const scoreReason = Number.isFinite(result.score)
        ? summarizeScoreReason({ score, verdict, reason, engineResults: scored.engineResults, scoreBreakdown: scored.scoreBreakdown })
        : scored.scoreReason;
    return {
        verdict, keep, needsReview, needs_review: needsReview, reason,
        score, scoreVersion: scored.scoreVersion, scoreBreakdown: scored.scoreBreakdown,
        scoreReason, engineResults: scored.engineResults, faces, modelStatus, exposure,
        faceCoverage, uninspectedFaces,
        imageSize: result.image_size ?? null,
        histogram: result.histogram || null,
        sceneSignature: Array.isArray(result.scene_signature) ? result.scene_signature : null,
        focus: result.focus || null,
    };
}

function localWorkerCount(total, available, requested = process.env.VISIONCULL_WORKERS) {
    if (!available || total < 6) return 1;
    if (requested != null && String(requested).trim() && Number.isFinite(Number(requested))) {
        return Math.min(6, Math.max(1, Math.trunc(Number(requested))));
    }
    return Math.min(Math.max(2, Math.floor(os.cpus().length / 2)), 4);
}

async function runLocalProcess({
    files, targetPath, blurThreshold, analyzerCommand, previews, sendUpdate, workerCount, inspectAllFaces,
    exiftoolDaemon, signal: scanSignal, taskId, startupTimeoutMs, photoTimeoutMs, fsModule, pathModule, spawnProcess,
}) {
    const count = localWorkerCount(files.length, analyzerCommand.available, workerCount);
    const pool = new AbortController();
    const signal = AbortSignal.any([scanSignal, pool.signal]);
    let nextIndex = 0;
    let completed = 0;

    // Best-effort fast batch camera/timestamp EXIF read so multi-camera timeline & RAW timestamps are accurate.
    let batchCameraMap = {};
    if (exiftoolDaemon?.ready && typeof exiftoolDaemon.getBatchCameraMetadata === 'function' && files.length) {
        try {
            const absPaths = files.map((f) => pathModule.join(targetPath, f));
            batchCameraMap = await exiftoolDaemon.getBatchCameraMetadata(absPaths) || {};
        } catch {
            batchCameraMap = {};
        }
    }
    if (signal.aborted) return;

    async function worker() {
        let analyzer;
        async function start() {
            try {
                analyzer = createAnalyzer(analyzerCommand, spawnProcess, signal, startupTimeoutMs, photoTimeoutMs);
                await analyzer.ready;
            } catch (error) {
                analyzer = null;
                return error;
            }
        }

        try {
            while (!signal.aborted && nextIndex < files.length) {
                // Claim the file and its FIFO preview together, before yielding to another worker.
                const index = nextIndex++;
                const file = files[index];
                const originalPath = pathModule.join(targetPath, file);
                const [previewPath, startupError] = await Promise.all([
                    previews.take(),
                    !analyzer && analyzerCommand.available ? start() : null,
                ]);
                if (signal.aborted) return;
                let result;
                if (startupError) {
                    if (count === 1 && index === 0) throw startupError;
                    result = { verdict: 'failed', reason: startupError.message };
                } else if (!previewPath) {
                    result = { verdict: 'review', reason: 'RAW 预览不可用，建议人工复核' };
                } else if (!analyzerCommand.available) {
                    result = { verdict: 'failed', reason: '本地分析器未就绪' };
                } else {
                    try {
                        result = await analyzer.analyze({
                            req_id: `${taskId}:${index}`, file: previewPath, threshold: blurThreshold, include_faces: false,
                            ...(inspectAllFaces === true && { inspect_all_faces: true }),
                        });
                    } catch (error) {
                        if (signal.aborted) return;
                        result = { verdict: 'failed', reason: error.message };
                    }
                    if (signal.aborted) return;
                    if (localVerdict(result) === 'failed') {
                        analyzer.stop(new Error(result.reason));
                        analyzer = null;
                    }
                }
                let fileSize;
                try {
                    fileSize = formatFileSize(fsModule.statSync(originalPath).size);
                } catch (error) {
                    result = { verdict: 'failed', reason: `读取文件信息失败：${error.message}` };
                    fileSize = '未知';
                }
                const exifEntry = batchCameraMap[originalPath] || batchCameraMap[pathModule.resolve(originalPath)] || null;
                sendUpdate({
                    type: 'progress', current: ++completed, total: files.length, fileName: file,
                    ...localResult(result, blurThreshold, isRAW(file) && !!previewPath), originalPath, previewPath, fileSize,
                    ...burstMetadata(result, originalPath, fsModule, exifEntry),
                });
            }
        } finally {
            analyzer?.stop();
        }
    }

    try {
        await Promise.all(Array.from({ length: count }, worker));
        if (!signal.aborted) sendUpdate({ type: 'done' });
    } finally {
        pool.abort();
    }
}

module.exports = {
    createProcessService,
};
