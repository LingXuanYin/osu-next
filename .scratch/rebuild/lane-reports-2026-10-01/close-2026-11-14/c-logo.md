# c-logo（223）报告：共享 logo 交接期间不再逐帧写布局量、逐帧重光栅

分支 `impl/c-logo`。改了产品代码：`src/screens/sharedLogo/SharedLogo.svelte`、`src/screens/menu/MenuLogo.svelte`、`src/screens/menu/LogoVisualiser.svelte`（各一处 `will-change`）。
新 spec `tests/223-shared-logo-handoff-raster.spec.ts`。三份存量测试改了「logo 看得见的尺寸」从哪个元素读（见「受影响的存量测试」）。证据在 `c-logo/223/`。

## 结论（先说没达到的）

1. **验收里「204 结算页用例远端 ×20 全绿」没有达到：19/20**（同一时段、同一负载的对照见 §四）。
   - 改前 `d45ddb3d`：3/20 红，40 个暖档轮次里 6 个有超 2 帧的间隔。
   - 改后 `e16f4f88`：1/20 红，3/40 个轮次；另一次（`55561236`）也是 1/20 红，4/40。
   - 同一提交只藏掉共享 logo（`977bee5d`，219 的 nl 做法）：0/20 红，1/40。
   - 也就是说，logo 这一份大头已经去掉，但改后与藏掉 logo 之间还差 2–3 个轮次。40 个轮次里 3 对 1，样本小，分不清是 logo 的残余还是噪声；见 §五。
2. **logo 交接期间不再逐帧重排、逐帧重光栅**：先红用例改前远端 6/6 红、改后远端 ×5 + ×5 全绿（§三）。
   - 结算页 → 选歌页：logo 层有光栅的帧从 55–57 帧里 42–46 帧，降到 2–3 帧；布局量写入 8–11 帧 → 0。
   - 主菜单 → 选歌页（交接时钟放慢到 1/4）：97–99 帧里 66–72 帧 → 84–96 帧里 4–6 帧；布局量写入 67–71 帧 → 1。
3. 加法混合（D28）不受影响：`05b-r11-blend-additive`、`05b-r11-d28-arms`、`43j-logo-fade-additive`、`43j-songselect-mods-panel` 的 LOGO 一条远端全绿，本机也绿。
4. 交接中途的画面与改前一致（DPR 1 / DPR 2 三轮截图，§六）。

## 一、核对（brief 的说法对当前代码与官方）

| 说法 | 结论 |
| --- | --- |
| `SharedLogo.svelte:7-9`、`:323-326` 每帧把圆心、直径写成 `left / top / width / height` | 成立（`d45ddb3d`）。`render()` 每帧比较后写 `left / top / diameter`，`diameter` 同时作为 prop 传进 `MenuLogo`，外发光、字号、Impact 环宽、三角纹缩放、频谱路径都跟着逐帧变 |
| 交接期间十几个子层每帧重光栅 | 成立，本机改前读数：主菜单 → 选歌页 1 s 窗口里 28 帧有 28 帧在光栅 logo 的层，结算页 → 选歌页 32 帧里 24 帧（`c-logo/223/runs/local-ab2-before.json`）。改前读数里交接走完之后（750–976 ms，布局已不再变）logo 的层仍每帧光栅（`runs/local-ab1-before.json`）；推断来源是节拍 / 振幅的缩放（`setMotion()` 逐帧写 `.menu-logo-visual` 的 `transform`，层没有固定光栅比例），改后这一段没有了，但没有单独隔离验证 |
| 官方 `SongSelect.cs:768-785` 是 `ScaleTo(logo_scale, 240, OutQuint)` 加页脚跟踪 | 成立（`pinned-b11b274d`，`:784-785` FadeIn / ScaleTo，`:776` `StartTrackingLogo(logo, 400, OutQuint)`）；`MainMenu.cs:278-297` 同理只有变换 |
| D28：祖先不得成为层叠上下文；混合元素自身带 transform 仍对父层叠上下文做加法 | 成立。现有代码已经把节拍变换写在 `<svg>` 自身上（`MenuLogo.svelte` 117 注释），`05b-r11` / `43j-logo-fade-additive` 一直是绿的，这条做法有存量证据 |
| 交接时序与曲线不变 | 本票没有碰 `logoHandoff.ts` / `logoLayer.ts`；`__owLogoFrame` 的读数（圆心、直径、缩放、透明度）逐字不变，变的只是写进 DOM 的方式 |

