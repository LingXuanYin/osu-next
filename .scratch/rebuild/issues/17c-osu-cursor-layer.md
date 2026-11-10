# 17c：osu 光标层：光标 / 拖尾 / 涟漪 / playfield 边框（追加票）

**Status:** done

**阻塞于**：无未关的阻塞票（24b 已关，AP 已有光标位置源；21 已关，恢复门已读光标位置）。
**性质**：功能 parity（观感层）。**起因**：45 号对账（2026-10-14）查出 spec 故事 23、24、25、26、311、501、502、503 从未开票。

## 现象

- **游玩里没有光标精灵**：`src/modes/osu/OsuPlayfieldRenderer.ts` 零处 cursor；`src/skin/svg/cursorTextures.ts:11`（cursor）与 `:27`（cursorTrail）生成了纹理，`src/skin/svg/catalogue.ts:60-61` 注册了它们（注释「光标（osu! / catch 共用）」），但**没有任何消费方**。`src/screens/Gameplay.svelte` 只有输入坐标的采集。
- **没有 `cursor: none`**：系统箭头在游玩画面上仍然可见。
- **涟漪与边框都没有**：既无渲染，`src/settings/schema.ts` 里也没有对应键（已核 `schema.ts` 的键清单，无 ripple、无 playfield border）。
- 故事 311 因此无从谈起：默认光标与拖尾要锚在 lazer 现代默认（`UI/Cursor/*`）那一支（Q38），而不是为兼容旧位图皮肤而存在的 legacy 缩放/叠加实现。

## 要建什么

1. **官方规则表**，逐行带 `file:line`（`pinned-b11b274d`）：
   - `osu.Game.Rulesets.Osu/UI/Cursor/OsuCursor.cs`、`OsuCursorContainer.cs`、`SkinnableCursor.cs`、`CursorTrail.cs`：现代默认光标的尺寸、瞄准点、缩放/旋转行为、拖尾的参数（间隔、份数、衰减、混合）。
   - `osu.Game.Rulesets.Osu/UI/Cursor/CursorRippleVisualiser.cs`：涟漪的默认开关——**已核实：官方默认开**（`:22` `new Bindable<bool>(true)`，由 `OsuRulesetConfigManager` 的对应键绑定；`ripplePool` 容量 20）。**故事 25 写的「设置里可开，默认关闭」的前提与官方相反**：照官方实现默认开，spec 的那半句由票 45 的裁定另记。再核扩散半径、时长与节流规则（本票未读，开工时亲读）。
   - `osu.Game/Rulesets/UI/PlayfieldBorder.cs` + `PlayfieldBorderStyle.cs`：三档（无 / 四角 / 完整）。已核实 `corner_length = 0.05f`（`:26`）、`corner_thickness = 2`（`:27`）；`TweenLength(corner_length)`（`:105`）、`Size = new Vector2(0, corner_thickness)`（`:133`）/ `(corner_thickness, 0)`（`:138`）。三值设置的默认档开工时核实（plan.tsv 说默认 None，Q20 裁定做）。
   - `osu.Game.Rulesets.Osu/Skinning/Argon/ArgonCursor.cs`、`ArgonCursorTrail.cs`：Argon 分支（Q38 的对照）。
2. **渲染**：`OsuPlayfieldRenderer.ts` 新增光标层（光标 + 拖尾 + 涟漪 + 边框四块）。位置源与 AP（24b）和恢复门（21）读的是同一份输入位置。
3. **设置键**：`cursorRippleEnabled`（默认关）与 `playfieldBorderStyle`（三档，默认按官方）进 `schema.ts`。
   - ⚠️ **设置页的 UI 入口排在 32c 之后**（32c 明说不重排分区、只改容器/导航/搜索；同改 `SettingsScreen.svelte`，必须串行）。渲染部分可以先做、先读默认值。
4. **Q38**：默认皮肤的光标走 Argon 那一支，不是 Legacy。
5. **池化不变量**：新层不得破坏 `OsuPlayfieldRenderer.ts` 的零分配稳态。

## 验收条件

