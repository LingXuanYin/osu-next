# 25e：回放与自动游玩时的按键视觉反馈照官方（taiko 鼓面闪光起）（追加票）

**Status:** done

**阻塞**：**18e**（鼓面闪光的入口 `flashDrum(action, trackTimeMs)` 由它建，同改 `src/modes/taiko/TaikoPlayfieldRenderer.ts`）；**16c**（`Gameplay.svelte` 串行链）。
**性质**：功能 parity（观感）。**起因**：18e 第一段第二次补做时实现方报出，leader 回源核实（2026-10-19，DEBTS D252）。

## 现象

- 本仓的鼓面闪光只挂在渲染器 `attachInput` 的按键处理里。
- 回放与自动游玩时，`src/replay/patch.ts` 的 `attachPlaybackPatch` 把真实输入静音，回放播放器直接喂 ruleset。渲染器收不到这些动作，看回放时鼓面不闪。
- 其它模式由按键驱动的视觉（例如 mania 的键位高亮）在回放时是否同样不响应，没有核实，开工时逐模式查。

## 官方（leader 已核，`pinned-b11b274d`）

- 回放载入时，`DrawableRuleset.SetReplayScore` 给 `RulesetInputManager` 装上 `ReplayInputHandler`（`osu.Game/Rulesets/UI/DrawableRuleset.cs:307-320`）。此后 `UseParentInput = false`，输入源换成回放帧（`osu.Game/Rulesets/UI/RulesetInputManager.cs:107-126`）。
- 回放帧里的动作经同一个 `KeyBindingContainer` 触发按下与松开（`:87-90`）。鼓面的两个半鼓是 `IKeyBindingHandler<TaikoAction>`（`osu.Game.Rulesets.Taiko/Skinning/Argon/ArgonInputDrum.cs:108`、`:195-218`），所以回放时照样闪。自动游玩也是先生成一份回放，再走这条路。

## 要建什么

1. 回放与自动游玩注入的每个动作，经真实输入的同一入口触发渲染器的按键反馈。taiko 先做鼓面；其它模式逐个核实，官方有的照做，官方也没有的写明出处。
2. 只做视觉反馈，不改判定：回放的判定仍走既有路径，不能因为多了一条入口而重复判定或重复发声。

## 验收

1. 端到端：taiko 自动游玩时，钩子读到鼓面被敲的那一象限 alpha 随注入的动作升降；回放期间真实输入仍被静音（既有 spec 不红）。
2. 拔线：注入的动作不进反馈入口，红。
3. 逐模式核实的结论写进报告，有缺口的照做或登记。
4. 视觉循环至少 3 轮，包括自动游玩中的鼓面闪光帧。
5. `npm run check` 退出 0；关票时核销 D252。

## 第一阶段派发（2026-10-30，leader）

- 阻塞的 18e 已于 2026-10-21 关票，16c 已于 2026-10-20 关票，本票开工。
- 只读：官方规则表（逐模式的按键视觉与回放时的行为）、本仓现状（回放注入路径、各模式反馈挂在哪）、设计与分段。haiku max，借 leader 工作树只读，笔记写进 `.tmp/25e/`。[brief](../lane-reports-2026-10-01/25e-evidence/seg1-brief.md)。
- 实现等第一阶段审完再定分段与工作树。四个模式的渲染器与 `Gameplay.svelte` 都有在制分支，先后在审查时排。

## 第一阶段审查（2026-10-30，leader）

笔记入库在 [25e-evidence/seg1/](../lane-reports-2026-10-01/25e-evidence/seg1/)：`notes-01-official.txt`（逐模式规则表）、`notes-02-local.txt`（本仓现状）、`notes-03-design.txt`（设计）、`branch-overlap.txt`（在制分支重叠）。

**leader 核过的**
- 本仓：
  - 回放与自动游玩时 `attachPlaybackPatch` 把 `applyInput` 换成空函数（`src/replay/patch.ts:75-77`），回放帧直接调原来的 `applyInput`。
  - taiko 的鼓面闪光只在渲染器的按键处理里调（`TaikoPlayfieldRenderer.ts:715-733`：SG 门 → `flashDrum` → `dispatch`），所以回放时不闪。
  - HUD 按键计数器回放时不计：`feedKeyCounter` 在观战时直接返回（`Gameplay.svelte:872-878`），回放帧也不喂它。
  - mania 的键位区只在长条按住时换成按下态（`ManiaPlayfieldRenderer.ts:519-534` 的 `holding` 只收 `isHolding` 的长条）。
