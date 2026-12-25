#!/usr/bin/env node
/**
 * Sign the packaged macOS DMG with Sparkle 2 EdDSA (from macOS Keychain or SPARKLE_PRIVATE_KEY_FILE)
 * and generate release/appcast.xml ready to upload alongside the DMG to GitHub Releases.
 *
 * Usage:
 *   npm run release:appcast
 *   node scripts/build-sparkle-appcast.cjs [path/to/LumiCull-x.y.z-macOS-arm64.dmg]
 */
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const pkg = require(path.join(root, 'package.json'));
const version = process.env.LUMICULL_RELEASE_VERSION || pkg.version;
const repo = process.env.VISIONCULL_UPDATE_REPO || 'YuChiHuaCheng/vision-cull-pro';

const sparkleDir = path.resolve(process.env.SPARKLE_FRAMEWORK_DIR || path.join(root, '.local-tools', 'sparkle'));
const signUpdateBin = path.join(sparkleDir, 'bin', 'sign_update');

if (!fs.existsSync(signUpdateBin)) {
    console.error(`[Appcast] Missing sign_update at ${signUpdateBin}`);
    process.exit(1);
}

const dmgPath = path.resolve(
    process.argv[2] || path.join(root, 'release', `LumiCull-${version}-macOS-arm64.dmg`)
);
if (!fs.existsSync(dmgPath)) {
    console.error(`[Appcast] DMG not found: ${dmgPath}`);
    console.error('[Appcast] Run "npm run pack:mac" first.');
    process.exit(1);
}

const signArgs = [];
if (process.env.SPARKLE_PRIVATE_KEY_FILE) {
    signArgs.push('-f', process.env.SPARKLE_PRIVATE_KEY_FILE);
}
signArgs.push(dmgPath);

const signOut = execFileSync(signUpdateBin, signArgs, { encoding: 'utf8' }).trim();
const sigMatch = signOut.match(/sparkle:edSignature="([^"]+)"/);
const lenMatch = signOut.match(/length="(\d+)"/);
if (!sigMatch) {
    throw new Error(`Unexpected sign_update output: ${signOut}`);
}

const edSignature = sigMatch[1];
const length = lenMatch ? lenMatch[1] : String(fs.statSync(dmgPath).size);
const dmgName = path.basename(dmgPath);
const downloadUrl = `https://github.com/${repo}/releases/download/v${version}/${encodeURIComponent(dmgName)}`;
const releaseNotesUrl = `https://github.com/${repo}/releases/tag/v${version}`;

function escapeXml(str) {
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function loadReleaseNotesHtml() {
    const notesFile = path.join(root, 'docs', 'release-notes.md');
    if (!fs.existsSync(notesFile)) return `<p>LumiCull 择光 v${escapeXml(version)}</p>`;
    const lines = fs.readFileSync(notesFile, 'utf8').split(/\r?\n/);
    const featureLines = [];
    for (const line of lines) {
        if (/^###\s+安装包/.test(line.trim())) break;
        featureLines.push(line);
    }
    const bullets = featureLines
        .filter((line) => /^\s*-\s+/.test(line))
        .map((line) => line.replace(/^\s*-\s+/, '').replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>'))
        .map((item) => `<li>${item}</li>`)
        .join('\n');
    return bullets
        ? `<h3>LumiCull 择光 ${escapeXml(version)}</h3>\n<ul>\n${bullets}\n</ul>`
        : `<p>LumiCull 择光 v${escapeXml(version)}</p>`;
}

const pubDate = new Date().toUTCString();
const descriptionHtml = loadReleaseNotesHtml();

const xml = `<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0" xmlns:sparkle="http://www.andymatuschak.org/xml-namespaces/sparkle" xmlns:dc="http://purl.org/dc/elements/1.1/">
  <channel>
    <title>LumiCull 择光 Updates</title>
    <link>${escapeXml(`https://github.com/${repo}/releases`)}</link>
    <description>LumiCull 择光 (macOS) Sparkle 2 Appcast Feed</description>
    <language>zh-cn</language>
    <item>
      <title>LumiCull 择光 ${escapeXml(version)}</title>
      <link>${escapeXml(releaseNotesUrl)}</link>
      <pubDate>${pubDate}</pubDate>
      <sparkle:version>${escapeXml(version)}</sparkle:version>
      <sparkle:shortVersionString>${escapeXml(version)}</sparkle:shortVersionString>
      <sparkle:minimumSystemVersion>12.0</sparkle:minimumSystemVersion>
      <description><![CDATA[
${descriptionHtml}
      ]]></description>
      <enclosure
        url="${escapeXml(downloadUrl)}"
        length="${length}"
        type="application/octet-stream"
        sparkle:os="macos"
        sparkle:edSignature="${edSignature}"
      />
    </item>
  </channel>
</rss>
`;

const outPath = path.join(path.dirname(dmgPath), 'appcast.xml');
fs.writeFileSync(outPath, xml, 'utf8');
console.log(`[Appcast] Generated ${path.relative(root, outPath)}`);
console.log(`[Appcast] Enclosure: ${dmgName} (${length} bytes)`);
console.log(`[Appcast] EdDSA signature: ${edSignature}`);
