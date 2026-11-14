# c-vol 段报告：64 音量浮层按外层单位 s1 等比

分支 `impl/c-vol`，基于集成分支 `39653798`，两次并入集成分支最新提交（`6e1563fd`、`3d9c16b4`）。证据在 `c-vol/`（本文件同名子目录）。

## 结论

64 做完：浮层里每个长度 = 官方单位数 × `--s1`，标签字号由 14 改为 16，拖动按「屏上 CSS 像素 ÷ s1 = 外层单位」交给控制器。新 e2e 7 条（本机 `--gpu` 与远端都绿，远端 ×3 全过），先红证据在 `d4914a37`（等比 / 拖动）与 `0f499aa7`（光晕）。存量 `38f` / `43m` / `44e` / `32b` / `49y` 远端全过。

## 核对（brief 与当前代码、官方源码）

brief 的说法逐条与代码、官方源码相符，没有需要跳过的条目：

- 本仓：`VolumeOverlay.svelte` 渐变底 `width: 300px`（原 :271）、`gap` / `margin-left` 10px（:279-280）、`--vm-size` 125 / 150px（:33-37、:199、:287）、标签 120 / 20 / 32 / 10（:366-369）、字号 `caption1` = 0.875rem = 14px（:373）、静音钮 30 / 3 / 16 / 12（:391-404）、发光 10px（:318）、拖动把 CSS 像素位移原样交给控制器（:157-159）；`volumeControl.ts` `dragBy` 的 `deltaY / MOUSE_DRAG_DIVISOR`（:460-465）；`screenUnits.ts` 的 `screenUnits()` / `installScreenUnitWriter()`（全局 `--s1`）。
- 官方（pinned-b11b274d，用 `git show` 读）：`VolumeOverlay.cs:31`（offset 10）、:47-52（渐变底宽 300）、:53-69（间距 10、左边距 10）、:72-74（直径 125 / 150 / 125）；`VolumeMeter.cs:39`（`LABEL_SIZE` 120×20）、:196-201（发光半径 10）、:207（数值字号 0.16 × 直径）、:215-240（标签圆角 10、距圆盘 10、文字边距 32、粗体默认字号）、:345-355（拖动 200 单位满量程）；`MuteButton.cs:42-45`（30×30）、:72（描边 3）、:86-87（图标 16 / 12、静音右留 2）；`MasterVolumeMeter.cs:45-46`（X = 直径 / 2、Y = 直径 × 0.23）；`OsuFont.cs:16`（默认字号 16）；`OsuGame.cs:1195`（`VolumeOverlay` 加进 `leftFloatingOverlayContent`，:1147 是该容器的声明行，不是 `ScalingContainer`，与分诊更正一致）。

## 先红

| 提交 | 内容 | 结果（远端，4090 D，`c-vol-red64b`） |
| --- | --- | --- |
| `d4914a37` | 等比 / 静音图标 / 拖动 ×2 / 同页改视口，共 5 条，`src` 只加三个 testid | 4 红 1 绿：1024×768 只有三个标签字号读 14 期望 16；390×844、1920×1080、2560×1440 的渐变底、间距、静音钮、圆盘、标签、字号全红；390×844 拖 15.23 px 主音量 60 → 52（只降 8，期望降 20）；同页改视口后 Master 直径停在 150。1024×768 拖 40 px 降 20 本来就绿，与 brief 说的「接线之前 390×844 那条是红的」一致 |
| `0f499aa7` | 光晕半径 ×2（1920×1080、390×844），自审补的 | 2 红 5 绿：`.vm-fill-max` 的 `drop-shadow` 仍是 4px（读 1.625 / 2.477 px 偏差，容差 0.5）；选中发光与 MAX 数值的光晕在 `5bd73dbc` 里已按 s1，这两项当时就绿 |

证据：`64-red-remote-9af6bfd4.txt`、`64-red-glow-remote-d8aa473f.txt`。

## 改后