1. 规则表逐条带出处，含 PlayfieldBorder 的三个常量与涟漪的默认值。
2. 🔴 **端到端从真实入口**（首页 → 选歌 → 游玩）：
   - 游玩画面里有一个光标精灵跟随鼠标，且系统箭头不可见（读 `cursor` 计算样式）；
   - 快速移动时拖尾出现（读屏幕上的像素或元素数）；
   - 打开涟漪设置后点击出现扩散圈（读元素的存在与扩散过程中的尺寸采样）；
   - 边框三档各一档，四角与整圈的几何位置等于从官方公式独立手算的常数。
   - 四处各自拔线必须红。
3. 回归：`tests/gameplay-osu-tracer.spec.ts`、`tests/gameplay-osu-pooling.spec.ts`、`tests/39b-imported-skin-gameplay.spec.ts`、`tests/32b-settings-reach-game.spec.ts`；`npm run check` 退出 0。
4. 视觉循环 **≥3 轮**，亲眼看 PNG：光标 + 拖尾、涟漪中间态、边框三档、有无光标的对照。对照官方 Argon 观感（照结构不照像素）。

## 红线 / 约束

- port 块：**42400**。
- **素材边界**：`cursor` / `cursortrail` 用本仓已自绘的 SVG（`src/skin/svg/cursorTextures.ts`）；边框与涟漪自绘。不得引用官方贴图名。
- `OsuPlayfieldRenderer.ts` 与 17b / 39f / 39g **同一文件**，必须串行（17b 先，39f 其次，本票与 39g 协调）。
- `src/settings/SettingsScreen.svelte` 归 32c 串行链；`schema.ts` 与 32d / 37b 可能重叠。

## 范围追加（2026-10-29，leader，DEBTS D133 的光标部分）

- spec 故事 287、290 的光标那一半原先记在 17b 名下（DEBTS D133），17b 票面不含光标，转到本票：光标层里照官方做。故事 287、290 的皮肤消费那一半仍归 39g。见 `rebuild/issues/17b-osu-play-feedback-visual.md`「第一阶段审查」裁定 4。
- 17b 新加的层（跟随点、kiai、判定文字）都在光标层之下。

## 第一阶段派发（2026-10-30，leader）

- 只读、只写笔记，haiku max，借 leader 工作树只读。[brief](../lane-reports-2026-10-01/17c-evidence/seg1-brief.md)。
- 要交的：
  - 官方规则表：光标、拖尾、涟漪、边框、系统指针的隐藏，以及默认皮肤取 Argon 哪一支；
  - 本仓现状：纹理与位置源、渲染器的层次与池化、设置键、既有 spec；
  - 与在制分支的文件重叠；
  - 设计与分段。
- 「要建什么」第 3 条写涟漪默认关，第 1 条写官方默认开，两处不一致。第一阶段按官方源码定，审查时裁定。

## 第一阶段审查（2026-10-30，leader）

**交付**：三份只读笔记，入库在 [17c-evidence/seg1/](../lane-reports-2026-10-01/17c-evidence/seg1/)：`notes-01-official.txt`（官方规则表）、`notes-02-local.txt`（本仓现状与在制重叠）、`notes-03-design.txt`（设计与分段，§10 是待定的 A–K）。

**leader 回源核过的**（`git show pinned-b11b274d:…`）
- 涟漪默认关：`OsuRulesetConfigManager.cs:23` 是 `SetDefault(ShowCursorRipples, false)`。`CursorRippleVisualiser.cs:22` 的 `new Bindable<bool>(true)` 在 `:35` `BindWith` 到配置上，取的是配置的值。「要建什么」第 1 条写的「官方默认开」作废。
- 拖尾默认开（`:22`），边框默认 None（`:24`）。
- 边框是 `OsuPlayfield` 的第一个子节点（`OsuPlayfield.cs:62-65`），在所有物件之下。外扩量是 `OBJECT_RADIUS × CalculateScaleFromCircleSize(CS, true)`（`:170-172`），随谱面 CS 变，不是常数。
- 系统指针：`OsuGame.cs:369` 在应用启动时就隐藏。
- 光标缩放 `OsuCursor.cs:103-114`、`:133-134`；按下放大 `SkinnableCursor.cs:11-23`；叠层盖住时淡出缩小 `OsuCursorContainer.cs:129-139`；Argon 拖尾参数 `ArgonCursorTrail.cs:14-26`；拖尾缓冲 2048（`CursorTrail.cs:30`），淡出 300 ms（`:129`）。
- 回放：`DrawableRuleset.cs:322-325` 回放时直接显示游玩光标；`:390` 回放时 `ProvidingUserCursor` 为假，用户自己的指针由菜单光标表示。
- 拖尾淡出：C# 这边每片记的是「完全淡掉的时刻」，即当前时刻加 1（以 `FadeDuration` 为单位，`CursorTrail.cs:141`、`:221`），再连同 `FadeExponent` 交给着色器（`:297-298`）。着色器不在两棵参照树里。

