# 22i：mod 设置：数据模型 + 定制区 + 局内读取 + 回放携带（追加票）

**Status:** done

**阻塞于**：**43j**（同一文件 `src/screens/SongSelect.svelte` 的 Mods 浮层，必须串行；43j 是纯外观票，明说「不改 mod 目录、互斥、热键、持久化」）。
**性质**：功能 parity（功能 + 数据模型）。**起因**：45 号对账（2026-10-14）查出 spec 故事 157、158、159、163、164 的「设置值可调」部分与 147（设置部分）、148（设置）、173（设置）、209 从未开票。DEBTS **D117** 的组 2。

## 现象

- **面板只有 chip，没有 setting 控件**。各 mod 的设置值在代码里以**默认值写死**：
  - `src/screens/Gameplay.svelte:889` 给 AC 传的是空设置；
  - `src/difficulty/rateMods.ts:13` 自陈 DT/HT 只有固定倍率；
  - `src/mods/rateModDefs.ts` 的 WU/WD 终值只用 default；
  - mania Cover 的 Coverage、EZ 的命数、FL 的尺寸同理（→ 22e/22f/22h）。
- **回放不携带设置值**：25 号票的 mods 序列化只带 acronym。
- 官方每个可调 mod 用 `[SettingSource]` 标出可暴露给用户的 bindable，面板用 `CreateSettingsControls()` 自动生成控件。

## 要建什么

1. **官方规则表**，逐行带 `file:line`（`pinned-b11b274d`）：
   - `osu.Game/Configuration/SettingSourceAttribute.cs`：`Label` / `Description` / `OrderPosition` / `SettingControlType` 的语义；`OrderPosition` 排前、无 `OrderPosition` 的排后。
   - `osu.Game/Overlays/Mods/ModCustomisationPanel.cs` / `ModCustomisationSection.cs` / `ModCustomisationHeader.cs`：定制区怎么按 mod 分组、标题怎么取、多选 mod 时怎么排。
   - 各 mod 类里带 `[SettingSource]` 的字段清单（本票要覆盖的那些）：`ModRateAdjust`、`ModTimeRamp`、`ModAccuracyChallenge`、`ModMuted`、`ModDifficultyAdjust`、`ManiaModCover`、`ModEasyWithExtraLives`。逐字段抄下**类型、默认值、Min/Max/Precision**。
   - `APIMod` 一带的设置携带：官方的设置值怎么跟着 mod 实例序列化（回放/多人）。
2. **本仓的数据模型**：
   - 每个可调 mod 声明自己的设置项（类型 + 默认 + 域），照官方逐字段。
   - 持久化：选中的值与选中集合一起存（现有 mod 选择的持久化路径）。
   - 局内读取：`Gameplay.svelte` 从选中集合里读出设置值传给各 mod 的消费者（现在传的是空对象/默认值）。
3. **面板定制区**：43j 落地后追加一个区，按 mod 分组渲染控件；只对**当前选中且可调**的 mod 出现。
4. **回放携带**：设置值进回放的 mods 序列化，重放时按携带的值重施加（与 `25-replay-record-playback.md` 的 mods 重施加同一条路；故事 259 的「回放真实反映当时打的什么」覆盖这一条）。
5. **消费方接线**：22e（EZ 命数）、22f（DA 绝对值）、22h（Cover/FL 尺寸）、22j（预设存设置值）、22k（mania/taiko 专属）、23c（AdjustPitch 开关）都消费本票。**本票先建模型与接口**，各消费方在自己的票里接。

## 验收条件

