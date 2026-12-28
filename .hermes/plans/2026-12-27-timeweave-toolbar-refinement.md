# TimeWeave 顶栏轻量化 (2026-12-27)

- 右上保留可行动的撤销、今日回顾和更多；正常不可撤销时保留禁用位。更多仅搜索、筛选、设置，不含命令面板；⌘⇧P 保留。
- 启用适用视图筛选才有单独管理入口，提供清除、完成；月视图禁用筛选、四象限不显示筛选，其他视图仍保留原筛选及排序。保持当前时间、日/周/列表等六视图、新建和快捷键。
- 此次源文件：`src/App.tsx`、`src/components/AppTopBar.tsx`。原始文件备份 `/tmp/timeweave-toolbar-before-qZMfVz`；17 原始 E2E 文件备份 `/tmp/timeweave-toolbar-e2e-vxz_2fmn`（临时目录可被清理）；新增 `e2e/toolbar-refinement.spec.ts`。
- Vitest 131/131；Chromium 123/123；WebKit 122/123 后修复原生 Chrome 模拟的测试初始化竞态，复跑 2/2（其中唯一未通过项目通过）。前端构建、arm64 release app build、安装后签名及原生 UI 检查成功。没有运行全部历史 visual-regression 基线。真实工作区示例图位于 `docs/superpowers/previews/2026-12-27-toolbar-refinement/`。
- 本机旧应用和一致的数据、偏好、WebKit 已备份于 `~/Library/Application Support/TimeWeave Local Rollbacks/2026-12-27-0225-before-toolbar-refinement`。新装原生 Apple Silicon 0.3.0 验证通过，未改数据格式、未公证、未发布、未提交；原 Intel DMG 保留且不是本次顶栏版本。