## 二、改法

- `.shared-logo` 的 `left / top / width / height` 改成「布局基准」，只在三种时候换：第一帧；logo 要变大（`scale() > 1` 会把已光栅的纹理放大发虚，所以一次换到这段动画的终点直径，即持有者的静止直径，之后只缩不放）；连续 3 帧圆心、直径不变（停稳，换成静止值，变换回到恒等）。
- 这一帧与基准的差写成 `translate() scale()`，由 `MenuLogo.setPlacement()` 写在三个叶子自己身上：按钮（球、字样、Impact、命中区都在里面）、频谱环的 `<svg>`、ripple 圆盘。三者的变换原点都是包裹层中心，同一串变换对三者是同一个几何。包裹层与 `.shared-logo` 都不带变换，D28 的约束不变。
- `.menu-logo-visual`、`.menu-logo-ripple-disc`、`.logo-visualiser` 加 `will-change: transform`：光栅比例固定，交接的缩放与节拍、振幅的缩放都只换变换，不按新比例重光栅（官方是同一张纹理随 `ScaleTo` 缩放）。三者原本就有 `transform`，本来就是层叠上下文；`<svg>` 与圆盘是混合元素自身，`.menu-logo-visual` 不在频谱环的祖先链上。
- 拖动位移按基准直径换算（它在 `setPlacement()` 的缩放里面），屏上位移与改前相同。
- 所有随直径变的量都与直径成正比，按基准排版再整体缩放，画出来与按实际直径排版相同。写死 px 的两处（球的内高光 `--shadow-inset-highlight`、字样投影 `0 2px 6px`）在交接途中跟着缩放，停稳后回到原 px：官方整张 logo 是一张纹理，本来就是这样缩放的。

## 三、先红与改后（`tests/223-shared-logo-handoff-raster.spec.ts`）

读法：DPR 2、1280×720。从交接动作起一个窗口（结算页一条 1 s，主菜单一条 2.5 s 并把交接时钟放慢到 1/4），
- 布局：每个 rAF 读 `.shared-logo` 与 `.menu-logo-wrap` 的内联样式，数变了的帧；`ResizeObserver` 数球的布局尺寸变了几次。判据各 ≤ 3。
- 光栅：trace 的 `RasterTask` 按 cc 层归到共享 logo 子树（层与节点的对应在窗口前后经 `LayerTree` 取，开着它帧率会掉到 10 fps），数有光栅的帧。判据 ≤ 8。
- 测量前冻住与交接无关、自己逐帧在动的三样：频谱环振幅、球面三角纹、节拍 / 振幅缩放。
- 三角纹渐变蒙版（`Triangles.svelte` 的 `.plane.ramp`）单列，不进判据：它是 cc 的蒙版层，光栅比例总是跟着理想比例走，缩放每变一次就重画一张渐变（每次 0.0x ms）。
- 停稳之后另核：包裹层宽 = 直径、中心 = 圆心、按钮没有残留变换。
- 主菜单一条为什么放慢：远端选歌页挂载那几帧很长，实时 1 s 里只有 10–14 帧。实时跑的话改前 7–8 帧、改后 4–5 帧，分不开（`runs/remote-c-logo-red3.txt`、`remote-c-logo-green5.txt`）。

| 运行 | 提交 | 主菜单 → 选歌页（光栅帧 / 帧，布局帧） | 结算页 → 选歌页 | 结果 |
| --- | --- | --- | --- | --- |
| 远端先红 ×3 | `8f4564a5`（临时分支 `tmp/c-logo-red`：改前代码 + 新 spec） | 66–72 / 97–99，67–71 | 44–45 / 55–57，9–11 | 6/6 红 |
| 远端改后 ×5 | `e16f4f88` | 5–6 / 84–94，1 | 2 / 54–57，0 | 10/10 绿 |
| 本机改前 / 改后（`ab3`，1/4 时钟之前的版本） | 换文件对照 | 26/27 → 4/28 | 24/33 → 2/33 | 红 → 绿 |
| 本机（并入 `2a3770ad` 后的 `217b05b9`） | | | | 绿，见回归 |

