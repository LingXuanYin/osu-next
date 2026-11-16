# c-cursor：128 osu! 恢复门期间显示游玩光标

分支 `impl/c-cursor`（基于 2e9eadbc）。提交：`ad2039ef` 先红、`3df8b07b` 实现。

## 核对

票面说法逐条对照当前代码与官方：

- 官方 `OsuResumeOverlay.cs`：`:78` `PopIn` 里 `GameplayCursor.ActiveCursor.Hide()`，`:81-82` 门里另起 `OsuCursorContainer`（票面引的 82-83 就是这一处），`:27` 门显示时 `LocalCursor` 返回它（`GlobalCursorDisplay` 因此用它、菜单光标收起），`:90`、`:92` `PopOut` 里门内光标 `Expire`、`ActiveCursor.Show()`。成立（行号已对 pinned-b11b274d 核过；代码注释里沿用的 `:82-83`、`:25` 略有偏差，指同一处）。
- 本仓：光标位置只读 `OsuRuleset.cursorPositionInto(trackTimeMs)`（`osuCursorLayer.ts` 的 `update`），暂停时 `applyInput` 不收移动、样本不更新，光标位置冻在暂停前；`ResumeGate` 是 `.stage` 的兄弟节点，没有登记成光标提供者，所以悬停在门上时是菜单光标。成立。
- 顺带发现：游玩屏里最近一次输入不是鼠标时，菜单光标本来就收起（`Player.HideMenuCursorOnNonMouseInput`，`Gameplay.svelte` 的 `setHideOnNonMouseInput(true)`）。键盘 Esc、Enter 点「继续」时门里原本就没有菜单光标，只有用鼠标点「继续」才暴露这一条；spec 因此走鼠标。

## 做法

- `osuCursorLayer.ts`：`setLivePosition(canvasX | null, canvasY)`。门打开期间光标画在真实指针处，不读 ruleset 样本、不记任何输入、不推进时钟；进入时清拖尾（官方是新建的光标容器，无旧拖尾，也不把暂停前位置连到指针）；放行（传 null）后光标留在指针处，直到 ruleset 收到下一个真实样本再交还（暂停期间样本不动，直接交还会弹回暂停前位置）。`continueFrom`（换皮肤）带上这组状态。
- `OsuPlayfieldRenderer.setLiveCursorPosition` + `ModeRenderer` 可选接口 `setLiveCursorPosition?`（catch 等不实现，不受影响）。
- `ResumeGate.svelte`：点击门登记成光标提供者（`providing: () => true`），导出 `cursorProvided()`。倒数门不登记（官方 `DelayedResumeOverlay` 无 `LocalCursor`）。放行后 500 ms 淡出期间仍登记，游玩光标不间断，不先闪一下菜单光标。
- `Gameplay.svelte`：每帧在 `setCursorVisible` 之前，门打开且非观看时把 `lastClientPointer`（舞台内坐标）交给渲染器，否则传 null；`hovered` 增加「门是当前光标提供者」。

## 先红

- 单测（`OsuPlayfieldRenderer.cursor.test.mts` 新增 3 条）：改前 `TypeError: renderer.setLiveCursorPosition is not a function`；改后 26/26。
- 端到端（`tests/128-resume-gate-cursor.spec.ts`）：远端 `ad2039ef`（不含实现）红在预期的断言，`red/remote-red-ad691173.log`：`门里游玩光标淡入到 1`，期望 > 0.99，实际 0.05（游玩光标在门里仍是暂停叠层的淡出态）。第一版 spec 用键盘点「继续」，红在菜单光标前置条件（见上「顺带发现」），不算有效红，已改成鼠标并重投。

## 改后

- 本机 `--gpu`：`node tools/local/e2e.mjs c-cursor 42750 --gpu --no-build tests/128-resume-gate-cursor.spec.ts`：4/4（门里行为 1 条，三视口 DPR 2 截图 3 条）。
- 远端 `3df8b07b`，`--repeat-each=5`：20/20（`green/remote-green-x5-36c0c5c7.log`）。
- 断言覆盖：暂停菜单上游玩光标淡出、菜单光标在；门里游玩光标 alpha → 1、菜单光标 → 0；指针移动三处游玩光标逐处跟到（误差 < 2 px），游玩时间不变、门仍在；点橙色光标放行后 6 次采样游玩光标不淡出且仍在指针处、菜单光标 alpha 全程 < 0.01；门消失后指针移动游玩光标走正常通道跟随。

## 截图三轮（`shots/`，DPR 2，1280x720 / 1920x1080 / 1024x768，每档整屏、游玩光标近景、橙色光标近景）

亲眼看过 1280x720 三张、1024x768 整屏、1920x1080 近景。
1. 第一轮：整屏、近景三档都画出来，确认紫色游玩光标在指针处、橙色光标在暂停前位置（spec 先改成用鼠标点「继续」，原因见「顺带发现」）。
2. 第二轮：紫色游玩光标（外环、内环、中心点、光晕）落在指针处，橙色光标在暂停前位置、缩回 1 倍，提示字居中，互不遮挡。
3. 第三轮：三个视口光标相对游玩区的大小一致（随画布缩放），无错位。

## impeccable

`impeccable detect --json src/screens/ResumeGate.svelte src/screens/Gameplay.svelte`：`[]`，零发现（静态模式只覆盖一部分规则，不等于通过无障碍检查）。本票未改 CSS 与版式。

## check

`npm run check` 退出 0，9546/9546（末尾 20 行 `green/check-tail20.txt`）。

## 回归（远端，`3df8b07b`，`green/remote-regress-36c0c5c7.txt`）

121 / 17c / 17e / 70 / gameplay-pause-fail / 44d / 48r / 39c / 21b-1 共 88 条：87 绿、1 红。红的是 `17e-menu-cursor.spec.ts:159`（P1）：它在恢复门这一步断言「门里菜单光标显示、游玩光标收起」，那正是本票要改掉的旧偏离，不是回归。已把这几行改成断言「门里游玩光标显示、菜单光标收起」，标题同步（`2bbde546`），远端 `2bbde546` 上 17e 整份 `--repeat-each=3`：36/36（`green/remote-17e-x3-27fd4d84.txt`）。

## 与官方不同的取舍

- 官方门内光标是新建的 `OsuCursorContainer`，有自己的拖尾与点击放大；本仓是同一个光标层换位置，进入时清拖尾，门里不记按下（门里的按下不进判定，所以放大与涟漪不触发）。观感上门里点击不放大。
- 官方 `PopIn` 在指针移出窗口时直接 `Resume()`（`OsuResumeOverlay.cs:69-73`）；本仓未处理，不在本票范围，见返回的范围外发现。
- 放行淡出期间（500 ms）官方的游玩光标在最后一个样本位置（门挡着舞台，收不到移动），本仓留在指针处；差别不可见，因为指针此时在橙色光标上。

## 受影响的 spec 面

`tests/121-ux-play-around.spec.ts`、`17c-osu-cursor-layer`、`17e-menu-cursor`、`70-pause-cooldown-break`、`gameplay-pause-fail`、`44d-ui-sounds-play`、`48r-cursor-ripple-particles`、`39c-catch-gameplay`、`21b-1-fail-overlay`：远端结果见 `green/` 与返回。
