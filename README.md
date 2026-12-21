# VisionCull Pro

VisionCull Pro 是一个本地优先的活动照片筛选工具，当前采用 Electron + React + Python 分析器的桌面架构。

产品目标是围绕婚礼、活动、跟拍等高量照片场景，帮助用户在本地完成项目管理、本地模型/规则筛选、人工复核和结果导出，而不依赖云端托管流程。

当前 v1 目标是本机稳定版：优先保证当前 Mac 本机上的完整工作流稳定，不包含签名安装包、跨机器分发和云端 AI provider。

## 目录结构

当前项目按“桌面壳层 / 本地服务 / 渲染界面 / 分析器 / 参考资料”来组织：

```text
event-photo-culler/
├─ electron/              # Electron 主进程、preload、IPC、services
├─ src/
│  ├─ app/                # 渲染层应用入口
│  ├─ features/           # 三个主页面和页面级功能
│  ├─ shared/             # 通用布局、导航、bridge、结果模型
│  └─ legacy/             # 旧组件，保留作参考，当前不走主链路
├─ python/                # Python 分析器、依赖清单、打包 spec
├─ scripts/               # 开发与 smoke 脚本
├─ docs/                  # 重构/审计文档
├─ UI/                    # 视觉参考稿（白天/黑夜模式）
├─ test-photos/           # 项目内样例/夹具目录
├─ public/                # 静态资源
├─ index.html             # Vite HTML 入口
├─ package.json
└─ vite.config.js
```

## 关键模块

- [electron/main.js](./electron/main.js)：Electron 主进程入口，负责窗口、协议、生命周期和装配。
- `electron/ipc/`：IPC 注册层。
- `electron/services/`：扫描、元数据、处理、导出、缓存、分析运行时等本地能力。
- [src/app/App.jsx](./src/app/App.jsx)：渲染层应用入口。
- `src/features/project-overview/`：项目总览页。
- `src/features/photo-culling/`：照片筛选页。
- `src/features/preferences/`：偏好设置页。
- `src/shared/bridge/`：renderer 访问 Electron 的桥接层。
- `src/shared/results/`：筛选结果和判定逻辑。
- [python/analyzer.py](./python/analyzer.py)：本地 Python 图像分析器。

## 环境要求

- Node.js 18+
- Python 3.10 或 3.11

## 安装依赖

```bash
npm install
uv venv .venv --python 3.11
uv pip install --python .venv/bin/python -r python/requirements.txt
```

## 本地开发

启动完整桌面 demo：

```bash
npm run dev:app
```

这个命令会先启动 Vite，再启动 Electron。

如果需要分开调试：

```bash
npm run dev
npm start
```

- `npm run dev`：只启动前端开发服务器
- `npm start`：只启动 Electron 壳层

## 本地引擎

当前筛选主链路锁定本地模型，不调用云端 AI。分析器使用 YuNet ONNX 做人脸检测、OCEC ONNX 做闭眼识别，并保留 Haar 降级检测；同时输出曝光诊断，用于把明显欠曝/过曝照片打入复核。

v1 的本地引擎策略偏保守：明显无法确认质量的照片会进入复核，避免把应保留照片直接淘汰。

运行本地样例集评测：

```bash
npm run eval:local
```

也可以传入指定样例目录和清晰度阈值：

```bash
npm run eval:local -- /path/to/photos 200
```

评测摘要会输出 keep / reject / needsReview、检出人脸数、ONNX 就绪情况、检测器分布、曝光状态分布、按标签拆分的结果分布和主要原因，并写入 `reports/local-engine-latest.json` 方便复查具体样例。

## RAW / exiftool

开发环境优先使用项目本地 exiftool：

```bash
.local-tools/exiftool -ver
```

当前本机已验证版本为 `13.58`。如果 exiftool 不可用，RAW 预览和 RAW 元数据读取会进入降级状态；JPG/PNG 筛选、人工复核、照片导出和 XMP sidecar 写入仍可继续。

## 选片快捷键

- 用 G 切换网格和单张，方向键移动，空格打开灯箱，Z 检查原始像素，F 轮流查看人脸。
- 默认用 P 保留、U 复核、X 淘汰，1 到 5 设置星级，0 清除星级，B 切换旗标。判定后自动前进可在筛选面板关闭。
- 按住 Shift 连选或用 Cmd/Ctrl 点选多张，再批量判定。Cmd/Ctrl + Z 撤销最近一次操作。
- 按 C 进入双图对比，左右键选择操作侧，上下键切换候选帧，Z 同步放大。Esc 退出。
- 筛选面板支持文件名、格式、最低星级、旗标和连拍组。筛选只改变工作台显示范围。全项目留最佳会先确认，并跳过推荐帧已被人工改判为复核或淘汰的组。

## 导出

- 照片导出会按偏好设置选择输出位置，并在完成后返回输出目录。
- 导出作用于整个项目。XMP 可选保留、复核、淘汰或全部已判定，默认跳过已有文件，也可以选择合并。多个同名照片共用一个旁车文件时优先采用 RAW 的判定。

## 验证

```bash
npm test
npm run smoke
npm run test:desktop
npm run bench:ui
```

`npm test` 覆盖筛选、连拍锁定、项目迁移、缓存和导出。`npm run test:desktop` 使用临时项目和样片副本验证 Electron 实际工作流，需要本地 Python 分析器和 ExifTool。`npm run bench:ui` 以一万条模拟记录测量按键到布局的耗时。桌面测试和基准使用相邻的 `../test-photo-set` 样片目录。

`npm run smoke` 检查以下项目

- Electron 主进程脚本语法
- 若干 Electron 核心模块语法
- 前端生产构建
- Python 分析器 daemon 基本可用性

## 打包

在对应系统上使用 Python 3.11、Node.js 22 和各自的原生构建工具。macOS 使用 Apple Silicon，Windows 使用 x64。

```bash
npm ci
python -m pip install -r python/requirements.txt pyinstaller==6.16.0
python scripts/build-engine.py
npm run pack:mac  # Windows 使用 npm run pack:win
node scripts/verify-package.cjs
```

产物位于 `release/`。GitHub Actions 的 Build and Release 流程先验证两个安装包，再生成 SHA-256 校验文件。手动运行并勾选 `create_draft` 会创建发布草稿。推送与 package.json 版本对应的 v 开头标签会触发正式发布。发布前同步更新 [版本说明](docs/release-notes.md)。

## 设计参考

- [UI/design.md](./UI/design.md)
- `UI/白天模式/`
- `UI/黑夜模式/`

这些文件是当前桌面界面重做时的重要视觉参考，不属于运行时代码。

## 工作文档

- [桌面界面检查、截图和性能实测](reports/desktop-review/README.md)

- [docs/next-session-todo.md](./docs/next-session-todo.md)：下一次开新对话时优先阅读的待办与交接文档
- [docs/refactor-audit.md](./docs/refactor-audit.md)：较早期的重构审计，部分结论已被后续实现覆盖

## 当前工程约定

- 保持 Electron 路线，优先本地工作流。
- 主进程职责尽量留在 `electron/services/` 和 `electron/ipc/`，避免重新堆回入口文件。
- 渲染层新增页面或大块功能时，优先放进 `src/features/`，通用逻辑放进 `src/shared/`。
- `src/legacy/` 中的旧组件默认不继续扩展，除非明确决定复用。
