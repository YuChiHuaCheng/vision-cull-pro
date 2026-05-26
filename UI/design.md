# 光影选片 UI Design Spec

## 1. 产品定位

**产品名称**：光影选片  
**产品类型**：桌面端照片筛选工具  
**核心场景**：摄影师导入大量照片后，通过规则筛选 + AI 辅助评分，快速完成照片初筛、保留、淘汰、待定与导出。

## 2. 设计目标

### 2.1 关键词

- 简洁
- 克制
- 专业
- 有温度
- 低 AI 感
- 接近摄影工作流软件
- 信息密度高但不杂乱

### 2.2 设计原则

| 原则 | 说明 |
|---|---|
| 摄影优先 | 页面视觉重心始终放在照片和项目结果上，AI 只是辅助能力 |
| 少即是多 | 避免过多浮夸渐变、科技感发光、复杂动效 |
| 状态明确 | 项目是否筛选、筛选中、已完成必须一眼可见 |
| 操作闭环 | 项目导入、筛选、人工确认、导出结果形成完整链路 |
| 双模式一致 | 浅色模式与深色模式共用结构、间距、组件和交互，只切换色彩系统 |

---

## 3. 信息架构

应用包含 3 个一级页面：

```text
光影选片
├── 项目总览
├── 照片筛选
└── 偏好设置
```

### 3.1 左侧导航

固定左侧 Sidebar，所有页面保持一致。

| 导航项 | 用途 |
|---|---|
| 项目总览 | 查看所有项目、新建项目、导入照片、查看筛选状态 |
| 照片筛选 | 对当前项目进行 AI 筛选、人工复核、保留/淘汰/待定 |
| 偏好设置 | 配置 AI 服务商、模型、密钥、通用设置和存储设置 |

---

## 4. 页面设计

## 4.1 项目总览

### 页面目标

让用户快速知道：

1. 当前有多少项目；
2. 哪些项目已经筛选；
3. 哪些项目还没筛选；
4. 每个项目筛选后的结果如何；
5. 可以快速新建项目或导入照片。

### 页面结构

```text
项目总览
├── 顶部标题区
│   ├── 页面标题
│   ├── 页面说明
│   ├── 新建项目按钮
│   └── 导入照片按钮
├── 数据概览卡片
│   ├── 项目总数
│   ├── 照片总数
│   ├── 已完成筛选
│   └── 待筛选
└── 项目列表
    ├── 排序/视图切换
    └── 项目卡片 Grid
```

### 项目卡片字段

| 字段 | 说明 |
|---|---|
| 项目封面 | 默认取项目首图或用户设置的封面 |
| 项目名称 | 如：林子 & 雨桐 · 婚礼 |
| 导入时间 | 照片导入时间 |
| 照片数量 | 当前项目照片总数 |
| 筛选状态 | 未筛选 / 筛选中 / 已完成 |
| 筛选进度 | 仅筛选中项目展示 |
| 筛选结果 | 仅已完成项目展示 |
| 完成标记 | 已完成项目右上角展示 check 标记 |

### 筛选结果字段

| 字段 | 说明 |
|---|---|
| 已选 | 被保留照片数量 |
| 已拒绝 | 被淘汰照片数量 |
| 平均分 | 项目平均评分 |
| 保留率 | 已选照片 / 总照片 |

### 状态样式

| 状态 | 颜色 | 展示方式 |
|---|---|---|
| 未筛选 | 灰色 | 灰色圆点 + 标签 |
| 筛选中 | 蓝色 | 蓝色圆点 + 标签 + 进度条 |
| 已完成 | 绿色 | 绿色圆点 + 标签 + 右上角完成标记 |

---

## 4.2 照片筛选

### 页面目标

让用户在一个页面内完成：

1. 选择当前项目；
2. 设置筛选规则；
3. 开启或关闭 AI；
4. 选择 AI 模型和密钥；
5. 查看照片；
6. 查看照片评分；
7. 人工确认保留、淘汰或待定；
8. 导出结果。