1. 规则表逐条带出处，含每个设置项的默认值与域。
2. 单测：模型层——每个设置项的默认值/域与官方逐字段相等；序列化往返（选中集合 + 设置值 → 存 → 读）逐字段相等。
3. 🔴 **端到端从真实入口**（首页 → 选歌 → 打开 Mods → 游玩）：选一个可调 mod、把值改到非默认、开局、读游玩中的实际消费值等于改后的值。拔线（局内读默认值）必须红。
4. 回放：改过设置值打一局，重看回放时消费值等于当时的值。拔线必须红。
5. 回归：`tests/22c-mod-composition.spec.ts`、`tests/24b-challenge-mods.spec.ts`、`tests/gameplay-rate-wiring.spec.ts`、选歌页 43 系列；`npm run check` 退出 0。
6. 视觉循环 ≥3 轮：定制区的控件在 1024×768 / 1920×1080 / 2560×1080 三档下的比例（与 43j 同一套视角）。

## 红线 / 约束

- port 块：**42240**。
- `src/screens/SongSelect.svelte` 排在 43j 之后串行；`src/screens/Gameplay.svelte` 与 16b / 37b / 40 / 05c 串行。
- 面板不得出现可勾选但无效的 mod；本票落地的每个设置项必须在同一个批次里被某个消费方真的读。

## 范围追加（2026-10-15，DEBTS D175，由 43j 交接）

43j 已经把 `Ranked` 的条件式写成接收设置的函数，但调用方还只传 `DEFAULT_MOD_SETTINGS`。缺口和接法见 D175。本票落地设置模型时：

1. 实现 `ModSettingsView`（`src/mods/catalogue.ts`），把它逐个 mod 传进 `anyModUnranked`。现在这个签名只收一个视图、所有 mod 共用，接设置时要改成逐个 mod 取。
2. 端到端从真实入口走：把 DT 的速率改成非默认值，页脚出现 Unranked 徽标，浮层页脚变成 Unranked；改回默认值后恢复。拔掉接线必须红。
3. 关票时核销 D175。

## 范围追加（2026-10-16，leader 审 43l 第一阶段时）

故事 209（D128）说的「选歌页微调倍速的快捷键」，改键表里已经有登记：`src/settings/keybinds.ts:344-345` 的 `increaseModSpeed` 和 `decreaseModSpeed`，即 Ctrl+↑/↓。全仓没有消费者。

- 接线时用这两条登记，不另设键位。
- 官方的处理在 `osu.Game/Screens/Select/SongSelect.cs:1047-1051`：`ModSpeedHotkeyHandler.ChangeSpeed(±0.05, …)`。
- 43l 的第一阶段报告按动作名去查承接方，没有查到，写的是「no owner found」。这条实际已经由 D128 覆盖，所以不另登记。

## 范围追加（2026-10-18，leader 审 22h 第一阶段时，DEBTS D210）

上面第 1 条的 `SettingSource` 清单漏了 22h 的四项。逐字段抄官方，开工时亲验：

| mod | 设置键 | 官方 |
|---|---|---|
| `ModFlashlight`（四个模式） | `size_multiplier`、`combo_based_size` | `osu.Game/Rulesets/Mods/ModFlashlight.cs:40-44`；各模式的范围与默认值见 22h 报告 §1.3、§1.5 |
| `OsuModFlashlight` | `follow_delay` | 默认 120，范围 [120, 1200]，精度 120（`osu.Game.Rulesets.Osu/Mods/OsuModFlashlight.cs:24-32`） |
| `OsuModHidden` | `only_fade_approach_circles` | 默认 false（`osu.Game.Rulesets.Osu/Mods/OsuModHidden.cs:23-24`） |

22h 按默认值实现，留出 `buildVisibilityConfig(mode, mods, settings?)` 这个入口。本票只往 `settings` 里喂值，渲染器与公式不改（22h 票面「裁定（审第一阶段报告后）」第 4 条）。

### 22h 关票时留下的验证（2026-10-19，leader）

- mania Cover 的 `Coverage` 0.2 / 0.8 两档面板上点不出来，22h 只做了单测几何，端到端与视觉只有默认 0.5（22h 验收第 6 条的「Cover 三档」只做到一档）。本票接上设置之后，补这两档的端到端（读钩子里的遮罩几何）与视觉循环。
- 上表四项（FL 的 `size_multiplier`、`combo_based_size`，osu! FL 的 `follow_delay`，osu! HD 的 `only_fade_approach_circles`）同样各补一条非默认值的端到端，期望值用测试自己的公式算（22h-4 的 E1–E2 做法）。

