# 168：补「滑条头键松开、另一个键接管」的判定单测

**Status:** done

**类别**：enhancement（测试覆盖） · **区域**：osu! 判定
**来源**：166（c-auto2，2026-11-17）实现方报告，见 `close-2026-11-14/c-auto2.md`。

## Agent Brief

**Category:** enhancement
**Summary:** `OsuRuleset.ts` 的滑条头限定键判定（`isValidTrackingKeyAt`）在 166 之后已经被 autoplay 走通，但没有直接单测覆盖「按住头键、按下另一个键、松开头键，跟随不断」以及反例「先松头键再按另一个键，跟随断」。照官方 `SliderInputManager.cs` 的规则补单测。
**Acceptance criteria:**
- [ ] 正反两组单测，期望值对照 `SliderInputManager.cs` 的逐条规则（注释写出 file:line）。
- [ ] 把 `isValidTrackingKeyAt` 改成恒 true，反例那条红。
- [ ] 只加测试；`npm run check` 退出 0。

## Comments

- 2026-11-17 leader 关票：并入集成分支 `a9f1dbda`。c-auto3：OsuRuleset.test.mts 补「滑条头键接管 / 断开」正反用例（SliderInputManager.cs）；把 isValidTrackingKeyAt 改成恒 true 时 5 条红。只加测试。