### 页面结构

```text
照片筛选
├── 顶部项目区
│   ├── 页面标题
│   ├── 当前项目下拉选择
│   ├── 筛选进度
│   └── 导出结果按钮
├── 左侧 AI 筛选设置
│   ├── 评分区间
│   ├── 文件类型
│   ├── 使用 AI 开关
│   ├── AI 模型
│   ├── API 密钥
│   └── 开始筛选
├── 中央照片预览区
│   ├── 大图预览
│   ├── 上一张/下一张
│   ├── 缩放控制
│   └── 标星/标记/全屏
├── 右侧照片信息区
│   ├── 文件信息
│   ├── 摄影师评分
│   ├── AI 评分
│   ├── 保留/淘汰/待定
│   └── 批量操作
└── 底部照片队列
    ├── 当前队列数量
    ├── 排序
    ├── 视图切换
    └── 缩略图列表
```

### AI 筛选设置

| 设置项 | 类型 | 说明 |
|---|---|---|
| 评分区间 | Range Slider + 数字输入 | 设置 AI 或规则筛选的目标评分区间 |
| 文件类型 | Checkbox / Pill | 支持 RAW、JPG、PNG |
| 使用 AI | Switch | 开启后展示 AI 模型和 API 密钥 |
| AI 模型 | Select | 来源于偏好设置中已配置的模型 |
| API 密钥 | Password Input | 默认隐藏，支持查看 |
| 开始筛选 | Primary Button | 执行筛选任务 |

### 照片信息字段

| 字段 | 示例 |
|---|---|
| 文件名 | DSC_1234.NEF |
| 文件类型 | RAW |
| 拍摄时间 | 2024/05/18 14:32:18 |
| 相机 | Sony A7R IV |
| 镜头 | FE 85mm F1.4 GM |
| 尺寸 | 9504 × 6336 |
| 文件大小 | 36.8 MB |
| 摄影师评分 | 82 / 100 |
| AI 评分 | 87 / 100 |

### 快捷键

| 操作 | 快捷键 |
|---|---|
| 保留 | K |
| 淘汰 | J |
| 待定 | L |
| 上一张 | ← |
| 下一张 | → |
| 放大 | + |
| 缩小 | - |
| 适应窗口 | F |
| 全屏预览 | Space |

---

## 4.3 偏好设置

### 页面目标

让用户配置 AI 服务商，供照片筛选页面调用。

### 页面结构

```text
偏好设置
├── 页面标题
├── 设置 Tabs
│   ├── AI 设置
│   ├── 通用
│   └── 存储
├── AI 设置说明卡片
├── AI 服务商配置表
└── 底部操作区
    ├── 恢复默认
    └── 保存设置
```

### AI 服务商配置

需要支持：

- GPT / OpenAI
- Claude / Anthropic
- Gemini / Google
- Doubao / 字节跳动
- Qwen / 阿里云通义
- 自定义服务商

### 配置字段

| 字段 | 说明 |
|---|---|
| 启用 | 是否启用该服务商 |
| 服务商 | 服务商名称与图标 |
| API 地址 | Base URL |
| 模型 | 模型名称，下拉或手动输入 |
| API Key | 密钥输入，默认隐藏 |
| 超时 | 请求超时时间，单位秒 |
| 默认 | 当前默认使用的服务商 |
| 操作 | 测试连接、更多操作 |

### 默认服务商逻辑

1. 用户可选择一个默认服务商；
2. 照片筛选页默认读取该服务商；
3. 如果默认服务商不可用，可按服务商排序依次尝试；
4. 服务商顺序支持拖拽调整。

---

# 5. 视觉系统

## 5.1 浅色模式

### 色彩

