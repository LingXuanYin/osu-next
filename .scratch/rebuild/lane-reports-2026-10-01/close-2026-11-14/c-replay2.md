# 收尾批次 c-replay2 段报告（票 71）

分支 `impl/c-replay2`（基于集成分支 `rebuild/lanes-2026-10-01`，交付前并入 `882b37bb`）。证据在 `c-replay2/71/`。

## 71：回放面板里「播放」「分析设置」两组的底色与视觉、音频两组不同

**处置：做了。** 票面说法逐条核对成立，没有需要跳过的部分。

### 核对（对着当前代码与官方 `pinned-b11b274d`）

| brief 的说法 | 当前代码 / 官方 | 结论 |
| --- | --- | --- |
| 「播放」「分析设置」两组由 `WatchControls` 手写，底色纯黑 0.1 → 1 | `src/replay/WatchControls.svelte` `.group`：`rgb(0 0 0 / 0.1)`，`.group:hover`：`rgb(0 0 0 / 1)`，过渡 `var(--duration-hover)`（500 ms）；:13 注释写「组底黑色」 | 成立 |
| 「视觉」「音频」两组复用 `LoaderSettingsGroup`，底色 `--surface-2` | `LoaderSettingsGroup.svelte` `.lsg-bg`：`var(--surface-2)`，不透明度取 `groupTargets.backgroundAlpha`（0.1 / 1），500 ms OutQuint | 成立 |
| 官方四组同色 | `PlaybackSettings.cs:18`、`VisualSettings.cs:11`、`AudioSettings.cs:15`、`osu.Game.Rulesets.Osu/UI/ReplayAnalysisSettings.cs:13` 都是 `PlayerSettingsGroup`；`SettingsToolboxGroup.cs:89-94` 底 Box `Alpha = 0.1f`、`Colour = colourProvider?.Background4 ?? Color4.Black`；`:197-203` `FadeTo(mouseInBounds ? 1 : 0.1f, 500, OutQuint)`；`Player.cs:125-128`、`PlayerLoader.cs:116` 都缓存 Purple 的 `OverlayColourProvider`；`OverlayColourProvider.cs:52` `Background4`；`ReplaySettingsOverlay.cs:56-63` 放 Visual、Audio、`:79-87` 面板黑色渐变底 | 成立：黑色只是没有色板时的回退 |
| 行号 | 票面写 `WatchControls.svelte:413-425`，现在在 :422-434；`LoaderSettingsGroup.svelte:98-103` 不变 | 行号漂移，内容不变 |

### 先红

用例：`tests/16e-loader-settings.spec.ts:899`「16e 回放设置面板：四个组的组底色（71）」。osu! 存档回放，面板展开，指针依次停在「播放」「视觉」「音频」「分析设置」组头左缘内侧（组头里没有字也没有钮的位置），每次等 700 ms，在组头里字的右缘与折叠钮左缘正中截 6 × 6 像素（离指针一个标题宽以上，避开指针与菜单光标），解码取平均；四组逐通道相差不超过 2 级，并且等于 `--settings-toolbox-group-bg` 令牌解出来的颜色。

- 提交 `d67354a0`（只有新用例，产品代码未改），远端 RTX 4090 D 槽位 2：**红**。读数：`播放 rgb(0, 0, 0)；视觉 rgb(23, 23, 28)；音频 rgb(23, 23, 28)；分析设置 rgb(0, 0, 0)`，与 brief 写的「前两组 rgb(0,0,0)、后两组 `--surface-2` 解出来的颜色」一致。证据 `c-replay2/71/red-remote.txt`。
- 「拔线即红」由先红满足（CLAUDE.md「计划与流程」），不另建变异副本。

### 改后

提交 `e9efd5c6`：

- `src/app.css`、`design/_tokens.css`：新增 `--settings-toolbox-group-bg: var(--surface-2)`（两份令牌文件逐字同步；`designTokensSync` 锁两份；取值不变，不新选色）。
- `src/screens/loader/LoaderSettingsGroup.svelte`：`.lsg-bg` 读令牌。过渡屏右栏外观不变（取值与原来逐位相同）。
- `src/replay/WatchControls.svelte`：`.group` 静止态 `color-mix(in srgb, var(--settings-toolbox-group-bg) 10%, transparent)`，`:hover` 读令牌本身；透明度规则、`--duration-hover`（500 ms）与 `--ease-out-quint` 不变；文件头注释「组底黑色」改成现状。
- 设计令牌用法单测（`src/designTokenUsage.test.mts`）：全站令牌只要在 `src/app.css` 里声明就被识别，不需要登记进 `LOCAL_VARIABLES`；`--settings-toolbox-group-bg` 是全站令牌，所以登记 = 写进 `app.css` 与 `design/_tokens.css`。单测与 `designTokensSync` 通过。

### 回归

