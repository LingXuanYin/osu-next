# 21e：实况失败演出的画面（追加票）

**Status:** done

**阻塞于**：**21b-1**（同改 `src/screens/Gameplay.svelte`，串行）。**性质**：观感 parity（失败时的画面反馈）。**起因**：21b-1 第一阶段实现方查出，leader 读官方源码核实（2026-10-27，DEBTS **D285**；21b 票面「21b-1 第一阶段审查」裁定 h）。

## 现象

- 本仓实况失败时只有音频与时钟的斜坡：`src/screens/gameplayFailSequence.ts` 管滤波与音量，21d 让游戏时钟随音轨频率减速。
- 画面上，物件只是随时钟越走越慢直到停住，没有别的变化。2.5 s 后失败层弹出（21b-1）。

## 官方（leader 已核，`pinned-b11b274d`，`osu.Game/Screens/Play/FailAnimationContainer.cs`）

`Start()`（`:111-153`）里的画面部分，`duration` 是 2500 ms：
- **物件掉落**：场上活着的每个物件，嵌套 playfield 里的也算（`:194-219`）：
  - 从失败时刻起算，在 `duration` 内线性地转到 −90°～90° 之间的一个随机角度、缩到原来的一半、向下移 400（`:221-229`）；
  - 之后才活过来的物件，每帧补套一次（`Update()`，`:182-190`）；
  - 物件的判定状态变了，重新套一次（`:214-215`）。
- **物件层淡出**：`duration / 2` 内淡出（`:133`）。
- **红闪**：开着「血量低时让游玩区闪红」（`FadePlayfieldWhenHealthLow`）时，红色层 1000 ms 内从 1 淡出（`:135-136`）。
- **整个画面**：开遮罩，底下垫一层黑（`:138-145`）；在 `duration` 内缩到 0.85、转 1°，这两项缓动 OutQuart；颜色在 `duration` 内线性淡到灰（`:147-149`）。
- **背景**：60 ms 内变成 `Gray(0.3)`（`:152`），回到选歌页时由选歌页复原。
- **演出中按返回键**：`FinishTransforms(true)`（`osu.Game/Screens/Play/Player.cs:650-653`），以上全部直接跳到终态。21b-1 已经接好这条路径的音频部分。
- **回放不做这些**：官方回放的失败指示器（`osu.Game/Screens/Play/ReplayFailIndicator.cs`）只有指示器自己的动画，没有游玩区的画面效果，27-2 已照它做了。spec 故事 270 写的「画面同样重现变灰」与官方不符，以官方为准。

## 要做

1. 照上面逐项实现，参数照官方。四个模式都要：物件掉落作用在各模式渲染器的活物件上。
2. 演出中按返回键：画面直接跳到终态，与 21b-1 的音频终态走同一个入口。
3. 重试、退出之后，新的一局从干净的画面开始。
4. 红闪：先查本仓有没有对应的设置。没有就不做这一项，写进报告。

## 验收

- 端到端从真实入口（导入 → 开始 → 不按 → 失败），四个模式各一条：
  - 在失败后约 0、1250、2500 ms 读舞台的缩放、旋转、颜色，以及物件的位置、缩放、透明度；
  - 对照官方曲线（OutQuart、线性等）算出的期望值，按帧间隔定容差，写进报告。
- 演出中按返回键：下一帧读到终态。
- 重试之后：画面复原。
- 视觉循环 ≥ 3 轮（`CLAUDE.md`「视觉验证循环」）：失败演出中途与终态都截图，亲眼看 PNG。
- 拔线（在 `mut-copy` 的副本里改，工作树源码不为变异而改）：
  - 去掉物件掉落 → 物件断言红；
  - 去掉画面缩放 → 舞台断言红；
  - 返回键不跳终态 → 终态断言红。
- 检查链退出码 0。

## 不做

- 失败层、失败后的流程、失败音效：21b-1。
- 时钟减速：21d（已关）。
- 回放的失败画面：官方没有，见上。

## 范围追加（2026-10-28，leader）：D316

- 21b-1 已关票，本票的阻塞解除。
- 离开游玩时「先停帧循环再交出」现在只在 `requestQuit` 里（21b-1 b2 段的修复，见 21b 票面「21b-1 b2 段审查与关票」）。把它收成离开游玩的唯一出口：`finishRun` 调 `onFinish` 之前同样先 `cancelAnimationFrame`、断开 resize 观察。
- 同时改正两处注释里「这一刻必然不在游玩里」的说法：`src/skin/currentSkin.ts` 的 `setSkinApplyDeferred`、`src/App.svelte:558-560`。`GameplayMenu` 淡出的 200 ms 里 `Gameplay` 还挂着。
- 验收：看回放失败之后暂停，在暂停层开着时对「前往结算」派一次点击（读屏点击的等价物），皮肤恢复挂起的情况下不出页面错误。拔线：去掉 `finishRun` 里新加的停止，要红。

## 派发（2026-10-28，leader）