- `src/shell/VolumeOverlay.svelte`（组件自己的 `<style>`，没碰 `app.css`）：
  - 渐变底 300、`vo-flow` 间距与左边距 10、`.vm` 间距 10、`--vm-size`（`calc(var(--s1) * 单位数)`，表定义里的 `size` 从 px 改成外层单位）、选中发光（模糊 10、扩散 2）、MAX 进度弧发光 4、MAX 数值发光 8、标签（最小宽 120、高 20、内边距 32、圆角 10、字号 16 粗体）、静音钮（30、描边 3、图标 16 / 12、静音右留 2）全部 `calc(var(--s1) * N)`。
  - 拖动：`onMeterPointerMove` 里 `dy = (clientY 差) / screenUnits(innerWidth, innerHeight).s1` 再交给 `controller.dragBy`，s1 只取 `screenUnits()`，没另算。
  - 加三个 testid：`volume-backdrop`、`volume-flow`、`volume-meter-dial-<id>`。
- `src/shell/volumeControl.ts`：`dragBy` 的 `deltaY` 注释改为外层单位，`MOUSE_DRAG_DIVISOR = 200` 不变。单测加一条（向下 40 单位降 0.20、200 单位满量程）。
- 已知偏离按 brief：静音钮键盘焦点环（`outline: 2px`、`outline-offset: 1px`）保留 CSS 像素。SVG 里 `transform-origin: 50px 50px` 是 viewBox 用户空间的圆心，不是长度，随圆盘缩放，没改。

## 回归

| 范围 | 提交 | 结果 |
| --- | --- | --- |
| 本机 `--gpu`，新 spec（并入前，5 条） | `5bd73dbc` | 5 passed（`64-green-local-premerge.txt`） |
| 远端，新 spec ×3 | `5bd73dbc` | 15 passed（`64-green-remote-x3-fda8e2d6.txt`） |
| 远端，存量 `38f` `43m` `44e` `32b` `49y` | `5bd73dbc` | 93 passed（`64-regress-remote-fda8e2d6.txt`） |
| 远端，`64` `38f` `44e` `43m` `49y` | `6e1563fd`（并入后） | 82 passed（`64-merged-remote-cb07dcb9.txt`） |
| 远端，`64`（7 条）`44e` `38f` | `76acbc36`（光晕修后） | 38 passed（`64-green-glow-remote-050d3c72.txt`） |
| 远端，`64`（7 条）`44e` `49y` `38f`（最终提交，并入集成分支 `e92f3848` 之后） | `3d9c16b4` | 40 passed（`64-final-remote-24070d54.txt`） |
| 单测 | 并入后 | `volumeControl` 38 → 39 条全过；整体见下 |

本机没有做并入后的复跑：本机浏览器锁前面排了 13 个槽位，改用远端对并入后的提交跑；并入带进来的改动没有碰音量浮层、`app.css` 的音量相关令牌或 `screenUnits`。远端 Linux + NVIDIA 与本机读数不同时以本机为准；这条 spec 量的是 `getComputedStyle` 与 `data-value`，本机（并入前）与远端都过。

受影响的 spec 面：`tests/38f-global-actions.spec.ts`、`tests/43m-songselect-keyboard-traversal.spec.ts`、`tests/44e-ui-sounds-overlays.spec.ts`、`tests/32b-settings-reach-game.spec.ts`（读音量浮层）、`tests/49y-settings-drawer-scale.spec.ts`（共用 `--s1` 与浮层叠放）、`src/shell/volumeControl.test.mts`、`src/designTokenUsage.test.mts`（登记了 `VolumeOverlay.svelte`）。

## check

并入集成分支最新提交（`6e46cfc7`，合并提交 `590c7d72`）之后在本机 `npm run check`：退出 0，9247 / 9247（并入 `e92f3848` 之后的那一次同为 9247 / 9247）。末尾 20 行：`check-tail20.txt`。

## impeccable

`impeccable detect --json src/shell/VolumeOverlay.svelte`：`[]`（0 发现，两次：光晕修前与修后都跑过，输出 `64-impeccable-VolumeOverlay.json`）。静态模式只覆盖一部分规则，「零发现」不等于通过了版式检查。

## 视觉三轮（本机 `--gpu`，`tools/local/shot.mjs`，PNG 在 `64-shots/`，我逐张看过）

脚本：`64-shots/vol-round1.mjs.txt`、`vol-round23.mjs.txt`。