| Token | 用途 | 色值 |
|---|---|---|
| `--bg-app` | 应用背景 | `#F7F4EF` |
| `--bg-page` | 页面主背景 | `#FAF8F5` |
| `--bg-sidebar` | 侧边栏背景 | `#EFEAE3` |
| `--bg-card` | 卡片背景 | `#FFFFFF` |
| `--bg-card-soft` | 弱卡片背景 | `#F8F5F0` |
| `--border-default` | 默认边框 | `#E5DED4` |
| `--border-strong` | 强边框 | `#D4C8B9` |
| `--text-primary` | 一级文字 | `#1F1D1A` |
| `--text-secondary` | 二级文字 | `#6F6860` |
| `--text-tertiary` | 辅助文字 | `#9A9188` |
| `--accent-primary` | 主色 | `#4A3523` |
| `--accent-primary-hover` | 主色 hover | `#3A291B` |
| `--accent-warm` | 暖色辅助 | `#C9A46A` |
| `--success` | 成功/已完成 | `#3E8B4E` |
| `--warning` | 待定/提醒 | `#C99335` |
| `--danger` | 淘汰/拒绝 | `#C43B32` |
| `--info` | 筛选中 | `#4F7FD9` |

### 视觉特征

- 整体偏暖白，不使用纯白大面积铺底；
- 卡片使用轻微阴影；
- 主按钮使用深棕色；
- AI 相关内容不使用强烈蓝紫渐变，避免“AI SaaS 味”过重。

---

## 5.2 深色模式

### 色彩

| Token | 用途 | 色值 |
|---|---|---|
| `--bg-app` | 应用背景 | `#0D0F10` |
| `--bg-page` | 页面主背景 | `#111315` |
| `--bg-sidebar` | 侧边栏背景 | `#151719` |
| `--bg-card` | 卡片背景 | `#181B1E` |
| `--bg-card-soft` | 弱卡片背景 | `#1D2023` |
| `--bg-input` | 输入框背景 | `#121416` |
| `--border-default` | 默认边框 | `#2A2D30` |
| `--border-strong` | 强边框 | `#3A332A` |
| `--text-primary` | 一级文字 | `#F2F0EA` |
| `--text-secondary` | 二级文字 | `#B6B0A8` |
| `--text-tertiary` | 辅助文字 | `#807A72` |
| `--accent-primary` | 主色 | `#D3A96B` |
| `--accent-primary-hover` | 主色 hover | `#E2BA7C` |
| `--accent-muted` | 低强调暖色 | `#3A2A1D` |
| `--success` | 成功/已完成 | `#72B86B` |
| `--warning` | 待定/提醒 | `#D7A84E` |
| `--danger` | 淘汰/拒绝 | `#D84A42` |
| `--info` | 筛选中 | `#5A8BFF` |

### 深色模式原则

| 原则 | 说明 |
|---|---|
| 不用纯黑 | 页面背景使用接近黑的深灰，减少刺眼感 |
| 卡片分层 | 通过 `#181B1E` / `#1D2023` / border 区分层级 |
| 暖色强调 | 主按钮、选中态、滑块使用金棕色 |
| 照片优先 | 深色模式下照片更突出，界面不能抢照片视觉 |
| 控制发光 | 只保留轻微 glow，不使用强科技感霓虹 |

---

# 6. 字体与排版

## 6.1 字体

优先使用系统字体：

```css
font-family:
  Inter,
  "SF Pro Display",
  "PingFang SC",
  "Microsoft YaHei",
  "Noto Sans SC",
  sans-serif;
```

## 6.2 字号

| 类型 | 字号 | 字重 |
|---|---:|---:|
| 页面标题 | 28px | 700 |
| 二级标题 | 20px | 600 |
| 卡片标题 | 16px | 600 |
| 正文 | 14px | 400 |
| 辅助文字 | 12px | 400 |
| 大数字 | 28px / 32px | 600 |
| 按钮文字 | 14px | 500 |

## 6.3 间距

