## VisionCull Pro 1.4.0

本地选片工作台新增网格浏览、连拍堆叠、同步双图对比和可撤销的批量判定。导出任务在后台执行，XMP 默认跳过已有文件。左右眼判断冲突时改为人工复核，已有项目可重新质检。

### 安装包

- **macOS · Apple Silicon** 下载 `VisionCull-Pro-1.4.0-macOS-arm64.dmg`，打开磁盘映像后将应用拖入“应用程序”。不支持 Intel Mac。
- **Windows · x64** 下载 `VisionCull-Pro-1.4.0-Windows-x64.exe` 并运行安装程序。

两个版本均包含离线分析器、ONNX 模型和 ExifTool，无需另装 Python。Mac 版使用本地临时签名，未通过 Apple 开发者签名或公证。Windows 版无发布者签名。系统可能显示安全提示或阻止启动。请从本仓库下载并使用 `SHA256SUMS.txt` 核对文件。

快捷键包括 G 切换网格，C 对比，P 保留，U 复核，X 淘汰，B 加旗标，Cmd/Ctrl + Z 撤销。建议先用照片副本熟悉流程，再处理正式项目。
