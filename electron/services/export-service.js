const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');

const { RAW_EXTENSIONS, isImage, isJPG } = require('../file-types');

const rawExtensions = new Set([...RAW_EXTENSIONS, '.orf', '.rw2', '.pef', '.srw']);
const labels = new Map([
    ['keep', ['Green', '保留', 3]],
    ['review', ['Yellow', '复核', 2]],
    ['reject', ['Red', '淘汰', 1]],
]);

function verdictOf(result) {
    if (result.verdict != null) return result.verdict;
    if (result.needsReview || result.needs_review) return 'review';
    if (typeof result.keep !== 'boolean') return 'failed';
    return result.keep ? 'keep' : 'reject';
}

function escapeXml(value) {
    return String(value)
        .replace(/&/g, '&amp;')
        .replace(/'/g, '&apos;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

const namespaces = {
    rdf: 'http://www.w3.org/1999/02/22-rdf-syntax-ns#',
    xmp: 'http://ns.adobe.com/xap/1.0/',
    dc: 'http://purl.org/dc/elements/1.1/',
    lr: 'http://ns.adobe.com/lightroom/1.0/',
};

const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const invalidXml = /[^\t\n\r\x20-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/u;

function decodeXml(text) {
    return text.replace(/&(?:(amp|lt|gt|quot|apos|#\d+|#x[\da-fA-F]+);)?/g, (_, key) => {
        if (!key) throw new SyntaxError('无效 XML 实体');
        if (entities[key]) return entities[key];
        const code = key.startsWith('#x') ? parseInt(key.slice(2), 16) : Number(key.slice(1));
        if (code > 0x10ffff || invalidXml.test(String.fromCodePoint(code))) throw new SyntaxError('无效 XML 字符');
        return String.fromCodePoint(code);
    });
}

// Keep source offsets instead of serializing a DOM. Only direct photo properties
// are editable, never nested descriptions in masks, history or other structures.
function parseXmp(xml) {
    if (invalidXml.test(xml)) return null;
    const document = { children: [], ns: Object.create(null) };
    const stack = [document];
    const token = /<!--(?:[^-]|-(?!-))*-->|<\?[\s\S]*?\?>|<!\[CDATA\[[\s\S]*?\]\]>|[^<]+|<\/([\p{L}_:][\p{L}\p{M}\d_.:-]*)\s*>|<([\p{L}_:][\p{L}\p{M}\d_.:-]*)/uy;
    const attribute = /\s+([\p{L}_:][\p{L}\p{M}\d_.:-]*)\s*=\s*("[^"<]*"|'[^'<]*')/uy;
    const finish = /\s*(\/?)>/y;
    let pos = 0;
    while (pos < xml.length) {
        token.lastIndex = pos;
        const match = token.exec(xml);
        if (!match) return null;
        const [raw, close, name] = match;
        const parent = stack.at(-1);
        const start = pos;
        pos = token.lastIndex;
        if (close) {
            if (parent.name !== close) return null;
            parent.close = start;
            parent.end = pos;
            stack.pop();
        } else if (name) {
            const attrs = new Map();
            const ns = Object.create(parent.ns);
            while (true) {
                attribute.lastIndex = pos;
                const attr = attribute.exec(xml);
                if (!attr) break;
                const [, key, quoted] = attr;
                if (attrs.has(key)) return null;
                pos = attribute.lastIndex;
                const value = decodeXml(quoted.slice(1, -1));
                attrs.set(key, { value, start: pos - quoted.length + 1, end: pos - 1 });
                if (key.startsWith('xmlns:')) ns[key.slice(6)] = value;
            }
            finish.lastIndex = pos;
            const ending = finish.exec(xml);
            if (!ending) return null;
            pos = finish.lastIndex;
            const empty = !!ending[1];
            const node = { name, attrs, ns, start, open: pos, empty, children: [], text: '' };
            parent.children.push(node);
            if (empty) {
                node.close = pos - 2;
                node.end = pos;
            } else stack.push(node);
        } else if (raw.startsWith('<![CDATA[')) {
            if (parent === document) return null;
            parent.text += raw.slice(9, -3);
        } else if (!raw.startsWith('<')) {
            if (raw.includes(']]>') || (parent === document && raw.trim())) return null;
            if (parent !== document) parent.text += decodeXml(raw);
        }
    }
    if (stack.length !== 1 || document.children.length !== 1) return null;
    const root = document.children[0];
    const rdf = root.name === 'rdf:RDF' ? root : root.children.find(n => n.name === 'rdf:RDF');
    const descriptions = (rdf ? rdf.children : [root]).filter(n => n.name === 'rdf:Description');
    if (!descriptions.length) return null;
    const about = n => n.attrs.get('rdf:about')?.value || '';
    const subject = descriptions.some(n => !about(n)) ? '' : about(descriptions[0]);
    return descriptions.filter(n => about(n) === subject);
}

const blankXmp = `<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/">
 <rdf:RDF xmlns:rdf="${namespaces.rdf}">
  <rdf:Description rdf:about=""/>
 </rdf:RDF>
</x:xmpmeta>
<?xpacket end="w"?>`;

const blankDescriptions = parseXmp(blankXmp);

function mergeXmp(xml, descriptions, result) {
    const verdict = verdictOf(result);
    const [label, status, defaultRating] = labels.get(verdict);
    const fallback = verdict === 'keep' && Number.isFinite(result.score)
        ? Math.max(1, Math.min(5, Math.ceil(result.score / 20))) : defaultRating;
    const rating = Number.isInteger(result.rating) && result.rating >= 0 && result.rating <= 5
        ? result.rating : fallback;
    const edits = [];
    const replace = (range, value) => edits.push({ start: range.start, end: range.end, value });
    const fields = name => descriptions.flatMap(d => d.children.filter(n => n.name === name));
    const additions = [];
    function content(node, value, append = false) {
        if (!append && node.children.length) throw new Error(`无法安全更新 ${node.name}`);
        if (node.empty) {
            replace({ start: node.close, end: node.end }, `>${value}</${node.name}>`);
        } else {
            replace({ start: append ? node.close : node.open, end: node.close }, value);
        }
    }

    function scalar(name, value) {
        const nodes = fields(name);
        const attrs = descriptions.map(d => d.attrs.get(name)).filter(Boolean);
        for (const attr of attrs) replace(attr, value);
        for (const node of nodes) {
            const alt = node.children.find(n => n.name === 'rdf:Alt');
            if (alt) {
                const item = alt.children.find(n => n.name === 'rdf:li' && n.attrs.get('xml:lang')?.value === 'x-default');
                if (item) content(item, value);
                else content(alt, `<rdf:li xml:lang="x-default">${value}</rdf:li>`, true);
            } else {
                const target = node.children.find(n => n.name === 'rdf:value') || node;
                content(target, value);
            }
        }
        if (!nodes.length && !attrs.length) {
            const body = name === 'dc:description'
                ? `<rdf:Alt><rdf:li xml:lang="x-default">${value}</rdf:li></rdf:Alt>` : value;
            additions.push(`<${name}>${body}</${name}>`);
        }
    }

    function keywords(name, state) {
        const nodes = fields(name);
        const bags = nodes.flatMap(n => n.children.filter(c => c.name === 'rdf:Bag' || c.name === 'rdf:Seq'));
        const seen = new Set();
        for (const bag of bags) {
            for (const item of bag.children) {
                if (item.name !== 'rdf:li' || item.children.length) continue;
                const tag = item.text.trim();
                if (/^快选片[_|]/.test(tag) && (tag !== state || seen.has(tag))) replace(item, '');
                else seen.add(tag);
            }
        }
        const tags = Array.isArray(result.tags) ? result.tags.map(tag => String(tag).trim()) : [];
        const items = [...new Set([state, ...tags])]
            .filter(tag => tag && !seen.has(tag))
            .map(tag => `<rdf:li>${escapeXml(tag)}</rdf:li>`).join('');
        if (bags.length) content(bags[0], items, true);
        else if (nodes.length) {
            const old = nodes[0].text.trim();
            const retained = old && !/^快选片[_|]/.test(old) && !tags.includes(old)
                ? `<rdf:li>${escapeXml(old)}</rdf:li>` : '';
            content(nodes[0], `<rdf:Bag>${retained}${items}</rdf:Bag>`);
        } else additions.push(`<${name}><rdf:Bag>${items}</rdf:Bag></${name}>`);
    }

    scalar('xmp:Rating', String(rating));
    scalar('xmp:Label', label);
    keywords('dc:subject', '快选片_' + status);
    keywords('lr:hierarchicalSubject', '快选片|' + status);
    const reason = String(result.reason || '');
    if (reason.trim() || descriptions === blankDescriptions) scalar('dc:description', escapeXml(reason));

    const primary = descriptions[0];
    const declarations = Object.entries(namespaces)
        .filter(([prefix]) => !primary.ns[prefix])
        .map(([prefix, uri]) => ` xmlns:${prefix}="${uri}"`).join('');
    if (declarations) {
        const at = primary.start + 1 + primary.name.length;
        replace({ start: at, end: at }, declarations);
    }
    if (additions.length) content(primary, `\n   ${additions.join('\n   ')}\n  `, true);

    let cursor = 0;
    const parts = [];
    for (const { start, end, value } of edits.sort((a, b) => a.start - b.start)) {
        if (start < cursor || invalidXml.test(value)) throw new Error('无效 XMP 更新');
        parts.push(xml.slice(cursor, start), value);
        cursor = end;
    }
    return parts.join('') + xml.slice(cursor);
}

const manifestColumns = ['fileName', 'verdict', 'rating', 'score', 'capturedAt', 'reason'];
const manifestName = 'VisionCull_Manifest.csv';
const executionColumns = ['batchId', 'executedAt', 'fileName', 'role', 'pairedWith', 'targetPath', 'status', 'reason'];
const fileKey = name => name.normalize('NFC').toLowerCase();

function manifestCsv(rows, columns = manifestColumns) {
    function escapeCell(value) {
        const text = String(value ?? '');
        return /[,"\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
    }
    const lines = [columns.join(',')];
    for (const row of rows) lines.push(columns.map(key => escapeCell(row?.[key])).join(','));
    return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

function createExportService({ fsModule = fs, pathModule = path } = {}) {
    function normalizeRelPath(name) {
        if (typeof name !== 'string' || !name || name.includes('\0')) return null;
        if (/^[a-z]:/i.test(name)) return null;
        const posix = name.replace(/\\/g, '/');
        if (posix.startsWith('/') || posix.endsWith('/')) return null;
        const segments = posix.split('/');
        if (segments.some(seg => !seg || seg === '.' || seg === '..')) return null;
        return segments.join('/');
    }

    function safePath(dir, name) {
        const rel = normalizeRelPath(name);
        if (!rel) return null;
        const target = pathModule.join(dir, ...rel.split('/'));
        const relative = pathModule.relative(dir, target);
        if (!relative || relative.startsWith('..') || pathModule.isAbsolute(relative)) return null;
        return target;
    }

    function checkRegularFile(filePath) {
        const stat = fsModule.lstatSync(filePath, { throwIfNoEntry: false });
        if (stat && !stat.isFile()) throw new Error('不是普通文件或为符号链接');
        return stat;
    }

    function outputDirectory(sourcePath, options) {
        if (options.outputDir) return pathModule.resolve(options.outputDir);
        return options.strategy === 'project-output'
            ? pathModule.join(sourcePath, 'VisionCull_Selected')
            : pathModule.join(pathModule.dirname(sourcePath), `${pathModule.basename(sourcePath)}_Selected`);
    }

    function formatOf(file) {
        if (rawExtensions.has(pathModule.extname(file).toLowerCase())) return 'raw';
        return isJPG(file) ? 'jpg' : 'other';
    }

    const stemKey = file => {
        const rel = normalizeRelPath(file) || String(file || '').replace(/\\/g, '/');
        const parsed = path.posix.parse(rel);
        return fileKey(parsed.dir ? `${parsed.dir}/${parsed.name}` : parsed.name);
    };

    function indexPhotos(sourcePath, projectFiles = []) {
        const groups = new Map();
        function add(file) {
            const rel = normalizeRelPath(file);
            if (!rel || !safePath(sourcePath, rel) || !(isImage(rel) || formatOf(rel) === 'raw')) return;
            const key = stemKey(rel);
            if (!groups.has(key)) groups.set(key, new Map());
            groups.get(key).set(fileKey(rel), rel);
        }
        for (const file of projectFiles) add(file);
        function walk(currentDir, prefix, depth) {
            let entries;
            try {
                entries = fsModule.readdirSync(currentDir, { withFileTypes: true });
            } catch {
                return;
            }
            for (const entry of entries) {
                if (!entry.name || entry.name.startsWith('.')) continue;
                const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
                if (entry.isFile()) add(rel);
                else if (entry.isDirectory() && depth < 10 && entry.name !== '__MACOSX' && entry.name !== 'VisionCull_Selected') {
                    walk(pathModule.join(currentDir, entry.name), rel, depth + 1);
                }
            }
        }
        walk(sourcePath, '', 0);
        return groups;
    }

    function writeOutput(target, data, overwrite, stat) {
        if (!overwrite) {
            fsModule.writeFileSync(target, data, { flag: 'wx' });
            return;
        }

        const temp = pathModule.join(pathModule.dirname(target), `.${randomUUID()}.tmp`);
        try {
            fsModule.writeFileSync(temp, data, { flag: 'wx', mode: stat?.mode });
            fsModule.renameSync(temp, target);
        } catch (error) {
            if (error.code !== 'EEXIST') fsModule.rmSync(temp, { force: true });
            throw error;
        }
    }

    function planCopyExport(sourcePath, items, options = {}) {
        try {
            const outputDir = outputDirectory(sourcePath, options);
            let outStat = null;
            try {
                outStat = fsModule.lstatSync(outputDir, { throwIfNoEntry: false });
            } catch (error) {
                throw Object.assign(error, { directoryUnavailable: true });
            }
            if (outStat && !outStat.isDirectory()) {
                throw Object.assign(new Error('目标输出路径不是目录'), { directoryUnavailable: true });
            }
            const includePairedFiles = options.includePairedFiles === true;
            const overwrite = options.overwrite === true;
            const pathStrategy = options.pathStrategy === 'flatten' ? 'flatten' : 'preserve';
            const primary = new Map();
            for (const item of items) {
                const name = typeof item === 'string' ? item : item.fileName;
                if (!safePath(sourcePath, name)) throw new Error('路径越界');
                primary.set(fileKey(name), name);
            }
            const groups = includePairedFiles && primary.size ? indexPhotos(sourcePath) : new Map();
            // Match project metadata to the on-disk spelling on case-insensitive volumes.
            const keyed = record => new Map(Object.entries(record ?? {}).map(([name, value]) => [fileKey(name), value]));
            const verdicts = includePairedFiles && keyed(options.verdictsByFile);
            const locked = includePairedFiles && keyed(options.manualLockedByFile);
            const decisions = includePairedFiles && keyed(options.pairedDecisions);
            const rawEntries = [], unmatchedPrimaryFiles = [];
            const seen = new Set(primary.keys());
            const details = {
                paired_rejected: '配对文件已淘汰',
                manual_conflict: '配对文件的人工判定不是保留',
                multiple_raw_pairs: '同名 RAW 有多个，请确认附带的文件',
            };
            function collect(fileName, pairedWith = null, conflictReason = null) {
                const source = safePath(sourcePath, fileName);
                if (!source) throw new Error('路径越界');
                const decision = pairedWith && decisions.get(fileKey(fileName));
                const included = !pairedWith || (conflictReason ? decision === 'include' : decision !== 'exclude');
                rawEntries.push({ fileName, pairedWith, conflictReason, included });
            }
            for (const file of primary.values()) {
                collect(file);
                if (!includePairedFiles) continue;
                const siblings = [...(groups.get(stemKey(file))?.values() ?? [])];
                const format = formatOf(file);
                const opposite = format === 'raw' ? 'jpg' : 'raw';
                const pairs = format === 'other' ? [] : siblings.filter(name => formatOf(name) === opposite);
                if (!pairs.length) unmatchedPrimaryFiles.push(file);
                const multipleRaw = siblings.filter(name => formatOf(name) === 'raw').length > 1;
                for (const pair of pairs) {
                    if (seen.has(fileKey(pair))) continue;
                    seen.add(fileKey(pair));
                    const verdict = verdicts.get(fileKey(pair));
                    let reason = null;
                    if (verdict === 'reject') reason = 'paired_rejected';
                    else if (locked.get(fileKey(pair)) && verdict !== 'keep') reason = 'manual_conflict';
                    else if (multipleRaw) reason = 'multiple_raw_pairs';
                    collect(pair, file, reason);
                }
            }

            // Detect cross-directory stem collisions (e.g. CardA/IMG_0001.JPG & CardB/IMG_0001.JPG).
            const dirsByBaseStem = new Map();
            for (const item of rawEntries) {
                const rel = normalizeRelPath(item.fileName);
                const parsed = path.posix.parse(rel);
                const baseStemKey = fileKey(parsed.name);
                if (!dirsByBaseStem.has(baseStemKey)) dirsByBaseStem.set(baseStemKey, new Set());
                dirsByBaseStem.get(baseStemKey).add(fileKey(parsed.dir));
            }
            let crossDirDuplicateCount = 0;
            for (const dirSet of dirsByBaseStem.values()) {
                if (dirSet.size > 1) crossDirDuplicateCount += 1;
            }

            // Compute target relative path per entry. In flatten mode, same-dir RAW+JPG pairs
            // receive the same disambiguated prefix so Lightroom / post-production pairing stays intact.
            const assignedStemByDirStem = new Map();
            const usedFlatStems = new Set();
            const sanitizePrefix = (dir) => String(dir || '')
                .replace(/[\\/]+/g, '_')
                .replace(/[^\p{L}\p{N}_-]+/gu, '_')
                .replace(/^_+|_+$/g, '') || 'root';

            function resolveTargetFileName(fileName) {
                const rel = normalizeRelPath(fileName);
                if (pathStrategy !== 'flatten') return rel;
                const parsed = path.posix.parse(rel);
                const baseStemKey = fileKey(parsed.name);
                const dirStemKey = stemKey(rel);
                const collidesAcrossDirs = (dirsByBaseStem.get(baseStemKey)?.size || 0) > 1;
                if (!collidesAcrossDirs) {
                    return parsed.base;
                }
                if (assignedStemByDirStem.has(dirStemKey)) {
                    return `${assignedStemByDirStem.get(dirStemKey)}${parsed.ext}`;
                }
                const prefix = sanitizePrefix(parsed.dir);
                let candidateStem = `${prefix}__${parsed.name}`;
                let suffix = 2;
                while (usedFlatStems.has(fileKey(candidateStem))) {
                    candidateStem = `${prefix}__${parsed.name}_${suffix++}`;
                }
                usedFlatStems.add(fileKey(candidateStem));
                assignedStemByDirStem.set(dirStemKey, candidateStem);
                return `${candidateStem}${parsed.ext}`;
            }

            const entries = [];
            for (const { fileName, pairedWith, conflictReason, included } of rawEntries) {
                const targetFileName = resolveTargetFileName(fileName);
                const source = safePath(sourcePath, fileName);
                const target = safePath(outputDir, targetFileName);
                if (!source || !target) throw new Error('路径越界');
                const sourceExists = fsModule.lstatSync(source, { throwIfNoEntry: false })?.isFile() === true;
                let targetExists;
                try {
                    targetExists = !!fsModule.lstatSync(target, { throwIfNoEntry: false });
                } catch (error) {
                    throw Object.assign(error, { directoryUnavailable: true });
                }
                let action = 'copy';
                if (conflictReason && !included) action = 'conflict';
                else if (!sourceExists) action = 'missing_source';
                else if (targetExists && !overwrite) action = 'skip_exists';
                entries.push({
                    fileName,
                    targetFileName,
                    renamed: pathStrategy === 'flatten' && targetFileName !== path.posix.basename(normalizeRelPath(fileName)),
                    role: pairedWith ? 'paired' : 'primary',
                    pairedWith,
                    sourceExists,
                    targetExists,
                    action,
                    conflictReason,
                    conflictDetail: details[conflictReason] ?? null,
                    included,
                });
            }

            const included = entries.filter(e => e.included);
            const conflicts = entries.filter(e => e.conflictReason);
            const renamedCount = included.filter(e => e.renamed).length;
            return {
                success: true, planId: randomUUID(), sourcePath, outputDir, includePairedFiles, overwrite,
                ...(pathStrategy === 'flatten' && { pathStrategy }),
                entries, conflicts, unmatchedPrimaryFiles,
                summary: {
                    primaryCount: primary.size, pairedCount: included.length - primary.size, totalFiles: included.length,
                    willCopyCount: included.filter(e => e.action === 'copy').length,
                    willSkipExistsCount: included.filter(e => e.action === 'skip_exists').length,
                    conflictCount: conflicts.length, missingSourceCount: included.filter(e => !e.sourceExists).length,
                    ...(pathStrategy === 'flatten' && { crossDirDuplicateCount, renamedCount }),
                },
            };
        } catch (error) {
            return { success: false, error: error.message, directoryUnavailable: !!error.directoryUnavailable };
        }
    }

    function saveCsv(dir, fileName, rows, columns, overwrite) {
        try {
            const target = safePath(dir, fileName);
            if (!target) throw new Error('路径越界');
            const stat = overwrite && checkRegularFile(target);
            writeOutput(target, manifestCsv(rows, columns), overwrite, stat);
            return { success: true, path: target, error: null };
        } catch (error) {
            return { success: false, path: null, error: error.message };
        }
    }

    function saveExecutionManifest(outputDir, batch, options = {}) {
        if (!batch?.batchId || !Array.isArray(batch.items)) {
            return { success: false, path: null, error: '执行明细无效' };
        }
        const rows = batch.items.map(item => ({
            ...item, batchId: batch.batchId, executedAt: batch.executedAt,
            fileName: item.fileName ?? item.xmpFileName,
            role: item.role ?? (item.xmpFileName ? 'xmp' : null),
            pairedWith: item.pairedWith ?? item.sourceFileName,
            targetPath: item.targetPath ?? (item.xmpFileName && safePath(batch.outputDir ?? outputDir, item.xmpFileName)),
        }));
        return saveCsv(outputDir, `VisionCull_Execution_${batch.batchId}.csv`, rows, executionColumns, options.overwrite === true);
    }

    function executeCopyPlan(plan, options = {}) {
        if (!Array.isArray(plan?.entries) || !plan.sourcePath || !plan.outputDir) {
            return { success: false, directoryUnavailable: !!plan?.directoryUnavailable, error: plan?.error || '导出计划无效', items: [] };
        }
        const { sourcePath, outputDir } = plan;
        const overwrite = plan.overwrite === true;
        const retry = Array.isArray(options.retryFileNames) ? new Set(options.retryFileNames) : null;
        const targets = plan.entries.filter(e => e.included === true && (!retry || retry.has(e.fileName)));
        const requested = options.writePlanManifest === true;
        try {
            if (targets.length || requested) {
                fsModule.mkdirSync(outputDir, { recursive: true });
                fsModule.accessSync(outputDir, fs.constants.W_OK | fs.constants.X_OK);
            }
        } catch (error) {
            return { success: false, directoryUnavailable: true, error: error.message, items: [] };
        }
        const items = targets.map(({ fileName, targetFileName, role, pairedWith, targetExists }) => {
            const source = safePath(sourcePath, fileName);
            const targetPath = safePath(outputDir, targetFileName || fileName);
            const item = { fileName, targetFileName: targetFileName || fileName, role, pairedWith, targetPath };
            // Even with overwrite enabled, do not replace a file first seen after confirmation.
            const replace = overwrite && targetExists !== false;
            try {
                if (!source || !targetPath) throw new Error('路径越界');
                const src = checkRegularFile(source);
                if (!src) throw new Error('找不到源文件');
                if (replace) {
                    const dst = checkRegularFile(targetPath);
                    if (dst && dst.dev === src.dev && dst.ino === src.ino) throw new Error('目标与源文件相同');
                }
                fsModule.mkdirSync(pathModule.dirname(targetPath), { recursive: true });
                fsModule.copyFileSync(source, targetPath, replace ? 0 : fs.constants.COPYFILE_EXCL);
                return { ...item, status: 'copied', reason: null };
            } catch (error) {
                if (!replace && error.code === 'EEXIST') {
                    return { ...item, status: 'skipped_exists', reason: '目标已有同名文件' };
                }
                return { ...item, status: 'failed', reason: error.code === 'ENOENT' ? '找不到源文件' : error.message };
            }
        });
        const planManifest = requested
            ? { requested, ...saveCsv(outputDir, manifestName, options.manifestRows ?? [], manifestColumns, overwrite) }
            : { requested, success: false, path: null, error: null };
        const copied = items.filter(i => i.status === 'copied');
        return {
            success: true, batchId: randomUUID(), executedAt: new Date().toISOString(), sourcePath, outputDir,
            directoryUnavailable: false, copied: copied.length, pairedCopied: copied.filter(i => i.role === 'paired').length,
            skippedExists: items.filter(i => i.status === 'skipped_exists').length,
            failedCount: items.filter(i => i.status === 'failed').length, totalTargets: items.length, items, planManifest,
        };
    }

    function pairedFiles(sourcePath, selected) {
        const stems = new Set();
        const key = name => name.normalize('NFC').toLowerCase();
        const explicit = new Set();
        for (const file of selected) {
            const rel = normalizeRelPath(file);
            if (rel && safePath(sourcePath, rel) && isImage(rel)) explicit.add(key(rel));
        }
        const candidates = [];
        function walk(currentDir, prefix, depth) {
            let entries;
            try { entries = fsModule.readdirSync(currentDir, { withFileTypes: true }); } catch { return; }
            for (const entry of entries) {
                if (!entry.name || entry.name.startsWith('.')) continue;
                const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
                if (entry.isDirectory() && depth < 10 && entry.name !== '__MACOSX' && entry.name !== 'VisionCull_Selected') {
                    walk(pathModule.join(currentDir, entry.name), rel, depth + 1);
                    continue;
                }
                if (!entry.isFile() || !isImage(rel)) continue;
                if (explicit.has(key(rel))) stems.add(stemKey(rel));
                else candidates.push(rel);
            }
        }
        walk(sourcePath, '', 0);
        return candidates.filter(file => stems.has(stemKey(file)));
    }

    function writeXmp(xmpPath, result, overwrite) {
        const stat = overwrite && checkRegularFile(xmpPath);
        let xml = blankXmp;
        let descriptions;
        if (stat) {
            const bytes = fsModule.readFileSync(xmpPath);
            xml = bytes.toString('utf8');
            try {
                if (Buffer.from(xml).equals(bytes)) descriptions = parseXmp(xml);
            } catch (error) {
                if (!(error instanceof SyntaxError)) throw error;
            }
            if (!descriptions) {
                fsModule.writeFileSync(`${xmpPath}.corrupt-${Date.now()}.bak`, bytes, { flag: 'wx', mode: stat.mode });
                xml = blankXmp;
            }
        }
        const data = mergeXmp(xml, descriptions || blankDescriptions, result);
        writeOutput(xmpPath, data, overwrite, stat);
        return !!descriptions;
    }

    function planXmp(sourcePath, results) {
        const targets = new Map();
        const failed = [];
        let skipped = 0;
        let deduped = 0;
        for (const result of results) {
            const fileName = result.fileName;
            if (!labels.has(verdictOf(result))) {
                skipped++;
                continue;
            }
            const rel = normalizeRelPath(fileName);
            if (!rel || !safePath(sourcePath, rel)) {
                failed.push({ fileName, reason: '路径越界' });
                continue;
            }
            const parsed = path.posix.parse(rel);
            const xmpRel = parsed.dir ? `${parsed.dir}/${parsed.name}.xmp` : `${parsed.name}.xmp`;
            const xmpPath = safePath(sourcePath, xmpRel);
            if (!xmpPath) {
                failed.push({ fileName, reason: '路径越界' });
                continue;
            }
            const key = stemKey(rel);
            const raw = rawExtensions.has(parsed.ext.toLowerCase());
            const previous = targets.get(key);
            const dedupedFiles = previous?.dedupedFiles ?? [];
            if (previous) {
                deduped++;
                if (previous.raw || !raw) {
                    dedupedFiles.push(fileName);
                    continue;
                }
                dedupedFiles.push(previous.result.fileName);
            }
            targets.set(key, { result, xmpPath, xmpRel, raw, dedupedFiles });
        }
        return { targets, failed, skipped, deduped };
    }

    // Validate the actual edits as well as the XML structure. Neither planning
    // nor execution may fall back to the legacy corrupt-file replacement path.
    function inspectSidecar({ xmpPath, result }, overwrite, executing = false) {
        const stat = fsModule.lstatSync(xmpPath, { throwIfNoEntry: false });
        if (!stat) return { action: 'create', canSafelyMerge: true, reason: null };
        if (executing && !overwrite) return { action: 'skip_exists', reason: '已有同名 XMP' };
        let data;
        if (stat.isFile()) {
            try {
                const bytes = fsModule.readFileSync(xmpPath);
                const xml = bytes.toString('utf8');
                const descriptions = Buffer.from(xml).equals(bytes) && parseXmp(xml);
                if (descriptions) data = mergeXmp(xml, descriptions, result);
            } catch (error) {
                if (error.code && executing) throw error;
                // Invalid entities and complex, non-editable properties are unsafe.
            }
        }
        if (!overwrite) return { action: 'skip_exists', canSafelyMerge: !!data, reason: '已有同名 XMP' };
        if (!data) return { action: 'skip_unsafe_merge', canSafelyMerge: false, reason: '无法安全合并，已保留原 XMP' };
        return { action: 'merge', canSafelyMerge: true, reason: null, stat, data };
    }

    function xmpIdentity({ xmpPath, xmpRel, result }) {
        return {
            xmpFileName: xmpRel || pathModule.basename(xmpPath), sourceFileName: result.fileName,
            adoptedFormat: formatOf(result.fileName),
        };
    }

    function planXmpExport(sourcePath, results, options = {}) {
        try {
            const overwrite = options.overwrite === true;
            const { targets, deduped, failed } = planXmp(sourcePath, results);
            if (failed.length) return { success: false, error: failed[0].reason };
            // Directory and project names are advisory only. Never use them to select a verdict.
            const groups = targets.size ? indexPhotos(sourcePath, options.allProjectFiles) : new Map();
            const entries = [];
            for (const [key, target] of targets) {
                const { xmpPath, result, dedupedFiles } = target;
                const selected = new Set([result.fileName, ...dedupedFiles].map(fileKey));
                const affectsUnselectedFiles = [...(groups.get(key)?.values() ?? [])].filter(f => !selected.has(fileKey(f)));
                const { action, canSafelyMerge, reason } = inspectSidecar(target, overwrite);
                entries.push({
                    ...xmpIdentity(target), xmpPath, dedupedFiles, affectsUnselectedFiles,
                    existsOnDisk: action !== 'create', canSafelyMerge, action, reason,
                });
            }
            const count = action => entries.filter(e => e.action === action).length;
            return {
                success: true, sourcePath, overwrite, entries,
                summary: {
                    matchedPhotos: targets.size + deduped, uniqueXmpCount: targets.size,
                    willCreateCount: count('create'), willMergeCount: count('merge'),
                    willSkipExistsCount: count('skip_exists'), unsafeMergeCount: count('skip_unsafe_merge'),
                    dedupedCount: deduped,
                },
            };
        } catch (error) {
            return { success: false, error: error.message };
        }
    }

    function executeXmpPlan(sourcePath, results, options = {}) {
        const overwrite = options.overwrite === true;
        const retry = Array.isArray(options.retryFileNames) ? new Set(options.retryFileNames) : null;
        const { targets, failed } = planXmp(sourcePath, results);
        const items = failed.filter(f => !retry || retry.has(f.fileName)).map(({ fileName, reason }) => ({
            xmpFileName: null, sourceFileName: fileName, adoptedFormat: 'other', status: 'failed', reason,
        }));
        let deduped = 0;
        for (const target of targets.values()) {
            const item = xmpIdentity(target);
            if (retry && !retry.has(item.xmpFileName) && !retry.has(item.sourceFileName)) continue;
            deduped += target.dedupedFiles.length;
            try {
                // Re-read before merging so edits made after the preview survive.
                const { action, stat, data, reason } = inspectSidecar(target, overwrite, true);
                if (action === 'skip_exists' || action === 'skip_unsafe_merge') {
                    items.push({ ...item, status: action === 'skip_exists' ? 'skipped_exists' : 'skipped_unsafe', reason });
                    continue;
                }
                const merge = action === 'merge';
                writeOutput(target.xmpPath, data ?? mergeXmp(blankXmp, blankDescriptions, target.result), merge, stat);
                items.push({ ...item, status: merge ? 'merged' : 'created', reason: null });
            } catch (error) {
                items.push(error.code === 'EEXIST'
                    ? { ...item, status: 'skipped_exists', reason: '已有同名 XMP' }
                    : { ...item, status: 'failed', reason: error.message });
            }
        }
        const count = status => items.filter(i => i.status === status).length;
        return {
            success: true, batchId: randomUUID(), executedAt: new Date().toISOString(), outputDir: sourcePath,
            created: count('created'), merged: count('merged'), skippedExists: count('skipped_exists'),
            skippedUnsafe: count('skipped_unsafe'), deduped, failedCount: count('failed'), totalTargets: items.length, items,
        };
    }

    return {
        planCopyExport, executeCopyPlan, saveExecutionManifest, planXmpExport, executeXmpPlan,
        copyFiles(sourcePath, fileNames, options = {}) {
            try {
                const goodDir = outputDirectory(sourcePath, options);
                if (!fsModule.existsSync(goodDir)) {
                    fsModule.mkdirSync(goodDir, { recursive: true });
                }

                let copied = 0;
                const failed = [];
                const overwrite = options.overwrite === true;
                const skipped = [];
                const withPairs = options.includePairedFiles === true;
                const selected = withPairs ? new Set(fileNames) : null;
                const pairs = withPairs ? pairedFiles(sourcePath, selected) : [];
                let pairedCopied = 0;
                for (const fileName of withPairs ? [...selected, ...pairs] : fileNames) {
                    const src = safePath(sourcePath, fileName);
                    const dst = safePath(goodDir, fileName);
                    if (!src || !dst) {
                        failed.push({ fileName, reason: '路径越界' });
                        continue;
                    }
                    try {
                        checkRegularFile(src);
                        if (overwrite) checkRegularFile(dst);
                        fsModule.mkdirSync(pathModule.dirname(dst), { recursive: true });
                        fsModule.copyFileSync(src, dst, overwrite ? 0 : fs.constants.COPYFILE_EXCL);
                        copied++;
                        if (withPairs && !selected.has(fileName)) pairedCopied++;
                    } catch (error) {
                        if (!overwrite && error.code === 'EEXIST') skipped.push(fileName);
                        else failed.push({ fileName, reason: error.code === 'ENOENT' ? '源文件不存在' : error.message });
                    }
                }

                const extra = withPairs ? { pairedCopied } : {};
                if (options.writeManifest === true && Array.isArray(options.manifestRows)) {
                    const manifestPath = pathModule.join(goodDir, manifestName);
                    try {
                        const stat = overwrite && checkRegularFile(manifestPath);
                        writeOutput(manifestPath, manifestCsv(options.manifestRows), overwrite, stat);
                        extra.manifestPath = manifestPath;
                    } catch (error) {
                        if (!overwrite && error.code === 'EEXIST') skipped.push(manifestName);
                        else failed.push({ fileName: manifestName, reason: error.message });
                    }
                }
                return { success: true, copied, skipped, skippedCount: skipped.length, failed, outputDir: goodDir, ...extra };
            } catch (error) {
                console.error('Error copying files:', error);
                return { success: false, error: error.message };
            }
        },

        checkXmpConflict(sourcePath, fileNames) {
            const results = fileNames.map(file => typeof file === 'string' ? { fileName: file, keep: true } : file);
            const { targets, deduped: batchDuplicateCount } = planXmp(sourcePath, results);
            let diskConflictCount = 0;
            for (const { xmpPath } of targets.values()) {
                if (fsModule.existsSync(xmpPath)) diskConflictCount++;
            }
            const conflictCount = diskConflictCount + batchDuplicateCount;
            return { conflict: conflictCount > 0, conflictCount, diskConflictCount, batchDuplicateCount };
        },

        createXmp(sourcePath, results, overwrite = false) {
            try {
                let created = 0;
                let merged = 0;
                const plan = planXmp(sourcePath, results);
                const { targets, failed, deduped } = plan;
                let skipped = plan.skipped;
                for (const { result, xmpPath } of targets.values()) {
                    try {
                        if (writeXmp(xmpPath, result, overwrite === true)) merged++;
                        created++;
                    } catch (error) {
                        if (overwrite !== true && error.code === 'EEXIST') skipped++;
                        else failed.push({ fileName: result.fileName, reason: error.message });
                    }
                }

                return { success: true, created, merged, skipped, deduped, failed, outputDir: sourcePath };
            } catch (error) {
                console.error('Error creating XMP:', error);
                return { success: false, error: error.message };
            }
        },
    };
}

module.exports = {
    createExportService,
};
