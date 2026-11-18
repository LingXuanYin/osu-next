# 221：两个测试辅助函数回退到全页第一张 canvas

**Status:** done

**类别**：bug（测试判据隐患） · **区域**：tests/helpers
**来源**：217（c-canvas，2026-11-18）的范围外发现，见 `close-2026-11-14/c-canvas.md`。

## 现象

`tests/helpers/catch19f-page.ts:197` 与 `tests/helpers/visibility22h4.ts:301` 有 `?? document.querySelector('canvas')` 的回退（分别被 38、18 个文件引用）。游玩画布不在时会拿到别的 canvas（例如 205 的结算页准确率圈，2D 上下文），读像素的用例可能读错对象而不报错。

## Agent Brief

**Category:** bug
**Summary:** 两处改用 217 的 `tests/helpers/gameplayCanvas.ts`（`GAMEPLAY_CANVAS` 选择器）；找不到游玩画布时明确报错，不回退到别的 canvas。判据不变。只改测试。
**Acceptance criteria:**
- [ ] 人为让游玩画布缺席时，引用这两个辅助函数的用例报「找不到游玩画布」，而不是静默读别的 canvas。
- [ ] 引用它们的 spec 抽 10 份远端全绿（列出抽了哪些）；`npm run check` 退出 0。

## Comments

- 2026-11-18 leader 关票：并入集成分支 `58aa35b2`。c-cvhelp 做完，并入 58aa35b2（树与实现方 check 9813/9813 相同）。两个辅助函数不再回退到别的 canvas，缺席即报错；先红（注入缺席）远端与本机红、改后绿；受影响 7 个 spec 远端 25/25。19e readbackPoints 与 frameSync 的静默跳过按 leader 裁定不改。回归中发现 47u:118 既有回归 → 227。报告 close-2026-11-14/c-cvhelp.md。
