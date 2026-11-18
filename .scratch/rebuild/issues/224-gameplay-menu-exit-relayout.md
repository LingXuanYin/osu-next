# 224：暂停「退出」后暂停菜单淡出期间随舞台宽度每帧重光栅

**Status:** done

**类别**：bug（性能） · **区域**：暂停菜单 / 屏幕栈
**来源**：219（c-ssraster，2026-11-18）的诊断与范围外发现，见 `close-2026-11-14/c-ssraster.md` 与 `c-ssraster/219/`。

## 现象

`src/screens/GameplayMenu.svelte:181` 的 `.game-menu`（1356×720）在暂停「退出」后的淡出期间每帧重光栅 8–11 ms：工具栏滑入让舞台宽度 1356 → 1422 逐帧变，菜单的排版盒跟着变。加 `will-change` 无效。

## Agent Brief

**Category:** bug
**Summary:** 退场起步那一帧冻住 `.game-menu` 的排版盒尺寸（照 204 冻结选歌页排版盒的做法：固定 px 宽高 + `contain`），淡出时序与曲线照官方 `GameplayMenuOverlay` 不变（写明 file:line）；不动 186 的专门写法（`GameplayMenu.svelte:153` 一带）。做完连同 223 一起重测 204 暂停用例（去 fixme 的临时提交，远端 ×10），读数写进报告；若仍每遍剩约一个 50 ms，报告写清来源，由 leader 定判据。
**Acceptance criteria:**
- [ ] 先红：退场淡出期间 `.game-menu` 每帧光栅计数断言，改前红。
- [ ] 186、121、16d、204 远端全绿；淡出中途截图三轮；impeccable；`npm run check` 退出 0。

## Comments

- 2026-11-18 leader 关票：并入集成分支 `d37bfea9`。c-gmexit 做完（返工一轮），并入 d37bfea9（check 9816/9816）。菜单层光栅 36 → 6 任务；leader 按观感 parity 否决首版的 25 px 横漂，改为冻排版 + 合成器补偿后逐帧位置与改前差 ≤ 0.016 px，字形横向拉伸峰值 1.27 px（200 ms 淡出内，接受）。204 暂停用例的残余不在菜单（见 233），等 234 并入后重测。报告 close-2026-11-14/c-gmexit.md。
