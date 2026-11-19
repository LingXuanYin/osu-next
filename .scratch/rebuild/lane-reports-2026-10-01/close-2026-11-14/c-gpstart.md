# c-gpstart（272）实现报告：两处读取已拿掉；对长帧的端到端收益没量出来

分支 `impl/c-gpstart`。合同：`.scratch/rebuild/issues/272-gameplay-start-forced-layout.md` 的 Agent Brief。

| 提交 | 内容 |
|---|---|
| `d8bc7e56` | 先红：`tests/272-gameplay-start-forced-layout.spec.ts` |
| `7d6bc29e` | 先红判据改按归因 |
| `de21a2ea` | 改：舞台矩形只在恢复门取一次并缓存；按键计数器起点取自己记的不透明度；`keyCounterFade.test.mts` 加一条 |
| `cbe6bdfe` | 探针加记 `elementFromPoint`（只记录） |
| `<pruned>` | 改：游玩舞台的悬停判定在渲染器没有 `cursorProviderContains` 时不取矩形 |
| 末次 | 探针加记窗口内最大帧间隔与长帧自报的强制耗时（只记录） |

## 核对（以当前代码为准）

- `Gameplay.svelte` 帧循环里的 `stageEl?.getBoundingClientRect()` 确实每帧无条件调用，只在 `playState === 'resumeGate'` 时有用。官方 `OsuResumeOverlay.cs:68-83` 的 `PopIn` 才取一次光标位置。成立。
- `keyCounterFade.ts` 首挂 `getAnimations()` + `getComputedStyle`。官方 `KeyCounterDisplay.cs:70-80` 从自己的 Alpha 起。成立。
- 另有一处同类：`Gameplay.svelte` 注册光标提供者的 `contains` 回调（`cursorDisplay.resolveHoveredProvider` 每帧调）每帧取舞台矩形，可 osu! / taiko / mania 根本不实现 `cursorProviderContains`，矩形白取。brief 没点名，同属「取舞台矩形」，一并改了（先问有没有，没有就不取）。
- 指针位于舞台上的每一帧都会走 `contains`，所以实际每帧读两次：游玩帧循环一次、`contains` 一次（改前远端 ×76–84，改后 ×0）。

## 改法

1. 恢复门：`gateStageRect()`，门出现后第一次取、之后用缓存；帧循环里 `playState` 不再是 `resumeGate` 就清缓存；舞台 `ResizeObserver` 回调与 `window` 的 `resize` 也清缓存。判据（`lastClientPointer - rect`）不变。
2. 按键计数器：`keyCounterFade` 记下 `{from, to, startMs}`，起点用线性公式算出；首挂仍是显示从 0、隐藏从 1。255 的 100 ms 线性淡入淡出判据不变。

## 先红 / 改后

判据（`tests/272-...spec.ts`，`trace: 'off'`）：页内包住 `getBoundingClientRect` / `getAnimations` / `elementFromPoint` / `CSSStyleDeclaration.opacity` 读取，窗口 = 点「开始」到 `playing` 后 400 ms。判：舞台矩形在非恢复门时的读取次数 = 0、按键计数器上的读取次数 = 0、这两处读取耗时 ≤ 2 ms。窗口内其余读取只记录。

- **远端**（RTX 4090 D，×3，`readings/remote-base-4.txt` / `remote-green-3.txt`）：
  - 改前（`base-4`）：×3 红。舞台矩形 82 / 84 / 76 次；按键计数器 `getAnimations` 14.5 + 18.3 / 14.9 + 20.1 / 11.6 + 23.3 ms。
  - 改后（`green-3`）：×3 绿。两处读取为 0 次。
- **本机** `--gpu --trace off`（×3，`readings/local-base2.txt` / `local-head2.txt`）：改前 ×3 红，key-counter `getAnimations` 18.0 / 18.1 / 37.1 ms；改后 ×3 绿。
- 单测 `keyCounterFade.test.mts`：7 条全过，新增一条断言不读 `getAnimations` / `getComputedStyle`，且中途改向的起点是记着的值（0.4、0.28、走完 1）。

## 要交回 leader 的坏消息：对长帧的收益没量出来

