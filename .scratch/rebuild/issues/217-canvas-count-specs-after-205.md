# 217：按页上全部 canvas 计数的用例把 205 的准确率圈 canvas 算进去

**Status:** done

**类别**：bug（测试判据，205 引入的回归） · **区域**：测试
**来源**：213（c-teardown，2026-11-18）的范围外发现，见 `close-2026-11-14/c-teardown.md`。

## 现象

205 起结算页自带一张准确率圈 `<canvas class="ring">`。按 `page.locator('canvas')` 数游玩画布的用例会把它算进去：141 与 `gameplay-osu-pooling` 已由 213 改为排除它；同类写法还在 `tests/20b-mania-pooling.spec.ts:91/103`、`tests/gameplay-osu-slider-spinner-pooling.spec.ts:122/127`、`tests/shell-toolbar-jukebox.spec.ts:399/403`（`tests/213-gameplay-teardown.spec.ts:184` 也用同一写法）。205 并入时这些 spec 不在它的回归清单里。

## Agent Brief

**Category:** bug
**Summary:** 照 213 在 141 / osu-pooling 里的改法（见 c-teardown 的 diff），把这几处计数改成只数游玩画布（用游玩画布自己的选择器或 testid，不按「排除 ring」的黑名单，以后再多一张 canvas 也不误数）；判据含义不变。顺带把 141 / osu-pooling / 213 的写法统一到同一个辅助函数。只改测试。
**Acceptance criteria:**
- [ ] 改前在集成分支上远端跑这几份，记录哪几条红；改后远端 ×5 全绿。
- [ ] 人为让游玩画布不卸载（或多挂一张），改后的计数用例红。`npm run check` 退出 0。

## Comments

- 2026-11-18 leader 关票：并入集成分支 `4d613e6e`。c-canvas 做完，并入 4d613e6e（树与实现方 check 9813/9813 相同）。gameplayCanvas 辅助函数：游玩中按舞台范围计数、之后按身份判；6 个 spec 与 19e 改用；jukebox 保留全页计数。改前 2 份红、注入缺陷证明身份判必要。canvas 判据远端 25/25 绿；141 纹理源偶发红属 220。辅助函数全页回退 → 221；jukebox:796 顺序依赖 → 222。报告 close-2026-11-14/c-canvas.md（leader 依返回整理）。