- 官方：
  - 按键计数器的触发器加在 `KeyBindingContainer` 里（`RulesetInputManager.cs:174-184`），回放的按下照样计数。
  - mania 键位区每次按下都换成按下态，松开后复原：旧版 `LegacyKeyArea.cs:92-108`，Argon `ArgonKeyArea.cs:184-230`。
- 17c 票面已有回放的端到端（`:100`），光标按下的视觉在回放时由 17c 负责。

**裁定**
1. **入口用候选 A**：每个 ruleset 在 `applyInput` 真正施加了一个按下 / 松开之后发通知，照 `setSoundListener` 的先例（`types.ts:268`）。
   - 真实输入与回放只在 `applyInput` 交汇，暂停（`recordingPatch` 的闸门）、观战（`attachPlaybackPatch`）、SG 门都在它前面，自动成立。
   - 通知不能放进 `triggerDrumFeedback`：它第一行在没有声音监听时就返回（`TaikoRuleset.ts:640-641`）。
   - 渲染器现在自己调的 `flashDrum` 改成由通知驱动，真实输入不能闪两次。
2. **鼓面**：内置外观只有 Argon 一套，Default（Triangles）不做。旧版鼓面归 39j：它的按下动画接同一个入口，回放就会照样动。39j 票面补一行。
3. **mania 键位区**：按下态改成「这一列的动作按下」，真实输入与回放同一来源，**归本票**（登记 D380）。各皮肤的样子与松开的时序归 20j（Argon）、39k（旧版，连同列光）；它们读本票给出的按下态。两张票面各补一行。
4. **按键计数器**照官方：回放与自动游玩的按下要计数，观战时用户自己按的键仍然不计。归本票，经同一个入口。
5. **osu 光标**归 17c，本票不加 osu 的视觉。osu 的 ruleset 照样发通知，计数器要用。
6. **catch**：冲刺拖尾回放时已经通，补一条回放的端到端。brief 里写的「冲刺发光」官方没有，作废（brief 措辞错，不是票面）。

**分段**
- **段 0**（不开浏览器，haiku max，`lane/25e`）：`types.ts` 的通知接口、四个 ruleset 在 `applyInput` 里发通知、单测 U1–U5（笔记 `notes-03-design.txt`）。不碰渲染器、`Gameplay.svelte`、`patch.ts`。四个 ruleset 文件 22e 也在改（构造函数里挂失败 mod），本段只改 `applyInput` 与新方法，合并时 leader 处理。
- **段 1**（开浏览器）：渲染器接通知（taiko 鼓面、mania 键位区按下态）、`Gameplay.svelte` 转发、计数器、端到端与拔线、视觉循环 ≥ 3 轮。排在 18b、22e 并入之后（同改 `ModeRenderer.ts`、taiko 渲染器、`Gameplay.svelte`）；mania 部分排在 39h 并入之后（同改 `ManiaPlayfieldRenderer.ts`）。

## 段 0 审查（2026-10-30，leader）

**代码**：leader 按路径提交在 `lane/25e`（`4691e692`），并进集成分支 `6ab2b74d`。还没有调用方，现有行为不变。并入时 `OsuRuleset.ts` 与 39f 段 A 在同一处各加了字段与方法，leader 两边都保留。证据入库在 [25e-evidence/seg0/](../lane-reports-2026-10-01/25e-evidence/seg0/)。

**做了什么**
- `types.ts`：`RulesetInputEvent`（`press` / `release`、动作、时刻）与 `ModeRuleset.setInputListener`（必须实现，同 `setSoundListener`）。
- 四个 ruleset 在 `applyInput` 真正施加了按下或松开之后发通知：
  - taiko：按下在发声之后另起一行，不放进 `triggerDrumFeedback`；
  - mania：动作是列号，列号越界的早退不发；
  - catch：三种动作都发；
  - osu：按下在按住状态记下之后、`heldOnly` 早退之前；合并松开发一次不指明动作的松开；没有动作的 `actionUp` 照旧丢弃，不发。
- 单测 4 个新文件 33 条，没有改已有断言。