- 第 1 轮（呼出浮层、鼠标停在 Music；Master 滚到 MAX 的圆盘特写；呼出浮层同时开着设置抽屉；1024×768 / 390×844 / 1920×1080，共 9 张）：1024×768 版式与改前一致、标签字号变大；390×844 三个圆 48 / 57 / 48 px，连标签占屏宽约 1/4（改前约 3/4），设置抽屉不再被整片盖住；1920×1080 三个圆 176 / 211 / 176 px，间距、标签与圆心对齐。MAX 的粉色发光在三个视口都随圆盘同比。没发现要改的。
- 第 2 轮（静音态、拖动中；三个视口）：静音钮图标换成「静音」小图标、尺寸 12 × s1；按住 Master 向下拖 0.4 × 200 × s1 px，三个视口都降到同一读数（60 → 18，见下方说明），弧长与数值同步。没发现要改的。
- 第 3 轮（极端视口 2560×1440 / 640×480 / 360×640，浮层 + 抽屉）：Master 直径 281.25 / 93.75 / 52.73 px，渐变底 562.5 / 187.5 / 105.47 px，与官方单位数 × s1 一致；浮层压在抽屉之上，标签叠在抽屉文字上，是本仓原有的层序（`z-index: 64`，本票没动），不是本票引入的。没发现要改的。

三轮里没有发现要改的视觉问题；第 1 轮之后唯一的改动来自自审（`.vm-fill-max` 的发光半径漏了），不是看图发现的：这条 4px 的发光在 MAX 近景里肉眼分不出差别，所以靠新用例而不是靠看图抓出来。

说明：第 2 轮里 60 → 18（降 42 而不是 40）是截图脚本分 6 步移动鼠标造成的——控制器每次累计 ≥ 0.01 就写一次并取整到 0.01，每步多舍入约 0.3 个百分点，与官方 `VolumeMeter.adjustFromDrag`（:345-355）同一机制，三个视口读数相同，说明按 s1 换算本身没有偏差。e2e 里是一次移动，精确降 20。

## 决定与取舍

- `dragBy` 单位换算放在组件而不是控制器：brief 明写「换算由调用方完成，控制器的注释与单测随之更新」。
- 选中发光扩散 2px 是本仓自画的（官方只有半径 10），与光晕半径一起按 s1。
- 新用例的容差：几何 ±1 px（brief），光晕 ±0.5 px（它们的半径本身只有 1.5 – 14 px，±1 在 390×844 下抓不到 4px 没缩放的情况）。
- 遇到的远端环境毛病（与本票无关，记给 leader）：① 同一会话里两个 `<remote-runner>` 并发提交时，其中一个（标签 `c-vol-green64x3`）在槽位 3 上检出了别段的提交 `be10efd6`（c-ins5 的临时提交），报 `No tests found`；单独重提（`c-vol-green64x3b`）正常。② 槽位 5 上跑到过 `端口 42090 已被占用，换一个`，`rc=2`，重提后正常。③ 本机浏览器锁队列最长时我前面排了 13 个槽位，单次排队超过 1 小时。

## 范围外发现（leader 开票）

1. 通知托盘不随 s1：`src/shell/NotificationTray.svelte:296-297`（`width: 320px; padding: 20px`）等固定 px。官方 `NotificationOverlay` 加在 `rightFloatingOverlayContent`（`OsuGame.cs:1204-1208`，与 `leftFloatingOverlayContent` 同在外层 `ScalingContainer` 里，:1147-1148），宽度 `NotificationOverlay.cs:38` `WIDTH = 320` 为外层单位。窄视口下与 64 同类。
2. 设置变更提示条不随 s1：`src/shell/OnScreenDisplay.svelte:108-109`（`height: 110px; min-width: 240px`）、:139（`padding: 10px 24px 15px`）、:179-180 等固定 px。官方 `OnScreenDisplay` 经 `loadComponentSingleFile(onScreenDisplay, Add, true)`（`OsuGame.cs:1202`）加在 `OsuGame` 内容里，高度 `OnScreenDisplay.cs:46` `Height = height_contracted`，为外层单位。
3. 说明：`Toolbar.svelte` 已经按 s1（14 处 `var(--s1)`），不在此列。

这两条都是与 64 同一个根因（外层 `ScalingContainer(Everything)` 里的浮层只在 1024×768 下比例对），本段按 brief 的 Out of scope 没有动。
