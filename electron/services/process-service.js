const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { net } = require('electron');
const { isRAW, listImageFiles } = require('../file-types');
const { resolveAnalyzerCommand } = require('../analyzer-runtime');

const CLOUD_AI_ENABLED = false;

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

function deriveScore({ keep, reason, faces, threshold }) {
    const quality = extractQualityNumber(reason, faces);
    if (Number.isFinite(quality) && threshold) {
        const normalized = Math.round((quality / threshold) * 72);
        const base = keep ? 26 : 8;
        return Math.max(5, Math.min(98, base + normalized));
    }
    return keep ? 78 : 36;
}

function buildLocalEngineResults({ keep, reason, faces, score, threshold, modelStatus, exposure }) {
    const quality = extractQualityNumber(reason, faces);
    const focusReason = Number.isFinite(quality)
        ? `清晰度 ${Math.round(quality)}，阈值 ${Math.round(threshold)}`
        : reason || '未获得清晰度数值';
    const blinkCount = faces.filter((face) => face.is_blink).length;
    const uncertainEyeCount = faces.filter((face) => face.eye_state === 'uncertain').length;
    const faceCount = faces.length;
    const blinkVerdict = blinkCount > 0 ? 'review' : (uncertainEyeCount > 0 ? 'review' : 'pass');
    const blinkReason = faceCount
        ? (
            blinkCount > 0
                ? `检测到 ${blinkCount} 张人脸疑似闭眼，建议人工复核`
                : (uncertainEyeCount > 0 ? `${uncertainEyeCount} 张人脸眼部状态不确定，建议人工复核` : '未检测到闭眼')
        )
        : '未检测到人脸，跳过闭眼判断';

    const runtimeReason = modelStatus?.onnx_ready
        ? `YuNet 人脸检测 + OCEC 闭眼模型已就绪，特征点使用 ${modelStatus.landmark_model || 'FaceMesh'}`
        : `ONNX 模型未完整就绪，当前人脸检测降级到 ${modelStatus?.face_detector || 'haar'}${modelStatus?.reason ? `：${modelStatus.reason}` : ''}`;
    const exposureStatus = exposure?.status || 'normal';
    const exposureVerdict = exposure?.needs_review ? 'review' : 'pass';
    const exposureScore = exposure?.needs_review ? 68 : 92;

    return [
        {
            id: 'runtime',
            name: '本地模型运行时',
            score: modelStatus?.onnx_ready ? 94 : 62,
            verdict: modelStatus?.onnx_ready ? 'pass' : 'review',
            reason: runtimeReason,
        },
        {
            id: 'focus',
            name: faceCount ? '人脸清晰度' : '全局清晰度',
            score,
            verdict: keep ? 'pass' : 'fail',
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
            reason: blinkReason,
        },
        {
            id: 'composition',
            name: '基础构图',
            score: keep ? Math.max(70, Math.min(90, score - 4)) : Math.max(20, Math.min(62, score + 8)),
            verdict: keep ? 'pass' : 'review',
            reason: keep ? '主体可用，进入保留候选' : '画面质量需要人工确认',
        },
    ];
}