**裁定**
- **A 系统指针**：三个条件同时满足才隐藏：在游玩区 `.stage` 上、正在游玩、不是回放。暂停、恢复、跳过这些叠层上保留系统指针。
  - 依据：官方叠层盖住游玩区时，游玩光标淡出，换成菜单光标（`GlobalCursorDisplay.cs:60-92`）；回放时用户的指针也由菜单光标表示。本仓还没有菜单光标，系统指针暂代它。
  - 应用级菜单光标（启动就隐藏系统指针、全站自绘光标，以及设置里的光标旋转与菜单光标大小）spec 没有故事。按功能 parity 开 [17e](17e-menu-cursor.md)，登记 **D363**。
- **B 设置键**：照官方全收。
  - osu! 规则集：`ShowCursorTrail`（开）、`ShowCursorRipples`（关）、`PlayfieldBorderStyle`（None）。
  - 游玩 → 输入：`GameplayCursorSize`（1.0）、`AutoCursorSize`（关）、`GameplayCursorDuringTouch`（关）。
  - 官方 osu! 小节里还有滑条的 snaking in / out（`OsuSettingsSubsection.cs:31-44`，默认都开）。本仓只在渲染器里放了一个可变对象 `osuSliderSettings`（`OsuPlayfieldRenderer.ts:33-37`），既没有设置键，设置页上也没有。登记 **D362**，归本票段 C。
- **C 光标颜色**：结构照官方 Argon：外环是渐变填充加粗边框，内环白色，中心一个光点（`ArgonCursor.cs`）。色值取本仓自己的令牌（主题色系，`app.css`），不用官方的粉红。
  - 依据：观感 parity「照结构不照像素」；SPEC §0「具体色值原创选取」是设计规则；整站主题色已改为蓝色系。
- **D 位置源**：`cursorPositionAt(trackTime)`，与 FL、AP、回放同源。光标比真实指针慢多少，段 D 实测。
- **E 层次**照官方：边框在最底，在物件之下；光标层在物件之上、FL 之下。「要建什么」第 2 条把边框列进光标层，作废。
- **F 涟漪**只在左右两个点击动作上出现。Smoke 在 spec 的「不做」里（Q35），本票不考虑。
- **H 拖尾淡出曲线**取 `0.8 × (1 − 片龄 / 300)^4`。C# 交给着色器的是剩余比例与指数，曲线的形状是推断出来的。验收靠视觉循环，不算数值 parity。
- **I 设置页**照官方分区，要等 32d 并入：
  - 「游玩」下加「输入」小节，放尺寸三键。官方 `GameplaySection.cs:26-32` 里它在 HUD 与 Mods 之间。
  - 「游玩」与「音频」之间加「规则集」分区，下设 osu! 小节，放 snaking 两键、拖尾、涟漪、边框（`SettingsOverlay.cs:41-43`、`OsuSettingsSubsection.cs`）。
- **J 池**：涟漪预建 20、可增长，稳态新建为 0。拖尾缓冲照官方 2048，不自定 512：没有偏离的理由，段 D 量出性能问题再议。
- **K** PopIn / PopOut 纳入本票。
- **L 拖尾的重采样**照官方移植 framework 的 `InputResampler`（`osu.Framework/Input/InputResampler.cs`，在钉住的 framework 树里），不自写按段线性的版本。
- **串行**：39f 还没开工，本票不等它。`OsuPlayfieldRenderer.ts` 的顺序改为 17b S2 → 本票段 B → 39f。

**分段**
- **段 A**（不开浏览器，haiku max，现在派）：纯函数与纯模型，只新建文件。
- **段 B**（不开浏览器）：`OsuCursorLayer` 与渲染器接线、纹理改成两层、预加载。等 17b S2 并入。
- **段 C**（不开浏览器）：设置键（含 D362 的 snaking 两键，换掉 `osuSliderSettings`）；设置页「游玩 → 输入」与「规则集 → osu!」。等 32d 并入。
- **段 D**（开浏览器）：
  - 端到端 E1–E5，另加一条回放；
  - 拔线；池化断言；
  - 视觉循环 ≥3 轮；
  - 设置页改动跑 Impeccable 检测器。

