# VisionCull Pro

**给婚礼、活动和跟拍摄影师的离线选片工具。** 从一组连拍里挑出表情和焦点都合适的一张，给拿不准的照片留个复核标记，最后把保留的原片复制到交付目录。照片和分析结果都留在本机。

**[下载 Mac 版][mac]**　·　**[下载 Windows 版][win]**　·　[版本说明][release]　·　[界面与性能实测](reports/desktop-review/README.md)

![VisionCull Pro 单张选片工作台，底部展开连拍组，右侧可查看眼部细节、质检意见和星级](reports/desktop-review/03-review.png)

## 下载与安装

[v1.4.0][release] 已内置分析器、ONNX 模型和 ExifTool。安装后可以离线选片，无需另装 Python 或 Node.js。

| 平台 | 安装包 | 安装方法 |
| --- | --- | --- |
| macOS · Apple Silicon | [DMG · 236 MB][mac] | 打开磁盘映像，将 VisionCull Pro 拖入「应用程序」。暂不支持 Intel Mac。 |
| Windows · x64 | [EXE · 204 MB][win] | 运行安装程序，完成后打开 VisionCull Pro。 |

> [!IMPORTANT]
> Mac 版使用本地临时签名，未经 Apple 开发者签名和公证。Windows 版没有发布者签名。系统可能提示风险或阻止启动。请从 [GitHub Releases][release] 下载，并核对 [SHA-256 校验值][sums]。

<details>
<summary>如何校验安装包？</summary>

在安装包所在目录运行对应命令，将输出的 64 位十六进制值与 [SHA256SUMS.txt][sums] 中同一文件名的值逐位比对。大小写不影响结果。如果不一致，请勿运行安装包。

**macOS 终端**

```bash
shasum -a 256 VisionCull-Pro-1.4.0-macOS-arm64.dmg
```

**Windows PowerShell**

```powershell
(Get-FileHash -Algorithm SHA256 .\VisionCull-Pro-1.4.0-Windows-x64.exe).Hash
```

</details>

## 第一次选片

1. **导入目录。** 在「项目」中点「直接导入目录」，选择存放照片的文件夹。只扫描这一层，子目录里的照片需要单独导入。
2. **先看复核。** 导入新照片后，本地引擎会在后台检查清晰度、曝光和闭眼情况。进入「选片」，点「复核」集中查看拿不准的照片，按 `F` 逐个检查人脸。左右眼判断冲突时，引擎不会仅凭这一点淘汰照片。
3. **从连拍里选一张。** 按 `G` 看网格，按 `C` 并排比较两帧。用 `Z` 同步放大，再拖动画面检查眼睛和焦点。按左右键选中要操作的一侧。
4. **做决定。** 按 `P` 保留、`U` 复核、`X` 淘汰。**淘汰只做标记，不删除原片。** 在网格或胶片带里多选后，可以批量判定。
5. **导出结果。** 打开「导出」，核对数量，选择复制保留照片或写入 XMP。**导出面向整个项目，当前筛选条件不会缩小导出范围。**

| [网格与批量判定](reports/desktop-review/02-grid.png) | [连拍双图对比](reports/desktop-review/04-compare.png) |
| --- | --- |
| ![网格中多张照片按保留、复核和淘汰标记](reports/desktop-review/02-grid.png) | ![左右并排比较清晰帧与模糊帧](reports/desktop-review/04-compare.png) |

已有项目可点「重新质检」更新机器建议。人工判定会保留。使用「全项目留最佳」前会弹出确认，若某组的推荐帧已被手动标为复核或淘汰，该组会被跳过。

## 常用快捷键

| 操作 | 默认按键 |
| --- | --- |
| 保留 / 复核 / 淘汰 | `P` / `U` / `X` |
| 星级 / 清除星级 / 切换旗标 | `1` 到 `5` / `0` / `B` |
| 切换网格与单张 / 打开灯箱 | `G` / 空格 |
| 检查原始像素 / 轮流查看人脸 | `Z` / `F` |
| 连选 / 逐张多选 | `Shift` + 单击 / `⌘` 或 `Ctrl` + 单击 |
| 进入对比 / 退出 | `C` / `Esc` |
| 对比时选择操作侧 / 更换候选帧 | `←` `→` / `↑` `↓` |
| 撤销最近一次操作 | macOS 用 `⌘ Z`，Windows 用 `Ctrl + Z` |

判定后默认前进到下一张。打开「筛选」可以关闭自动前进，也可以按文件名、格式、最低星级、旗标和连拍状态缩小浏览范围。

## 照片格式与导出

- **JPG、JPEG、PNG** 可直接预览和质检。
- **RAW** 识别 CR2、CR3、NEF、NRW、ARW、RAF、DNG。预览和质检使用 ExifTool 提取的内嵌预览图，效果取决于相机写入的预览。缺少可用预览时可能无法分析。拍摄 RAW + JPG 时，可在「筛选」里只看其中一种格式。
- **复制保留照片** 会把原文件复制到项目目录内的 `VisionCull_Selected`。在「设置」中也可改为源目录旁的文件夹，或每次手动选择。
- **写入 XMP** 会在原片旁写入同名的 `.xmp` 文件。可选保留、复核、淘汰或全部已判定。默认跳过已有文件，需更新时可选择合并。同名 RAW 和 JPG 共用一个 XMP 时优先采用 RAW 的判定。