function summarizeScoreReason({ score, keep, reason, engineResults = [] }) {
    const hasReview = engineResults.some((engine) => engine.verdict === 'review');
    const leading = hasReview ? '建议复核' : (keep ? '建议保留' : '建议淘汰/复核');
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
}) {
    let activeProcessAbort = null;

    async function runProcess({ targetPath, blurThreshold, formatFilter = 'all', aiConfig = { enabled: false }, sendUpdate }) {
        if (!targetPath || !fsModule.existsSync(targetPath)) {
            sendUpdate({ type: 'error', message: '提供的路径不存在或为空' });
            return;
        }

        const previewDir = cacheService.ensureCacheDir();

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

        let aborted = false;
        activeProcessAbort = () => {
            aborted = true;
        };

        const analyzerCommand = resolveAnalyzerCommand({ app, appDir });
        if (analyzerCommand.available) {
            console.log(`[Analyzer] Using ${analyzerCommand.mode}: ${analyzerCommand.executable}`);
        } else {
            console.log(`[Analyzer] ${analyzerCommand.reason}; using pass-through mode`);
        }

        const previewMap = new Map();

        for (let index = 0; index < files.length; index += 1) {
            if (aborted) break;
            const file = files[index];

            if (isRAW(file)) {
                const filePath = pathModule.join(targetPath, file);
                sendUpdate({
                    type: 'extracting',
                    current: index + 1,
                    total: files.length,
                    fileName: file,
                });

                try {
                    const previewPath = await exiftoolDaemon.extractPreview(filePath, previewDir, fsModule);
                    if (previewPath) {
                        previewMap.set(file, previewPath);
                    }
                } catch (error) {
                    console.error(`[Preview] Failed for ${file}:`, error.message);
                }
            } else {
                previewMap.set(file, pathModule.join(targetPath, file));
            }
        }

        if (aborted) {
            sendUpdate({ type: 'cancelled' });
            activeProcessAbort = null;
            return;
        }

        if (aiConfig && aiConfig.enabled) {
            console.log('[Analyzer] Cloud AI config was provided but local engine mode is locked for this build.');
        }

        if (CLOUD_AI_ENABLED && aiConfig && aiConfig.enabled) {
            await runAiProcess({
                files,
                targetPath,
                aiConfig,
                previewMap,
                sendUpdate,
                wasAborted: () => aborted,
                fsModule,
                pathModule,
                fetchImpl,
            });
            activeProcessAbort = null;
            return;
        }

        if (!analyzerCommand.available) {
            for (let index = 0; index < files.length; index += 1) {
                if (aborted) break;
                const file = files[index];
                sendUpdate({
                    type: 'progress',
                    current: index + 1,
                    fileName: file,
                    keep: true,
                    reason: '分析器未就绪，默认保留',
                    score: 78,
                    scoreReason: '建议保留：分析器未就绪，当前按默认保留处理。',
                    engineResults: [
                        { id: 'runtime', name: '运行时检查', score: 78, verdict: 'review', reason: '分析器未就绪，默认保留等待人工确认' },
                    ],
                    faces: [],
                    originalPath: pathModule.join(targetPath, file),
                    previewPath: previewMap.get(file) || null,
                    fileSize: formatFileSize(fsModule.statSync(pathModule.join(targetPath, file)).size),
                });
            }
            sendUpdate({ type: 'done' });
            activeProcessAbort = null;
            return;
        }

        await runLocalProcess({
            files,
            total,
            targetPath,
            blurThreshold,
            analyzerCommand,
            previewMap,
            sendUpdate,
            wasAborted: () => aborted,
            clearAbort: () => {
                activeProcessAbort = null;
            },
            fsModule,
            pathModule,
            spawnProcess,
        });
    }

    return {
        runProcess,
        cancelProcess() {
            if (activeProcessAbort) {
                activeProcessAbort();
                activeProcessAbort = null;
            }
        },
    };
}

async function runAiProcess({
    files,
    targetPath,
    aiConfig,
    previewMap,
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
        const analysisPath = previewMap.get(file) || pathModule.join(targetPath, file);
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

            const aiResult = JSON.parse(resultText);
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
            scoreReason = aiResult.scoreReason || summarizeScoreReason({ score, keep, reason, engineResults });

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
            originalPath: pathModule.join(targetPath, file),
            previewPath: previewMap.get(file) || null,
            fileSize: formatFileSize(fsModule.statSync(pathModule.join(targetPath, file)).size),
        });
    }

    sendUpdate({ type: 'done' });
}

