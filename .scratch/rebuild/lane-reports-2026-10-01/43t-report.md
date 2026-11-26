# 43t 报告：星级显示与官方逐位一致（去掉 1e-9 容差、单一出处）

**状态**：✅ 2026-10-15 关闭（D167 核销）。实现 haiku max，起点 `ca5652f`。
**证据**：[`43t-evidence/runs/`](43t-evidence/runs/)：实现方的日志、退出码、变异 diff 与探针；leader 复跑在 `runs/leader/`。

## 改了什么

| 文件 | 改动 |
| --- | --- |
| `src/screens/songSelectStarRating.ts` | `formatStarRating` 改为 `floorToDecimalDigits(stars, 2).toFixed(2)`，从 `src/scoring/formatUtils.ts` 导入；`1e-9` 删除。负数仍显示 `-` |
| `src/scoring/formatUtils.ts` | 头注释：星级那份不再自带容差，两处取整共用这一个函数 |
| `src/screens/songSelectStarRating.test.mts` | 新增一条，钉住官方的浮点尾巴：`4.35 → 4.34`、`0.57 → 0.56`、`6.9999 → 6.99`、`7 → 7.00`；改一条既有期望（见下） |
| `tests/song-select-difficulty-worker.spec.ts` | 两条星级期望改成独立写法 `(Math.floor(x * 100) / 100).toFixed(2)`，不 import 产品函数 |
| `tests/43i-songselect-mod-star-rating.spec.ts` | `officialStarText` 去掉 `+ 1e-9`（票面写的 `starText`，实际函数名是这个） |
| `tests/gameplay-osu-tracer.spec.ts` | 准确率期望改成官方 `FormatAccuracy` 的独立写法 `(Math.floor(x * 10000) / 100).toFixed(2)` |

## 验收

| 条件 | 结果 |
| --- | --- |
| 1. 五份测试全绿 | 实现方：三份 spec 15/15，`43d` 19/19，单测 14/14。leader 在终稿上新构建复跑四份 spec 34/34（`runs/leader/`），单测 14/14 |
| 2. 拔线（只在副本里） | 单测变异 m1（容差加回）：2 条红。`1.13` 得 `1.13`、期望 `1.12`；`4.35` 得 `4.35`、期望 `4.34`。`0.57` 没有单独报出，因为同一条用例在第一个失败断言处就停了；探针显示 m1 下它输出 `0.57`，同样会红。端到端变异 m2（改回 `toFixed(2)`）：`song-select-difficulty-worker` 红在 Dense 那条，期望 `2.85★`、实得 `2.86★` |
| 3. `npm run check` | 退出 0（实现方 2435/2435；leader 重跑：svelte-check 1099 文件 0 错 0 警，单测 2435/2435） |
| 4. D167 核销 | 本次提交 |

m2 下 Sparse 那条照样绿：它的 golden 值四舍五入与向下取整结果相同。能分辨取整方式的是 Dense 那条，满足验收第 2 条。

## 改动的既有期望（原值 → 新值 + 理由）

- `songSelectStarRating.test.mts`，`formatStarRating(1.13)`：`'1.13'` → `'1.12'`。`1.13 * 100` 在双精度里是 `112.99999999999999`，官方 `Math.Floor` 得 112，所以官方显示 `1.12`；旧值只靠 `1e-9` 容差成立。
- `song-select-difficulty-worker.spec.ts`，Dense：`2.86★` → `2.85★`。golden 落在 2.855 到 2.86 之间：四舍五入得 2.86，官方向下取整得 2.85。
- `gameplay-osu-tracer.spec.ts` 的准确率：表达式改了，值没变（满分局两种写法都是 `100.00%`）。
- 同一单测里原注释说 `6.98 * 100 = 697.9999…`，这是错的：双精度里恰好是 `698`。这条不靠容差，已改注释。

以上四个乘积由 leader 用 node 重算核过：`6.98 → 698`、`1.13 → 112.99999999999999`、`4.35 → 434.99999999999994`、`0.57 → 56.99999999999999`。

## 没做到的

- m2 失败现场的 Playwright `error-context.md` 没有留下：实现方删 `.tmp/43t-m2-results` 前没拷走。证据只有 stdout 日志 `e2e-m2-mutation.log.txt`，里面有断言原文。
- `unit-main.log.txt` 是拆成两条用例之后的终版（14 条）；拆分前那次 13 条的输出被覆盖了。
