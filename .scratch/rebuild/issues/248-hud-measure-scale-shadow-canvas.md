# 248：`measurePlayfield` 在祖先有缩放时量错；休息段阴影位图用 GPU canvas 同步回读

**Status:** done

**类别**：bug（潜在缺陷 + 性能） · **区域**：游玩 HUD / 休息段
**来源**：243（c-start，2026-11-19）范围外发现，见 `close-2026-11-14/c-start.md` 与 `c-start/243/`。

## 现象

1. `src/screens/hud/ArgonHud.svelte:187-210` 的 `measurePlayfield` 用 `getBoundingClientRect` 量游玩区，祖先带缩放时结果就错了。243 的第一版在 0.7 的入场缩放下挂 HUD，远端 `39i:541` 读数偏了 329 px。现在不出错，只是因为挂载时机碰巧避开了缩放。注释里「入场缩放不影响」的说法不成立。
2. `src/screens/breakOverlay/shadowTexture.ts:19` 用默认 canvas（GPU），`toDataURL` 要同步等 GPU 回读，约 51 ms。243 已经把它挪到加载期，但成本还在。

## Agent Brief

**Category:** bug
**Summary:**
1. `measurePlayfield` 除掉祖先缩放，例如 `r.width / root.offsetWidth` 求出有效缩放再换算回布局坐标，或改用不受变换影响的量法。先红：在祖先缩放 0.7 下挂 HUD，量得的游玩区与无缩放时一致（单测或 spec）。
2. 阴影位图改用 `getContext('2d', { willReadFrequently: true })`，或 OffscreenCanvas 等留在 CPU 的做法，输出像素不变（单测逐像素比，或比 data URI）。
**Acceptance criteria:**
- [ ] 两项各有先红。
- [ ] 39i、122-ux-hud、243、21e 远端全绿；`npm run check` 退出 0。

## Comments

- 2026-11-19 leader 关票：并入集成分支 `193870b2`。c-hudfix 做完，并入 193870b2。measurePlayfield 改量布局坐标（祖先缩放下不再偏）；阴影画布留在 CPU，像素不变、远端耗时 108–206 → 2–5 ms。相关 spec 远端全绿。报告 close-2026-11-14/c-hudfix.md。