[查看导出面板](reports/desktop-review/05-export.png) · [查看偏好设置](reports/desktop-review/06-settings.png)

## 一万条模拟记录的交互实测

在 Apple M5 上连续切图 45 次，再按 `P` 保留 45 次。下表取三轮测试的中位数。

| 指标 | 优化前 | 优化后 |
| --- | ---: | ---: |
| 保留并前进的响应时间中位数 | 20.8 ms | **3.5 ms** |
| 方向键切图的响应时间中位数 | 4.6 ms | **3.0 ms** |
| 连续操作期间的元数据请求 | 91 次 | **2 次** |

响应时间从按键事件派发算到读取下一次布局。测试模拟了进程间通信，不包含完整图像解码、屏幕呈现、模型推理或磁盘写入。[测试方法和限制](reports/desktop-review/README.md) · [逐轮数据](reports/desktop-review/metrics.csv)

## 从源码运行

桌面端使用 Electron 和 React，本地分析器使用 Python、YuNet、OCEC 和 MediaPipe。下面以 macOS 为例，使用 Node.js 22 和 Python 3.11。请在仓库根目录执行。

```bash
npm ci
python3.11 -m venv .venv
source .venv/bin/activate
python -m pip install -r python/requirements.txt
export EXIFTOOL_PATH="$PWD/node_modules/exiftool-vendored.pl/bin/exiftool"
npm run dev:app
```

`npm run dev:app` 会依次启动 Vite 和 Electron。仅调试前端可用 `npm run dev`。源码模式的分析器会查找 `.venv/bin/python3`，Windows 用户可直接使用上方安装包。

<details>
<summary>测试与本地评测</summary>

| 命令 | 检查内容 |
| --- | --- |
| `npm test` | 格式筛选、连拍、项目迁移、缓存与导出等回归测试 |
| `npm run smoke` | 主进程脚本语法、前端构建和分析器启动。缺少 `.venv/bin/python` 时跳过分析器 |
| `npm run test:desktop` | 在临时项目中用样片副本验证选片、撤销、导出、XMP 和重新加载 |
| `npm run bench:ui` | 用一万条模拟记录测量交互延迟 |
| `npm run eval:local -- /path/to/photos 200` | 递归评测指定目录中的 JPG 和 PNG，清晰度阈值为 200 |

桌面测试和界面基准依赖仓库外的 `../test-photo-set` 样片集，普通克隆不包含这些照片。评测结果保存在本机的 `reports/local-engine-latest.json`，其中包含样片路径和文件名，Git 默认忽略此文件。

</details>

<details>
<summary>构建和验证安装包</summary>

使用目标平台原生环境，macOS 选 Apple Silicon，Windows 选 x64。准备好 Node.js 22 和 Python 3.11，在已激活的 Python 虚拟环境中执行以下命令。

```bash
npm ci
npm test
python -m pip install -r python/requirements.txt pyinstaller==6.16.0
python scripts/build-engine.py
```

macOS 执行 `npm run pack:mac`，Windows 执行 `npm run pack:win`。随后运行 `node scripts/verify-package.cjs` 检查打包资源、ExifTool 和分析器。安装包位于 `release/`。

发布前同步更新 [package.json](package.json) 的版本和[版本说明](docs/release-notes.md)。[Build and Release](.github/workflows/build-release.yml) 在两个平台构建并验证后生成 SHA-256 清单。在 `main` 上手动运行并勾选 `create_draft` 可生成草稿。推送与版本号匹配的 `v` 标签会触发正式发布。

</details>

<details>
<summary>源码导航</summary>

- [Electron 主进程](electron/main.js) · [本地服务](electron/services/) · [进程通信](electron/ipc/)
- [React 入口](src/app/App.jsx) · [项目库](src/features/project-overview/) · [选片工作台](src/features/photo-culling/) · [偏好设置](src/features/preferences/)
- [判定逻辑](src/shared/results/) · [本地分析器](python/analyzer.py) · [模型文件](python/models/)

</details>

[mac]: https://github.com/YuChiHuaCheng/vision-cull-pro/releases/download/v1.4.0/VisionCull-Pro-1.4.0-macOS-arm64.dmg
[win]: https://github.com/YuChiHuaCheng/vision-cull-pro/releases/download/v1.4.0/VisionCull-Pro-1.4.0-Windows-x64.exe
[release]: https://github.com/YuChiHuaCheng/vision-cull-pro/releases/tag/v1.4.0
[sums]: https://github.com/YuChiHuaCheng/vision-cull-pro/releases/download/v1.4.0/SHA256SUMS.txt
