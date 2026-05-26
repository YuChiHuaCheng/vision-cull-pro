import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, extname, join, relative } from 'node:path';
import { spawn } from 'node:child_process';

const root = process.cwd();
const pythonPath = join(root, '.venv', 'bin', 'python');
const analyzerPath = join(root, 'python', 'analyzer.py');
const defaultFixtureRoot = '/Users/dylanzeng/Desktop/vibe-project/test-photo-set';
const fixtureRoot = process.argv[2] || defaultFixtureRoot;
const threshold = Number(process.argv[3] || 200);
const imageExts = new Set(['.jpg', '.jpeg', '.png']);

function collectImages(dir) {
    if (!existsSync(dir)) return [];
    const entries = readdirSync(dir, { withFileTypes: true });
    const files = [];

    for (const entry of entries) {
        const fullPath = join(dir, entry.name);
        if (entry.isDirectory()) {
            files.push(...collectImages(fullPath));
        } else if (imageExts.has(extname(entry.name).toLowerCase())) {
            files.push(fullPath);
        }
    }

    return files.sort((a, b) => a.localeCompare(b));
}

function labelFor(filePath) {
    const name = basename(filePath).toLowerCase();
    if (name.includes('blur')) return 'expected_reject_blur';
    if (name.includes('underexposed') || name.includes('overexposed') || name.includes('dark')) return 'expected_review_exposure';
    if (name.includes('keep')) return 'expected_keep';
    return 'unlabeled';
}

function expectedOutcomeFor(label) {
    if (label === 'expected_keep') return 'keep';
    if (label === 'expected_reject_blur') return 'reject';
    if (label === 'expected_review_exposure') return 'review';
    return null;
}

function outcomeFor(result) {
    if (result.keep) return result.needs_review ? 'review' : 'keep';
    return 'reject';
}

function runAnalyzer(files) {
    return new Promise((resolve, reject) => {
        const child = spawn(pythonPath, [analyzerPath], { cwd: root, stdio: ['pipe', 'pipe', 'pipe'] });
        const results = [];
        let stdoutBuffer = '';
        let current = 0;

        function sendNext() {
            if (current >= files.length) {
                child.stdin.write('exit\n');
                return;
            }
            child.stdin.write(`${JSON.stringify({
                file: files[current],
                threshold,
                include_faces: false,
            })}\n`);
        }

        child.stdout.on('data', (chunk) => {
            stdoutBuffer += chunk.toString();
            const lines = stdoutBuffer.split('\n');
            stdoutBuffer = lines.pop();

            for (const line of lines) {
                const trimmed = line.trim();
                if (!trimmed) continue;
                if (trimmed === 'READY') {
                    sendNext();
                    continue;
                }

                try {
                    const result = JSON.parse(trimmed);
                    results.push({ file: files[current], result });
                } catch (error) {
                    results.push({
                        file: files[current],
                        result: { keep: false, reason: `parse error: ${error.message}`, faces: [] },
                    });
                }

                current += 1;
                sendNext();
            }
        });

        child.stderr.on('data', (chunk) => {
            process.stderr.write(chunk);
        });

        child.on('error', reject);
        child.on('close', (code) => {
            if (code !== 0) {
                reject(new Error(`analyzer exited with code ${code}`));
                return;
            }
            resolve(results);
        });
    });
}

function summarize(results) {
    const summary = {
        total: results.length,
        keep: 0,
        reject: 0,
        needsReview: 0,
        faces: 0,
        onnxReady: 0,
        detectors: new Map(),
        labels: new Map(),
        labelOutcomes: new Map(),
        exposures: new Map(),
        reasons: new Map(),
    };

    for (const item of results) {
        const result = item.result || {};
        const faces = Array.isArray(result.faces) ? result.faces : [];
        const label = labelFor(item.file);
        const outcome = outcomeFor(result);
        const exposureStatus = result.exposure?.status || 'unknown';
        summary.labels.set(label, (summary.labels.get(label) || 0) + 1);
        const labelOutcome = summary.labelOutcomes.get(label) || { keep: 0, reject: 0, review: 0 };
        labelOutcome[outcome] += 1;
        summary.labelOutcomes.set(label, labelOutcome);
        summary.exposures.set(exposureStatus, (summary.exposures.get(exposureStatus) || 0) + 1);
        summary.faces += faces.length;
        if (result.keep) summary.keep += 1;
        else summary.reject += 1;
        if (result.needs_review) summary.needsReview += 1;
        if (result.model_status?.onnx_ready) summary.onnxReady += 1;
        for (const face of faces) {
            const detector = face.detector || result.model_status?.face_detector || 'unknown';
            summary.detectors.set(detector, (summary.detectors.get(detector) || 0) + 1);
        }
        const reasonKey = String(result.reason || 'no reason').split('(')[0].trim();
        summary.reasons.set(reasonKey, (summary.reasons.get(reasonKey) || 0) + 1);
    }

    return summary;
}