## 范围追加（2026-10-29，leader 审 22e 第一段时，DEBTS D325）

上面第 1 条的清单里没有失败条件类 mod 的设置项。22e 按官方默认值写死，本票接上界面。逐字段抄官方，开工时亲验：

| mod | 设置项 | 官方 |
|---|---|---|
| `ModFailCondition`（SD、PF、AC 继承） | `Restart`（失败后自动重开） | 默认 false（`osu.Game/Rulesets/Mods/ModFailCondition.cs:16-17`）；PF 的构造里改成默认 true（`ModPerfect.cs:28`） |
| `OsuModSuddenDeath` | `FailOnSliderTail` | 默认 false（`osu.Game.Rulesets.Osu/Mods/OsuModSuddenDeath.cs`） |
| `ManiaModPerfect` | `RequirePerfectHits` | 默认 false（`osu.Game.Rulesets.Mania/Mods/ManiaModPerfect.cs:14-15`） |

EZ 额外命的 `Retries` 已在第 1 条（`ModEasyWithExtraLives`）。22e 写死 2 的那一处与上面三项的默认值，位置写在 22e 票面「第一段审查」裁定 10 与 `src/mods/failMods.ts`。

## 派发（2026-10-29，leader）

- 第一阶段派出，不开浏览器，haiku max，[brief](../lane-reports-2026-10-01/22i-evidence/seg1-brief.md)。工作树 `.claude/worktrees/22i`，分支 `lane/22i`，起于集成分支 `86c66f3f`。
- 拆段：第一阶段只做规则表、设置模型、序列化（照官方 `APIMod`）、回放携带（`src/replay/types.ts`、`codec.ts` 的 mods 部分，旧版本回放照旧能解），都是新模块或纯函数。
- 第二阶段等别的道并入再接：面板定制区（`SongSelect.svelte`，32c、10b 在改）、局内读取（`Gameplay.svelte`，21e 在改）、Ranked 判断接设置（`catalogue.ts`，22e 在改），以及端到端与视觉。
- 查过各道的三点 diff：`src/mods/` 只有 22e 在改（`catalogue.ts`、`failMods.ts`、`challengeCatalogue.ts`），本票第一阶段不碰；`src/replay/` 只有 20c、20i 改了 `autoplay/mania.ts`，与 `types.ts`、`codec.ts` 不重叠。

## 第一阶段中途裁定（2026-10-29，leader）

实现方写完规则表（`lane/22i` 工作树的 `.tmp/22i/evidence/seg1/notes-01-rules.txt`）后中途中断，代码还没动。规则表里提了两处与本仓的冲突，裁定：

1. **AdjustPitch**：模型照官方登记 `adjust_pitch`（DT、HT 默认 false，WU、WD、AS 默认 true；DC、NC 没有这一项），序列化照官方带上。本仓变速不变调还没实现（`src/mods/rateModDefs.ts:26-30`、`src/mods/pitchPreservation.ts:1-12`），所以第二阶段的面板**不露出**这一项（红线：面板不得出现可勾选但无效的设置），等 23c 落地后由 23c 露出并接上消费方。模型里给设置项加一个「面板是否露出」的标记，`adjust_pitch` 先标不露出。
2. **回放里的 mods 形状：接受兼容做法。** `Replay.mods` 保持字符串数组，新增可选字段 `modSettings`（mod 缩写 → 非默认的设置值，照官方 `APIMod` 只写非默认值），`REPLAY_FORMAT_VERSION` 加一，旧版本解码时这个字段缺省、设置取默认。
   - 依据：`App.svelte:521-526`、`src/replay/recorder.ts:26-34`、`src/replay/modsReapplication.test.mts:52-75` 都按字符串数组用 `mods`；本仓运行时的回放存在 IndexedDB 里是对象（`src/scores/scoreStore.ts:33`），新增的可选字段跟着结构化克隆存下去，不需要改读法。信息量与官方 `APIMod[]` 相同。
   - 第二阶段的录制（`recorder.ts`）写 `modSettings`，重放从它恢复设置。

