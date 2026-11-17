# 196：Triangles.svelte 的三角纹动画不走合成器，在场时持续样式失效

**Status:** done

**类别**：bug（性能） · **区域**：共享三角纹背景
**来源**：177（c-reshow，2026-11-18）的范围外发现，见 `close-2026-11-14/c-reshow.md`。

## 现象

`src/shell/Triangles.svelte:174` 的三角纹 CSS 动画不是合成器动画：选歌页在场时 13 条这样的动画每 2 s 产生约 1586 次样式失效（177 的 trace）。177 只在挂起期间暂停了它们；选歌页、主菜单等在场时仍是持续主线程成本。

## Agent Brief

**Category:** bug
**Summary:** 先读官方 `osu.Game/Graphics/Backgrounds/Triangles.cs`（移动方式、速度、生成与回收，写明 file:line）。本仓动画改成只动 `transform` / `opacity` 的合成器动画（或一个共享的 WAAPI / canvas 驱动），外观与运动参数照官方不变。找出是哪个属性让它退出合成器（动画了非合成属性、或 keyframes 里有 CSS 变量 / 非 transform 值）。
**Acceptance criteria:**
- [ ] 先红：trace 计数（沿用 177 spec 的做法）——选歌页在场 2 s 内三角纹子树样式失效 > 0 红，改后 ≈ 0。
- [ ] 截图三轮（主菜单、选歌页难度面板、恢复门），运动观感照官方；impeccable；受影响 spec 远端全绿；`npm run check` 退出 0。

## Comments

- 2026-11-18 leader 关票：并入集成分支 `cbf851bd`。c-tri 做完，并入 cbf851bd（并入后 check 9794/9794）。票面前提不成立：三角纹本来就是合成器动画（合成失败位全 0），177 记的「2 s 约 1586 次样式失效」是 Chromium 对在跑动画每个主线程帧的固有记账，不是成本指标（实际约占主线程 1–3%）。产品代码未改，只加守卫 spec tests/196-triangles-compositor.spec.ts（注入非合成属性时红）。报告 close-2026-11-14/c-tri.md。
