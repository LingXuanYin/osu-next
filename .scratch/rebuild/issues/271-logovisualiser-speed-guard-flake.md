# 271：`logoVisualiser.test.mts:381` 的速度护栏在机器忙时抖红

**Status:** done

**类别**：bug（测试） · **区域**：src/screens/menu/logoVisualiser.test.mts
**来源**：260（c-boot，2026-11-19）范围外发现，见 `close-2026-11-14/c-boot.md`。

## 现象

267 的单测要求 FFT 比逐点 DFT 快 100 倍以上。260 并入后跑 `npm run check`，实测只快了 46 倍（0.100 ms 对 4.628 ms），这条红了；原样重跑又绿。`npm run check` 是门禁，不能带计时抖动。

## Agent Brief

**Category:** bug
**Summary:** 把这条速度护栏改成确定性的判据，例如：
- 数运算次数或蝶形次数，判 O(n log n)；
- 或断言实现走的是 FFT 路径，不是逐点 DFT。

性能的真实门槛已经由 e2e `tests/267-logo-visualiser-cost.spec.ts` 守着。单测里不留墙钟计时。
**Acceptance criteria:**
- [ ] 改回逐点 DFT 时，新判据是红的（人为缺陷验证）。
- [ ] 本机连续 `npm run check` ×5 退出 0。

## Comments

- 2026-11-19 leader 关票：并入集成分支 `b524a710`。报告 close-2026-11-14/c-vizguard.md；蝶形计数判据，人为缺陷红，check ×5 绿。
