<p align="center">
  <img src="src-tauri/icons/128x128@2x.png" alt="TimeWeave 应用图标" width="96" height="96">
</p>
<h1 align="center">TimeWeave</h1>
<p align="center">本地优先的 macOS 日程应用。把任务拖进时间轴，按自己的节奏安排一天。</p>
<p align="center">
  <img src="https://img.shields.io/badge/macOS-Apple%20Silicon%20%26%20Intel-333652?style=flat-square&amp;logo=apple" alt="支持 Apple Silicon 和 Intel Mac">
  <img src="https://img.shields.io/badge/%E6%95%B0%E6%8D%AE-%E6%9C%AC%E5%9C%B0%E4%BC%98%E5%85%88-426658?style=flat-square&amp;logo=sqlite" alt="本地优先，使用 SQLite 保存数据">
</p>
<p align="center">
  <a href="#安装">安装</a> · <a href="#界面预览">界面预览</a> · <a href="#本地开发">本地开发</a>
</p>

![TimeWeave 工作台，左侧是收件箱，中间是日时间轴，右侧是任务详情与 Markdown 清单](.github/readme/timeline-and-task.png)

## 主要功能

- 📥 **收集任务**。随手记进收件箱，再补充项目、标签、优先级和 Markdown 备注。
- 🗓️ **在时间轴上排程**。拖动时间块、调整时长，也可以插入临时安排并切分原计划。重复任务支持每日、每周、每月和每年。
- 🎨 **回顾与分享**。找回往期未完成的安排，查看当天的完成情况与计划时长，按完整、模糊或隐私模式导出 PNG 分享卡。
- ✨ **可选日程助手**。查询日程或生成改期提案，确认后才会写入日程。使用远程模型时，由用户配置服务和凭据。

## 界面预览

### 跨日安排

在日、3 日、周、月概览、列表和四象限视图之间切换。在 3 日视图中，还可以把安排直接拖到另一日。

![3 日视图并排显示产品研究、发布准备和会议的时间块](.github/readme/three-day-calendar.png)

### 每日回顾与分享

左侧查看完成率和计划时长，右侧预览分享卡。可以挑选分享条目、切换隐私模式，再导出 PNG。

![每日回顾展示完成情况和计划时长，右侧预览暖纸手账分享卡](.github/readme/review-and-share.png)

### 本地 Agent 对话

在时间轴旁打开日程 Agent，问一句「看看今天有什么安排」，就能在对话里查看当天任务和时间。Agent 提出的改期需要你确认后才会生效。

![TimeWeave 的本地 Agent 对话面板与时间轴并排，展示当天三项日程及各自的时间](.github/readme/agent-conversation.png)

## 安装

支持 Apple Silicon 和 Intel Mac。安装包发布后可从 [GitHub Releases](https://github.com/hjweix/TimeWeave/releases) 下载。打开 DMG，将 TimeWeave 拖入「应用程序」。

当前构建流程使用临时签名，未经过 Apple 公证。macOS 首次打开时可能要求在「系统设置 → 隐私与安全性」中确认。

### 软件更新

支持更新的版本默认在启动后及每 6 小时通过 GitHub Releases 检查新版。可在「设置 → 软件更新」关闭自动检查，仍可手动检查。检查只请求版本清单，不上传日程。点击「下载更新」后，应用下载并验证更新包，确认重启后才安装。取消重启后可继续工作，完全退出应用后需要重新下载。

首个带更新功能的版本需要从 DMG 安装。后续发布沿用通用 macOS 包，发布工作流使用 `src-tauri/tauri.release.conf.json` 和 GitHub Actions Secret `TAURI_SIGNING_PRIVATE_KEY` 签名。请在仓库外安全备份与应用内公钥配对的私钥。发版后检查 `latest.json` 中的 `darwin-aarch64` 与 `darwin-x86_64` 均指向带有效签名的通用更新包。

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