- 第一阶段只读，haiku max，工作树 `.claude/worktrees/21e`（`lane/21e`，起点是集成分支 `e38c920` 之后的这一次提交）。交规则表与设计，leader 审过再派实现，[brief](../lane-reports-2026-10-01/21e-evidence/seg1-brief.md)。
- 只读是因为物件掉落要碰四个渲染器，其中 `TaikoPlayfieldRenderer.ts` 归 18g、`ManiaPlayfieldRenderer.ts` 归 39h，两张的第二阶段都在排队。先定钩子落点，把这两个文件的改动收到最小。
- 不开浏览器。

## 第一阶段审查（2026-10-28，leader）

实现方报告：[seg1-report.md](../lane-reports-2026-10-01/21e-evidence/seg1-report.md)，笔记 [seg1/](../lane-reports-2026-10-01/21e-evidence/seg1/)。只读，工作树没有改动。规则表与改动清单接受，下面是裁定与分段。

leader 回源核过（`pinned-b11b274d`、`pinned-framework-2026.629.0`）：
- `FailAnimationContainer.cs` 全文（`:1-231`）：
  - 内容层居中（`:57-62`），开遮罩，最底下垫黑（`:138-145`）；
  - 缩放 0.85、旋转 1°，OutQuart；颜色线性淡到 `Color4.Gray`（`:147-149`）；
  - 背景 60 ms 到 `Gray(0.3)`（`:152`）；
  - 物件层 `FadeOut(duration / 2)`（`:133`）；
  - 物件掉落在 `BeginAbsoluteSequence(failTime)` 里（`:221-229`）。
- `Player.cs:309-327`、`:366`、`:438-528`：内容层里有底层（故事板、letterbox、kiai 喷泉）、玩法、叠加层（HUD、休息层、光标、跳过、恢复层、暂停层）。失败层是它的兄弟（`:321-326`），不受影响。
- `Color4.Gray` 是 (128, 128, 128)：osuTK 不在参照树里，取上游 `ppy/osuTK` master（`af742f1a`）的 `src/osuTK/Graphics/Color4.cs:440`。

### 裁定

1. **物件掉落按游戏时间走，自然结束时只走到一半**（实现方未决 1）：
   - 照官方。物件的变换挂在游戏时钟上；21d 让游戏时钟在 2500 ms 墙钟里线性降到 0，游戏时间只走 1250 ms（`G(w) = w − w² / 5000`）。所以演出自然结束时，物件停在进度 0.5。
   - 演出中按返回键（`FinishTransforms(true)`）才把物件跳到进度 1。
   - 票面「官方」一节写的「在 `duration` 内线性地转到」说的是变换本身，没错；「验收」读数的期望值按 `G(w)` 算。
   - 物件层淡出同样挂在游戏时钟上，1250 ms 游戏时间正好在墙钟 2500 ms 走完，所以自然结束时物件层透明度是 0。
2. **变灰是乘色**（未决 2）：
   - 照官方，乘 `128 / 255`，线性。Pixi 的容器 tint 沿父链相乘，用它；不用 `ColorMatrixFilter`。
   - HUD 等 DOM 叠加层用 CSS `filter: brightness()`，同一个乘子。
   - 官方在线性空间相乘，Pixi 与 CSS 在 sRGB 里乘，差的是像素值，结构一致，不追。
3. **加 `contentRoot`，批准**（未决 3）：`GameplayScene.ts` 不在票面列的范围里，这一项并进本票。
   - 把 `under`、`playfieldRoot`、`over` 收进去；背景 `backdrop.root` 留在外面，照官方，背景不在内容层里。
   - 遮罩与垫黑只在失败开始时加，平时不开模板缓冲。
4. **红闪要做，推翻票面「要做」第 4 条**：
   - 官方这个设置默认开（`osu.Game/Configuration/OsuConfigManager.cs:151`）。本仓没有这个设置，产品就该照默认行为走，不是不做。
   - 红色层是内容层的兄弟（`FailAnimationContainer.cs:93-100`），不缩放、不变灰，盖在 HUD 上面：红 0.6、加法混合，1000 ms 从 1 线性淡出（`:135-136`）。
   - 同一个设置还管着游玩中血量低时的红边（`osu.Game/Screens/Play/HUD/FailingLayer.cs`，`HUDOverlay.cs:124`），本仓也没有，登记 **D318 → [07b](07b-hud-argon-alignment.md)**。
5. **重开时的定时器「缺口」不成立**：
   - `canRestartFrom` 只放行 `paused`、`failed`（`src/screens/gameplayPlayState.ts:249-251`）。
   - `failing` 只有两个出口：定时器到点（消耗掉它），或返回键（`finishFailAnimation` 清掉它）。
   - 所以重开时它不可能还挂着，不用改。
6. **mania 的物件不淡出**：mania 的音符在嵌套的 stage 里（`ManiaPlayfield.cs:80`），顶层 `HitObjectContainer` 是空的，`:133` 的淡出淡的是空层。落到 mania 那一段再回源核实，照官方做。

### 分段

物件掉落要碰四个渲染器。`TaikoPlayfieldRenderer.ts` 在 18g、`ManiaPlayfieldRenderer.ts` 在 39h，两张的第二阶段都在浏览器通道里排着。所以分三段，同一条 `lane/21e`，串行：

