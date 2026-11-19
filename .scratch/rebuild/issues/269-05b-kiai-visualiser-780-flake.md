# 269：`05b-menu-kiai-visualiser.spec.ts:780` 偶发红（量条宽时 logo 还在交接途中）

**Status:** needs-triage

**类别**：bug（测试） · **区域**：tests/05b-menu-kiai-visualiser.spec.ts
**来源**：254（c-cold）与 267（c-logoviz）的远端回归各红过一次，2026-11-19。见 `close-2026-11-14/c-cold.md`、`c-logoviz.md`。

## 现象

条宽读到 2.73 px，期望 6.37 px。条宽偏小，像是量的时候 logo 直径还停在约 174，没有到 Initial 态的约 405；也就是 `collapseMainMenu`、`waitForLogoSettled`、`holdLogoMotion` 之后，logo 仍在交接途中。同一提交单跑能过，×5 也全绿。

## 待定

先确认 `waitForLogoSettled` 的「到位」判据，为什么会在交接途中就放行；然后决定改测试等待条件，还是查产品交接时序。
