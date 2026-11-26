# 迁移用交接快照（2026-09-28）

所有者要迁移开发环境。本目录把**不在 git 里、但恢复工作必需**的文字材料拷进仓库。

| 子目录 | 是什么 | 原位置 |
| --- | --- | --- |
| `tmp-snapshot/` | `.tmp/` 下全部 `*.md`（各票修复方工作文件 `*-fix-rN.md`、核实报告 `*-verify-rN.md`、诊断报告 `diag-*/report.md` 等）+ `<leader-scratch>/` 全部 <2MB 的文件（道文件 `lane-*.md`、共用规则 `RESTART-RULES.md`、`SHARED-RULES.md`、核实任务书、门禁脚本、提交信息草稿） | `<repo>/.tmp/`（gitignored，约 6.5G，其余是日志 / 截图 / test-results / 模型相关文件，**未拷**） |
| `claude-project-memory/` | Claude Code 的项目记忆（`MEMORY.md` 索引 + 各条目） | `C:/Users/USER/.claude/projects/<project-slug>/memory/` |

- **恢复时把 `tmp-snapshot/` 拷回 `.tmp/`**（`cp -r .scratch/handoff-2026-09-28/tmp-snapshot/. .tmp/`），道文件与报告里的路径都写的是 `.tmp/...`。
- 项目记忆：在新环境按新路径放回 Claude Code 的项目记忆目录（目录名随仓库路径变化）。