- **1b-A1（现在派，haiku max，不开浏览器）**：画面一层与 D316。
  - 内容：`contentRoot` 的缩放、旋转、变灰、垫黑、遮罩；DOM 叠加层同步；背景 `Gray(0.3)`；红闪；返回键跳终态；重开复原；D316 收成一个出口；两处注释；只读钩子；spec 只写不跑。
  - [brief](../lane-reports-2026-10-01/21e-evidence/seg1b-a1-brief.md)。
- **1b-A2（A1 审过之后）**：物件掉落与物件层淡出的公共部分，加 osu、catch 两个渲染器。
  - osu 的滑条与转盘现在没有逐物件的容器，要在对象池里改结构。档位到时候按 A1 的结果定。
- **1b-B（18g、39h 并进集成分支之后）**：taiko、mania 两个渲染器。

第二阶段（开浏览器）在 A2 之后跑一次画面与 osu、catch，B 之后再补 taiko、mania。

## 1b-A1 审查（2026-10-28，leader）

实现方报告：[第一轮](../lane-reports-2026-10-01/21e-evidence/seg1b-a1-report.md)、[补做](../lane-reports-2026-10-01/21e-evidence/seg1b-a1-fix-report.md)，证据 [seg1b-a1/](../lane-reports-2026-10-01/21e-evidence/seg1b-a1/)。接受，代码提交在 `lane/21e`（`c52a020`）。

leader 审了 diff（`GameplayScene.ts`、`Backdrop.ts`、`Gameplay.svelte` 的接线与钩子、`failVisual.ts`、spec 与 helper），裁定与补做：

1. **入场层改成只挂 `contentRoot`**（实现方报的阻塞，批准改 `src/screens/loader/playerEntryLayers.ts`）：
   - 原来入场层把故事板垫层、玩法根、故事板覆盖层分别挂进自己，会把它们从 `contentRoot` 上摘走，正常进游玩时失败的缩放、旋转、变灰只作用在黑块与遮罩上。
   - 官方是入场（`PlayerLoader` 移动整个 `Player`）包着失败内容层（`Player` 里的 `FailAnimationContainer`），所以入场层在外、内容层在内。
   - 入场层的 pivot 与 position 保留：两层都把屏幕中心映到屏幕中心，合起来是 `c + Ls·Cs·R·(p − c)`，不是两次偏移（实现方原来提议去掉，那样入场缩放会绕左上角）。
   - 新单测 `playerEntryLayers.test.mts` 3 条（层序、`toGlobal` 合成坐标、销毁）；拔线 u2（改回分别挂三个）打红层序与坐标两条。
2. **钩子加 `playfieldInContent`**：沿 `playfieldRoot` 的父链找 `contentRoot`。S1、S4 断言它为真，堵住同类问题。
3. **容差改成一整帧**：页面 rAF 里读钩子时，产品的帧循环可能还没跑这一帧，读到的是上一帧的值。实现方据此把各断言的判定窗改成 `[e − dt, e]`。
4. **`GameplayScene` 的单测拔线补做**：u1a（`setFailContent` 不写缩放）、u1b（`beginFail` 不挂遮罩）各红 1 条。第一轮说副本里解析不到 `pixi.js` 是误判，实现方已更正。

检查：检查链 EXIT 0，`node --test` 4193/4193；逐文件 `failVisual` 7/7、`Backdrop` 22/22、`GameplayScene` 22/22、`playerEntryLayers` 3/3。

第二阶段（开浏览器）要直接看的，本段只有读码：
- spec S1–S5 没跑过。
- 故事板图层开了 render group（`layerRenderGroups`），`contentRoot` 的 tint 能不能乘进去，截图时看。
- 红闪的加法混合；`.hud` 与内容层同一帧写入（S1 的 `.hud` 段假定了这一点）。
- 读数滞后一帧是按 rAF 注册顺序推的，看注解里的 `frame-interval-median-ms` 与 e 的分布。

### 1b-A2 派发

[brief](../lane-reports-2026-10-01/21e-evidence/seg1b-a2-brief.md)，sonnet xhigh（理由写在 brief 头：osu 对象池改结构、catch 按父物件分组）。leader 回源核过的两点：
- **catch 的物件被套用之后停止随滚动下落，原地下移 400**（2026-10-28 更正：派发时写成「只转、只缩，不往下掉」，是 leader 读错了帧内顺序；实现方回源读出，leader 复核）：`CompositeDrawable.cs:907-949`（`pinned-framework-2026.629.0`）里 `UpdateAfterChildrenLife()`（`:920`）在子物件的 `UpdateSubTree()`（`:924-936`）之前跑。滚动容器先写滚动轴的坐标（`ScrollingHitObjectContainer.cs:181-193`、`:281-289`），物件自己的 `MoveTo` 后写整个 Position，没到终点之前每帧重写。所以被套用的物件位置冻结在套用那一帧，再按进度下移 400。osu 的物件容器不滚动，下移 400 同样生效。
- **果实串、香蕉雨整串绕物件区左边缘、开始时刻那一高度转**（`DrawableJuiceStream.cs:22-23`、`DrawableBananaShower.cs:22-23`、`DrawableCatchHitObject.cs:32`、`ScrollingHitObjectContainer.cs:262-268`）；分组用既有的 `indexInBeatmap`。滑条绕滑条头（`DrawableSlider.cs:273-274`），圆与转盘绕中心。

