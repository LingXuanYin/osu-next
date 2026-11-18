# 222：shell-toolbar-jukebox.spec.ts:796 单独跑必红，依赖前面用例留下的状态

**Status:** done

**类别**：bug（测试隔离） · **区域**：工具栏点唱机 / 通知 / 测试
**来源**：217（c-canvas，2026-11-18）的范围外发现，见 `close-2026-11-14/c-canvas.md`。

## 现象

`tests/shell-toolbar-jukebox.spec.ts:796`（gap1，判定期间来通知）整份跑时多数绿，单独跑 ×5 在 `44df2617` 与 `<pruned>` 上都 5/5 红，同一条断言。说明它依赖前面用例留下的状态（谱面库、设置、通知队列或打开过的浮层之一）。

## Agent Brief

**Category:** bug
**Summary:** 找出它依赖的那份状态（逐个对比单独跑与整份跑时用例开头的库 / 设置 / 通知状态）。判断哪一边对照官方是对的：若单独跑时的产品行为才是官方行为，改用例的前置；若单独跑暴露了产品缺陷（例如首次进入时通知不显示），修产品并补先红。写明依据的官方 file:line。
**Acceptance criteria:**
- [ ] 报告写清依赖的状态与判定依据。
- [ ] `:796` 单独跑远端 ×5 绿、整份跑 ×3 绿；`npm run check` 退出 0。

## Comments

- 2026-11-18 leader 关票：并入集成分支 `<pruned>`。c-jbx 做完，并入 <pruned>（check 9814/9814）。票面归因不成立：不是顺序依赖也不是产品缺陷，是用例把 playfield-stage 可见后固定 1 s 当作判定中；改为先等 playing。远端单跑 ×5 与整份 ×3 全绿。同类写法（playfield-stage 后固定 waitForTimeout）还有 122:47、18d:691、22g:207/244、25e:176 五处，交给本波后的远端全量回归单跑核对。报告 close-2026-11-14/c-jbx.md。
