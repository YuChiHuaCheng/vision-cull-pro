const { randomUUID } = require('node:crypto');
const { StringDecoder } = require('node:string_decoder');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { net } = require('electron');
const { isJPG, isRAW, listImageFiles } = require('../file-types');
const { resolveAnalyzerCommand } = require('../analyzer-runtime');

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

function burstMetadata(result, filePath, fsModule) {
    return {
        dhash: result.dhash || null,
        sharpnessScore: typeof result.sharpness_score === 'number' ? result.sharpness_score : null,
        capturedAtMs: extractCapturedAtMs(filePath, fsModule),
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

function deriveScore({ keep, quality, threshold }) {
    if (Number.isFinite(quality) && threshold) {
        const normalized = Math.round((quality / threshold) * 72);
        const base = keep ? 26 : 8;
        return Math.max(keep ? 70 : 5, Math.min(98, base + normalized));
    }
    return keep ? 78 : 36;
}

function buildLocalEngineResults({ verdict, reason, faces, score, threshold, modelStatus, exposure, focus, quality }) {
    if (verdict === 'failed') {
        return [{ id: 'runtime', name: '本地分析', score: 0, verdict: 'fail', reason }];
    }
    const keep = verdict === 'keep';
    const focusReason = focus?.reason || (Number.isFinite(quality)
        ? `清晰度 ${Math.round(quality)}，阈值 ${Math.round(threshold)}`
        : reason || '未获得清晰度数值');
    const blinkCount = faces.filter((face) => face.is_blink).length;
    const uncertainEyeCount = faces.filter((face) => face.eye_state === 'uncertain').length;
    const faceCount = faces.length;
    const focusVerdict = focus?.verdict ?? (quality == null || quality >= threshold ? 'pass'
        : (quality < threshold * (faceCount ? 0.45 : 0.35) ? 'fail' : 'review'));
    const blinkRejected = verdict === 'reject' && blinkCount > 0 && blinkCount === faceCount && focusVerdict !== 'fail';
    const blinkVerdict = blinkRejected ? 'fail' : (blinkCount || uncertainEyeCount ? 'review' : 'pass');
    const blinkReason = faceCount
        ? (
            blinkCount > 0
                ? `检测到 ${blinkCount} 张人脸疑似闭眼，建议人工复核`
                : (uncertainEyeCount > 0 ? `${uncertainEyeCount} 张人脸眼部状态不确定，建议人工复核` : '未检测到闭眼')
        )
        : '未检测到人脸，跳过闭眼判断';

    const meshUnavailable = modelStatus?.landmark_model === 'unavailable';
    const runtimeReady = modelStatus?.onnx_ready && !meshUnavailable;
    const runtimeReason = meshUnavailable ? 'FaceMesh 不可用，无法判断眼态' : modelStatus?.onnx_ready
        ? `YuNet 人脸检测 + OCEC 闭眼模型已就绪，特征点使用 ${modelStatus.landmark_model || 'FaceMesh'}`
        : `ONNX 模型未完整就绪，当前人脸检测降级到 ${modelStatus?.face_detector || 'haar'}${modelStatus?.reason ? `：${modelStatus.reason}` : ''}`;
    const exposureStatus = exposure?.status || 'normal';
    const exposureVerdict = exposure?.needs_review ? 'review' : 'pass';
    const exposureScore = exposure?.needs_review ? 68 : (exposure?.severity === 'notice' ? 78 : 92);

    return [
        {
            id: 'runtime',
            name: '本地模型运行时',
            score: runtimeReady ? 94 : 62,
            verdict: runtimeReady ? 'pass' : 'review',
            reason: runtimeReason,
        },
        {
            id: 'focus',
            name: faceCount ? '人脸清晰度' : '全局清晰度',
            score,
            verdict: focusVerdict,
            reason: focusReason,
        },
        {
            id: 'exposure',
            name: '曝光与动态范围',
            score: exposureScore,
            verdict: exposureVerdict,
            reason: exposure?.reason || (exposureStatus === 'normal' ? '曝光正常' : '曝光状态待确认'),
        },
        {
            id: 'blink',
            name: '闭眼检测',
            score: blinkCount > 0 ? 58 : (uncertainEyeCount > 0 ? 66 : 92),
            verdict: blinkVerdict,
            reason: blinkRejected ? reason : blinkReason,
        },
        {
            id: 'composition',
            name: '基础构图',
            score: keep ? Math.max(70, Math.min(90, score - 4)) : Math.max(20, Math.min(62, score + 8)),
            verdict: keep ? 'pass' : (verdict === 'reject' ? 'fail' : 'review'),
            reason: keep ? '主体可用，进入保留候选' : reason,
        },
    ];
}

function summarizeScoreReason({ score, verdict, reason, engineResults = [] }) {
    if (verdict === 'failed') return `分析失败：${reason}`;
    const leading = { keep: '建议保留', review: '建议复核', reject: '建议淘汰' }[verdict];
    const engineSummary = engineResults
        .slice(0, 2)
        .map((engine) => `${engine.name}${engine.score ? ` ${Math.round(engine.score)}分` : ''}`)
        .join('，');
    return `${leading}：综合 ${Math.round(score)} 分。${reason || engineSummary || '已完成本地质量检测'}`;
}

function createProcessService({
    app,
    appDir,
    exiftoolDaemon,
    cacheService,
    fsModule = fs,
    pathModule = path,
    spawnProcess = spawn,
    fetchImpl = net.fetch,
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

    async function runScan({ targetPath, blurThreshold = 200, formatFilter = 'all', aiConfig, taskId, sendUpdate, signal }) {
        if (!targetPath || !fsModule.existsSync(targetPath)) {
            sendUpdate({ type: 'error', message: '提供的路径不存在或为空' });
            return;
        }

        const previewDir = cacheService.ensureProjectCacheDir
            ? cacheService.ensureProjectCacheDir(targetPath)
            : cacheService.ensureCacheDir();

        let files;
        try {
            files = listImageFiles(fsModule, targetPath, formatFilter);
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
    let cancelWait;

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
        cancelWait?.({ previewPath: null });
    }

    signal.addEventListener('abort', close, { once: true });
    fill();
    return {
        close,
        async take() {
            if (closed) return null;
            fill();
            try {
                const item = await new Promise((resolve) => {
                    cancelWait = resolve;
                    queue.shift().then(resolve);
                });
                if (item.error) throw item.error;
                return item.previewPath;
            } finally {
                cancelWait = null;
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
    child.on('close', (code) => stop(new Error(`分析引擎异常退出 (代码 ${code})`)));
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

function localResult(result, threshold) {
    let { verdict } = result;
    if (!['keep', 'review', 'reject', 'failed'].includes(verdict)) {
        if (result.needs_review || result.needsReview) verdict = 'review';
        else if (result.keep === true) verdict = 'keep';
        else verdict = result.keep === false ? 'reject' : 'failed';
    }
    const keep = verdict === 'keep';
    const needsReview = verdict === 'review';
    const reason = result.reason || (verdict === 'failed' ? '分析器未返回有效结果' : '');
    const faces = Array.isArray(result.faces) ? result.faces.filter(Boolean) : [];
    const modelStatus = result.model_status || null;
    const exposure = result.exposure || null;
    // Older analyzers only provided the variance in the reason or face list.
    const quality = Number.isFinite(result.sharpness_score)
        ? result.sharpness_score : extractQualityNumber(reason, faces);
    const rawScore = Number.isFinite(result.score) ? result.score : deriveScore({ keep, quality, threshold });
    const keepLimit = exposure?.severity === 'notice' ? 78 : 100;
    const score = verdict === 'failed' ? 0 : Math.min(rawScore, { keep: keepLimit, review: 68, reject: 35 }[verdict]);
    const engineResults = buildLocalEngineResults({
        verdict, reason, faces, score, threshold, modelStatus, exposure, focus: result.focus, quality,
    });
    const scoreReason = summarizeScoreReason({ score, verdict, reason, engineResults });
    return {
        verdict, keep, needsReview, needs_review: needsReview, reason,
        score, scoreReason, engineResults, faces, modelStatus, exposure,
        imageSize: result.image_size ?? null,
    };
}

async function runLocalProcess({
    files, targetPath, blurThreshold, analyzerCommand, previews, sendUpdate,
    signal, taskId, startupTimeoutMs, photoTimeoutMs, fsModule, pathModule, spawnProcess,
}) {
    let analyzer;
    try {
        if (analyzerCommand.available) {
            analyzer = createAnalyzer(analyzerCommand, spawnProcess, signal, startupTimeoutMs, photoTimeoutMs);
            await analyzer.ready;
        }
        for (const [index, file] of files.entries()) {
            if (signal.aborted) return;
            const originalPath = pathModule.join(targetPath, file);
            const previewPath = await previews.take();
            if (signal.aborted) return;
            let result;
            if (!previewPath) {
                result = { verdict: 'review', reason: 'RAW 预览不可用，建议人工复核' };
            } else if (!analyzerCommand.available) {
                result = { verdict: 'failed', reason: '本地分析器未就绪' };
            } else {
                if (!analyzer) {
                    analyzer = createAnalyzer(analyzerCommand, spawnProcess, signal, startupTimeoutMs, photoTimeoutMs);
                    await analyzer.ready;
                }
                if (signal.aborted) return;
                try {
                    result = await analyzer.analyze({
                        // The inspector renders crops from normalized coordinates. Avoid embedding JPEGs in project JSON.
                        req_id: `${taskId}:${index}`, file: previewPath, threshold: blurThreshold, include_faces: false,
                    });
                } catch (error) {
                    if (signal.aborted) return;
                    result = { verdict: 'failed', reason: error.message };
                    analyzer.stop();
                    analyzer = null;
                }
            }
            if (signal.aborted) return;
            let fileSize;
            try {
                fileSize = formatFileSize(fsModule.statSync(originalPath).size);
            } catch (error) {
                result = { verdict: 'failed', reason: `读取文件信息失败：${error.message}` };
                fileSize = '未知';
            }
            sendUpdate({
                type: 'progress', current: index + 1, fileName: file,
                ...localResult(result, blurThreshold), originalPath, previewPath, fileSize,
                ...burstMetadata(result, originalPath, fsModule),
            });
        }
        sendUpdate({ type: 'done' });
    } finally {
        analyzer?.stop();
    }
}

module.exports = {
    createProcessService,
};
