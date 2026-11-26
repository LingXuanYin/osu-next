# 2026-10-23 全量门禁（28d、21d-1、21d-1b、46d 2b 并入之后）

leader 在工作树 `leader-16c-s2s3` 里跑。spec 文件分 A / B / C 三段串行（`make-parts.mjs.txt`、`part*.txt`），端口 42040，`--gpu --trace off`。A 段构建，其余段用 A 的产物（`run-part.sh.txt`）。

**受测代码**：A 段在 `<pruned>` 构建；`<pruned>..7926100` 只改 `.scratch/`，`src/`、`tests/`、`tools/`、构建配置没有变（`git diff --stat <pruned> 7926100 -- src tests tools package.json package-lock.json vite.config.ts playwright.isolated.config.ts` 为空）。

## 结果

| 段 | 时段（UTC） | 过 | 红 | skip |
| --- | --- | --- | --- | --- |
| A | 18:05–18:52 | 307 | 0 | 0 |
| B | 18:53–19:30 | 300 | 1 | 1 |
| C | 19:32–20:12 | 283 | 1 | 0 |

## 红的定性

1. **B：`tests/43f-songselect-filter-controls.spec.ts:623`**（IME 组合中的 Esc），`:660` 点开 Options 之后面板 5 s 内没出现。现场见 `B-43f-623-error-context.md`。
   - **定性：测试同步缺陷，产品行为与官方一致**（DEBTS D275）。
   - 搜索把当前选中筛掉时，全局选中经 150 ms 防抖重选（官方 `SongSelect.cs:69`）。Options 在全局选中一变就关（官方 `FooterButtonOptions.cs:56-65`）。用例在落定之前点开 Options，面板会在落定那一刻被关掉。
   - **直接证据**：探针 `diag/43f-diag.spec.ts.txt`，读数在 `diag/43f-probe.*`。8 次里有 4 次初始选中被筛掉（初始选中是随机的），点开时 `pending=true`，面板出现后，在全局提交的同一毫秒消失（相隔 38–91 ms）。另外 4 次初始选中就是被搜索的那一张，没有重选，面板留着。
   - 防抖拉长到 1500 ms 的副本（`diag/43f-debounce1500-copy.txt`）里，两条相关用例 6/6 过：面板要在 1.5 s 后才关，那时用例已经走完。所以这个副本证明不了因果，直接证据看探针。
2. **C：`tests/46d2b-control-font.spec.ts:15`**，选歌页 29 处中文都由微软雅黑画。现场见 `C-46d2b-control-font-error-context.md`。
   - **定性：产品缺陷，由 46d 2b 引入**（DEBTS D276）。
   - `src/app.css` 的字体 URL 写成 `../node_modules/…`，worktree 里没有自己的 `node_modules`。A 段构建日志有 109 条 `didn't resolve at build time`，产物里没有任何字体文件。
   - 在门禁产物上复跑 5 次，全红（`diag/46d2b-control-font-x5-gate-build.txt`）。
   - **影响面**：这次门禁里所有依赖字形的用例，实际都是在系统回落字体下跑的。

## 用途

- **28d**：验收第 4 条的端到端回归（`gameplay-hitsounds`、`gameplay-hitsound-loops`、`24bc-muted-hitsound-orphan-up`）全绿，两条红与 28d 无关。28d 据此关票。
- **46d**：这次门禁不算数，因为跑的时候没有字体。关票要等 D276 修复并入之后，再跑一次带字体的全量门禁。
- 46d 2b 审查里那次未归因的红（`gameplay-osu-tracer`「自然连续播放」），这次在 A 段两条都绿。
