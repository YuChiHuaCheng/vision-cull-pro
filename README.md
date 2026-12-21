# VisionCull Pro

**从整场拍摄的照片里，选出下一步要修的原片。**

VisionCull Pro 是面向婚礼、活动和跟拍摄影师的离线选片工具。它在本机检查对焦、闭眼和曝光，把相似连拍叠在一起。你可以边看边选，逐个检查合影里的人，再把保留的原片复制到一个文件夹，或通过 XMP 把星级和判定带到后期软件。照片无需上传。

**[下载 Mac 版][mac]**　·　**[下载 Windows 版][win]**　·　[安装说明](#下载与安装)　·　[查看实测](#实际能做到什么程度)

![单张选片时，右侧显示检测到的人脸和质检原因，底部可以展开同一组连拍](reports/desktop-review/03-review.png)

## 一组大合影，怎么选出值得留的那张？

假设婚礼大合影连拍了八张。缩略图看起来几乎一样，放大才发现后排有人眨眼。你可以先看应用推荐的那一张，再对照其他候选，挑出焦点清楚、笑容也最自然的一张。

1. **先看哪里可能有问题。** 在「项目」点「直接导入目录」，选中照片所在的文件夹。照片列出后就能开始选，后台逐张给出保留、复核或淘汰建议。切到「复核」里的「优先检查」，先看对焦和眼神。只有曝光需要确认的照片，可以在「仅偏暗」和「仅偏亮」分批看。
2. **逐个检查合影里的人。** 右侧列出检测到的人脸，标出睁眼、疑似闭眼、待确认和失焦情况。按 `F` 依次放大到对应位置。遇到眼睛被遮挡或左右眼判断不一致的照片，可以按 `U` 留到第二轮。
3. **把最难选的两张放在一起。** 应用按拍摄时间和画面相似度整理连拍，结合清晰度、眼睛状态和曝光推荐一帧。在连拍组里按 `C`，左边显示推荐帧，用上下键切换右边的候选帧。按 `Z` 同步放大，拖到同一张脸上比较焦点和表情。
4. **留下你真正想修的照片。** 按左右键选中一侧，按 `P` 保留、`X` 淘汰。也可以两张都留。**淘汰只做标记，原片仍在原目录。**

| [双图对比](reports/desktop-review/04-compare.png) | [网格批量选片](reports/desktop-review/02-grid.png) |
| --- | --- |
| ![对比同一人物的清晰帧和失焦帧](reports/desktop-review/04-compare.png) | ![网格查看多张照片的判定和连拍推荐](reports/desktop-review/02-grid.png) |

## 把整场拍摄分几轮选完

| 这轮想解决的问题 | 可以怎么做 |
| --- | --- |
| 相似连拍太多，想先挑出候选 | 打开「堆叠」，每组先看推荐帧。「本组留最佳」把推荐帧标为保留，其余标为淘汰。手动判过的照片保持原样。 |
| 想保留夜景氛围，又担心错过人脸过暗的照片 | 先在「复核」看主体人脸和画面细节可能丢失的照片。再到「保留」按「偏暗提示」或「偏亮提示」筛选，统一安排后期调整。 |
| 想把合影、重点画面留到第二轮 | 按 `G` 看网格，给重点照片打星或加旗标。下次打开项目，按最低星级、旗标、格式、文件名或连拍状态继续筛选。 |
| 一批照片需要同样处理 | 在网格或胶片带里多选，一次保留、复核或淘汰。选错可以整批撤销。重新质检也会保留人工判定。 |
| 需要把精选原片交给修图师 | 选择「复制保留照片到文件夹」，默认输出到项目内的 `VisionCull_Selected`，也可在设置中改为每次手动选择。 |
| 已有自己的照片目录，想沿用选片结果 | 在原片旁生成同名 `.xmp` 文件，把星级、颜色标签和判定关键词交给支持这些字段的后期软件。已有 XMP 默认跳过，也可以手动选择合并。 |

「全项目留最佳」会先确认，范围包含被筛选隐藏的连拍组。若你已把推荐帧改为复核或淘汰，应用会跳过该组。

> **导出按整个项目执行。** 例如，项目里有 80 张保留照片，筛选后只显示 12 张五星照片，复制保留照片仍会导出 80 张。带曝光提示的保留照片也会一起复制，导出面板会标明数量。写入 XMP 时可选保留、复核、淘汰或全部已判定。

[查看导出面板](reports/desktop-review/05-export.png) · [查看偏好设置](reports/desktop-review/06-settings.png)

## 实际能做到什么程度

**先看哪几张？** 同一批 217 张 JPG 和 PNG，v1.4.3 平衡模式下有 **43 张（19.8%）** 建议复核。先看「优先检查」里的 36 张，确认焦点、眼睛和表情。再看「仅偏亮」里的 7 张，检查脸部、白衣或亮背景有没有丢失重要细节。

**偏暗或偏亮的照片会怎样处理？** 应用会检查画面中心的明暗层次、接近纯黑或纯白的面积，以及检测到的主体人脸。清晰度和眼态通过、中心仍有细节的照片可以带提示保留。这批样片有 34 张保留照片提示偏暗、22 张提示偏亮。

| 版本与质检模式 | 建议保留 | 建议复核 | 复核率 | 建议淘汰 |
| --- | ---: | ---: | ---: | ---: |
| v1.4.0 平衡模式 | 34 | 108 | 49.8% | 75 |
| v1.4.1 平衡模式 | 56 | 96 | 44.2% | 65 |
| v1.4.2 平衡模式 | 109 | 43 | 19.8% | 65 |
| v1.4.3 宽松保留 | 121 | 42 | 19.4% | 54 |
| **v1.4.3 平衡模式** | **120** | **43** | **19.8%** | **54** |
| v1.4.3 严格保留 | 118 | 44 | 20.3% | 55 |

**放大有点软的照片，还能留下吗？** 可以。大图在原尺寸下清晰度不足时，应用会把宽高各缩小一半再检查多处细节。比如一张港口风景，缩小后船身轮廓和浮冰仍然清楚，建议从淘汰改为保留。若要大幅打印或裁切，建议按 `Z` 查看原图。检测到主体人脸失焦时，背景再清楚也只能转回复核。

**好照片会被误淘汰吗？** 仍有可能。平衡模式下，v1.4.2 建议淘汰的 65 张中，2 张转为保留、9 张转为复核，没有新增淘汰。对照清晰版本查看了 4 张文件名带 `keep` 却被建议淘汰的样片，均有明显模糊。单凭曝光异常或疑似闭眼不会建议淘汰。重要时刻仍建议回看「淘汰」，按 `P` 即可保留原片。

**带提示保留的照片能直接交付吗？** 需要结合拍摄意图判断。9 张标有曝光异常的样片全部带提示保留，也会随保留原片导出。这批样片包含同图派生版本，缺少独立的摄影师标注，不能据此推算其他项目的复核率或误淘汰率。

**等多久能看到建议？** 在 Apple M5 上，早期版本 v1.4.0 从开始扫描到给出第一张建议用时 **9.6 秒**，完成 217 张用时 **18.1 秒**，均为三轮中位数。照片列出后即可手动选片。样片像素数中位数约为 171 万，这项测试不含 RAW 预览提取、界面显示和导出。

**连续选片时按键响应有多快？** 在同一台 Mac 上加载一万条模拟记录，按 `P` 保留并前进的界面响应时间中位数为 **3.5 毫秒**，方向键切图为 **3.0 毫秒**。计时截至读取下一次界面布局，未计入完整图片解码和屏幕呈现。

[查看样片说明、测量方法和限制](reports/desktop-review/README.md) · [查看界面测试逐轮数据](reports/desktop-review/metrics.csv)

## 导入和交付前需要知道的事

- **目录与格式**　一次读取一个文件夹，子目录需单独导入。JPG、JPEG、PNG 可直接预览和质检。
- **RAW**　支持识别 CR2、CR3、NEF、NRW、ARW、RAF、DNG。放大和质检使用相机写入的内嵌预览图，细节取决于预览分辨率。无法提取预览时，照片会进入复核。判断关键焦点时，建议在 RAW 软件中再确认。
- **后期衔接**　XMP 中的绿色、黄色、红色标签分别对应保留、复核、淘汰。同名 RAW 和 JPG 共用一个 XMP 时优先采用 RAW 的判定。不同软件读取标签的方式可能不同，首次使用建议先拿几张副本验证。

## 下载与安装

[v1.4.3][release] 已内置分析器、ONNX 模型和 ExifTool。安装后可以离线选片，无需另装 Python 或 Node.js。旧项目请点击「重新质检」应用新算法，手动判定会保留。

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
shasum -a 256 VisionCull-Pro-1.4.3-macOS-arm64.dmg
```

**Windows PowerShell**

```powershell
(Get-FileHash -Algorithm SHA256 .\VisionCull-Pro-1.4.3-Windows-x64.exe).Hash
```

</details>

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

判定后默认前进到下一张。打开「筛选」可以关闭自动前进。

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
| `python -m unittest discover -s python` | 检查闭眼误判、合影焦点、局部细节、缩小后的清晰度、曝光分级和低对比度保护 |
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
python -m unittest discover -s python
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

[mac]: https://github.com/YuChiHuaCheng/vision-cull-pro/releases/download/v1.4.3/VisionCull-Pro-1.4.3-macOS-arm64.dmg
[win]: https://github.com/YuChiHuaCheng/vision-cull-pro/releases/download/v1.4.3/VisionCull-Pro-1.4.3-Windows-x64.exe
[release]: https://github.com/YuChiHuaCheng/vision-cull-pro/releases/tag/v1.4.3
[sums]: https://github.com/YuChiHuaCheng/vision-cull-pro/releases/download/v1.4.3/SHA256SUMS.txt
