# 43t：星级显示与官方逐位一致（去掉 1e-9 容差、单一出处），修正过时的取整期望值（追加票）

**Status:** done

**阻塞**：无。文件：
- `src/screens/songSelectStarRating.ts` 及其单测；
- `src/scoring/formatUtils.ts`（只改头注释）；
- 三份 spec 里的期望值：`tests/song-select-difficulty-worker.spec.ts`、`tests/43i-songselect-mod-star-rating.spec.ts`、`tests/gameplay-osu-tracer.spec.ts`。

不碰 `src/screens/SongSelect.svelte`（它照旧从 `songSelectStarRating.ts` 引 `formatStarRating`），所以不在选歌页串行链里。

**性质**：数值 parity（显示层）+ 回归修复。**起因**：DEBTS **D167**（2026-10-15 leader 复跑 43p 的同区域回归时查出）。

## 现象（leader 实测）

1. **`tests/song-select-difficulty-worker.spec.ts:196` 自 43i（`d7c8d70`）起确定性红**。
   - 页面显示 `2.85★`，期望 `2.86★`。期望值用 `toFixed(2)`（四舍五入），产品照官方向下取整。
   - 43i 的回归面里没有这份 spec，所以当时没发现。
   - leader 在副本里复现：不含 43p 的基线（HEAD `8f1e3ab`）同样红；只把 `formatStarRating` 换回 `toFixed(2)` 的副本转绿。
2. **`formatStarRating` 比官方多了 `1e-9` 容差**（`songSelectStarRating.ts:321-325`）。
   - 官方 `osu.Game/Utils/FormatUtils.cs:46-53` 是 `starRating.FloorToDecimalDigits(2).ToLocalisableString("0.00")`；
   - `FloorToDecimalDigits` 是 `Math.Floor(value * 10^d) / 10^d`（`:16-20`），没有容差。
   - 同一个 double，官方与本站会显示不同：`4.35` 官方 `4.34`、本站 `4.35`；`0.57` 官方 `0.56`、本站 `0.57`。
   - 在 0–100 步长 0.001 的扫描里有 573 处分歧。本站星级的 double 与官方逐位相同（22c 的官方实跑 oracle），所以去掉容差后显示就与官方逐位相同。
3. **同一个官方函数有两份实现**：43p 的 `src/scoring/formatUtils.ts` 已有不带容差的 `floorToDecimalDigits`，它的头注释写明星级那份「带 1e-9 容差，不在本票范围内合并」。
4. `tests/gameplay-osu-tracer.spec.ts:217` 的准确率期望值还在用 `(x·100).toFixed(2)`。它只断言满分局，两种写法都是 `100.00%`，现在不红，但期望式与官方不一致。

## 要建什么

1. `formatStarRating` 改走 `src/scoring/formatUtils.ts` 的 `floorToDecimalDigits(stars, 2)`，去掉 `1e-9`，同时更新 `formatUtils.ts` 头注释里那句。`formatStarRating` 的签名与导出位置不变。负数显示 `-` 是 43i 的既有行为，本票不动。
2. 单测钉住官方的浮点尾巴：`4.35 → "4.34"`、`0.57 → "0.56"`、`6.9999 → "6.99"`、`7 → "7.00"`。原有单测里靠容差才成立的用例，改「原值 → 新值 + 理由」。
3. 三份 spec 的期望值改成官方取整的**独立写法**，不 import 产品的格式函数，否则测不出格式函数本身写错：
   - 星级：`(Math.floor(x * 100) / 100).toFixed(2)`；
   - 准确率：`(Math.floor(x * 10000) / 100).toFixed(2)`。
   - 43i spec 的 `starText`（约 `:101`）去掉 `1e-9`。

## 验收条件

1. `tests/song-select-difficulty-worker.spec.ts` 转绿。`tests/43i-songselect-mod-star-rating.spec.ts`、`tests/43d-songselect-details.spec.ts`、`tests/gameplay-osu-tracer.spec.ts`、`src/screens/songSelectStarRating.test.mts` 全绿。
2. 拔线，只在 `mut-copy` 副本里做：
   - 把容差加回，新单测必须红；
   - 把 `formatStarRating` 改回 `toFixed(2)`，`song-select-difficulty-worker` 那条必须红。这证明这份 spec 现在能分辨向下取整与四舍五入。
3. `npm run check` 退出 0。
4. 关票核销 D167。

## 端口块

**42040–42049**（`node tools/local/e2e.mjs 43t 42040 --gpu tests/<spec>`）。

## 关票（2026-10-15）

[报告](../lane-reports-2026-10-01/43t-report.md)、[证据](../lane-reports-2026-10-01/43t-evidence/)。D167 核销。

- 第 1 条：`song-select-difficulty-worker` 转绿；五份测试全绿。leader 在终稿上新构建复跑四份 spec 34/34、单测 14/14。
- 第 2 条：单测变异（容差加回）红 2 条；端到端变异（改回 `toFixed(2)`）红在 Dense 那条（期望 `2.85★`、实得 `2.86★`）。
- 第 3 条：`npm run check` 退出 0（leader 重跑）。
