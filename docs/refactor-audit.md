# VisionCull Pro 重构审计

## 判断

这个项目可以继续重构，但不适合继续在当前形态上零散补功能。当前代码已经能跑通 Electron、React UI 和 Python 分析器，但工程结构更接近原型：入口少、状态模型弱、主进程过大、测试和样例链路缺失。

建议先做“收口型重构”，把现有能力稳定成一个可维护的桌面产品骨架；如果后续要做项目库、持久化任务、相似照片分组和高性能批处理，可以再评估是否迁移或复用 `projects/bird-photo-culler` 的 Tauri + TypeScript + SQLite 架构。

## 已确认缺口

1. 启动链路不完整  
   `npm run dev` 只启动前端，`npm start` 只启动 Electron。完整 demo 需要两个进程，之前容易出现“服务起了但壳层没有”或“壳层起来但页面拒绝连接”。

2. 结果模型没有单独边界  
   前端原来用 `validPhotos` 存全部已处理文件，名称和语义不一致；筛选、导出、XMP 结果生成都直接在组件里临时拼。

3. 主进程过大  
   `main.js` 同时负责窗口、协议、RAW 预览、文件扫描、Python 分析器、AI API、复制导出、XMP 写入和 analytics。后续任何功能都会继续放大这个文件。

4. 分析器依赖不可重复  
   未固定的 `mediapipe` 新版本不兼容当前 `mp.solutions.face_mesh` 写法；环境一重建就可能坏。

5. RAW 能力没有闭环  
   RAW 预览依赖 `exiftool`，但开发环境没有安装或打包该二进制；缺失时只有日志，没有 UI 层的明确降级提示。

6. 导出能力不完整  
   XMP 写入逻辑存在，但界面上没有稳定入口；旧 `ActionBar` 组件也已经脱离当前页面。

7. 缺少产品级持久化  
   扫描结果、人工 override、导出历史、项目路径和配置都没有项目级持久化；刷新或重启后上下文会丢。

8. 缺少测试和 fixture 闭环  
   当前 `test-photos/` 只有 manifest；真实测试照片在 workspace 级 `test-photo-set/`，还没有接入本项目的 smoke 流程。

## 第一阶段边界

- 统一启动命令。
- 固定 Python 分析器依赖。
- 抽出前端结果模型。
- 补齐 XMP 导出入口。
- 删除明显死代码。
- 文档记录当前边界和下一步。

## 第二阶段建议

1. 拆分 Electron 主进程：`file-scanner`、`preview-service`、`analyzer-runner`、`export-service`、`xmp-service`。
2. 给 IPC 定义稳定 contract，避免 renderer 和 main 互相猜字段。
3. 建立项目级存储，至少保存最近项目、扫描结果、人工修改和导出状态。
4. 把 `test-photo-set/` 接成 smoke fixture，覆盖 JPG、RAW/JPG pair、相似连拍、模糊和过曝样例。
5. 决策架构路线：继续 Electron + Python，还是吸收 Tauri 项目的持久化和性能骨架。