## 1b-A2 审查（2026-10-28，leader）

实现方报告：[seg1b-a2-report.md](../lane-reports-2026-10-01/21e-evidence/seg1b-a2-report.md)，证据 [seg1b-a2/](../lane-reports-2026-10-01/21e-evidence/seg1b-a2/)。接受，代码提交在 `lane/21e`（`c50e50e`）。

leader 审了 diff（`failDrop.ts`、`failDropHook.ts`、两个渲染器的套用与复原、`Gameplay.svelte` 的接线、spec 与 helper），结论：

1. **catch 冻结再下移**：照更正后的官方做。套用那一帧冻结枢轴，之后位置 = 冻结枢轴 + (0, 400 × 画布缩放 × p) + s·R(θp)·(这一帧的原位置 − 这一帧的枢轴)。单测 u4（去掉下移、枢轴照常随滚动）打红 3 条。
2. **osu 物件层结构**：滑条拆成主体容器（物件层最底）与部件容器（最上），转盘一个容器。叶子绘制顺序与改前一致，单测按叶子类型序列比对。回池复原变换，不清纹理、几何引用。
3. **只淡物件层**：catch 的接盘、盘上的果实、掉落的果实、命中光效、残影都不淡，单测逐层断言；u5（淡出带上盘上的果实）打红。
4. **重开靠重建渲染器**（`Gameplay.svelte` `requestRestart` 里 `dispose` 旧的、`createModeRenderer` 新建），不调 `setFailDrop(null)`。
5. **S4 的 catch 夹具 x 从 256 改成 40**：原来的夹具接盘站在原地就接得住，不会失败。接受。
6. **spec 从 `src` 引 `createOsuPlayfieldTransform`**，用来把 osu px 的枢轴换成画布坐标。它不是被测对象（被测的是掉落的套用），接受。

检查：检查链 EXIT 0，`node --test` 4227 通过；逐文件 `failDrop` 21/21、osu 6/6、catch 7/7；单测拔线 u1–u5 全红。

第二阶段要直接看的，本段只有读码或推断：
- S6、S6b、S7、S8 没跑过；spec 层的拔线没跑。
- 自然播完时物件进度 0.5、物件层透明度 0：按 21d 的减速曲线推出，终点容差 0.03、0.05 没校准。
- 香蕉雨：分组规则覆盖它，夹具里没有，没测。
- 失败期间改窗口大小：补画帧用同一个游戏时间再套一次，推断幂等，没有用例。

## 第二阶段派发（准备好，2026-10-28，leader）

[brief](../lane-reports-2026-10-01/21e-evidence/seg2-brief.md)，haiku max，浏览器通道（README 队列里排在 32c 第二阶段之后）。内容：跑 spec 与 `--repeat-each 3`；spec 头注释里每根拔线在浏览器里各跑一次；视觉循环至少三轮，含故事板一张；回归按改动面分五组。派发前 leader 先把集成分支并进 `lane/21e`。

## 1b-B 分拆与 1b-B1 派发（2026-10-29，leader）

18g 已并进集成分支（`a02c0cf2`），39h 还在浏览器队列里。1b-B 拆成两段：

- **1b-B1 taiko**（[brief](../lane-reports-2026-10-01/21e-evidence/seg1b-b1-brief.md)，haiku max，不开浏览器）。派发前 leader 把集成分支 `<pruned>` 并进 `lane/21e`（`99fac4f8`）。
- **1b-B2 mania**：等 39h 并进集成分支之后再派。

leader 回源核过的 taiko 要点（`pinned-b11b274d`）：
- 小节线在 `BarLinePlayfield` 里，没有 `AddNested`（`TaikoPlayfield.cs:47-52`），不掉、不淡；判定文字、鼓卷飞出物、命中光效各在自己的容器里（`:110`、`:149-157`），也不淡。本仓的判定文字现在挂在物件层里，这一段挪到物件层之后的新层。
- 打击音符、摇铃、鼓卷都绕头部圆心：`DrawableTaikoHitObject<T>` 只覆盖了 `OriginPosition` 的 getter，恒为 `(DrawHeight/2, DrawHeight/2)`（`DrawableTaikoHitObject.cs:129`）；`DrawableDrumRoll.Update` 赋的 `(DrawHeight, DrawHeight)`（`DrawableDrumRoll.cs:181`）写进基类字段，读不出来（`osu-framework` `Drawable.cs:1159-1181`）。实现方动手前再核一遍继承链。
- taiko 横向滚动，被套用的物件同 catch 一样冻结在套用那一帧再下移 400（单位换算见 brief）。

### 1b-B1 中途裁定（2026-10-29，leader）