改后剩下的那几帧都是事件，不是逐帧：变换开始那一帧（按钮从无变换到有变换，换层叠上下文）、换基准那一帧、持有者交换那一帧、节拍效果（ripple 与冲击环的不透明度从 0 起跳时重画一次）。读数在 `runs/remote-*.txt` 的 `tl=`（帧序号 @ 相对动作的毫秒：层）。

远端改后第一轮（`55561236`）还抓到一个缺陷：停稳后与基准差不到 0.01 px（换基准的门槛）时，按钮留着 `scale(1.00004)`。`e16f4f88` 改为这时写恒等。

## 四、204 结算页用例远端 ×20（同一时段并行）

| 提交 | 说明 | 红 | 暖档轮次里有超 2 帧间隔的 |
| --- | --- | --- | --- |
| `d45ddb3d` | 改前 | 3/20 | 6/40 |
| `55561236` | 改后（停稳残量修复之前） | 1/20 | 4/40 |
| `e16f4f88` | 改后 | 1/20 | 3/40 |
| `977bee5d` | 改后 + 藏掉共享 logo（临时分支 `tmp/c-logo-nl`，只改 204 的 setup） | 0/20 | 1/40 |

`e16f4f88` 那一次红：第二个暖档轮次露面后第 5 个间隔 116.6 ms（`runs/remote-c-logo-204-cur.txt`）。

## 五、没达到的那一截（交 leader）

- 改后仍比藏掉 logo 多 2 个轮次。结算页这条路径上，logo 在露面后约 60–100 ms 有一次整组重画：选歌页恢复时 logo 从隐藏变可见（`visibility: hidden` → 可见，`logo.Hide()` 后 `FadeIn(240)`，`SongSelect.cs:778-784`），同一帧变换开始。这一次 24 个三角形与球、环全部重画、重光栅，是 trace 里结算页一条唯一一帧「整组」光栅（`tl` 里 `@200–260ms` 那一项）。
- 去掉它的方向：隐藏时不让 logo 的分块被丢掉（例如隐藏改为在各叶子图层上 `opacity: 0` 并给它们合成层，或在恢复的前一帧先让它可见、透明度 0），让露面那一帧只改不透明度。这改的是 49w 的焦点隐藏规则（`.shared-logo.is-hidden:not(:focus-within)`）与 `MenuLogo` 的透明度写法，有焦点与读屏面的风险，要单独验。
- 我的判断：40 个轮次里 3 对 1 不足以断定这一次重画就是剩下的原因。要定，先用同样的 ×20 成对跑「改后」与「改后 + 隐藏时保留分块」两个变体，再决定要不要做。本票先交现在这版。

## 六、截图三轮（`c-logo/223/shots/`，临时 spec `shots/223-shots.tmp.spec.ts.txt`）

把交接时钟放慢（`__owHandoffClock`），logo 每帧仍在动（不会停稳换基准），截到的就是「变换」这条路径。节拍缩放停住，频谱条灌固定长度，三角纹停在 0。改前（三个产品文件换回基线）与改后同一脚本各跑一次。

1. **第一轮**（时钟 1/50，Initial → TopLevel 80 / 140 ms）：改后的球、三角纹线条、字样、频谱条在 DPR 2 下锐利，与改前同一时刻的图看不出差别。主菜单在 1/50 时钟下闲置收起，后两段没截到，所以改成 1/10。
2. **第二轮**（1/10，TopLevel → Initial 收起 60 / 120 / 200 ms，这是变大的方向，基准一次换到终点再缩小）：键盘 Esc 收起后的焦点环跟着缩放，球边与线条不发虚，与改前一致。
3. **第三轮**（主菜单 → 选歌页 60 / 120 / 240 ms 与停稳，DPR 1 与 DPR 2）：位置、大小、透明度、层次与改前一致；停稳后在页脚的样子相同。
- 逐像素差（`shots/pngdiff-before-after.txt`）：同一时刻、尺寸相同的几对平均差 0.13–0.79（满量 255），停稳态 0.4–0.6。尺寸不同的几对是取图时刻差了几毫秒（clip 跟着直径变），看图无差别。
- 交接中途写死 px 的球内高光与字样投影随缩放变细，停稳后复原（官方整张 logo 是一张纹理随 `ScaleTo` 缩放，同构）。