| Token | 值 | 用途 |
|---|---:|---|
| `--space-4` | 4px | 图标与文字极小间距 |
| `--space-8` | 8px | 标签内部间距 |
| `--space-12` | 12px | 表单项间距 |
| `--space-16` | 16px | 卡片内部紧凑间距 |
| `--space-24` | 24px | 区块间距 |
| `--space-32` | 32px | 页面大区块间距 |
| `--space-40` | 40px | 页面左右主边距 |

---

# 7. 组件规范

## 7.1 Sidebar

| 属性 | 规范 |
|---|---|
| 宽度 | 248px |
| 背景 | 浅色：`--bg-sidebar`；深色：`#151719` |
| 导航项高度 | 56px |
| 圆角 | 10px |
| 选中态 | 背景色 + 主色 icon/text |
| 非选中态 | 二级文字 + 透明背景 |
| 底部用户区 | 固定底部，展示头像、昵称、版本 |

## 7.2 Card

| 属性 | 规范 |
|---|---|
| 圆角 | 12px |
| 边框 | 1px solid `--border-default` |
| 阴影 | 浅色轻阴影，深色弱阴影 |
| Padding | 16px / 20px |
| Hover | border 加深，轻微上浮 1px |

## 7.3 Button

### Primary Button

| 模式 | 背景 | 文字 |
|---|---|---|
| 浅色 | `#4A3523` | `#FFFFFF` |
| 深色 | `#D3A96B` | `#16110B` |

### Secondary Button

| 模式 | 背景 | 边框 |
|---|---|---|
| 浅色 | `transparent` | `#D4C8B9` |
| 深色 | `transparent` | `#3A332A` |

## 7.4 Input / Select

| 属性 | 规范 |
|---|---|
| 高度 | 40px |
| 圆角 | 8px |
| 边框 | 1px solid `--border-default` |
| 背景 | 浅色 `#FFFFFF`；深色 `#121416` |
| Focus | 主色边框 + 轻微外发光 |
| 禁用态 | 降低透明度，禁止编辑 |

## 7.5 Switch

| 状态 | 样式 |
|---|---|
| Off | 灰色轨道 + 白色/浅灰圆点 |
| On 浅色 | 深棕轨道 + 白色圆点 |
| On 深色 | 金棕轨道 + 浅色圆点 |

## 7.6 Tag / Badge

| 类型 | 背景 | 文字 |
|---|---|---|
| 未筛选 | 灰色弱背景 | 灰色文字 |
| 筛选中 | 蓝色弱背景 | 蓝色文字 |
| 已完成 | 绿色弱背景 | 绿色文字 |
| RAW | 灰色弱背景 | 二级文字 |
| AI 优秀 | 绿色弱背景 | 绿色文字 |

---

# 8. 交互规范

## 8.1 项目总览

### 新建项目

点击 `新建项目` 后打开弹窗：

| 字段 | 类型 |
|---|---|
| 项目名称 | Input |
| 项目类型 | Select：婚礼 / 风景 / 人像 / 商业 / 其他 |
| 项目日期 | Date Picker |
| 存储位置 | Folder Picker |

### 导入照片

点击 `导入照片` 后：

1. 打开系统文件选择器；
2. 支持文件夹导入；
3. 支持 RAW、JPG、PNG；
4. 导入完成后生成项目卡片；
5. 若用户未创建项目，自动提示创建项目。

### 双击项目

双击项目卡片后进入 `照片筛选` 页面，并自动选中该项目。

---

## 8.2 照片筛选

### 使用 AI 开关

| 状态 | 行为 |
|---|---|
| 关闭 | 隐藏或禁用 AI 模型、API 密钥字段，仅使用本地规则筛选 |
| 开启 | 展示 AI 模型、API 密钥字段，可调用已配置模型 |

### 开始筛选

点击 `开始筛选` 后：

