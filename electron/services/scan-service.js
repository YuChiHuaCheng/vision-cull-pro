const fs = require('fs');
const { isJPG, isRAW, listImageFiles } = require('../file-types');

function createScanService({ fsModule = fs } = {}) {
    return {
        scanFiles(targetPath, formatFilter) {
            if (!targetPath || !fsModule.existsSync(targetPath)) {
                return { success: false, error: '所选路径不存在' };
            }

            try {
                const files = listImageFiles(fsModule, targetPath, formatFilter);
                const rawCount = files.filter((file) => isRAW(file)).length;
                const jpgCount = files.filter((file) => isJPG(file)).length;

                return {
                    success: true,
                    files,
                    total: files.length,
                    rawCount,
                    jpgCount,
                };
            } catch (error) {
                return { success: false, error: `扫描失败: ${error.message}` };
            }
        },
    };
}

module.exports = {
    createScanService,
};
