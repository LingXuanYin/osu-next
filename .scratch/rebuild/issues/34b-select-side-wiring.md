# 34b：选歌页漏接——星级改走 worker（追加票）

**Status:** done

**阻塞于**：12、34、29/38 修复轮（`SongSelect.svelte` 此刻归修复轮）。
**性质**：追加票，接线波（第 4.5 批）。**起因**：[2026-09-13 全仓漏接审计](../audits/2026-09-13-wiring-audit.md) U12。

## 现状（审计方证据；开工第一步对着提交后的树复核）

- **U12 星级在主线程同步计算**：`SongSelect.svelte:111-118` 的 `calculateStarRating` 直接调 `getDifficultyCalculator(mode).calculate(beatmap)`，计算器默认 `NEVER_YIELD_GATE`（`osu/calculator.ts:72-78`）。
  `src/difficulty/workerClient.ts`（12 号票："**在 worker 里算**，主线程只发请求"）无人 import，全仓唯一的 `new Worker(...worker.ts)` 就在它里面——worker、去重缓存、分块让步全部被绕过。
  ⇒ 导入 / 对账大量难度时整页冻结（无输入、无动画）。34 号票验收"大库下滚动流畅、不阻塞主线程"因此不成立。

## 要建什么

1. 选歌页星级计算改走 `workerClient.calculateDifficulty`；导入流程（`src/storage/import.ts` 一带若也同步算）同样改走。worker 不可用时的降级按 12 号票的裁定。

## 验收条件

1. 🔴 **端到端，从真实入口出发**：导入多难度 `.osz` 时，主线程在计算期间仍能响应（例如计算进行中点击 / 滚动在给定时限内生效，或断言星级请求确实经由 worker——给出可观测手段）。**接线拔掉时必须红。**
2. 单测：worker 去重——同一难度并发请求只算一次（12 号票验收已有的测试若仍适用，确认它现在覆盖的是真实调用路径）。
3. `npm run check` 退出 0。

## 红线

- 不许写"怎么错都是绿"的断言（例如只断言"星级显示出来了"——同步算也会显示）。