**leader 核过的**
- 读了五个源文件的全部 diff。
- 逐文件重跑 4 份单测，都绿：taiko 8、mania 8、catch 7、osu 10。
- osu 的 `heldOnly`（AL / SG 拦下的按下）照样发：官方 `InputInterceptor` 加在 `RulesetInputManager` 的 `content` 里（`InputBlockingMod.cs:46`，`RulesetInputManager.cs:61-68`），只挡分发，不挡 `pressedActions`；按键计数器的触发器加在 `KeyBindingContainer` 自己身上（`RulesetInputManager.cs:174-184`）。拦下的按下计不计数取决于框架输入队列里两者的先后，段 1 读框架的队列代码定，单测与端到端写明出处。
- 合并态检查链退出 0，单测 5037/5037。日志在 [seg0-close/check.txt](../lane-reports-2026-10-01/25e-evidence/seg0-close/check.txt)。

**实现方的读数**（没有逐条重跑）
- 改之前四个文件全红，消息是 `setInputListener is not a function`，只证明方法不存在；断言级的红由拔线给出。
- 拔线 M1–M5 都红（`mutations.txt`）。M5（通知里再调一次 `applyInput`）在 catch 上只有 U5b 抓得住：catch 的重复按下对可观察状态幂等。
- 与 brief 的出入：U5 改成不挂回放补丁、直接用原来的 `applyInput` 驱动（挂了补丁时重入的 `applyInput` 是空函数，M5 测不出），另加 U5b。接受。

**留给段 1 的**
- 渲染器里直接调的 `flashDrum` 与 `onAction`（`TaikoPlayfieldRenderer.ts:731-733`）改由通知驱动，删掉直接调用，真实输入只闪一次、只计一次。
- `feedKeyCounter` 的观战门（`Gameplay.svelte:875`）去掉，回放的按下要计；暂停门保留。观战时用户自己按的键被 `attachPlaybackPatch` 挡在 `applyInput` 之前，不会有通知。
- 通知里的 `action` 按模式收窄。

## Comments

> *This was generated by AI during triage.*

### 分诊（2026-11-09）

**结论**：ready-for-agent · bug
**依据**：官方回放帧经同一个 `KeyBindingContainer` 触发按下与松开（`osu.Game/Rulesets/UI/RulesetInputManager.cs:86-90`、`:107-126`），鼓面、mania 键位区与按键计数器都是它的子处理者，所以回放与 autoplay 照样闪、照样计数；本仓这些反馈只挂在真实按键的处理里，故事 44（鼓面随敲击即亮）、261、262（autoplay 走同一界面、按真实操作演示）与 Q34（按键计数器 HUD）在回放里不成立。核过 `DrawableRuleset.cs:307-320`、`RulesetInputManager.cs:55-68,174-184`、`ArgonInputDrum.cs:195-218`、`ArgonKeyArea.cs:184-230`、`LegacyKeyArea.cs:92-110`、`ReplayRecorder.cs`、`TaikoModSingleTap.cs`，票面一致。leader 裁定（照官方）：被 Single Tap 拦下的 taiko 按下照样录进回放，重放时照样计数——官方回放录制器与计数触发器一样直接加在 `KeyBindingContainer` 上、排在 `content` 里的拦截器之前（`RulesetInputManager.cs:40-55`、`:174-184`，`ReplayRecorder.cs` 的 `OnPressed` 返回 false，`TaikoModSingleTap.cs:56` 的拦截器加在 `content` 里），已写进 Desired 与验收。

## Agent Brief

**Category:** bug
**Summary:** 让 taiko 鼓面闪光、mania 键位区按下态与按键计数器由 ruleset 的输入通知驱动，使真实输入、回放与自动游玩走同一入口，各只响应一次；被 Single Tap 拦下的 taiko 按下照官方录进回放、重放时照样计数。

**Current behavior:**
- 段 0：分支 `lane/25e`（tip `4691e692`，已完全并入集成分支）：
  - `RulesetInputEvent`（`press` / `release`、`action`、`timeMs`）、`RulesetInputListener`、`ModeRuleset.setInputListener`；
  - 四个 ruleset（taiko、mania、catch、osu）在 `applyInput` 真正施加了按下或松开之后发通知：taiko 按下在发声之后另起一行；mania 的动作是列号，越界早退不发；catch 三种动作都发；osu 的按下在按住状态记下之后、`heldOnly` 早退之前，合并松开发一次不指明动作的松开，没有动作的 `actionUp` 不发；
  - **没有生产调用方**，现有行为不变。
