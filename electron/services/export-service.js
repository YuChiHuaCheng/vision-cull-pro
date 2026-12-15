const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');

const { RAW_EXTENSIONS } = require('../file-types');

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

function createExportService({ fsModule = fs, pathModule = path } = {}) {
    function safePath(dir, name) {
        if (typeof name !== 'string' || name !== pathModule.basename(name)) return null;
        const target = pathModule.join(dir, name);
        const relative = pathModule.relative(dir, target);
        if (!relative || relative.startsWith('..') || pathModule.isAbsolute(relative)) return null;
        return target;
    }

    function checkRegularFile(filePath) {
        const stat = fsModule.lstatSync(filePath, { throwIfNoEntry: false });
        if (stat && !stat.isFile()) throw new Error('不是普通文件或为符号链接');
        return stat;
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
        if (!overwrite) {
            fsModule.writeFileSync(xmpPath, data, { flag: 'wx' });
            return false;
        }

        const temp = pathModule.join(pathModule.dirname(xmpPath), `.${randomUUID()}.xmp.tmp`);
        try {
            fsModule.writeFileSync(temp, data, { flag: 'wx', mode: stat?.mode });
            fsModule.renameSync(temp, xmpPath);
        } catch (error) {
            if (error.code !== 'EEXIST') fsModule.rmSync(temp, { force: true });
            throw error;
        }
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
            if (!safePath(sourcePath, fileName)) {
                failed.push({ fileName, reason: '路径越界' });
                continue;
            }
            const { name, ext } = pathModule.parse(fileName);
            const xmpPath = safePath(sourcePath, name + '.xmp');
            if (!xmpPath) {
                failed.push({ fileName, reason: '路径越界' });
                continue;
            }
            const key = name.normalize('NFC').toLowerCase();
            const raw = rawExtensions.has(ext.toLowerCase());
            const previous = targets.get(key);
            if (previous) {
                deduped++;
                if (previous.raw || !raw) continue;
            }
            targets.set(key, { result, xmpPath, raw });
        }
        return { targets, failed, skipped, deduped };
    }

    return {
        copyFiles(sourcePath, fileNames, options = {}) {
            try {
                const folderName = pathModule.basename(sourcePath);
                const strategy = options.strategy || 'source-nearby';
                const requestedOutputDir = options.outputDir ? pathModule.resolve(options.outputDir) : '';
                const goodDir = requestedOutputDir
                    || (strategy === 'project-output'
                        ? pathModule.join(sourcePath, 'VisionCull_Selected')
                        : pathModule.join(pathModule.dirname(sourcePath), `${folderName}_Selected`));
                if (!fsModule.existsSync(goodDir)) {
                    fsModule.mkdirSync(goodDir, { recursive: true });
                }

                let copied = 0;
                const failed = [];
                const overwrite = options.overwrite === true;
                const skipped = [];
                for (const fileName of fileNames) {
                    const src = safePath(sourcePath, fileName);
                    const dst = safePath(goodDir, fileName);
                    if (!src || !dst) {
                        failed.push({ fileName, reason: '路径越界' });
                        continue;
                    }
                    try {
                        checkRegularFile(src);
                        if (overwrite) checkRegularFile(dst);
                        fsModule.copyFileSync(src, dst, overwrite ? 0 : fs.constants.COPYFILE_EXCL);
                        copied++;
                    } catch (error) {
                        if (!overwrite && error.code === 'EEXIST') skipped.push(fileName);
                        else failed.push({ fileName, reason: error.code === 'ENOENT' ? '源文件不存在' : error.message });
                    }
                }

                return { success: true, copied, skipped, skippedCount: skipped.length, failed, outputDir: goodDir };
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