接着派一位新的实现方，从规则表接着做 brief「要做」第 2–7 条。

## 第一阶段审查（2026-10-29，leader）

接手的实现方交了第一阶段，报告写在返回文本里，证据在 `lane/22i` 工作树的 `.tmp/22i/evidence/seg1/`（第二阶段收尾时入库）。接受，按路径提交为 `lane/22i` `83765041`（6 个文件）。

**leader 复核**
- 逐文件复跑：`src/mods/modSettings.test.mts` 25/25、`src/replay/codec.test.mts` 18/18。实现方的检查链退出 0，单测 4362。
- 拔线：u1–u5 全红（默认值、钳位、序列化丢值、旧版本回放、取整方式）。u6（改规则表本身）不红是设计使然：期望值从规则表读，表里的数字只靠对官方核。leader 抽了 7 行直接对官方源码：MU `mute_combo_count`（`ModMuted.cs:46-51`）、CO `coverage`（`ManiaModCover.cs:35-42`）、mania FL `size_multiplier` 与 `combo_based_size`（`ManiaModFlashlight.cs:18-25`）、AC `minimum_accuracy`（`ModAccuracyChallenge.cs:54-61`）、WD `final_rate`（`ModWindDown.cs:27-32`）、EZ `retries`（`ModEasyWithExtraLives.cs:19-24`），默认值、上下界、步进都一致。
- 取整：框架在 `decimal` 上做 `Math.Round`（`osu-framework` `BindableNumber.cs:77-84`），默认是银行家舍入，实现方照这个做，u5 钉住。

**裁定**
1. **D325 的四项现在就进规则表**（修复轮 1）：SD 与 PF 只在 `lane/22e` 上（22e-2a，未并入），但规则表按缩写和模式登记，不依赖目录里有没有这个 mod。22e-2b 接面板时直接用。四项：
   - SD `restart`，默认 false（`ModFailCondition.cs:16-17`，`ModSuddenDeath.cs:14` 继承）；
   - osu SD `fail_on_slider_tail`，默认 false（`osu.Game.Rulesets.Osu/Mods/OsuModSuddenDeath.cs:22-23`）；
   - PF `restart`，默认 true（`ModPerfect.cs:28` 在构造里改默认）；
   - mania PF `require_perfect_hits`，默认 false（`ManiaModPerfect.cs:14-15`）。
   `panelVisible` 先标 true；面板露不露出照红线在第二阶段（或 22e-2b）接线时定：同一批里没有消费方读的，不露出。
2. **面板里设置项的顺序**：官方没有 `OrderPosition` 的项按反射顺序排，实现方标了推断。第二阶段做面板时对照官方的实际排列再定，不在这一轮改。
3. 修复轮 1 只做第 1 条：规则表加四行、单测补上（默认值、序列化往返、PF 的 `restart` 默认 true 在全默认时序列化成 `{}`），不开浏览器，haiku max。brief 写在下面。

### 修复轮 1 brief（haiku max，不开浏览器）

- 工作树 `<repo>/.claude/worktrees/22i`（`lane/22i`，HEAD `83765041`）。跑法、检查链、不许做的事与第一阶段 brief（`lane-reports-2026-10-01/22i-evidence/seg1-brief.md`）相同，证据与进度放 `.tmp/22i/evidence/seg1-fix1/`。
- 只改 `src/mods/modSettingRules.ts`、`src/mods/modSettings.test.mts`（要动 `modSettings.ts` 先停下报 leader）。
- 先用 `git -C $OW_REF_ROOT/osu show pinned-b11b274d:<path>` 亲读上面四处官方源码，行号对不上就照实写。
- 单测：四项的默认值与类型；序列化往返；PF 全默认时序列化成 `{}`、`restart=false` 时写出 `{"restart":false}`；SD 的 `fail_on_slider_tail` 只在 osu 有。
- 单测拔线（`mut-copy` 副本里改）：PF `restart` 默认改成 false，要红。
- 收尾：检查链退出 0；两个单测文件逐个单独跑，引用通过数。交付报告写在返回文本里。