async function runLocalProcess({
    files,
    total,
    targetPath,
    blurThreshold,
    analyzerCommand,
    previewMap,
    sendUpdate,
    wasAborted,
    clearAbort,
    fsModule,
    pathModule,
    spawnProcess,
}) {
    const child = spawnProcess(analyzerCommand.executable, analyzerCommand.args);
    let current = 0;
    let stdoutBuffer = '';

    function processNext() {
        if (wasAborted()) {
            try {
                child.stdin.write('exit\n');
            } catch {
                // Ignore shutdown errors.
            }
            sendUpdate({ type: 'cancelled' });
            return;
        }

        if (current >= total) {
            try {
                child.stdin.write('exit\n');
            } catch {
                // Ignore shutdown errors.
            }
            sendUpdate({ type: 'done' });
            clearAbort();
            return;
        }

        const file = files[current];
        if (isRAW(file) && !previewMap.has(file)) {
            current += 1;
            const filePath = pathModule.join(targetPath, file);
            sendUpdate({
                type: 'progress',
                current,
                fileName: file,
                keep: true,
                reason: 'RAW 预览不可用，保留等待人工复核',
                score: 66,
                scoreReason: '建议复核：RAW 预览或元数据不可用，未执行图像质量判断。',
                engineResults: [
                    { id: 'raw-preview', name: 'RAW 预览', score: 66, verdict: 'review', reason: '未取得可分析预览，JPG 筛选和 XMP 写入不受影响' },
                ],
                faces: [],
                modelStatus: null,
                exposure: null,
                originalPath: filePath,
                previewPath: null,
                fileSize: formatFileSize(fsModule.statSync(filePath).size),
            });
            processNext();
            return;
        }
        const analysisPath = previewMap.get(file) || pathModule.join(targetPath, file);
        const payload = JSON.stringify({ file: analysisPath, threshold: blurThreshold });
        child.stdin.write(`${payload}\n`);
    }

    child.stdout.on('data', (data) => {
        stdoutBuffer += data.toString();
        const lines = stdoutBuffer.split('\n');
        stdoutBuffer = lines.pop();

        for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed) continue;

            if (trimmed === 'READY') {
                processNext();
                continue;
            }

            const file = files[current];
            const filePath = pathModule.join(targetPath, file);
            let keep = false;
            let reason = '';
            let faces = [];
            let score = 0;
            let engineResults = [];
            let scoreReason = '';
            let modelStatus = null;
            let exposure = null;

            try {
                const result = JSON.parse(trimmed);
                keep = result.keep === true;
                reason = result.reason || '';
                faces = result.faces || [];
                modelStatus = result.model_status || null;
                exposure = result.exposure || null;
                score = typeof result.score === 'number'
                    ? result.score
                    : deriveScore({ keep, reason, faces, threshold: blurThreshold });
                if (result.needs_review && keep) {
                    score = Math.min(score, 68);
                }
                engineResults = buildLocalEngineResults({ keep, reason, faces, score, threshold: blurThreshold, modelStatus, exposure });
                scoreReason = summarizeScoreReason({ score, keep, reason, engineResults });
            } catch {
                keep = false;
                reason = '分析器输出异常或解析失败';
                score = 12;
                engineResults = [
                    { id: 'parser', name: '结果解析', score: 12, verdict: 'fail', reason },
                ];
                scoreReason = `建议复核：${reason}`;
            }

            current += 1;

            sendUpdate({
                type: 'progress',
                current,
                fileName: file,
                keep,
                reason,
                score,
                scoreReason,
                engineResults,
                faces,
                modelStatus,
                exposure,
                originalPath: filePath,
                previewPath: previewMap.get(file) || null,
                fileSize: formatFileSize(fs.statSync(filePath).size),
            });

            processNext();
        }
    });

    child.stderr.on('data', (data) => {
        console.error('ANALYZER ERROR:', data.toString());
    });

    child.on('error', (error) => {
        console.error('Failed to start analyzer:', error);
        sendUpdate({ type: 'error', message: '无法启动分析引擎' });
    });

    child.on('close', (code) => {
        if (current < total && !wasAborted()) {
            sendUpdate({
                type: 'error',
                message: `分析引擎异常退出 (代码 ${code})`,
            });
        }
    });
}

module.exports = {
    createProcessService,
};