实现方读完源码和本仓渲染器，在动手改代码之前停下，报了一处与 brief 不一致的地方（X1）和两处补充（X2、X3）。笔记在 `lane/21e` 工作树的 `.tmp/21e/evidence/seg1b-b1/notes-1.txt`。

1. **X1 判定文字的层序：照 brief 做（判定文字挪到物件层之后的新层），代理层不在本票做。** 官方判定文字之后还有一层 `topLevelHitContainer`（`TaikoPlayfield.cs:168`），命中的音符与起始前的摇铃代理进去，画在判定文字之上（`DrawableHit.cs:173-175`、`DrawableSwell.cs:187-190`）。这一处与失败演出无关，是命中之后的层序。本仓命中后的变换在 18b 名下（D298），一并交给 18b，登记 **D329 → 18b**。本票只管：判定文字不随物件层淡出、不掉落。
2. **X2 鼓卷用 `applyFailDropAtCentre`**：本仓鼓卷容器的原点就在头部圆心（`TaikoPlayfieldRenderer.ts:1310`），接受。
3. **X3 本仓没有小节线、鼓卷飞出物、命中光效**：小节线与命中光效在 18b 的范围里，本票不管。
4. **命中弹跳中的枢轴**：失败那一刻正在弹跳的音符，枢轴冻在弹跳中的位置，照官方。官方的命中动画写在物件自身上（`DrawableHit.cs:187-191` 的 `MoveToY`、`ScaleTo`），`FailAnimationContainer.cs:209-210` 记下的 `originalPosition`、`originalScale` 是套用那一刻的值，含命中动画的偏移。
5. 下移照实现方核的换算：`400 × barHeight / 200` 画布像素（`TaikoPlayfieldAdjustmentContainer.cs:58`，本仓 `layout.ts:46-54`、`:79-80`）。

接着派一位新的实现方，从 `progress.txt` 与 `notes-1.txt` 接着做 brief 第 2–8 条。

## 1b-B1 审查（2026-10-29，leader）

接手的实现方交了 1b-B1，报告写在返回文本里，证据入库在 [seg1b-b1/](../lane-reports-2026-10-01/21e-evidence/seg1b-b1/)（`progress.txt`、`notes-1.txt`、三根拔线的 diff 与输出、node 探针）。接受，代码提交在 `lane/21e`（`9f597fa6`）。

**leader 复核**
- 读了 `applyFailDrop`、`renderSwell` 的套用与判定文字层的接线。三种物件的枢轴、冻结与下移照票面「1b-B1 中途裁定」。
- **摇铃的缩放相乘是对的**：实现方标了「乘法是自己的选择，没逐行核」。官方判定后的放大与淡出写在皮肤组件里的 `bodyContainer` 上（`osu.Game.Rulesets.Taiko/Skinning/Default/DefaultSwell.cs:169-175`），掉落的 `ScaleTo` 写在 `DrawableSwell` 自身上，父子缩放相乘。本仓两者在同一个容器里，所以每帧用判定后的缩放乘掉落系数。
- **检查链原来红一条**：`TaikoPlayfieldRenderer.size.test.mts:350` 断言 stage 有 4 个子层，判定文字层是第 5 个，是本段的预期变化，实现方按清单没改。leader 改成 5 个，并补断言第 5 层是 `taiko-judgement`（D230 的层序断言照旧）。
- 直接：逐文件复跑 `TaikoPlayfieldRenderer.size.test.mts` 31/31、`TaikoPlayfieldRenderer.failDrop.test.mts` 6/6、`failDrop.test.mts` 21/21；检查链退出 0，单测 4385 全过（`seg1b-b1/leader-chain.txt`）。单测拔线 u1（枢轴每帧重冻）、u2（鼓卷枢轴左移）、u3（判定文字挂回物件层）各自红。
- 只靠推断、第二阶段要看的：S9 没跑过；失败时刻 3562.5 ms 与失败时在场的物件来自 node 探针；自然结束时进度 0.5、物件层透明度 0 依赖 21d 的减速曲线（同 S8）。

1b-B2（mania）等 39h 并入后再派。第二阶段（开浏览器）的 brief 加跑 S9 与它的三根 spec 拔线。

## 第二阶段派发（2026-10-29，leader）

- 32c 关票后浏览器通道交给本票。集成分支 `<pruned>` 已并进 `lane/21e`（合并提交 `4c3ec1b4`，`App.svelte`、`app.css`、`design/_tokens.css` 自动合并）；合并态检查链退出 0，单测 4450 条全过。
- 照 [brief](../lane-reports-2026-10-01/21e-evidence/seg2-brief.md) 与它的「追加」做，haiku max。对照用的集成分支提交是 `<pruned>`。
- 回归加 `32c-settings-drawer`：32c 与本票都改了 `App.svelte`（32c 进入游玩时关抽屉，本票离开游玩的顺序）。

## 第二阶段审查与并入（2026-10-29，leader）

实现方的两次报告落盘在 [seg2-report.md](../lane-reports-2026-10-01/21e-evidence/seg2-report.md)，证据入库在 [seg2/](../lane-reports-2026-10-01/21e-evidence/seg2/)（spec 与重复跑、拔线 e1–e21、回归与集成分支对照、视觉循环四轮的截图 `shots/` 与笔记 `visual/`、检查链节选）。spec 与 helper 由 leader 按路径提交在 `lane/21e`（`fbd65db1`），并进集成分支（`d1cdcd47`）。

