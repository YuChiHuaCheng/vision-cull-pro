const fs = require('fs');
const path = require('path');

function escapeXml(value) {
    return String(value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function createExportService({ fsModule = fs, pathModule = path } = {}) {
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
                for (const file of fileNames) {
                    const safeName = pathModule.basename(file);
                    const src = pathModule.join(sourcePath, safeName);
                    const dst = pathModule.join(goodDir, safeName);
                    if (!dst.startsWith(goodDir)) {
                        failed.push({ fileName: file, reason: '路径越界' });
                        continue;
                    }
                    if (fsModule.existsSync(src)) {
                        fsModule.copyFileSync(src, dst);
                        copied += 1;
                    } else {
                        failed.push({ fileName: file, reason: '源文件不存在' });
                    }
                }

                return { success: true, copied, failed, outputDir: goodDir };
            } catch (error) {
                console.error('Error copying files:', error);
                return { success: false, error: error.message };
            }
        },

        checkXmpConflict(sourcePath, fileNames) {
            try {
                let conflictCount = 0;
                for (const file of fileNames) {
                    const baseName = pathModule.parse(file).name;
                    const xmpPath = pathModule.join(sourcePath, `${baseName}.xmp`);
                    if (fsModule.existsSync(xmpPath)) {
                        conflictCount += 1;
                    }
                }
                return { conflict: conflictCount > 0, conflictCount };
            } catch {
                return { conflict: false, conflictCount: 0 };
            }
        },

        createXmp(sourcePath, results, overwrite) {
            try {
                let created = 0;
                let skipped = 0;
                const failed = [];
                for (const result of results) {
                    const safeName = pathModule.basename(result.fileName);
                    const baseName = pathModule.parse(safeName).name;
                    const xmpPath = pathModule.join(sourcePath, `${baseName}.xmp`);

                    if (!xmpPath.startsWith(sourcePath)) {
                        failed.push({ fileName: result.fileName, reason: '路径越界' });
                        continue;
                    }
                    if (!overwrite && fsModule.existsSync(xmpPath)) {
                        skipped += 1;
                        continue;
                    }

                    let rating = result.keep ? 3 : 1;
                    if (typeof result.score === 'number') {
                        rating = Math.max(1, Math.min(5, Math.ceil(result.score / 20)));
                    }

                    const colorLabel = result.keep ? 'Green' : 'Red';
                    const statusTag = result.keep ? '快选片_保留' : '快选片_淘汰';
                    const tags = result.tags || [];
                    const allSubjects = [statusTag, ...tags];
                    const subjectXml = allSubjects
                        .map((tag) => `     <rdf:li>${escapeXml(tag)}</rdf:li>`)
                        .join('\n');

                    const hierarchicalTags = [`快选片|${result.keep ? '保留' : '淘汰'}`, ...tags];
                    const hierarchicalXml = hierarchicalTags
                        .map((tag) => `     <rdf:li>${escapeXml(tag)}</rdf:li>`)
                        .join('\n');

                    const description = result.reason || '';

                    const xmpContent = `<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/">
 <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
  <rdf:Description rdf:about=""
    xmlns:xmp="http://ns.adobe.com/xap/1.0/"
    xmlns:dc="http://purl.org/dc/elements/1.1/"
    xmlns:lr="http://ns.adobe.com/lightroom/1.0/">
   <xmp:Rating>${rating}</xmp:Rating>
   <xmp:Label>${colorLabel}</xmp:Label>
   <dc:subject>
    <rdf:Bag>
${subjectXml}
    </rdf:Bag>
   </dc:subject>
   <lr:hierarchicalSubject>
    <rdf:Bag>
${hierarchicalXml}
    </rdf:Bag>
   </lr:hierarchicalSubject>
   <dc:description>
    <rdf:Alt>
     <rdf:li xml:lang="x-default">${escapeXml(description)}</rdf:li>
    </rdf:Alt>
   </dc:description>
  </rdf:Description>
 </rdf:RDF>
</x:xmpmeta>
<?xpacket end="w"?>`;

                    fsModule.writeFileSync(xmpPath, xmpContent, 'utf8');
                    created += 1;
                }

                return { success: true, created, skipped, failed, outputDir: sourcePath };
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
