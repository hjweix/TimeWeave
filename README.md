# TimeWeave

TimeWeave 是一款本地优先的 macOS 日程应用。先把任务放进收件箱，再拖到时间轴上安排。计划变动时，可以直接移动、调整时长，或在原计划中插入一段新安排。

## 主要功能

- **收集与安排**。用收件箱快速记录任务，为任务添加项目、标签、优先级和 Markdown 备注。日、周、列表、3 日、月概览与四象限视图适合不同的计划方式。
- **调整与重复**。在时间轴拖动任务、调整时长、插入并切分原计划。支持每日、每周、每月、每年重复，完成状态逐次记录。
- **回顾与分享**。找回往期未完成的安排，查看每日完成情况和计划时长，按完整、模糊或隐私模式导出 PNG 分享卡。
- **可选日程助手**。查询日程并生成改期提案，确认后才写入日程。使用远程模型时，由用户配置服务和凭据。

## 安装

支持 Apple Silicon 和 Intel Mac。安装包发布后可从 [GitHub Releases](https://github.com/hjweix/TimeWeave/releases) 下载。打开 DMG，将 TimeWeave 拖入「应用程序」。

当前构建流程使用临时签名，未经过 Apple 公证。macOS 首次打开时可能要求在「系统设置 → 隐私与安全性」中确认。

## 数据与隐私

日程、任务和设置保存在本机 SQLite 数据库中，基本功能可离线使用。应用内支持备份和恢复。iCloud Drive 快照同步默认关闭，启用后同步本地数据快照。远程模型的 API Key 保存在 macOS 钥匙串中，快照不包含这些凭据。

## 本地开发

需要 macOS、Xcode Command Line Tools、Node.js 22、pnpm 11.9 和稳定版 Rust 工具链。

```bash
pnpm install --frozen-lockfile
pnpm tauri dev
```

`pnpm dev` 使用浏览器模拟数据预览前端。Tauri 调试构建使用独立的开发数据目录。

```bash
pnpm test                           # 前端单元测试
pnpm build                          # TypeScript 检查和前端构建
cargo test --manifest-path src-tauri/Cargo.toml
pnpm tauri build                    # 当前 Mac 架构
pnpm build:intel                    # Intel Mac，需安装 Rust 的 x86_64-apple-darwin 目标
```

| 目录 | 内容 |
| --- | --- |
| [src/](src/) | React 界面、应用状态和开发模拟 |
| [src-tauri/](src-tauri/) | Tauri 桌面应用、Rust 核心和 SQLite 数据层 |
