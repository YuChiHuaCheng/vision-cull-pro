# LumiCull 择光

**面向婚礼、活动与跟拍摄影师的 100% 离线 AI 批量选片桌面端。**

在本机完成对焦、眼态、曝光与主体四维质量评估及连拍智能堆叠，帮你把高风险连拍留给人工把关、把大合影检查范围说清楚，并在交片前核对每一批实际复制的原片与 XMP 侧车。照片全程不上传云端。

<p>
  <a href="#下载与安装"><strong>下载 Mac / Windows 安装包</strong></a>
  ·
  <a href="#核心能力一览">核心能力</a>
  ·
  <a href="#实际能做到什么程度">实测数据</a>
  ·
  <a href="#sponsor"><img alt="请作者喝杯咖啡" src="https://img.shields.io/badge/%E8%AF%B7%E4%BD%9C%E8%80%85%E5%96%9D%E6%9D%AF%E5%92%96%E5%95%A1-Sponsor-FFDD00?style=flat&logo=buymeacoffee&logoColor=FFDD00&labelColor=222222" align="absmiddle" /></a>
</p>

![精密光学暗房单张选片：中性灰画布、四维质量评分条、64 档光学直方图、合影检查范围与待看连拍卡](assets/screenshots/03-review.png)

---

## 它解决什么问题？

拍完一场婚礼或大型活动，摄影师通常要面对上千张连拍和多人合影：

- **最怕批量选片把关键画面悄悄误删**：整组合影每张都有人眨眼或偏软时，简单「留最佳」可能把整组从待定队列里消掉。
- **最怕大合影漏看后排**：普通工具只给一个黑盒总分，不告诉你究竟检查了多少张脸、还有几张脸没细查，也分不清“正面清晰睁眼”和“背影发丝锐利”。
- **最怕快报分批交片对不上账**：想先交 12 张五星预告或 5 张勾选照，却整场全导出，或者源文件缺失/目标重名导致实际交片数与清单不一致。

**LumiCull 择光 v1.5**（原 VisionCull Pro）围绕「**少翻一遍淘汰区，交出去的每批原片都能核对**」打造完整闭环：AI 只做证据收集器与辅助建议，最终审美与交付决定权始终握在摄影师手里。

---

## 核心能力一览

### 1. 四维质量评分与可解释质检明细

- 告别“一过清晰度阈值就满屏 98 分”的单指标打分，综合 **对焦（38%）· 眼态（30%）· 曝光（18%）· 主体表现（14%）** 加权评估（无人脸空镜自动切换为对焦 52% · 曝光 30% · 影调细节 18%）。
- 内置短板门控与软上限：严重失焦、主体闭眼、背影未检出正脸五官等情况无法靠曝光拉高虚分，右侧面板直接呈现四维得分条，点开可查看每一项权重、扣分原因与上限说明。

### 2. 高风险连拍先复核，保护第 3 张以后候选

- 在顶栏 `⋯` 菜单执行 **「全项目留最佳」** 前先弹出影响范围预览，清晰拆分为 **可自动处理 / 需要你看 / 人工已定案** 三类；全组无可靠保留候选、合影未查完、推荐帧被人工否决或存在读取失败的组默认跳过自动改判，自动归入顶栏 **「待看 N 组」** 队列。
- 进入统一双图对比视图后，底部保留整组缩略条保护第 3 张及以后候选不被静默淘汰，支持 **留左（`⇧←`）/ 留右（`⇧→`）/ 都留 / 稍后看 / 整组不用**、同步放大（`Z`）、人工锁定二次确认与整组一次撤销。

| [全项目留最佳影响预览](assets/screenshots/09-burst-preview.png) | [高风险连拍统一双图对比队列](assets/screenshots/10-burst-review-queue.png) |
| --- | --- |
| ![执行批量留最佳前先看可自动处理与待看组数](assets/screenshots/09-burst-preview.png) | ![统一双图对比队列逐对决策并保护整组候选](assets/screenshots/10-burst-review-queue.png) |

### 3. 合影检查范围透明可见 + 按需补查剩余人脸