**读数（实现方）**
- 整份 spec 12/12；S6b、S9 各 `--repeat-each 3` 6/6；本机独显（D3D11 硬件），帧间隔中位数 31.2–31.3 ms（RDP 会话的 32 Hz）。
- 拔线：e9 以外都红；e21（taiko 静态部件跟着物件层淡出）红在 S9：「e≈1250 bar alpha：失败前 1，实际 0.29」。
- 回归 39 个 spec 红 3 条，都不是本票引入：`16b-s4:510` 两边都红（D320 → 02k）；`39c-skin-manage:113` 在集成分支 `<pruned>` 上同样超时，登记 **D350 → 02k**；`19h-catch-playfield-anchor:178` 一次 worker 崩溃，复跑与集成分支各绿。

**leader 复核**
- 直接：合并态（`d1cdcd47`）检查链退出 0，svelte-check 1210 个文件 0 错误，单测 4450 全过。集成分支自 `<pruned>` 以来没有 `src/`、`tests/` 的改动，实现方在 `lane/21e` 上的浏览器读数就是合并态的代码。
- 直接：亲眼看了第 4 轮 e≈300、900、1250 三张 PNG。滑条本体、转盘、圆都缩小、下移、带角度，随物件层变淡；1250 时只剩转盘与圆。三张右上角都挂着「导入完成」toast，是 D251（38h）的现象，不是本票的。
- 回源：`FailAnimationContainer.cs:194-229` 每帧对活物件套用掉落，判定状态变了再套一次（`:210-212`），即失败之后物件照常判定、照常到寿命离场。滑条本体在 e≈1062 离场，用的是本仓既有的滑条寿命规则（`OsuPlayfieldRenderer.ts:309-311`），不在本票。

**裁定**
1. **taiko 照官方**（第二阶段中途裁定 1）：taiko 打完全图才判失败（`AccumulatingHealthProcessor.cs:14`、`TaikoHealthProcessor.cs:15`），失败那一刻场上没有物件，掉落只能在失败后约 50–140 ms 看到。S9 改成两个窗口里轨道条、判定圈、鼓面不淡、不动，且没有在场物件。
2. **D316 的拔线 e9 没红，登记为偏离，D316 照样核销。** 修复在位、S5 的场景跑过、没有页面错误。去掉 `finishRun` 里的 `stopFrameLoop()` 也不红：帧循环在 `finished` 之后不再排下一帧（`Gameplay.svelte:2247`），点击那一刻最多还有一帧已排好，这一帧在现行代码里没有读到清空的纹理桥。D316 写的风险在这条路上现在触发不到，这一行留作防线。spec 的注释写明是等价变异、读代码的推断（`tests/21e-fail-visuals.spec.ts:374-376`）。实现方写的「不跑帧」不准，准确的说法是上面这句。
3. 视觉第 4 轮：滑条本体在 1250 时已离场，是滑条寿命的规则，本票不改。
4. **还没做的**：mania（1b-B2）等 39h 并进集成分支后派，之后跑 mania 的浏览器一段（S1–S4 的 mania 一条与物件掉落）再关票，D285 那时核销。

## 1b-B2 派发（2026-10-30，leader）

39h 已并进集成分支（`edad7dd2`）。`lane/21e` 的工作树重建后快进到集成分支 `<pruned>`。1b-B2 派出：mania，haiku max，不开浏览器。[brief](../lane-reports-2026-10-01/21e-evidence/seg1b-b2-brief.md)。

leader 回源核过的 mania 要点（`pinned-b11b274d`）：
- **物件不淡出**（「第一阶段审查」第 6 条核实）：淡出只作用在顶层 `ManiaPlayfield.HitObjectContainer` 上（`FailAnimationContainer.cs:133`）。物件都交给了 stage（`ManiaPlayfield.cs:89`），这个容器是空的，由 `Playfield.cs:258-260` 在 `LoadComplete` 里补进子元素。
- **小节线也掉**：`applyToPlayfield` 先递归嵌套的 playfield（`:198`）。小节线在 stage 自己的 `HitObjectContainer` 里（`ManiaPlayfield.cs:97`、`Stage.cs:211`）。这一点与 taiko 不同，taiko 的小节线不在物件容器里。
- **枢轴**：向下滚动时是 `BottomCentre`，向上滚动时是 `TopCentre`（`DrawableManiaHitObject.cs:68-70`），音符、长条、小节线相同。
- **下移**：横屏时缩放 = min(W/1024, H/768)（`ManiaPlayfieldAdjustmentContainer.cs`），画布上是 400 × gameScale 像素。

`ManiaPlayfieldRenderer.ts` 串行链：39h 之后是本段，再往后是 20h 段 3、20b B 段、39k。

## 1b-B2 审查（2026-10-30，leader）

