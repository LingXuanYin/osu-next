# 276：从主菜单进选歌页时，点击任务里还有 19–33 ms 强制布局（选歌页挂载时同步读布局）

**Status:** done

**类别**：bug（性能） · **区域**：选歌页挂载
**来源**：266 / 268（c-loader2，2026-11-19）范围外发现，见 `close-2026-11-14/c-loader2.md`。

## 现象

268 去掉了认领 logo 时的几何读取，但点击任务里还剩 19–33 ms 强制布局，改由选歌页挂载时别的同步读布局承担。
- 第一处是 `SongSelect.svelte:4181-4196`：Mods 摘要条的 `$effect` 里当场调 `measure()`，耗时 33–37 ms。把它临时去掉，下一个读者照样付 32–37 ms；后面的读者 268 没有逐个追。
- 官方 `FooterButtonMods.cs:264-275` 在 `Update()` 里读已经算好的宽度，挂载时不会同步算整页布局。

## Agent Brief

**Category:** bug
**Summary:** 按「先清掉一个、再看下一个是谁」的办法，逐个找出选歌页挂载时在点击任务里同步读布局的地方，把它们挪出点击任务：放到下一帧的读取段，或用 ResizeObserver，照官方在 Update 里读的做法。量的时候关掉 tracing。先红：用 `tests/268-start-frame-forced-layout.spec.ts` 第二条用例的 `forced` 读数作判据，从主菜单进选歌页的点击任务里强制布局要 ≤ 2 ms。
**Acceptance criteria:**
- [ ] 先红改前红、改后绿（远端 ×3）。
- [ ] 43 系选歌页 spec、252、261、268、148、05b-marquee 远端全绿；`npm run check` 退出 0。

## Comments

- 2026-11-19 leader 关票：并入集成分支 `a28aa308`。报告 close-2026-11-14/c-ssmount.md。先红改前 ×3 红（28–38 ms），改后 ×3 为 0；回归 581 + 111 passed。超出原定范围改了 MainMenu.svelte 的白闪建立时机（flushSync），依据是官方同步置位，05f U10 判据不变，leader 认可。对伪元素建动画也会强制布局，另开 281。
