# VisionCull Pro 下一阶段待办

这份文档用于下一次开启新对话时快速恢复上下文。

目标不是记录所有历史，而是回答下面几个问题：

1. 现在项目做到哪了？
2. 哪些事情已经完成，不要重复做？
3. 还有哪些关键缺口没补？
4. 下一次开工，最应该先做什么？

## 当前产品方向

- 保持 Electron 路线。
- 核心目标是本地优先，而不是云端服务优先。
- 当前产品围绕活动摄影场景，重点是：
  - 项目管理
  - 照片导入
  - 本地模型 / 本地规则筛选
  - 人工复核
  - 导出结果
- v1 交付形态是本机稳定版，不做签名安装包和跨机器分发。
- 黄金样例集暂缓，不进入 v1 主线。

## 当前代码状态

当前目录结构已经完成一轮较大的收口整理：

- `electron/`
  - 主进程入口、preload、IPC 注册、services 已拆分
- `src/app/`
  - 渲染层 App 入口
- `src/features/`
  - `project-overview`
  - `photo-culling`
  - `preferences`
- `src/shared/`
  - bridge、layout、navigation、results
- `src/legacy/`
  - 旧组件保留作参考，不走主链路
- `python/`
  - 本地分析器与 Python 依赖
- `scripts/`
  - `dev-app.mjs`
  - `smoke.mjs`

## 已完成内容

这些内容已经做完，后续不要再按“缺失”处理：

### 1. Electron 本地骨架

- Electron 主进程已拆分，不再是单个超大入口文件。
- 主进程已经分到：
  - `electron/ipc/`
  - `electron/services/`
- `npm run dev:app` 可以启动完整桌面 demo。

### 2. 三个页面已落地

- 项目总览页已实现基础 UI 与交互。
- 照片筛选页已实现基础筛选与复核工作台。
- 偏好设置页已切到本地引擎优先；云端 AI provider 暂停参与筛选。

### 3. 主题与界面重做

- UI 已参考 `UI/design.md` 和日夜模式图片重做。
- 已支持亮色 / 暗色切换。

### 4. 本地项目状态持久化

- 已有项目状态存储：
  - 最近项目
  - 项目状态
  - 筛选结果
  - 人工 override
  - 偏好配置

### 5. 筛选流程主链路

- 可导入照片目录。
- 支持基础格式过滤：
  - RAW
  - JPG
  - PNG
- 筛选页当前选中照片的元数据联动已修好，不再固定显示第一张。
- 可导出保留照片到本地输出目录。
- 照片导出会展示输出目录，并可直接打开。
- XMP 写入已接入筛选页主界面，并可展示输出目录。
- 已增加 RAW / exiftool 运行状态提示。
- RAW 无法取得预览时会保留并进入复核，不阻断 JPG 筛选或 XMP sidecar。

### 6. Python 分析器整理

- Python 分析器已迁移到 `python/`。
- `python/requirements.txt` 已固定依赖版本。
- 当前本地模型链路包含：
  - YuNet ONNX 人脸检测
  - OCEC ONNX 闭眼识别
  - MediaPipe FaceMesh 眼部定位
  - Haar 级联降级检测
- `npm run smoke` 已能验证分析器 daemon 基本可用。

### 7. 仓库清理

- 根目录已做过两轮整理。
- 明显垃圾文件、资源叉文件和本地产物目录已清理。
- README 已更新为当前结构。

### 8. 项目库与本地设置补强

- 项目总览页已经补到可用的项目库体验：
  - 搜索
  - 状态筛选
  - 排序
  - 最近更新项目卡片
  - `updatedAt` 展示
  - 最近打开时间
  - 目录丢失状态
  - 重新关联入口
  - 本地占位封面
- 偏好设置里的 `通用 / 存储` 已不再是占位：
  - 项目总览默认排序
  - 导入后是否自动进入筛选页
  - 默认评分预设
  - 默认导出策略
  - 临时缓存清理开关
  - 本地状态文件路径展示
- `npm run build` 与 `npm run smoke` 已再次通过。

## 已知但已过时的文档结论

