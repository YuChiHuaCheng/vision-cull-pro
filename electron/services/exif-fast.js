const { isJPG } = require('../file-types');

function cleanString(value) {
    const text = String(value ?? '').replace(/\0/g, '').trim();
    return text || null;
}

function parseExifDateTimeMs(value) {
    const match = String(value ?? '').match(/(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/);
    if (!match) return null;
    const [, year, month, day, hour, minute, second] = match.map(Number);
    const date = new Date(year, month - 1, day, hour, minute, second);
    if (
        date.getFullYear() === year
        && date.getMonth() === month - 1
        && date.getDate() === day
        && hour < 24 && minute < 60 && second < 60
    ) {
        return date.getTime();
    }
    return null;
}

function formatCameraLabel(make, model) {
    const cleanModel = cleanString(model);
    const cleanMake = cleanString(make);
    if (!cleanModel) return cleanMake;
    if (!cleanMake) return cleanModel;
    const lowerModel = cleanModel.toLowerCase();
    const firstWordMake = cleanMake.split(/\s+/)[0].toLowerCase();
    if (lowerModel.startsWith(firstWordMake) || lowerModel.includes(cleanMake.toLowerCase())) {
        return cleanModel;
    }
    // Keep concise manufacturer prefix (e.g. "SONY" + "ILCE-7M4" -> "SONY ILCE-7M4")
    const shortMake = cleanMake.replace(/\b(CORPORATION|CORP\.?|INC\.?|CO\.?,?\s*LTD\.?|IMAGING)\b/gi, '').trim();
    return shortMake ? `${shortMake} ${cleanModel}` : cleanModel;
}

function readUInt16(buf, offset, littleEndian) {
    if (offset < 0 || offset + 2 > buf.length) return null;
    return littleEndian ? buf.readUInt16LE(offset) : buf.readUInt16BE(offset);
}

function readUInt32(buf, offset, littleEndian) {
    if (offset < 0 || offset + 4 > buf.length) return null;
    return littleEndian ? buf.readUInt32LE(offset) : buf.readUInt32BE(offset);
}

function readAsciiTag(buf, tiffStart, entryOffset, littleEndian) {
    const type = readUInt16(buf, entryOffset + 2, littleEndian);
    const count = readUInt32(buf, entryOffset + 4, littleEndian);
    if (type !== 2 || !count || count > 256) return null;
    const dataOffset = count <= 4
        ? entryOffset + 8
        : tiffStart + readUInt32(buf, entryOffset + 8, littleEndian);
    if (dataOffset < 0 || dataOffset + count > buf.length) return null;
    return cleanString(buf.toString('latin1', dataOffset, dataOffset + count));
}

function parseIfd(buf, tiffStart, ifdOffset, littleEndian, wantTags) {
    const start = tiffStart + ifdOffset;
    const count = readUInt16(buf, start, littleEndian);
    if (count == null || count > 256) return {};
    const out = {};
    for (let i = 0; i < count; i += 1) {
        const entry = start + 2 + i * 12;
        if (entry + 12 > buf.length) break;
        const tag = readUInt16(buf, entry, littleEndian);
        if (!wantTags.has(tag)) continue;
        const type = readUInt16(buf, entry + 2, littleEndian);
        if (type === 2) {
            out[tag] = readAsciiTag(buf, tiffStart, entry, littleEndian);
        } else if (type === 4) {
            out[tag] = readUInt32(buf, entry + 8, littleEndian);
        }
    }
    return out;
}

function parseJpegExifBuffer(buf) {
    if (!buf || buf.length < 16 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
    let offset = 2;
    while (offset + 4 <= buf.length) {
        if (buf[offset] !== 0xff) break;
        while (offset < buf.length && buf[offset] === 0xff) offset += 1;
        if (offset >= buf.length) break;
        const marker = buf[offset];
        offset += 1;
        if (marker === 0xda || marker === 0xd9) break; // SOS / EOI
        if (offset + 2 > buf.length) break;
        const segLen = buf.readUInt16BE(offset);
        if (segLen < 2) break;
        if (marker === 0xe1 && offset + 8 <= buf.length && buf.toString('ascii', offset + 2, offset + 8) === 'Exif\0\0') {
            const tiffStart = offset + 8;
            if (tiffStart + 8 > buf.length) return null;
            const endian = buf.toString('ascii', tiffStart, tiffStart + 2);
            if (endian !== 'II' && endian !== 'MM') return null;
            const littleEndian = endian === 'II';
            if (readUInt16(buf, tiffStart + 2, littleEndian) !== 42) return null;
            const ifd0Offset = readUInt32(buf, tiffStart + 4, littleEndian);
            if (ifd0Offset == null) return null;

            const ifd0 = parseIfd(buf, tiffStart, ifd0Offset, littleEndian, new Set([0x010f, 0x0110, 0x0132, 0x8769]));
            let exifIfd = {};
            if (typeof ifd0[0x8769] === 'number' && ifd0[0x8769] > 0) {
                exifIfd = parseIfd(buf, tiffStart, ifd0[0x8769], littleEndian, new Set([0x9003, 0x9004, 0xa431, 0xa434]));
            }
            const dateStr = exifIfd[0x9003] || exifIfd[0x9004] || ifd0[0x0132] || null;
            const camera = formatCameraLabel(ifd0[0x010f], ifd0[0x0110]);
            const cameraSerial = cleanString(exifIfd[0xa431]);
            const lens = cleanString(exifIfd[0xa434]);
            return {
                capturedAt: dateStr,
                capturedAtMs: parseExifDateTimeMs(dateStr),
                camera,
                cameraSerial,
                lens,
            };
        }
        offset += segLen;
    }
    return null;
}

function readFastExif(filePath, fsModule) {
    let parsed = null;
    if (isJPG(filePath)) {
        try {
            const header = Buffer.allocUnsafe(64 * 1024);
            const fd = fsModule.openSync(filePath, 'r');
            let bytesRead = 0;
            try {
                bytesRead = fsModule.readSync(fd, header, 0, header.length, 0);
            } finally {
                fsModule.closeSync(fd);
            }
            const slice = header.subarray(0, bytesRead);
            parsed = parseJpegExifBuffer(slice);
            if (!parsed?.capturedAtMs) {
                const match = slice.toString('latin1').match(/(\d{4}:\d{2}:\d{2} \d{2}:\d{2}:\d{2})/);
                const fallbackMs = match ? parseExifDateTimeMs(match[1]) : null;
                if (fallbackMs != null) {
                    parsed = { ...(parsed || {}), capturedAt: match[1], capturedAtMs: fallbackMs };
                }
            }
        } catch {
            // Fall back to mtime below
        }
    }

    let mtimeMs = null;
    try {
        mtimeMs = fsModule.statSync(filePath).mtimeMs ?? null;
    } catch {
        mtimeMs = null;
    }

    return {
        capturedAt: parsed?.capturedAt || null,
        capturedAtMs: parsed?.capturedAtMs ?? mtimeMs,
        camera: parsed?.camera || null,
        cameraSerial: parsed?.cameraSerial || null,
        lens: parsed?.lens || null,
    };
}

module.exports = {
    parseExifDateTimeMs,
    formatCameraLabel,
    parseJpegExifBuffer,
    readFastExif,
};
