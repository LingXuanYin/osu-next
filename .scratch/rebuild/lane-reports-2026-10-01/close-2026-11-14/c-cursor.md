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


---

# 237 段（本段 c-cursor 第二轮）：暂停「退出」淡出期间光标每帧 `elementFromPoint`

分支 `impl/c-cursor`，基于集成分支 `68d70368`。读数全部来自远端（RTX 4090 D，Linux，DPR 1，1280x720）。证据在 `c-cursor/237/`。

### 核对（票面说法对当前代码）

- `cursorDisplay.ts` 的 `resolveHoveredProvider()`：只要有提供者登记就每帧 `elementFromPoint`，成立（46b 已把「无提供者」的情形去掉）。
- 游玩屏提供者的登记在 `Gameplay.svelte` 的 `$effect`（只依赖 `stageEl`），点「退出」（`requestQuit`）后到组件卸载的 200 ms 里仍登记着，成立。
- 票面没说到的一点，先红用例读出来了：淡出的菜单是 `pointer-events: none`，所以退场窗口里命中的是 `playfield-stage`（5/5 次），舞台成了悬停目标，**菜单光标不透明度从 1 掉到 0.0005–0.1**（收起），退场结束才回来。也就是说改前的行为是「退出时菜单光标消失 200 ms」，不是「保持可见」。

### 做法与为什么

选票面的第一条做法：`requestQuit` 里 `exiting = true`，登记提供者的 `$effect` 看到它就不登记（已登记的随清理注销，同时 `setHideOnNonMouseInput(false)`）。`cursorDisplay.ts` 不用改：「没有提供者就不命中检测」是 46b 已有、有单测的行为（`cursorDisplay.test.mts` 46b 一条）。

对光标行为的影响（如实写）：
- 提供者语义没变：游玩中、暂停中、恢复门、失败层的悬停逻辑一律不动，只在 `requestQuit` 之后才不登记。
- 退场窗口里菜单光标改成一直可见（改前是被舞台抢走后收起 200 ms、卸载后再弹回）。官方一侧，退出中的 Player 屏幕不再是提供光标的悬停目标（`GlobalCursorDisplay.cs:76-91` 只在悬停链上找 `ProvidingUserCursor`；退出后切到的屏幕自己没有游玩光标），所以菜单光标保持存在与官方一致；这是 leader 在票面里给的第一条做法的原话依据。
- 帧循环在 `requestQuit` 里已经停了，退场窗口里游玩光标本来就画不动，没有可丢的东西。

### 先红 / 改后

- 先红 `tests/237-cursor-hit-test-during-exit.spec.ts`：窗口 = 菜单根节点被设 `aria-hidden` 到被摘掉；给 `document.elementFromPoint` 套计数；每个 rAF 读菜单光标不透明度。
- 改前（`3fcea46a`，×3 全红）：窗口 3–5 帧，`elementFromPoint` 调用 5 / 3 / 3 次（每帧一次，命中全是 `playfield-stage`），菜单光标不透明度最低 0.0005 / 0.105 / 0.024。（`c-cursor/237/red-before.txt`，当时自检阈值写得太高，红在帧数断言上；之后改成 ≥2 帧，红的内容是同一批读数。）
- 改后（`f781bee5`，远端 ×5）：5/5 通过，窗口内 0 次，不透明度恒为 1（`green-after-x5.txt`）。
- 退场窗口只有 3–5 帧：这就是 236 说的长帧，本票不处理长帧本身。

### 回归（远端）

- 14 份 spec（17e、128、17c、48r、204、224、186、121、16d、47r、213、21b-1、gameplay-pause-fail、36c）一次跑：53 passed、1 skipped、2 failed（`regression-remote.txt`）。
- 2 个红：`121-ux-play-around.spec.ts:441`（C-04/C-07 光标 4 到 1 缩回的第一帧缩放）与 `16d-restart-loader.spec.ts:556`（按住 250 ms 的黑层不透明度）。都是计时读数，与退出路径无关。
- 对照：同两条 ×5 在基线 `68d70368` 上也红 3/10（121 红 2、16d 红 1），在 `80d1d7c9` 上 10/10 全绿（`flaky-base.txt`、`flaky-mine.txt`）。结论：这两条在远端本身就时红时绿，不是本票引入。
- 204 暂停「退出」用例仍是 `test.fixme`（236 的归因），本票不动。

### check

`npm run check` 退出 0（含 tests 的 tsc；spec 首版有一处类型错误，已修，`80d1d7c9`）。末尾 20 行见 `c-cursor/237/check-tail.txt`。

### impeccable

`impeccable detect --json src/screens/Gameplay.svelte`：`[]`。只改了脚本，无样式、版式、文案改动，不需要截图三轮。

### 范围外观察

- `Gameplay.svelte` 的 `finishRun`（通关 / 失败进结算）同样先 `stopFrameLoop()` 再 `onFinish`；游玩屏在结算页淡入期间是否还挂着、提供者是否还在命中检测，没有测。若还挂着，同类成本与「菜单光标被舞台抢走」都会有。没有读数，不改。
