import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, extname, join, relative } from 'node:path';
import { spawn } from 'node:child_process';

const root = process.cwd();
const pythonPath = join(root, '.venv', 'bin', 'python');
const analyzerPath = join(root, 'python', 'analyzer.py');
const defaultFixtureRoot = join(root, '..', 'test-photo-set');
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

const outcomes = ['keep', 'review', 'reject', 'failed'];

function outcomeFor(result) {
    if (outcomes.includes(result.verdict)) return result.verdict;
    if (result.needs_review || result.needsReview) return 'review';
    if (result.keep === true) return 'keep';
    return result.keep === false ? 'reject' : 'failed';
}

function runAnalyzer(files) {
    return new Promise((resolve, reject) => {
        const child = spawn(pythonPath, [analyzerPath], { cwd: root, stdio: ['pipe', 'pipe', 'pipe'] });
        const results = [];
        let stdoutBuffer = '';
        let current = 0;
        let ready = false;
        child.stdout.setEncoding('utf8');
        child.stdin.on('error', reject);

        function sendNext() {
            if (current >= files.length) {
                child.stdin.write('exit\n');
                return;
            }
            child.stdin.write(`${JSON.stringify({
                req_id: current,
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
                const message = line.replace(/\r$/, '');
                if (!ready && message === 'READY') {
                    ready = true;
                    sendNext();
                    continue;
                }

                let result;
                try {
                    result = JSON.parse(message);
                } catch {
                    console.warn('[local-eval] Ignoring analyzer log:', message.slice(0, 160));
                    continue;
                }
                if (!ready || current >= files.length || !result || typeof result !== 'object') continue;
                // Older analyzers only returned the boolean fields.
                if ('req_id' in result ? result.req_id !== current : typeof result.keep !== 'boolean') continue;
                results.push({ file: files[current], result });
                current += 1;
                sendNext();
            }
        });

        child.stderr.on('data', (chunk) => {
            process.stderr.write(chunk);
        });

        child.on('error', reject);
        child.on('close', (code) => {
            if (code !== 0 || current !== files.length) {
                reject(new Error(`analyzer exited with code ${code} (${current}/${files.length})`));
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
        review: 0,
        failed: 0,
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
        const labelOutcome = summary.labelOutcomes.get(label) || { keep: 0, reject: 0, review: 0, failed: 0 };
        labelOutcome[outcome] += 1;
        summary.labelOutcomes.set(label, labelOutcome);
        summary.exposures.set(exposureStatus, (summary.exposures.get(exposureStatus) || 0) + 1);
        summary.faces += faces.length;
        summary[outcome] += 1;
        if (result.model_status?.onnx_ready) summary.onnxReady += 1;
        for (const face of faces) {
            const detector = face.detector || result.model_status?.face_detector || 'unknown';
            summary.detectors.set(detector, (summary.detectors.get(detector) || 0) + 1);
        }
        const reasonKey = String(result.reason || 'no reason').split('(')[0].trim();
        summary.reasons.set(reasonKey, (summary.reasons.get(reasonKey) || 0) + 1);
    }

    summary.percentages = Object.fromEntries(outcomes.map((key) => [
        key, summary.total ? Number((100 * summary[key] / summary.total).toFixed(2)) : 0,
    ]));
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
            keep: outcome === 'keep',
            needsReview: outcome === 'review',
            faceCount: faces.length,
            detector: result.model_status?.face_detector || 'unknown',
            onnxReady: result.model_status?.onnx_ready === true,
            exposure: result.exposure?.status || 'unknown',
            exposureSeverity: result.exposure?.severity || 'unknown',
            reason: result.reason || '',
        };
    });
    // A filename is a hint, not a verified photographer decision.
    const keepLabelRejects = items.filter((item) => item.expected === 'keep' && item.outcome === 'reject');

    return {
        generatedAt: new Date().toISOString(),
        fixtureRoot,
        threshold,
        summary: {
            total: summary.total,
            keep: summary.keep,
            reject: summary.reject,
            review: summary.review,
            failed: summary.failed,
            percentages: summary.percentages,
            faces: summary.faces,
            onnxReady: summary.onnxReady,
            labels: Object.fromEntries(summary.labels),
            labelOutcomes: Object.fromEntries(summary.labelOutcomes),
            detectors: Object.fromEntries(summary.detectors),
            exposures: Object.fromEntries(summary.exposures),
            reasons: Object.fromEntries([...summary.reasons.entries()].sort((a, b) => b[1] - a[1])),
            issueCount: items.filter((item) => item.issue).length,
            keepLabelRejectCount: keepLabelRejects.length,
            keptWithExposureNotice: items.filter(item =>
                item.outcome === 'keep' && item.exposureSeverity === 'notice').length,
        },
        keepLabelRejects,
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
console.log(`[local-eval] total=${summary.total} ${outcomes.map((key) => `${key}=${summary[key]} (${summary.percentages[key]}%)`).join(' ')}`);
console.log(`[local-eval] faces=${summary.faces} onnxReadyResults=${summary.onnxReady}/${summary.total}`);
console.log(`[local-eval] labels=${JSON.stringify(Object.fromEntries(summary.labels))}`);
console.log(`[local-eval] labelOutcomes=${JSON.stringify(Object.fromEntries(summary.labelOutcomes))}`);
console.log(`[local-eval] detectors=${JSON.stringify(Object.fromEntries(summary.detectors))}`);
console.log(`[local-eval] exposures=${JSON.stringify(Object.fromEntries(summary.exposures))}`);
console.log(`[local-eval] keptWithExposureNotice=${report.summary.keptWithExposureNotice}`);
console.log(`[local-eval] issues=${report.summary.issueCount} keepLabelRejects=${report.summary.keepLabelRejectCount} report=${reportPath}`);
console.log('[local-eval] top reasons:');
for (const [reason, count] of [...summary.reasons.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8)) {
    console.log(`  ${count}x ${reason}`);
}

console.log('\n[local-eval] sample results:');
for (const item of results.slice(0, 12)) {
    const result = item.result || {};
    const faces = Array.isArray(result.faces) ? result.faces.length : 0;
    const exposure = result.exposure?.status || 'unknown';
    console.log(`  ${basename(item.file)} | verdict=${outcomeFor(result)} faces=${faces} exposure=${exposure} | ${result.reason || ''}`);
}
