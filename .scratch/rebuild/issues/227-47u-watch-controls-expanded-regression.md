# 227：47u:118 在集成分支上红（watch-controls 的 data-expanded），47u 关票时是绿的

**Status:** done

**类别**：bug（回归，引入提交未知） · **区域**：观看局（重看 / 自动游玩）控制条
**来源**：221（c-cvhelp，2026-11-18）回归中发现，见 `close-2026-11-14/c-cvhelp.md` 与 `c-cvhelp/base47u-1.txt`。

## 现象

`tests/47u-replay-overlay-layout.spec.ts:118` 在集成分支 `d45ddb3d` 上远端红（×2 复跑也红），断言的是 `watch-controls` 的 `data-expanded`。47u 关票时（并入 `7aedff42`，见 `.scratch/rebuild/issues/47u-replay-overlay-layout.md:64`）是绿的。

## Agent Brief

**Category:** bug
**Summary:** 在 `7aedff42..d45ddb3d` 之间二分（远端跑 47u:118，每点 ×2）找引入提交，读该提交的改动与报告找原因。按原因修：产品回归修产品并让 47u:118 作为先红；若是引入提交按官方改了行为而 47u 的期望过时，照官方核对（写明 file:line）后改测试。
**Acceptance criteria:**
- [ ] 报告给出引入提交与原因。
- [ ] 47u 整份远端 ×3 全绿；引入提交所属票的 spec 远端全绿；`npm run check` 退出 0。

## Comments

- 2026-11-18 leader 关票：并入集成分支 `5556b089`。c-watch47u 做完，并入 5556b089（check 9814/9814）。引入提交 3b2521fb（204 的 dormantSize 冻结宽高撑住 screen-fit 网格，缩窗后 HUD 仍旧宽）；产品回归，修在 SongSelect.svelte（窗口尺寸变化时放开冻结、布局后重冻），超出派活时写的范围但符合票面 brief「产品回归修产品」，leader 认可。47u ×3 与 8 个相关 spec 远端全绿。报告 close-2026-11-14/c-watch47u.md。