`docs/refactor-audit.md` 里有一部分内容已经被后续工作覆盖，阅读时要注意：

- “启动链路不完整”：
  - 已解决，`npm run dev:app` 可直接起完整 demo。
- “主进程过大”：
  - 已完成第一轮拆分。
- “结果模型没有单独边界”：
  - 已完成第一轮抽离，相关逻辑已进 `src/shared/results/`。
- “缺少产品级持久化”：
  - 不能算完全解决，但至少基础项目状态持久化已经有了。

这个文档仍然有参考价值，但不能再作为“当前缺口唯一真相”。

## 当前真正没做完的事

下面这些是目前最关键的未完成项。

### P0：本地引擎和模型评测还没有真正做扎实

现状：

- 云端 AI provider 先暂停，不作为当前主线。
- 筛选链路已经锁定本地引擎：
  - YuNet 负责人脸检测
  - OCEC 负责闭眼状态
  - MediaPipe FaceMesh 负责眼部定位
  - Haar 作为降级兜底
- 已新增 `npm run eval:local`，可以对本地样例集跑一次紧凑评测摘要。
- 本地分析器已补曝光诊断，明显欠曝/过曝会进入复核，并在引擎结果里单独显示“曝光与动态范围”。
- `npm run eval:local` 会写入 `reports/local-engine-latest.json`，包含每张样例的标签、期望结果、实际结果、曝光状态、人脸数和问题标记。
- 当前评测基线：217 张，keep 217、reject 0、needsReview 183，YuNet/OCEC 全部就绪；曝光状态 normal 119、overexposed 42、underexposed 56。
- 当前 falseRejects 为 0；曝光标签样例 9 张全部进入复核。剩余 issue 主要来自 expected_reject_blur 被保守转入复核，这是 v1 可接受取舍。
- v1 最新策略优先避免误杀：模糊/低清晰度会进入复核，不直接淘汰；`npm run eval:local` 会输出 falseRejects。

为什么重要：

- 用户已经明确“AI 的先不做，先把本地的引擎和模型做好”。
- 现在最重要的是知道本地模型在真实样例上的误判、复核和降级情况，而不是继续堆 provider 配置。

完成标准：

- 黄金样例集暂缓；v1 只用现有评测报告检查误杀情况。
- 用 `npm run eval:local` 记录每次阈值调整后的：
  - keep / reject / needsReview
  - 检出人脸数
  - YuNet/Haar 使用情况
  - 曝光状态分布
  - 按标签拆分的 keep / reject / review
  - 主要原因分布
- 调整 YuNet/OCEC/清晰度阈值后，确保误杀比例可解释；v1 可以接受较高复核比例。
- 照片详情里持续展示模型状态、评分原因、引擎结果，避免只有最终分数。

### P1：项目总览还可以继续做成更强的“本地项目库”

现状：

- 当前启动时已经会恢复本地已保存项目列表，不再只依赖 recent project。
- 项目总览已经支持：
  - 搜索
  - 排序
  - 状态筛选
  - 最近更新项目高亮
- 但项目库仍然没有做到“成熟桌面资产库”那一层。

为什么重要：

- 既然是本地优先桌面工具，项目库体验是核心能力，不只是“打开最近一次工作目录”。

完成标准：

- 下一步更值得做的是：
  - 更稳定的封面策略
  - 项目分组/标签
  - 最近打开、最近导入、处理中三种视图
  - 项目摘要刷新策略
  - 项目目录变更后的重新关联

### P1：XMP 导出能力已接入，但还可以继续完善

现状：

- 后端已有 XMP 相关能力：
  - conflict 检查
  - XMP 写入
- 筛选页已有页面内 XMP 写入控制：
  - 保留 / 淘汰 / 全部
  - 是否覆盖已有 XMP
  - 当前目标数量
  - 写入 / 跳过 / 失败反馈
- 后端写入结果会返回 created / skipped / failed / outputDir。

为什么重要：

- 对摄影工作流来说，导出保留照片只是一个结果。
- 更完整的本地工作流通常需要把评级 / 标签写回 XMP。

完成标准：

- 下一步可以继续补：
  - 写入前的冲突详情列表
  - 每个失败项的可见错误明细