实现方的报告写在返回文本里，证据在 `lane/21e` 工作树的 `.tmp/21e/evidence/seg1b-b2/`，浏览器段跑完后一起入库。提交 `lane/21e` = `74e112da`。

**交付**
- `ManiaPlayfieldRenderer.ts`：
  - 失败那一刻在场的音符、长条、小节线各记一条。小节线按「行 × 2 + 舞台」键控，双舞台各一份。
  - 音符绕底边中点、长条绕头帽底边中点、小节线绕底边中点转、缩、下移 400 × gameScale × p。
  - 不调用 `failObjectLayerAlpha`，`notesLayer.alpha` 恒为 1。
  - 回池时与 `setFailDrop(null)` 时复原。
- `failDropHook.ts`：只加了 mania 的 key、kind 与可选的基础缩放。
- 新单测 10 条。
- spec S10 只写、只过类型检查。夹具的定时点偏移 1000，让小节线落在失败时刻之后还在场。
- 检查链退出 0，单测 5408/5408。拔线 u1–u7 各红（枢轴不冻结、长条绕尾、物件层淡出、小节线不套、撤销剔除豁免、长条子件不复原、下移不乘画布缩放）。

**leader 复核**
- 逐文件重跑：mania 掉落 10/10，taiko 掉落 6/6（共用钩子，没改）。
- 读 diff：套用范围、不淡出、枢轴与出处对上。

**裁定**
1. **套过掉落的物件不按滚动位置剔除**：接受。
   - 官方的物件按生命期在场，判定之后才淡出（`DrawableManiaHitObject.cs:73-85`：Miss 用 150 ms 淡出，Hit 当即淡出），不按画面位置剔除。被冻住的物件在掉落时一直在场，直到它被判定、生命期结束。
   - 本仓 mania 原来是按滚动位置剔除的，这是对生命期的近似。失败中游戏时间还在走，按滚动剔除会把正在掉的物件半路拿掉。豁免之后，游戏时间上的消失（`disappear`）照旧。
   - taiko 不受影响：`TaikoPlayfieldRenderer` 按游戏时间窗口取在场（`renderHit` 的 `appearAt` / `disappearAt`），不按画面位置。实现方说的「taiko 可能有同样问题」不成立。
2. **长条的枢轴取头帽底边中点**：接受。官方向下滚动时长条的 Origin 是 BottomCentre（`DrawableManiaHitObject.cs:68-70`），底边就是头那一端。本仓的头帽锚在顶边、向下画，所以底边是 `headY + headH`。
3. **小节线的裁切**：官方 `Stage.cs:99-112` 的 Barlines mask 只在竖向裁切，范围是舞台的全高，即画面全高。本仓的舞台也占满画布高度，掉出画布底边时同样看不见，所以不另加裁切。浏览器段的视觉循环看一眼有没有画到舞台之外。
4. **判定文字**：本仓 mania 渲染器还不画判定字，由 20h 段 3 加。约束写进了 20h 票面：判定层不受掉落影响、不淡（`Stage.cs:126` 的 judgements 与 HitObjectContainer 并列）。
5. **向上滚动**：本仓还没有滚动方向（D136 → 20b）。向上滚动时，枢轴要换成顶边中点（`DrawableManiaHitObject.cs:70`），登记 **D396** → 20b B 段。
6. **竖屏单舞台的缩放**：官方在宽高比小于 1 且只有一个舞台时，换成 Maximum 策略，并按舞台宽调整目标尺寸（`ManiaPlayfieldAdjustmentContainer.cs:38-54`）。本仓 `createLayout` 只有横屏的式子。
   - 这条不限于触屏设备：桌面浏览器的窗口也可能是竖的，所以不归 spec「触屏本期不进」那一条。
   - 登记 **D397** → 20j 段 B（mania 舞台的版式）。
7. `src/engine/ModeRenderer.ts:44` 的注释还写着「taiko、mania 在 1b-B 实现」，由浏览器段的实现方顺手改成现状。

**浏览器段**：[brief](../lane-reports-2026-10-01/21e-evidence/seg1b-b2-browser-brief.md)，内容是 S10、五根端到端拔线、视觉循环至少三轮、mania 渲染器与失败层的回归。排进浏览器队列 19a，在 05f 第二阶段之后。21e 关票会放开 `ManiaPlayfieldRenderer.ts` 的串行链（20h 段 3 → 20b B 段 → 39k）与 `Gameplay.svelte`，所以排在前面。

## 1b-B2 浏览器段审查（2026-10-30，leader）

实现方的报告写在返回文本里，证据在 `lane/21e` 工作树的 `.tmp/21e/evidence/seg1b-b2-browser/`，关票时入库。

**交付**
- S10 1/1，`--repeat-each 3` 3/3；整份 `21e-fail-visuals` 13/13。spec 没改。
- 端到端拔线 b2e1–b2e5 各红：去掉三处套用、枢轴不冻结、物件层淡出、只去掉小节线、下移不乘画布缩放。
- 视觉循环三轮（1280×720 三张 × 3 轮，第 3 轮另加 1920×1080 三张）：音符、长条、小节线绕各自的枢轴转、缩、下移，不淡；列背景、判定线、按键区只随整屏一层变换；没有画到舞台外。
- 回归 11 个 spec 66/66，独显。检查链退出 0，单测 5412/5412。