## 修复轮 1 审查（2026-10-29，leader）

接受，提交为 `lane/22i` `cc75ffff`。D325 四项进了规则表：SD `restart`（四模式）、osu SD `fail_on_slider_tail`、PF `restart` 默认 true（osu、taiko、catch、mania）、mania PF `require_perfect_hits`；官方行号实现方亲读核过。默认值单测这一处手写官方值（不从规则表读），拔线（PF `restart` 默认改成 false）红 3 条。leader 复跑 `modSettings.test.mts` 30/30；实现方检查链退出 0，单测 4367。

工区外误写了一个文件（193 字节）。按规矩不删，记在这里。

第一阶段到此结束。第二阶段（面板定制区、局内读取、Ranked 判断、录制与重放接线、端到端）要改 `SongSelect.svelte`、`Gameplay.svelte`、`catalogue.ts`，排在 22e、34d 之后，开浏览器。

## 22f 转来（2026-10-29，leader 审 22f 第一阶段时）

- DA 的数值项要「可空默认」：空表示沿用谱面（官方 `DifficultyBindable`）。规则表的默认值类型由 22f 段 B 在本票并入之后改成 `number | null`，本票第二阶段不用先做；定制区的数值控件若假定默认值非空，写进本票的交接说明，22f 段 C 接手。
- `modScoreMultiplier.ts` 读 osu 的 DA 用的是驼峰键，本票模型是下划线键；22f 段 B 统一成本票的键。

## 22i-2a brief 与裁定（2026-10-30，leader）

[brief](../lane-reports-2026-10-01/22i-evidence/seg2a-brief.md) 已写好。

1. **第二阶段拆成两段。**
   - 2a 不开浏览器，做这些：
     - 露出表；
     - 选中状态与持久化；
     - 面板定制区的代码；
     - 选歌页速度热键（D128）；
     - Ranked 接设置（D175）；
     - 局内读取；
     - 录制与重放；
     - 单测与单测拔线。
   - 2b 开浏览器，做这些：
     - 端到端，含 22h 留下的四项与 Cover 0.2、0.8 两档、D175 的 Unranked；
     - 视觉循环；
     - 回归。
   - 依据：接线要改 `SongSelect.svelte`、`Gameplay.svelte`、`catalogue.ts`、回放录制，端到端要覆盖的设置项有十几个。分开以后浏览器通道只被占用 2b 那一段。
2. **2a 的前提是 22e、34d 已并入集成分支。**
   - 22e：失败条件类的四个设置项要有消费方（`failMods.ts`）；
   - 34d：同改 `SongSelect.svelte`。
   - 派发前 leader 用 `git worktree add .claude/worktrees/22i lane/22i` 重建工作树，再把集成分支并进来。
3. **露出照红线：先列露出表，没有消费方读的设置项不露出。** 由 leader 按报告登记 DEBTS。DA 的数值项照「22f 转来」留给 22f 段 B、段 C，本票不做。
4. **观看回放时，消费方读回放里携带的 `modSettings`，不读当前选中集合。** 依据是故事 259「回放真实反映当时打的什么」，与第一阶段中途裁定 2 是同一条路。

## Comments

- 2026-11-11 leader 关票：并入集成分支 `89fff39f`。impl/22i 1019a0bd（原实现方 API 中断，同工作树收尾者提交并合并）；并入后 leader npm run check 7032/7032；tests/22i-mod-settings.spec.ts 9/9（--gpu，收尾者在合并 <pruned> 后的 tip 上）；视觉五轮。顺带修 30 的 resimulate.ts 按默认设置重新模拟的错（先红 1230000 对 1082000）。搁置：adjust_pitch 不在面板露出（等 23c）；DA 数值项可空默认（等 22f）。