- 右侧 **「眼部检视」** 明确展示 **检测到 / 已细查 / 待查** 人脸数，并与 **眼态存疑** 分开统计，不把检测框数量虚报为全员通过。
- 按 `O` 键在主画布叠加 AF 人脸框：已细查异常用实线标注，超出首轮预算的待查人脸用琥珀虚线编号框定位；按 `F` 键在「需关注 / 全部」列表中逐脸放大。
- 需要深入确认大合影后排时，可直接点击 **「继续细查剩余 N 张脸」** 按需全量细查，随时可点「停止补查」取消，已完成结果保留且绝不覆盖人工判定。

### 4. 分批导出、干跑核对与逐文件对账

- 复制原片与写入 XMP 共用 **「全项目 / 当前筛选 / 仅选中」** 三档范围，按当前上下文自动匹配默认范围，空选择禁止回退全项目。
- 点击 **「核对」** 先弹出干跑清单（绝不提前建目录或写文件），清晰列出主片、同名配对 RAW/JPG、目标已存在跳过、配对冲突与本批风险提醒（支持一键跳转回看照片）。
- 执行后在同框展示逐文件真实状态（**成功 / 已存在跳过 / 失败及原因**），支持 **仅重试失败文件**，并可独立保存执行明细 CSV；XMP 合并默认跳过已有文件，开启合并时完整保留 Lightroom / Camera Raw 既有修图参数，不可安全合并时自动跳过不覆盖。

| [三档导出范围浮层](assets/screenshots/05-export.png) | [导出前文件核对与风险提示](assets/screenshots/05b-export-review.png) |
| --- | --- |
| ![按全项目、当前筛选或仅选中切换复制与 XMP 导出](assets/screenshots/05-export.png) | ![干跑核对主片、配对、跳过与本批风险项](assets/screenshots/05b-export-review.png) |

### 5. 精密光学暗房、夹层子目录与多核离线引擎