窗口内强制读取的总账（远端，所有被包住的读取）：改前 154–166 ms，改后 119–124 ms，少了约 35–40 ms，主体是按键计数器那一次。可 Long Animation Frames 自报的强制排版并没有少：第一条长帧里 `forced` 改前 32.3 / 31.8 / 33.1 ms，改后 35.6 / 26.9 / 27.6 ms（本机同理，见 `readings/`）。

原因：浏览器里谁先读谁付脏排版的账。舞台矩形那一读在远端本来就只花 1–2 ms（前面已有人付过），它拿掉后，账落到后面的读取上：

- 应用级光标层每帧 `elementFromPoint`（`src/shell/cursorDisplay.ts:236`）：游玩期间每帧一次，远端合计约 58 ms / 40 帧（约 1.4 ms/帧），本机约 15 ms / 17 帧；
- `loader-logo` 的矩形读 ×3：15–24 ms（268 的范围）；
- `shared-logo-layer` 的矩形读：约 10–20 ms（268 的范围）；
- `menu-logo-triangles` 的 `getAnimations`：每次 0.3–0.7 ms（c-tri）。

所以票面「30–72 ms 的主体是 3127 的每帧矩形读」这一说法，在本机和远端都没能复现：这次量到的第一大头是按键计数器首挂（本机 18–37 ms），不是舞台矩形。两处改动本身符合官方（不每帧读、不查渲染结果），留着；要真正去掉那条长帧里的强制排版，要等 268 的 `claimSharedLogo` / `loader-logo` 读取挪走，再看 `elementFromPoint` 要不要在游玩起播的头几帧跳过。

本机的长帧读数噪声很大（多会话抢 CPU，同一份代码 ×3 最大帧间隔 31.6 / 62.7 / 218.8 ms），不拿来下结论；远端读数稳定（三次一致）。

## 回归

- `npm run check`：退出 0，9908/9908 + 9/9（末次提交，末尾 20 行见 `c-gpstart/check-tail.txt`）。
- 远端回归 `c-gpstart-reg-2`（`e53d1b89`，20 份）：两块 rc=0，共 157 passed、1 skipped（`readings/remote-regression.txt`）。跳过的是 `146-resume-gate-skip.spec.ts:123`「指针在游玩区外」，用例自带条件跳过（游玩区铺满视口时没有这样的点），与本票无关。255、257、128、146、243、247、16b 四份都在里面且全绿。
- impeccable `detect --json` 对 `Gameplay.svelte`：`[]`（`c-gpstart/impeccable-Gameplay.json`）。
- 没走截图三轮：本票对画面没有可见改动（淡入淡出曲线由 255 的 spec 逐帧对官方线性曲线判，改后同样过）。

## 影响到的 spec 面

`Gameplay.svelte` 的恢复门光标、悬停判定；按键计数器（`KeyCounter.svelte` 两处用到）。清单：255、257、128、146、243、247、16b 四份、70、gameplay-pause-fail、21b-1、122-ux-hud、27-3-watch-controls、39i、07b、32b、48l、47u。

## 范围外发现

1. `src/shell/cursorDisplay.ts:236`（`resolveHoveredProvider`）：游玩期间每帧 `elementFromPoint`，是一次同步布局读取，起播窗口里会接住别人没付的脏排版（远端约 1.4 ms/帧）。官方 `GlobalCursorDisplay.Update`（`:76-91`）每帧看悬停的 Drawable，但在自己的绘制树里查，没有浏览器这种「读即排版」的代价（未逐行核对，只是结构上的判断）。改法候选：命中结果只在指针移动或提供者登记变化时重算，不每帧重算。
2. `src/screens/PlayerLoader.svelte` 一带的 `loader-logo` 矩形读（远端 15–24 ms）与 `shared-logo-layer` 矩形读（10–20 ms）：窗口内最大的两笔强制读，属 266 / 268。

## 临时物

- 临时分支 `tmp/c-gpstart-base`（改前基线 + 新探针）：交付时删掉。
- 临时目录 `.tmp/c-gpstart-*`：交付时删掉。远端产物在 `<repo>/<gate-dir>/c-gpstart-*`。
