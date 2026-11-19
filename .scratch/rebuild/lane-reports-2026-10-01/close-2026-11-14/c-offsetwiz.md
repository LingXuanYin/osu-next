# c-offsetwiz：258 暂停中设置里的「偏移向导」按钮

分支 `impl/c-offsetwiz`。证据在 `c-offsetwiz/`。

## 核对（官方 `pinned-b11b274d`）

- 官方没有偏移向导：`AudioSettingsStrings.cs:88-90` 只有一个没接上的字符串 `OffsetWizard`，`OffsetSettings.cs:19` 的 `FilterTerms` 里有 `wizard`，没有任何实现（`git grep wizard` 在 `Overlays/Settings/Sections/Audio/` 下只命中这一行）。票面说的「官方可用 / 不可用」两条路都没有官方行为可对。
- 官方对应物是同一块里的偏移滑条 `AudioOffsetAdjustControl.cs`，随设置抽屉在暂停 / 休息时可用（257：`Player.cs:547-559`，只有 `Playing` 才 `Disabled`）。
- 本仓向导（`OffsetWizard.svelte`）的真实依赖：自带节拍轨与 `AudioClock`，输出进 `musicGain`；挂载时让点唱机暂停；窗口捕获阶段监听按键。不碰游玩的时钟，所以票面「占用音轨和时钟」的说法对暂停不成立。
- 真正的冲突在休息（非暂停）：游玩的时钟在走，整屏模态向导开着，歌在放、局在走，玩家背后掉血丢连击，节拍器还与歌叠在一起。

## 裁定

官方无对应，按本仓自己的向导定规则（写进 `overlayGate.ts` 的 `offsetWizardBlockedFor`）：
- 不在游玩相位：照旧可用。
- 游玩的时钟停着（`paused`、`resumeGate`、`replayPaused`、`failed`）：可用。点击真的打开向导，退出回到抽屉，游玩仍停着。
- 其余（休息、失败动画、结算延迟等时钟在走的状态）：按钮 `disabled`（官方 `RoundedButton` 禁用态 0.3 透明度，原样复用 `.offset-button:disabled`），下面一行 `.offset-hint` 写「偏移向导要在暂停时使用：先暂停这一局，再从这里打开。」，按钮 `aria-describedby` 指向它。四语言（en / zh / ja / ko）。

## 改动

- `src/shell/overlayGate.ts`：`offsetWizardBlockedFor(inGameplay, playState)`；单测在 `overlayGate.test.mts`。
- `src/screens/Gameplay.svelte`：新增纯观察回调 `onPlayStateChange`（交出 `playState`）。
- `src/App.svelte`：`gameplayPlayState`、`offsetWizardBlocked`；`openOffsetWizard` 的守卫由 `inGameplay` 改读它；传给 `SettingsScreen`。
- `src/settings/SettingsScreen.svelte`：`offsetWizardBlocked` 属性、按钮 `disabled`、提示行；`src/i18n/strings/offset.ts` 与三份 locale 一个新键。

## 先红（远端，提交 7656355d）

`tests/258-offset-wizard-while-paused.spec.ts` 3 条 ×3：6 failed 3 passed（`remote-red.txt`）。暂停那条红在点了向导没出现（`offset-wizard` 不可见，`:54`）；休息那条红在按钮仍是 enabled（`:75`）；第三条（选歌页照旧可用）是保持不变的守卫，改前就绿。

## 改后

见文末「回归」。`npm run check` 退出 0（尾部 `c-offsetwiz/check-tail.txt`）。

## 视觉

本机 `--gpu` 1280×720，临时 spec（未入库）：`1-paused-drawer.png` 暂停 + Ctrl+O，向导按钮可用；`2-paused-wizard.png` 点击后向导整屏；`3-break-drawer.png` 休息，按钮置灰、下方一行说明，换行不挤、与上面的偏移提示同字号同色。读图后无错位、遮挡，没有需要改的地方，所以只有一轮有效读图，没有「改—再看」的第二、三轮（本票没有第二版）。impeccable `detect --json`（`impeccable.txt`）：App、Gameplay 零发现；SettingsScreen 两条 `bounce-easing`（`:2069`、`:2490`）是未改动的存量行（侧栏指示条等，官方 `OutElasticHalf` 的近似），观感 parity 优先，保留。

## 回归

- 远端 ×3（提交 e7fec2ce）：258 + 257 + 123 + gameplay-pause-fail 共 75 passed，rc 0（`c-offsetwiz/remote-green.txt`）。
- 受影响面（用到 `settings-audio-offset-wizard` testid 的 spec）：09b、190、33c-i18n 28 passed，rc 0（`c-offsetwiz/remote-regression.txt`）。
- 本机：`overlayGate.test.mts` 10 条通过；`npm run check` 退出 0（在 e7fec2ce 的源码上）。本机 e2e 只跑了截图用的临时 spec（2 条，未入库）。

## 并入集成分支 16a1b224 之后（提交 2a390092；App.svelte 与 280 自动合并，无冲突）

- `npm run check` 退出 0（`c-offsetwiz/check-tail.txt`）。
- 远端 258 + 280 + 257 各 ×3：33 条里 1 条红：`257-paused-overlay-activation.spec.ts:121`（Esc 先关抽屉）在第一轮重复里，第一下 Esc 没把抽屉关掉（`remote-post-merge.txt`）。其余 32 条绿。
- 是不是我引入的：同一条用例 ×6，集成分支 tip 16a1b224 6/6（`remote-257-base.txt`），我的合并提交 2a390092 6/6（`remote-257-mine.txt`）；改前同一条 ×3 也绿（75 passed）。我的改动不碰 Esc、焦点、抽屉开合，所以按冷启动或混合块里的偶发处理，没有可复现的因果，没有改它。若 leader 的全量里再出现，值得单独查 280 的抽屉预编与 257 Esc 的时序。

## 旁支

- `src/App.svelte` 的游玩键归属判断（257 报告提过）仍按相位 `inGameplay`，本票没有碰。