function buildReport(results, summary) {
    const items = results.map((item) => {
        const result = item.result || {};
        const label = labelFor(item.file);
        const outcome = outcomeFor(result);
        const expected = expectedOutcomeFor(label);
        const faces = Array.isArray(result.faces) ? result.faces : [];
        const issue = expected && expected !== outcome;

        return {
            file: relative(fixtureRoot, item.file),
            label,
            expected,
            outcome,
            issue,
            keep: result.keep === true,
            needsReview: result.needs_review === true,
            faceCount: faces.length,
            detector: result.model_status?.face_detector || 'unknown',
            onnxReady: result.model_status?.onnx_ready === true,
            exposure: result.exposure?.status || 'unknown',
            reason: result.reason || '',
        };
    });
    const falseRejects = items.filter((item) => item.expected === 'keep' && item.outcome === 'reject');

    return {
        generatedAt: new Date().toISOString(),
        fixtureRoot,
        threshold,
        summary: {
            total: summary.total,
            keep: summary.keep,
            reject: summary.reject,
            needsReview: summary.needsReview,
            faces: summary.faces,
            onnxReady: summary.onnxReady,
            labels: Object.fromEntries(summary.labels),
            labelOutcomes: Object.fromEntries(summary.labelOutcomes),
            detectors: Object.fromEntries(summary.detectors),
            exposures: Object.fromEntries(summary.exposures),
            reasons: Object.fromEntries([...summary.reasons.entries()].sort((a, b) => b[1] - a[1])),
            issueCount: items.filter((item) => item.issue).length,
            falseRejectCount: falseRejects.length,
        },
        falseRejects,
        issues: items.filter((item) => item.issue),
        items,
    };
}

if (!existsSync(pythonPath)) {
    throw new Error(`Missing Python runtime: ${pythonPath}`);
}
if (!existsSync(analyzerPath)) {
    throw new Error(`Missing analyzer: ${analyzerPath}`);
}

const files = collectImages(fixtureRoot);
if (!files.length) {
    throw new Error(`No JPG/PNG fixtures found under ${fixtureRoot}`);
}

const results = await runAnalyzer(files);
const summary = summarize(results);
const report = buildReport(results, summary);
mkdirSync(join(root, 'reports'), { recursive: true });
const reportPath = join(root, 'reports', 'local-engine-latest.json');
writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');

console.log(`\n[local-eval] fixtureRoot=${fixtureRoot}`);
console.log(`[local-eval] threshold=${threshold}`);
console.log(`[local-eval] total=${summary.total} keep=${summary.keep} reject=${summary.reject} needsReview=${summary.needsReview}`);
console.log(`[local-eval] faces=${summary.faces} onnxReadyResults=${summary.onnxReady}/${summary.total}`);
console.log(`[local-eval] labels=${JSON.stringify(Object.fromEntries(summary.labels))}`);
console.log(`[local-eval] labelOutcomes=${JSON.stringify(Object.fromEntries(summary.labelOutcomes))}`);
console.log(`[local-eval] detectors=${JSON.stringify(Object.fromEntries(summary.detectors))}`);
console.log(`[local-eval] exposures=${JSON.stringify(Object.fromEntries(summary.exposures))}`);
console.log(`[local-eval] issues=${report.summary.issueCount} falseRejects=${report.summary.falseRejectCount} report=${reportPath}`);
console.log('[local-eval] top reasons:');
for (const [reason, count] of [...summary.reasons.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8)) {
    console.log(`  ${count}x ${reason}`);
}

console.log('\n[local-eval] sample results:');
for (const item of results.slice(0, 12)) {
    const result = item.result || {};
    const faces = Array.isArray(result.faces) ? result.faces.length : 0;
    const exposure = result.exposure?.status || 'unknown';
    console.log(`  ${basename(item.file)} | keep=${Boolean(result.keep)} review=${Boolean(result.needs_review)} faces=${faces} exposure=${exposure} | ${result.reason || ''}`);
}