## 七、受影响的存量测试与回归

改过的三份存量测试只换了「logo 看得见的尺寸」从哪读：`.menu-logo-wrap` 在动画途中是布局基准、不跟着变，改读按钮 `menu-logo` 带变换的盒子。
- `tests/05d-main-menu-expand-delay.spec.ts:116`、`tests/155-logo-click-stall.spec.ts:65`、`tests/helpers/toolbarShowProbe.ts:95`（163 / 169 / 170 / 182 用）。

远端回归 `55561236`，22 个条目（`runs/remote-c-logo-reg-a.txt`）：111 passed，1 failed。
- 条目：05b-r11-blend-additive、05b-r11-d28-arms、43j-logo-fade-additive、43j-songselect-mods-panel:1410、05e、05d、155、117、134、49w、49x、05b-menu-kiai-visualiser、182、187、129、177、204:153、163、169、170、131、05f。
- 红的是 `05f-main-menu-fill-shadow.spec.ts:530`（U10，回车后第一个宏任务里设置按钮的白层 0.29 < 0.8）。单独 ×5：改前 `d45ddb3d` 5/5 红，改后 5/5 红（`runs/remote-c-logo-u10-*.txt`），是既有问题，与本票无关（范围外第 2 条）。

本机（并入集成分支 `2a3770ad` 之后的 `217b05b9`）：
`node tools/local/e2e.mjs c-logo 42903 --gpu tests/223-shared-logo-handoff-raster.spec.ts tests/05b-r11-blend-additive.spec.ts tests/43j-logo-fade-additive.spec.ts tests/05e-shared-logo-handoff.spec.ts`：19 passed（`runs/local-merged-e2e.txt`）。本机是 RDP 会话 32 Hz、D3D11 独显；远端 Linux + RTX 4090 D、60 Hz。两边的方向一致，帧数按各自帧率。

## 八、门禁

- `npm run check`：并入 `2a3770ad` 后退出 0，svelte-check 1646 个文件 0 错误 0 警告，单测 9813/9813，tools 9/9（`c-logo/223/check-tail-merged.txt`）。
- impeccable `detect --json`（SharedLogo.svelte、MenuLogo.svelte、LogoVisualiser.svelte）：`[]`。

## 九、范围外发现

1. **共享 logo 恢复露面那一帧整组重画**（`src/screens/sharedLogo/SharedLogo.svelte` 样式 `.shared-logo.is-hidden:not(:focus-within) { visibility: hidden }`）：隐藏期间分块被丢，露面那一帧球、三角纹、环全部重画重光栅。可能是 204 剩下那 1/20 的来源，见 §五。官方 logo 隐藏只是 `Alpha = 0`（`OsuLogo` 的 `Hide()`），纹理留着。
2. **`tests/05f-main-menu-fill-shadow.spec.ts:530`（U10）单独跑必红**：远端 `d45ddb3d` 与改后各 ×5 都是 5/5 红，读数「回车后第一个宏任务里白层 0.29」；整文件跑时多数轮次是绿的，像是依赖前面用例留下的状态（顺序依赖）。
3. **三角纹渐变蒙版层随缩放逐帧重画**（`src/shell/Triangles.svelte` `.plane.ramp { mask-image }`）：cc 的蒙版层不吃 `will-change` 的固定光栅比例，交接与节拍缩放期间每次比例变都重画一张渐变。每次只有 0.0x ms，记一笔，不急。
4. **球面三角纹是 24 条 CSS 动画、每帧重画**（177 已记，`Triangles.svelte:174` 的 `tri-rise`）：本票的 spec 测量前把它们停住；它们本身仍是每帧的重画来源。