## 段 A 派发（2026-10-30，leader）

- 不开浏览器，haiku max，工作树 `lane/17c`，起点是集成分支。[brief](../lane-reports-2026-10-01/17c-evidence/segA-brief.md)。

## 段 A 审查（2026-10-30，leader）

**代码**：leader 按路径提交在 `lane/17c`（`8db0bde6`），只有新文件，暂不并入集成分支，等段 B 一起并。证据入库在 [17c-evidence/segA/](../lane-reports-2026-10-01/17c-evidence/segA/)。
- `src/modes/osu/cursorVisuals.ts`：光标缩放、按下放大与收回、叠层盖住时的淡入淡出、涟漪、拖尾一片的透明度与间距、边框几何与样式过渡、系统指针与游玩光标的判定。缓动经 `applyEasing`，按官方 `Easing` 序号调用。
- `src/modes/osu/inputResampler.ts`：逐行移植 framework 的 `InputResampler`，「带小数就当原始输入、之后原样返回」那一支照实保留。
- `src/modes/osu/cursorTrailModel.ts`：拖尾片段的环形缓冲，容量 2048，构造时一次分配；加片照官方 `AddTrail`，先过重采样，再按间距沿线段插片。

**leader 核过的**
- 读了三个模块全文，对照官方逐条看：
  - `CursorTrail.cs` 的 `AddTrail`：插片后 `lastPosition` 停在最后一片上，不是新点；
  - framework `InputResampler.cs` 的各分支；
  - 涟漪、边框、光标缩放、淡入淡出的常数与缓动。
- 单测里缓动的期望值用测试内抄写的官方公式算，不调用被测的 `applyEasing`。
- 逐文件重跑：`cursorVisuals` 42/42、`inputResampler` 8/8、`cursorTrailModel` 8/8。
- 实现方的检查链退出 0，单测 4822 全过（[check.txt](../lane-reports-2026-10-01/17c-evidence/segA/check.txt)）。
- 拔线七根都红，没有逐根重跑，读数见 `mutations.txt`。
  - M5（去掉重采样里「直线上不足 10」的条件）只在重采样这一层红，拖尾模型的输出不变。实现方没给原因。leader 推测：被略过的点在同一条直线上，沿线插出的片位置不变。没有验证。

**偏离官方、接受的两处**
- 间距不大于 0 时不插片。官方这里会死循环。
- 倒带后出生在「现在」之后的片不显示。官方怎么显示取决于着色器。

**留给段 B 的要点**（实现方核过）
- 拖尾间距用光标缩放的 X 分量；新片的缩放用 `CurrentExpandedScale`（`OsuCursorContainer.cs:62-68`、`:93`）。两者不是同一个值，接线时分开传。
- 间距与片宽都在拖尾的局部坐标里算，不含拖尾自身的 `Scale`（`ArgonCursorTrail.cs:22`）。位置与贴图宽要按同一个坐标系传。

## Comments

- 2026-11-11 leader 关票：并入集成分支 `b614ebb9`。impl/17c 6434521c（段 B–D 一次做完，含 lane/17c 段 A 8db0bde6）；并入后 leader npm run check 7400/7400；合并 tip 上 17c-osu-cursor-layer 9/9 + 39m-osu-legacy-feedback 11/11（--gpu，同一构建）；一次构建同时拔五处接线（style:cursor、光标精灵、拖尾、涟漪、边框），9 个用例各红各的原因；节点层 17 条先红后绿；视觉三轮；impeccable（SettingsScreen、Gameplay）零发现。39m 新式判定像素用例改为命中后把鼠标挪开再读（光标层照官方画在判定层之上会盖住读点）。偏离：拖尾按渲染帧采样（官方按鼠标事件）；拖尾、边框、光标淡出走墙钟，按下放大与涟漪走游戏时间；拖尾片宽 48×0.8 自选（官方贴图无可抄值）；触屏只判 pointerType。回归交门禁：gameplay-osu-tracer、gameplay-osu-pooling、39b、32b、17b、17f、22h4-flashlight、24b/24c、gameplay-real-input、32c、32d、27-*。17e、25d、39g（还等 39f）解锁。