- **所见即所判的极简工作台**：统一为「网格 / 单张 / 对比」三种视图，单行 44px 顶栏 + 单条胶片带 + 侧栏一键收起（`⌘\`），兼顾大屏与 `1080 × 700` 笔记本窄窗及深浅色切换。
- **多级子目录与夹层浏览**：递归扫描嵌套目录，项目库与侧栏支持按文件夹树逐层浏览，双击子目录直接带入选片台，导出自动保留子目录结构与同名 RAW/JPG 配对。
- **摄影师光学语言 & 多核并行**：64 档实时 RGB/亮度直方图、完整相机曝光三要素 EXIF、自定义快捷键方案；Apple Silicon / 多核处理器自动启用并行分析池，照片列出即可边看边选，淘汰仅做标记绝不删除原片。

| [网格灯箱批量选片](assets/screenshots/02-grid.png) | [项目库夹层子目录浏览](assets/screenshots/11-library-folders.png) |
| --- | --- |
| ![网格模式查看连拍堆叠并多选批量判片](assets/screenshots/02-grid.png) | ![在项目库原地展开查看嵌套子目录与照片预览](assets/screenshots/11-library-folders.png) |

| [1080×700 浅色校样纸与窄窗适配](assets/screenshots/07-compact.png) |
| --- |
| ![1080x700 浅色工作区与完整筛选排序面板](assets/screenshots/07-compact.png) |

---

## 常用快捷键

| 操作 | 默认按键 |
| --- | --- |
| 保留 / 待定 / 淘汰 | `P` / `U` / `X` |
| 星级 / 清除星级 / 切换旗标 | `1` 到 `5` / `0` / `B` |
| 网格 / 单张 / 对比视图 | `G` / `E` / `C` |
| 灯箱大图 / 1:1 放大 / 轮切人脸 / AF 框叠加 | `空格` / `Z` / `F` / `O` |
| 连选 / 逐张多选 | `Shift` + 单击 / `⌘` 或 `Ctrl` + 单击 |
| 对比切换活动侧 / 换右侧候选 / 留左或留右 | `←` `→` / `↑` `↓` / `⇧←` `⇧→` |
| 收起或展开侧栏 / 撤销 / 快捷键速查 | `⌘\` / `⌘Z` 或 `Ctrl+Z` / `?` |

---

## 实际能做到什么程度

**质检策略与待定率**：在 217 张 JPG/PNG 基准样片上，平衡模式待定率为 **19.8%**（43 张），其中对焦/眼神问题归入「优先检查」，纯曝光提醒归入「仅偏暗 / 仅偏亮」或带曝光提示保留；大图原尺寸偏软时自动启用半尺寸复核，减少误淘汰。

| 版本与质检模式 | 建议保留 | 建议待定 | 待定率 | 建议淘汰 |
| --- | ---: | ---: | ---: | ---: |
| v1.4.0 平衡模式 | 34 | 108 | 49.8% | 75 |
| v1.4.2 平衡模式 | 109 | 43 | 19.8% | 65 |
| **v1.4.3+ 平衡模式** | **120** | **43** | **19.8%** | **54** |
| v1.4.3+ 宽松保留 | 121 | 42 | 19.4% | 54 |
| v1.4.3+ 严格保留 | 118 | 44 | 20.3% | 55 |

- **交互响应**：在 Apple Silicon Mac 上加载 10,000 条模拟记录，按 `P` 保留前进中位响应 **3.5 ms**，方向键切图 **3.0 ms**。
- **格式支持**：直接支持 JPG、JPEG、PNG，以及 CR2、CR3、NEF、NRW、ARW、RAF、DNG（使用相机内嵌预览进行质检与放大，低清预览会在眼部检视中提示查看原片）。

---

## 下载与安装

[v1.5.0][release] 已内置离线分析器、ONNX 模型与 ExifTool，安装后无需另装 Python 或 Node.js，完全离线运行。

| 平台 | 安装包 | 安装方法 |
| --- | --- | --- |
| macOS · Apple Silicon | [LumiCull-1.5.0-macOS-arm64.dmg][mac] | 打开磁盘映像，将 **LumiCull** 拖入「应用程序」。暂不支持 Intel Mac。 |
| Windows · x64 | [LumiCull-1.5.0-Windows-x64.exe][win] | 运行安装程序，完成后启动 **LumiCull**。 |

> [!IMPORTANT]
> Mac 版使用本地临时签名，未经 Apple 开发者签名与公证；Windows 版无发布者签名，系统可能提示风险或拦截。请从 [GitHub Releases][release] 下载，首次使用建议先用照片副本体验流程。

---

<details>
<summary>开发者：从源码运行与本地打包</summary>

使用 Node.js 22 与 Python 3.11（以 macOS 为例）：

```bash
npm ci
python3.11 -m venv .venv
source .venv/bin/activate
python -m pip install -r python/requirements.txt pyinstaller==6.16.0
export EXIFTOOL_PATH="$PWD/node_modules/exiftool-vendored.pl/bin/exiftool"
npm run dev:app
```

回归测试与打包校验：

```bash
.venv/bin/python -m unittest discover -s python
npm test
npm run test:desktop
.venv/bin/python scripts/build-engine.py
npm run pack:mac
node scripts/verify-package.cjs
```

</details>

---

<a id="sponsor"></a>

## 请作者喝杯咖啡 ☕

LumiCull 择光完全免费、纯本地开源。如果它帮你省下了通宵选片的时间，欢迎点个 **Star** 支持，也可以扫码请作者喝杯咖啡～

<p align="center">
  <img src="assets/sponsor-wechat.jpg" alt="微信赞赏码" height="220" />
  &nbsp;&nbsp;&nbsp;&nbsp;
  <img src="assets/sponsor-alipay.jpg" alt="支付宝收款码" height="220" />
</p>
<p align="center">
  <sub>微信赞赏（左） · 支付宝（右）</sub>
</p>

[mac]: https://github.com/YuChiHuaCheng/vision-cull-pro/releases/download/v1.5.0/LumiCull-1.5.0-macOS-arm64.dmg
[win]: https://github.com/YuChiHuaCheng/vision-cull-pro/releases/download/v1.5.0/LumiCull-1.5.0-Windows-x64.exe
[release]: https://github.com/YuChiHuaCheng/vision-cull-pro/releases/tag/v1.5.0