### P1：API Key 目前是本地保存，但还不是安全存储

现状：

- 现在是“本地优先”，但不是“系统级安全存储”。
- 云端 AI 暂停后，API key 不是当前 P0，但后续恢复 provider 前需要处理。

为什么重要：

- 一旦进入真实使用，这会影响产品可信度。

完成标准：

- 至少明确当前保存位置与风险。
- 如果继续做产品化，考虑接入系统安全存储方案。

### P2：RAW 能力需要更完整的降级与安装提示

现状：

- 代码里已经考虑了 exiftool 不可用时的降级。
- 筛选页已经增加了基础状态提示。
- 偏好设置页会拆出 RAW 预览 / 元数据和 XMP Sidecar 状态。
- runtime 状态会返回 raw capabilities，用于区分完整模式和降级模式。

完成标准：

- 让用户更清楚地知道：
  - 是否支持 RAW 预览
  - 是否支持 RAW 元数据
  - 当前是完整模式还是降级模式
  - 缺少 exiftool 时下一步该怎么处理
  - RAW 降级不影响 JPG 筛选和 XMP sidecar

### P2：偏好设置里的通用 / 存储页已补基础版，但还不算完成态

现状：

- 本地引擎页已经成为默认入口，云端 AI 页只保留暂停说明。
- `通用` 和 `存储` 已经有真实可编辑项和本地路径说明。
- 存储页已接入打开应用数据目录、打开临时目录、清理缓存。
- 默认评分预设会联动筛选阈值：严格 / 平衡 / 宽松会更新筛选页的分数区间。

完成标准：

- 下一步可以继续补：
  - 更细的默认导出规则

### P2：测试链路仍然偏弱

现状：

- `npm run smoke` 已经能跑。
- `npm run eval:local` 已经能输出基线、问题清单和 falseRejects。
- 黄金样例集暂缓，v1 不扩展 fixture corpus。

完成标准：

- smoke 至少覆盖：
  - JPG
  - RAW/JPG pair
  - 无人脸
  - 多人脸
  - 闭眼
  - 模糊

## 建议的下一步执行顺序

如果下一次开工，希望按这个顺序推进：

1. 先跑 `npm run eval:local`，把当前本地模型表现固定成基线。
2. 确认 falseRejects 为 0，接受较高复核比例。
3. 再完善 XMP 失败详情、RAW 降级提示和项目库边角。
4. 等本地链路稳定后，再考虑恢复多 AI provider 和 API key 安全存储。

## 下一次开工时建议先看的文件

如果是新对话，建议先读这些文件：

- [README.md](/Users/dylanzeng/Desktop/vibe-project/event-photo-culler/README.md)
- [docs/next-session-todo.md](/Users/dylanzeng/Desktop/vibe-project/event-photo-culler/docs/next-session-todo.md)
- [src/app/App.jsx](/Users/dylanzeng/Desktop/vibe-project/event-photo-culler/src/app/App.jsx)
- [electron/main.js](/Users/dylanzeng/Desktop/vibe-project/event-photo-culler/electron/main.js)
- [electron/services/process-service.js](/Users/dylanzeng/Desktop/vibe-project/event-photo-culler/electron/services/process-service.js)
- [src/features/photo-culling/PhotoCullingPage.jsx](/Users/dylanzeng/Desktop/vibe-project/event-photo-culler/src/features/photo-culling/PhotoCullingPage.jsx)
- [src/features/preferences/PreferencesPage.jsx](/Users/dylanzeng/Desktop/vibe-project/event-photo-culler/src/features/preferences/PreferencesPage.jsx)
- [electron/project-state.js](/Users/dylanzeng/Desktop/vibe-project/event-photo-culler/electron/project-state.js)

## 给下一位继续做的人

- 不要再讨论“是否继续 Electron”，当前方向已经定了。
- 不要把 `docs/refactor-audit.md` 当作最新状态，它更像历史诊断。
- 先看这份文档，再决定要不要更新 staged 改动或继续实现。
- 如果要继续开发，优先保证本地工作流完整，而不是补表面 UI。