1. 校验项目是否存在；
2. 校验文件类型是否至少选择一种；
3. 如果使用 AI，校验模型与 API Key；
4. 创建筛选任务；
5. 展示进度；
6. 完成后更新项目结果。

### 人工复核

用户可以对单张照片执行：

| 操作 | 结果 |
|---|---|
| 保留 | 标记为 selected |
| 淘汰 | 标记为 rejected |
| 待定 | 标记为 pending |
| 标星 | 更新摄影师评分 |
| 标记 | 添加 flag |

---

## 8.3 偏好设置

### 测试连接

点击 `测试连接` 后：

1. 校验 API 地址；
2. 校验 API Key；
3. 调用服务商最小测试接口；
4. 返回成功或失败提示；
5. 不在界面明文展示完整密钥。

### 保存设置

点击 `保存设置` 后：

1. 本地加密存储 API Key；
2. 保存模型配置；
3. 更新照片筛选页模型下拉选项；
4. 如果没有默认服务商，自动提示用户选择。

---

# 9. 数据结构建议

## 9.1 Project

```ts
type ProjectStatus = "not_started" | "processing" | "completed";

interface Project {
  id: string;
  name: string;
  type: "wedding" | "portrait" | "landscape" | "commercial" | "other";
  coverPhotoId?: string;
  importedAt: string;
  photoCount: number;
  status: ProjectStatus;
  processedCount: number;
  result?: ProjectResult;
}
```

## 9.2 ProjectResult

```ts
interface ProjectResult {
  selectedCount: number;
  rejectedCount: number;
  pendingCount: number;
  averageScore: number;
  retentionRate: number;
}
```

## 9.3 Photo

```ts
type PhotoStatus = "unreviewed" | "selected" | "rejected" | "pending";

interface Photo {
  id: string;
  projectId: string;
  filename: string;
  fileType: "RAW" | "JPG" | "PNG";
  path: string;
  thumbnailPath: string;
  capturedAt?: string;
  camera?: string;
  lens?: string;
  width?: number;
  height?: number;
  fileSize?: number;
  photographerScore?: number;
  aiScore?: number;
  status: PhotoStatus;
  isFlagged?: boolean;
  rating?: number;
}
```

## 9.4 AIProviderConfig

```ts
interface AIProviderConfig {
  id: string;
  provider: "openai" | "anthropic" | "google" | "doubao" | "qwen" | "custom";
  name: string;
  enabled: boolean;
  baseUrl: string;
  model: string;
  apiKeyEncrypted: string;
  timeoutSeconds: number;
  isDefault: boolean;
  priority: number;
}
```

## 9.5 FilterSettings

```ts
interface FilterSettings {
  projectId: string;
  scoreMin: number;
  scoreMax: number;
  fileTypes: Array<"RAW" | "JPG" | "PNG">;
  useAI: boolean;
  aiProviderId?: string;
  aiModel?: string;
}
```

---

# 10. 前端实现建议

## 10.1 技术栈

| 模块 | 建议 |
|---|---|
| 桌面端框架 | Electron / Tauri |
| 前端框架 | React |
| 样式 | Tailwind CSS / CSS Variables |
| 状态管理 | Zustand |
| 表格 | TanStack Table |
| 表单 | React Hook Form |
| 图片预览 | 自研 Canvas / PhotoSwipe / OpenSeadragon |
| 本地数据库 | SQLite |
| 本地文件访问 | Electron IPC / Tauri FS |
| 密钥存储 | macOS Keychain / Windows Credential Manager / 系统安全存储 |

## 10.2 主题实现

使用 CSS Variables 管理主题。