- 本机（并入前 `e9efd5c6`）：`node tools/local/e2e.mjs c-replay2 42841 --gpu tests/71-panel-shot.tmp.spec.ts tests/16e-loader-settings.spec.ts:899` 2 passed（新用例绿；另一份是一次性截图 spec，git 忽略）。证据 `c-replay2/71/local-shot1-e2e.txt`。
- 本机（并入后 `570008c2`）：`node tools/local/e2e.mjs c-replay2 42842 --gpu tests/16e-loader-settings.spec.ts` **17 passed**（5.9 m，D3D11 硬件渲染），含新用例与既有的「视觉、音频两组」用例。证据 `c-replay2/71/local-16e-full-17-passed.txt`。
- 远端（RTX 4090 D）并入前 `e9efd5c6`：16e、25d、27-3、33d、44d、46c、47s、47u、49z、50a、50b 共 11 份 spec **77 passed**（chunk 1 76 passed 19.3 m，chunk 2 1 passed）。证据 `c-replay2/71/green-remote-pre-merge.txt`。
- 远端并入集成分支 `882b37bb` 之后（`570008c2`）同一清单：**77 passed**（槽位 5，chunk 1 76 passed 19.3 m，chunk 2 1 passed）。证据 `c-replay2/71/green-remote-post-merge.txt`。本机与远端读数没有不一致。
- `npm run check`：并入后（`570008c2`）退出 0，单测 9317 / 9317，末 20 行见 `c-replay2/71/check-last20.txt`。
- 受影响面（用 `git grep` 找用到 `watch-playback-group` / `watch-controls` / `lsg` / `settings-group-` 的 spec）：16e、25d、27-3、33d、44d、46c、47s、47u、49z、50a、50b 共 11 份，全部在上面的远端清单里。`LoaderSettingsGroup` 的 `.lsg-bg` 取值不变（过渡屏右栏逐位相同），所以过渡屏的用例不受影响。

### impeccable

`impeccable detect --json src/replay/WatchControls.svelte src/screens/loader/LoaderSettingsGroup.svelte`：退出 0，输出 `[]`（无发现；静态模式只覆盖一部分规则，`c-replay2/71/impeccable-detect.json`）。

### 视觉三轮（`c-replay2/71/shots/`；本机 `--gpu`，截图用 e2e 里的一次性 spec 走同一套浏览器锁与构建，没有用 `tools/local/shot.mjs`：回放要导入夹具、播种回放，脚本复用 `tests/helpers/watch27.ts`，写成 shot 脚本要重抄一份）

1. r1（1280 × 720）：指针分别停在「播放」「视觉」「音频」「分析设置」组头左缘、等 900 ms，各截面板；再截全部静止态。看图：四个被悬停的组是同一块深灰（冷紫调）底，静止态四组都是 0.1 的淡底，隔着它能看到后面的 HUD（官方同样透明度 0.1）。
2. r2（1920 × 1080）：悬停后 120 ms（过渡中途）与稳定后各一张。看图：「播放」与「视觉」上悬停时淡入 / 淡出同步，中途也是同一个灰，离开的组褪回淡底。
3. r3（1280 × 720，设备像素比 2）：四个组头特写。看图：底色一致，标题、折叠钮在新底色上对比清楚，字距、粗细两种实现看不出差别。

三轮看完没有需要再改的地方（改动本身只换底色出处，取值不变）。

### 范围内的取舍

- 没有把两个手写组改成复用 `LoaderSettingsGroup`（brief 明确说可做但不要求；折叠持久化与拖滑条保持展开的行为都在手写组里，改它风险大于收益）。
- 手写组的底色用 `color-mix(..., 10%, transparent)` 表示 0.1 透明度，而不是像 `.lsg-bg` 那样用单独的层 + `opacity`：手写组的内容层叠已经定型，加一个背景层要动 `z-index` 与 `overflow`，用 `background-color` 过渡效果相同、改动最小；两条路径在像素上一致（用例读的是合成后的像素）。

## 范围外发现

无需要开票的发现。两条只记录、不影响本票：

- 回放面板里各组静止态底色透明度只有 0.1，后面的 HUD 文字（准确率、「正在观看」那一行）会透到组里，截图里能看到。官方同样是 `Alpha = 0.1f`（`SettingsToolboxGroup.cs:89-94`）叠在 `ReplaySettingsOverlay.cs:79-87` 的黑色渐变上，所以是照官方，不是缺陷。
- impeccable 的启动器 `~/.claude/plugins/cache/impeccable/impeccable/4.6.0/skills/impeccable/scripts/impeccable` 是 shell 脚本，在 Windows 上用 `node <路径>` 会报 SyntaxError，要直接执行；仅工具用法，不涉及产品。

## `npm run check` 末尾 20 行

见 `c-replay2/71/check-last20.txt`（退出 0，9317 / 9317）。