- 渲染器仍直接响应真实按键：
  - taiko 的 `attachInput` 在 Single Tap 门之后直接调 `flashDrum`，并回调 `onAction`；
  - 回放与自动游玩时 `attachPlaybackPatch` 把真实输入的 `applyInput` 换成空函数，回放帧直接调原来的 `applyInput`，渲染器收不到动作，所以看回放、autoplay 时 taiko 鼓面不闪。
- 按键计数器 HUD：`feedKeyCounter` 在 `playState` 非 playing 或观战时直接返回，回放与 autoplay 的按下不计。
- 回放录制：挂在 `applyInput` 上，只录施加了的输入；taiko 的 Single Tap 门在它之前，被拦下的按下进不了回放，重看时 Single Tap 门不生效，回放里看不到被拦下的按键。
- mania 键位区：按下态只在长条 `isHolding` 时亮，点按音符、空按都不亮（D380）。

**Desired behavior:**
真实输入、回放、自动游玩都经 ruleset 的输入通知触发反馈，各只响应一次：
- **taiko 鼓面**：每次 press 通知点亮对应象限，时序保持现有（照官方 `ArgonInputDrum.cs:195-218`：alpha 加 0.5 封顶 1，40 ms OutQuint 升到目标，再 750 ms OutQuint 淡出）。鼓面闪光只由输入通知触发，真实输入、回放、自动游玩不再各自直接触发。被 Single Tap 拦下的按下仍不闪（官方拦截器排在鼓面之前返回 true）。
- **mania 键位区**：按下态 = 「这一列的动作按下」：press 进入、release 复原；点按音符、空按、长条按住都算；真实输入与回放同一来源。各皮肤的按下外观与松开时序不在本票（Argon 归 20j，旧版归 39k，它们读本票给出的按下态）。
- **按键计数器**：回放与自动游玩的按下照样计数（官方计数触发器挂在 `KeyBindingContainer` 上，回放帧经它触发）；暂停中与恢复确认门期间不计（现有暂停门保留）；观战时用户自己按的键仍不计（被回放补丁挡在 `applyInput` 之前，不会有通知）。
  - **被 Alternate、Single Tap 拦下的按下照样计数**。官方的出处：拦截器加在 `content` 里（`osu.Game.Rulesets.Osu/Mods/InputBlockingMod.cs:46`、`osu.Game.Rulesets.Taiko/Mods/TaikoModSingleTap.cs:56`，`RulesetInputManager.cs:55-68` 里 `content` 是 `KeyBindingContainer` 的子项）；计数触发器直接加在 `KeyBindingContainer` 上，排在 `content` 之后（`RulesetInputManager.cs:174-184`，`KeyCounterActionTrigger.OnPressed` 返回 false，不拦）；按键分发的队列是先序遍历再反转（osu-framework `KeyBindingContainer.cs:62-68`，遍历在 `CompositeDrawable.cs:1423-1432`），所以计数触发器先于拦截器收到按下，拦截器拦的只是后面的处理者。
  - 落到本仓：osu 的 Alternate、Single Tap 被拦下的按下，现有通知在 `heldOnly` 早退之前发，满足。taiko 的 Single Tap 门在渲染器里、`applyInput` 之前，被拦下的按下现在不发通知，按通知方案计不上；要让它们也进计数，同时鼓面不闪、不判定、不发声。通知方案怎么覆盖这一点由实现方定，行为以本条与验收为准。
  - **被 Single Tap 拦下的 taiko 按下也录进回放，重放时照样计数**（leader 裁定，照官方）：官方回放录制器与计数触发器一样直接加在 `KeyBindingContainer` 上、排在 `content` 里的拦截器之前（`RulesetInputManager.cs:40-55`、`:174-184`），所以被拦下的按下照样录进回放；重放时回放帧经同一个 `KeyBindingContainer` 触发，计数触发器照样计数，拦截器照样拦（不判定、不发声、鼓面不闪）。本仓现有做法是「回放天然看不到被拦下的按键」（录制只录施加了的输入、重看时 Single Tap 门不生效），这一做法要改：被拦下的按下进回放，重放时只计数、不判定。同一局的实况与回放里，按键计数相等，含被拦下的按下。
- osu 的 ruleset 照样发通知（计数器要用）；osu 光标按下的视觉归 17c，本票不加。
- catch：冲刺拖尾回放时已经通，补一条回放的端到端（官方没有「冲刺发光」）。
- 只改视觉反馈与计数，不改判定：回放的判定仍走既有路径，不因多了一条入口而重复判定或重复发声；回放与 autoplay 期间真实输入仍被静音。