**leader 复核**
- 读了回归汇总（11 行 `rc=0`、`unexpected:0`）、检查链末行、工作树 diff（只有 `ModeRenderer.ts:44` 的注释，裁定 7 要的就是它）。
- 读了 `checkManiaDropSample` 与钩子 `failDropSnapshot`，确认下面的缺口成因。

**裁定**
1. **检测缺口：只去掉音符那一处套用，S10 照样全绿**（实现方加跑的变体 b2e1x）。成因在钩子：读数的 `live` = 有枢轴记录且目标一致，而枢轴是套用时才建的，掉落没套上的物件 `live` 为假，被检查函数跳过；「在场」与「套上了掉落」用同一个字段表示。
   - 实现方建议「进度 > 0 且没有冻结枢轴就报错」放在 `live` 判断之前：不采用。失败那一刻记下、下一次渲染之前就回池的物件也是这个状态，会假红。
   - 改法：钩子读数加 `onStage`（物件现在分配着显示对象，与枢轴无关）；检查函数对「在场、进度 > 0、没有冻结枢轴」报错；S10 按种类断言音符、长条、小节线各有在场且进度 > 0 的读数；单测覆盖 `onStage` 的语义。拔线 b2e1x 与新增的 b2e6（只去掉长条）必须红，b2e1–b2e5 在新检查上重跑仍红。
   - 修复轮 F1 交给同一个实现方（上下文还在），浏览器通道不放。
2. 浏览器里的失败起点比 Node 探针晚 19–24 ms，小于一帧（本次实测帧间隔 31.3 ms）：失败在帧里检测，起点取那一帧的游戏时间，官方同样在 `Update` 里检测。不追查。
3. 视觉循环是对照官方源码的行为判断，没有和官方客户端画面对照，照「观感 parity 照结构不照像素」接受。

## 修复轮 F1 审查与关票（2026-10-30，leader）

实现方的报告写在返回文本里，证据入库在 [21e-evidence/seg1b-b2/](../lane-reports-2026-10-01/21e-evidence/seg1b-b2/) 与 [21e-evidence/seg1b-b2-browser/](../lane-reports-2026-10-01/21e-evidence/seg1b-b2-browser/)（修复轮在 `fix1/`；检查链输出入库时裁到首尾）。提交 `lane/21e` = `64b96c3e`。

**交付**
- `failDropHook.ts`：读数加可选字段 `onStage`（物件现在分配着显示对象），与 `live`（套上了掉落）分开；`live` 的注释改成实际语义（渲染的剔除与复原读枢轴记录，不读 `live`）。
- `ManiaPlayfieldRenderer.ts`：`failDropSnapshot` 填 `onStage`，`live` 的取值不变，渲染行为不变。
- `checkManiaDropSample`：在场、进度 > 0、没有冻结枢轴就报错；进度 0 的套用那一帧与回池的物件不报。
- S10：音符、长条、小节线各自要有一条在场且进度 > 0 的读数。
- 单测加一条：`onStage` 在场时为真、删掉枢轴后仍为真（`live` 变假）、回池后为假。

**leader 复核**
- 读了 diff（6 个文件，45 行增、2 行删）；重跑 `ManiaPlayfieldRenderer.failDrop.test.mts`：11/11。
- 读了 S10 `--repeat-each 3` 的 JSON（3 过、0 失败）、整份 `21e-fail-visuals` 的 JSON（13 过）、拔线红表：b2e1x（只去掉音符）与新增的 b2e6（只去掉长条）都红在新检查「在场、进度 > 0，但掉落没套上」上；b2e1、b2e4 改成红在同一条直接检查上；b2e2、b2e3、b2e5 与上一轮同断言。b2e6 的 diff 只注释掉了长条那一处套用。
- 实现方没有对 `onStage` 自身做拔线：它的语义由单测第二种情况直接断言（删掉枢轴后仍在场），不再加。

**并入与关票**
- 并进集成分支 `9f3488ea`。集成分支自 21e 上次并入（`35353847`）以来没有改过 `src/`、`tests/`，并入后 `src/`、`tests/` 与 `lane/21e` 逐字节相同（`git diff 64b96c3e 9f3488ea -- src tests` 为空）。合并态检查链退出 0，单测 5413/5413。浏览器 spec 用的是实现方在同一份代码上的读数，没在合并态重跑。
- 核销 **D285**（四个模式的物件掉落与画面一层都已并入）。D316 已于 1b-A1 核销。
- 验收逐条：四模式端到端（S1–S10，整份 13/13）、返回键跳终态、重试复原、视觉循环（各段各 ≥ 3 轮）、拔线（各段的端到端拔线与单测拔线）、检查链，都已满足。红闪：本仓没有对应设置，第一阶段已写明不做。
- 放开的文件：`Gameplay.svelte`、`GameplayScene.ts`、`Backdrop.ts`、`TaikoPlayfieldRenderer.ts`、`ManiaPlayfieldRenderer.ts`，归属见 README「文件归属」。