```css
:root[data-theme="light"] {
  --bg-app: #F7F4EF;
  --bg-page: #FAF8F5;
  --bg-sidebar: #EFEAE3;
  --bg-card: #FFFFFF;
  --border-default: #E5DED4;
  --text-primary: #1F1D1A;
  --text-secondary: #6F6860;
  --accent-primary: #4A3523;
}

:root[data-theme="dark"] {
  --bg-app: #0D0F10;
  --bg-page: #111315;
  --bg-sidebar: #151719;
  --bg-card: #181B1E;
  --border-default: #2A2D30;
  --text-primary: #F2F0EA;
  --text-secondary: #B6B0A8;
  --accent-primary: #D3A96B;
}
```

## 10.3 页面布局尺寸

| 区域 | 尺寸建议 |
|---|---|
| App 最小宽度 | 1280px |
| App 推荐宽度 | 1440px - 1600px |
| Sidebar 宽度 | 248px |
| 主内容左右边距 | 32px - 40px |
| 项目总览卡片列数 | 3 列 |
| 照片筛选左设置栏 | 260px |
| 照片筛选右信息栏 | 300px |
| 底部缩略图高度 | 128px |

---

# 11. 页面状态

## 11.1 空状态

### 项目总览空状态

文案：

```text
还没有项目
新建一个项目，或直接导入照片开始筛选。
```

按钮：

- 新建项目
- 导入照片

### 照片筛选空状态

文案：

```text
请选择一个项目
双击项目或从上方下拉框选择项目后开始筛选。
```

### 偏好设置空状态

默认展示服务商模板：

- GPT
- Claude
- Gemini
- Doubao
- Qwen

---

## 11.2 加载状态

| 场景 | 展示 |
|---|---|
| 导入照片 | 进度条 + 当前导入数量 |
| 生成缩略图 | 队列进度 |
| AI 筛选中 | 项目进度条 + 当前照片文件名 |
| 测试连接 | Button loading |
| 保存设置 | Button loading |

---

## 11.3 错误状态

| 场景 | 提示 |
|---|---|
| API Key 为空 | 请先填写 API Key |
| API 地址无效 | API 地址格式不正确 |
| 模型不可用 | 当前模型不可用，请检查模型名称 |
| 文件读取失败 | 部分照片读取失败，可查看失败列表 |
| 筛选中断 | 筛选任务已中断，可继续处理 |

---

# 12. 文案规范

## 12.1 总体风格

- 简洁；
- 不夸张；
- 不使用“颠覆”“智能革命”等营销词；
- AI 能力描述要克制；
- 优先描述用户收益，而不是技术本身。

## 12.2 推荐文案

| 场景 | 文案 |
|---|---|
| AI 设置说明 | AI 助手为照片筛选、评分和分组提供分析建议 |
| API Key 说明 | 密钥仅保存在本地，不会上传 |
| 开始筛选 | 开始筛选 |
| 导出结果 | 导出结果 |
| 筛选完成 | 筛选完成，可继续人工复核 |
| 无项目 | 新建项目或导入照片开始筛选 |

---

# 13. 开发落地优先级

## P0：必须完成

- 左侧导航
- 项目总览
- 新建项目
- 导入照片
- 项目状态展示
- 照片筛选页基础布局
- 文件类型筛选
- 评分区间设置
- 保留 / 淘汰 / 待定
- 偏好设置中的 AI 服务商配置
- 浅色 / 深色主题切换

## P1：建议完成

- AI 评分
- AI 模型选择
- API Key 本地安全存储
- 测试连接
- 项目筛选结果统计
- 缩略图队列
- 快捷键操作
- 导出结果

## P2：后续优化

- 多项目批量筛选
- 自定义筛选模板
- 人脸相似度聚类
- 闭眼/模糊/重复照片检测
- 照片组内最佳图推荐
- Lightroom / Capture One 工作流导出
- 多语言支持

---

# 14. 总结

这套 UI 的核心不是把 AI 做得很显眼，而是把 AI 融入摄影师的选片流程里。

浅色模式适合日常管理、项目整理和轻量操作；深色模式更适合长时间选片和照片预览。两种模式应该共用同一套组件、布局和交互，只通过主题变量切换视觉表现。