本票范围内，Desired behavior 没有逐条写出的细节（时长、缓动、层序、显隐条件、取值），以上面引用的官方类在 pinned-b11b274d 的实现为准；与官方不同的地方只限 brief 明写的已知偏离。

**Key interfaces:**
- `ModeRuleset.setInputListener(listener)` 与 `RulesetInputEvent`：渲染器与游玩屏订阅；通知里的 `action` 按模式收窄（taiko 用 `TaikoAction`，mania 用列号，catch、osu 各自的动作）。
- `TaikoPlayfieldRenderer.flashDrum(action, trackTimeMs)`：只由通知调用。
- 渲染器 `attachInput` 的 `onAction` 回调、游玩屏的 `feedKeyCounter(actionId)`：计数改由通知喂，去掉观战门（暂停门保留）；计数的入口要能收到被 Single Tap 拦下的 taiko 按下（拦下的按下不触发鼓面、判定、发声，只计数）。
- 回放录制与重放：被 Single Tap 拦下的 taiko 按下进回放，重放时不判定、不发声、鼓面不闪，只计数。
- mania 渲染器的键位按下态集合：由「长条按住」改为按列的 press / release。

**Acceptance criteria:**
- [ ] taiko 自动游玩时，被敲象限的鼓面 alpha 随注入的动作升降（按下升到 +0.5 封顶 1，约 40 ms，之后约 750 ms 回落），经状态钩子读数；回放时同样。
- [ ] 真实键盘敲鼓：鼓面只闪一次，按键计数只加一次。
- [ ] 四个模式的真实输入改由通知喂计数后，每次动作都只计一次，不因旧的直接回调与通知并存而双计：osu 敲一下左键或右键、catch 按一下左移、右移或冲刺、mania 按一下某一列的键，对应计数各加 1（taiko 见上一条）。
- [ ] 四个模式（osu、taiko、catch、mania）的自动游玩、回放中，HUD 按键计数器都按注入的动作计数（osu 的左右键、taiko 的四个动作、catch 的左移 / 右移 / 冲刺、mania 的各列）；观战时用户自己按的键不计；暂停中按键不计。
- [ ] mania 真实输入与回放下，每次按下该列键位区都进入按下态、松开复原；点按音符与空按也亮，不只长条按住。
- [ ] 回放与 autoplay 期间真实输入仍被静音；回放的判定次数与发声次数与改动前相同。
- [ ] 被 Single Tap 拦下的 taiko 真实按键：鼓面不闪、不判定、不发声，按键计数器仍加一次。
- [ ] taiko 开 Single Tap 打一局，其间有被拦下的按下：这一局的回放里含这些按下；回放重放到结束时的按键计数与实况结束时相等（含被拦下的按下）；重放里被拦下的按下仍不判定、不发声、鼓面不闪，回放的判定结果与实况一致。
- [ ] osu 开 Alternate 或 Single Tap，被拦下的真实按键：不进判定，按键计数器仍加一次。
- [ ] catch 回放时冲刺拖尾出现（端到端）。
- [ ] 界面改动按 spec「视觉验证不是自动化门禁」走至少三轮截图读图，含 autoplay 中的鼓面闪光帧与 mania 回放中的键位按下态。
- [ ] `npm run check` 退出 0。

**Out of scope:**
- osu 光标按下的视觉（17c）。
- mania 各皮肤键位区的外观与松开时序（20j、39k）；taiko 旧版鼓面的按下动画（39j，它接同一个入口）；taiko 的 Default（Triangles）鼓面，内置外观只有 Argon 一套。
- 判定、计分、发声逻辑的改动；任何新的按键视觉。

承接 DEBTS：D252、D380

- 2026-11-10 leader 关票：并入集成分支 `fa62db59`。回放 / autoplay / 真实输入统一经 ModeRuleset.setInputListener 驱动按键计数与鼓面、键位反馈；taiko SG 拦下的按下带 blocked 记进回放帧；osu autoplay 帧补按键动作（OsuAutoGenerator）；39j 旧版鼓面接线。修复轮补 (f)：U6 先红后绿、T1 回放中真实按键打击音日志前后不变（impl/25e 179a7c58）。spec 11/11、check 6566/6566。范围外：回放 seek 后按键计数不回退（待开 needs-triage）。
