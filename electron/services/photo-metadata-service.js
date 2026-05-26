const fs = require('fs');

function createPhotoMetadataService({ exiftoolDaemon, fsModule = fs }) {
    return {
        async getMetadata(filePath) {
            if (!filePath || !fsModule.existsSync(filePath)) {
                return { success: false, error: '文件不存在' };
            }

            try {
                const stats = fsModule.statSync(filePath);
                const metadata = await exiftoolDaemon.getMetadata(filePath) || {};

                return {
                    success: true,
                    metadata: {
                        capturedAt: metadata.capturedAt || null,
                        camera: metadata.camera || null,
                        lens: metadata.lens || null,
                        width: metadata.width || null,
                        height: metadata.height || null,
                        fileSize: metadata.fileSize || `${(stats.size / (1024 * 1024)).toFixed(1)} MB`,
                        mimeType: metadata.mimeType || null,
                    },
                };
            } catch (error) {
                return { success: false, error: error.message };
            }
        },
    };
}

module.exports = {
    createPhotoMetadataService,
};
