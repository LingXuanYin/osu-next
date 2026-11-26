# 41: 首次运行引导（瘦身版两步）

**What to build:** 新访客第一次打开时的两步向导：**语言选择** → **导入引导**。对齐官方那个引导的弹出机制与
「可从设置页重开」的能力。

**为什么只有两步**：官方是五步，但其中三步在本项目已经不存在——从旧客户端导入被排除、
界面缩放被「桌面设置不照搬」通则排除、新旧默认二选一随不做兼容层落空。
**活下来的两步恰好都成立**：语言选择因为做了四种语言而有意义；导入引导因为**空谱面库是本项目的
必然初始状态**（没有内置谱面）而不是可选项。

**设置页里指向官方的外链换成本项目仓库地址。**

**Blocked by:** 33, 34, 38

**Status:** done

- [ ] 首次打开自动弹出，走完两步后不再弹
- [ ] 可从设置页重新打开
- [ ] 导入引导能直接把玩家带到导入入口
- [ ] 外链已替换

---

## 追加（2026-09-13，leader 核实）：官方的弹出机制

`$OW_REF_ROOT/osu` @ `pinned-b11b274d`，`osu.Game/Overlays/FirstRunSetupOverlay.cs`：

| 事实 | 行号 |
| --- | --- |
| 官方步骤顺序：`ScreenWelcome` → `ScreenUIScale` → `ScreenBeatmaps` →（`SupportsImportFromStable` 时）`ScreenImportFromStable` → `ScreenBehaviour` | `:39-44` |
| `ScreenWelcome` = 语言选择按钮组（`Enum.GetValues<Language>()` 逐个 `LanguageButton`，点了立即切换 `game.CurrentLanguage`）+ 一个 `PreferOriginalMetadataLanguage` 复选框 | `osu.Game/Overlays/FirstRunSetup/ScreenWelcome.cs:26-133` |
| 弹出条件：设置 `ShowFirstRunSetup`（默认 true）为真时在 `LoadComplete` 调 `Show()` | `:54-56`；`OsuConfigManager.cs:170` |
| 🔴 **`Show()` 先把玩家带到主菜单再弹出**（`PerformFromScreen(…, typeof(MainMenu))`），并在主菜单上 `ReturnToOsuLogo()`（顺带隐藏工具栏） | `:59-70` |
| 🔴 **中途关掉**（`CurrentStepIndex != null`）时发一条通知 `ClickToResumeFirstRunSetupAtAnyPoint`，点通知重新打开 | `:72-89` |
| 🔴 **只有走完最后一步才把 `ShowFirstRunSetup` 置 false**——中途关掉不置 false，下次启动还会弹 | `:91-97` |
| 从设置页重开：General → Quick actions 里的 `RunSetupWizard` 按钮 | `osu.Game/Overlays/Settings/Sections/General/QuickActionSettings.cs:27-43` |

⇒ 本票的两步 = 官方 `ScreenWelcome`（语言部分）+ `ScreenBeatmaps` 的本地化替身（导入引导）。
- **验收第 1 条收紧为官方口径**：首次打开 → 先落到主菜单（05b 的 `Initial` 态）再弹；**走完两步**后不再弹；**中途关掉下次仍弹**，且关掉时发出"点击继续"通知（38 号票的通知通道）。
- `PreferOriginalMetadataLanguage` 复选框：先查 `src/settings/schema.ts` 有没有这一项；有就一起放进第一步，没有就不做并在注释里写明。
- 依赖追加：**05b**（弹出前要落到主菜单）。台账已登记。

---

## 范围追加（2026-10-14，45 号对账）

故事 **332**（首次运行引导的语言预选按浏览器语言）在 41 号票面里没有条文；DEBTS **D159** 承接方即本票。与 33 号票的同名节互为呼应：33 承接 330 / 331 / 525，本票承接 332。

1. **第一步的初始选择按浏览器语言猜**：`navigator.language` / `navigator.languages` 的 `zh` / `ja` / `ko` / 其余 映射到本仓的四种语言（其余 → `en`）。**官方不是在首启屏里猜**：`ScreenWelcome` 只是绑定 `game.CurrentLanguage`（`ScreenWelcome.cs:88`），而 `CurrentLanguage` 的初值来自框架 locale（`OsuGameBase.cs:180,317,443`）——猜发生在一层之下。**开工时亲读那条链并写进规则表**（下一节有 agent 核过的行号），不要从本仓的写法反推。
2. **回落**：猜不出或多语言冲突时默认 `en`，并且**不因为猜错而阻塞第二步**——玩家在第一步随时可以改。
3. **票面第 40 行的口径要改**：那里写「`PreferOriginalMetadataLanguage` 复选框：先查 `src/settings/schema.ts` 有没有这一项；有就一起放进第一步，**没有就不做**并在注释里写明」。33 号票的范围追加已把这条**改成必做**（元数据原文 / 转写开关由 33 落地）——本票的第一步要把它放进去，而不是「没有就不做」。

**验收补充**：把浏览器语言设成 `zh-CN` / `ja` / 一个不支持的地区码，三种情况下第一步的初始高亮项分别是中文 / 日文 / 英文；拔线（写死 `en`）必须红。

### 补充：证据链与边界（上节已覆盖决策，本节只补官方证据、共用函数与验收细则）

33 号票承接 330 / 331 / 525（元数据的原文/转写开关、24 小时制）；**本票承接 332**（首次运行的语言预选）。两票在同一处交叉——33 的「按浏览器语言预选」一节与本条讲的是同一个判定函数，**共用一个出处，不各写一份**（见 33 号票「范围追加（2026-10-14，45 号对账）」第 3 条的末句）。

#### 1. 引导第一步的语言选择：初始高亮项按浏览器语言猜

- **官方机制**（`pinned-b11b274d`，开工时亲读）：`osu.Game/Overlays/FirstRunSetup/ScreenWelcome.cs` 里的 `LanguageSelectionFlow` **枚举全部语言生成按钮**（`Enum.GetValues<Language>().Select(l => new LanguageButton(l) { Action = () => language.Value = l })`），初始的高亮项不是这个屏幕自己算的——它 `language = game.CurrentLanguage.GetBoundCopy()`（`:88`），也就是**直接吃应用当前的语言**，再在值变化时（`BindValueChanged(…, true)` 的立即回调）把 `Selected` 逐个刷成 `c.Language == language`（`updateSelectedStates`，`:99-103`）。
- **「当前语言」从哪来**：`osu.Game/OsuGameBase.cs:180` 的 `CurrentLanguage` 是 `new Bindable<Language>()`，其值由 `:443` 的 `updateLanguage() => CurrentLanguage.Value = LanguageExtensions.GetLanguageFor(frameworkLocale.Value, localisationParameters.Value);` 从**框架的 locale** 推出来，而框架 locale 在 `:317` 由 `CurrentLanguage` 反向绑定。⇒ 官方的「预选」= **操作系统/框架的地区设置**，在浏览器里的等价值就是**浏览器语言**（`navigator.language` / `navigator.languages`）。
- **要建什么**：
  1. 首次运行引导第一步的语言按钮组，**初始高亮项**由浏览器语言推出；
  2. 判定规则照故事 332 的括号：**若浏览器语言在 en / zh / ja / ko 之内 → 带出对应选项；否则落到 en**；
  3. 「在之内」的匹配语义开工时定并写进票面（语言标签有地区后缀，例如 `zh-CN` / `zh-TW` / `en-GB` / `ja-JP`——**用主语言子标签匹配**是最稳的一档；`zh-TW` 归到 `zh`，因为本项目**不做繁体**，见本票票首「界面支持四种语言，不做繁体」）。
  4. 引导**只是预选**，玩家点别的按钮就切过去（照官方 `LanguageButton.Action` 立即切换 `game.CurrentLanguage` 的行为）。
- ⚠️ **与 33 号票共用判定函数**：那个「语言标签 → 四种语言之一，落空回 en」的映射函数**只写一份**，33 与 41 都调它。开工时定它在哪个模块（`src/` 的语言相关模块，由 33 号票先落地），本票只消费。

#### 2. 修掉 `PreferOriginalMetadataLanguage` 复选框那条

本票上一节（「追加（2026-09-13，leader 核实）：官方的弹出机制」）的末条写的是：

> `PreferOriginalMetadataLanguage` 复选框：先查 `src/settings/schema.ts` 有没有这一项；有就一起放进第一步，**没有就不做**并在注释里写明。

**这条作废。** 33 号票的「范围追加（2026-10-14，45 号对账）」已把元数据的原文/转写显示开关（故事 330、525）从「有就放，没有就不做」改成**必做**，并且 `titleUnicode` 早已解析入库（`src/beatmap/osz.ts:49` 的 `DifficultyMeta.titleUnicode`）。⇒ **本票第一步的这个复选框变成那个开关的入口，是必做项，不是可选项。**

官方依据不变：`ScreenWelcome.cs` 里那个 `SettingsCheckbox` 的 `LabelText = GeneralSettingsStrings.PreferOriginalMetadataLanguage`、`Current = frameworkConfig.GetBindable<bool>(FrameworkSetting.ShowUnicode)`（本票上一节记的行号范围仍在，开工时逐行复核）。**注意官方绑的是框架的 `ShowUnicode`，不是 osu! 自己的设置键**——本仓落到哪个 schema 键由 33 号票定，本票只负责在第一步里把它放出来。

#### 3. 页首不变

`**Blocked by:** 33, 34, 38` **不变**：本条的判定函数与 schema 键都来自 33，第一步的 UI 依赖 34（导入引导第二步的顺序）与 38（中途关掉时的「点击继续」通知）。**不新增依赖。**

#### 验收条件（本条）

1. 规则表：官方预选机制的完整链条（`ScreenWelcome.cs` 的 `LanguageSelectionFlow` → `OsuGameBase.cs:180` 的 `CurrentLanguage` → `:443` 的 `updateLanguage` → 框架 locale），每行带 `file:line`；以及本仓选定匹配语义的理由。
2. 单测：语言标签 → 四种语言的映射，覆盖 `en` / `en-GB` / `zh` / `zh-CN` / `zh-TW` / `ja` / `ja-JP` / `ko` / `de`（落空）——**落空的落到 en**。
3. 🔴 **端到端从真实入口**（清空存储后首次打开）：把浏览器的语言设成两个不同的值（一个在四种之内、一个不在），读引导第一步的**初始高亮项不同**且分别等于期望值；拔线（恒高亮 en）必须红。
4. 点别的语言按钮立即切换，且这句立即生效（照官方 `Action` 的即时语义）；拔线必须红。
5. `PreferOriginalMetadataLanguage` 复选框在第一步里可见且可用（33 的开关尚未落地时，本条的这条验收排在它之后——**开工时确认 33 的进度**）。
6. 回归：本票原有的四条验收（弹出时机、走完不弹、中途关掉下次仍弹、可从设置页重开）、33 号票的 spec、`tests/05b-main-menu-routing.spec.ts`（弹出前落到主菜单）；`npm run check` 退出 0。
7. 视觉循环 **≥3 轮**：第一步在两种浏览器语言下的初始高亮项各一张 PNG（高亮态是本条唯一的观感面）。

## 范围追加（2026-10-19，leader 合成 46 号票 critique 时，DEBTS D256）：空库页的出路

- **现象**（基线 `d6c9769`；46 号票 A 段 `02-menu-initial`、`07-select-empty`）：
  - 选歌页空库态把人指向页脚「选项」里的「导入 .osz」（`src/screens/SongSelect.svelte:3677-3681`），入口在页面最底部，离视线远；
- **官方**：首次运行有引导浮层，本票的两步向导对应它。主菜单初始态只有 logo，这一点与官方一致，不改。
- **做法**：
  - 向导的导入一步把人直接带到导入入口（本票验收第 3 条）；
  - 跳过了向导的人，在空库态也要能一眼找到导入：入口的位置与文案一起看。
- **验收**：空库态下导入入口在首屏可见区域内（端到端读位置），视觉循环里看一遍。

## Comments

### 2026-11-12 leader agent brief（合同；正文是背景）

**依赖现状**
- 34、38、05b 已关票。
- 33 的功能已全部并入集成分支：段 A–E 都在 52a00dfa 及之前。33 还没关票，只差段 D 一处补丁和一次全量回归，不影响本票。
- 本票从 33 消费的东西：
  - 映射函数 `detectLanguage`：`src/i18n/languages.ts:54`；
  - 设置键 `language` / `showUnicode`：规则表见 33 票面「段 A 审查」；
  - 文案约定：同一节的「段 B–E 的约定」。
- 本票新加的界面文字一律走 `src/i18n/strings/<区域>.ts` 与 zh / ja / ko 译文表，硬编码扫描单测会查。

**Desired behavior**：照正文。官方弹出机制、两步内容、预选链、空库页出路都在正文里。补三点：
1. **设置键**：`showFirstRunSetup` 缺省 true（`OsuConfigManager.cs:170`），只有走完最后一步才置 false（`FirstRunSetupOverlay.cs:91-97`）。从设置页 General → Quick actions 的「运行设置向导」重开（`QuickActionSettings.cs:27-43`）。
2. **第一步**：语言按钮组的初始高亮项来自当前 `language` 设置，没存过时就是 `detectLanguage(navigator.languages)` 的结果。按钮下方放 `showUnicode` 复选框（`ScreenWelcome.cs`）。
3. **外链**：设置页里凡是指向官方站点、仓库的链接，换成项目仓库地址。开工时 grep 列全；一处都没有时，在交付里写明。
4. 本票范围内，Desired behavior 没有逐条写出的细节（时长、缓动、层序、显隐条件、取值），以上面引用的官方类在 pinned-b11b274d 的实现为准；与官方不同的地方只限 brief 明写的已知偏离。

**已知偏离**：官方五步只留两步，理由见正文票首。第二步用本地导入引导，替代官方的 `ScreenBeatmaps`。

**存量 e2e 不能被向导挡住（硬要求）**
- 每个存量 spec 都从空存储开始，向导会在主菜单弹出。要选一种机制，让存量 spec 默认不弹、本票 spec 能开启。
- 不给生产路径加测试专用的分支，除非确实没有别的办法；真要加，写明理由，并把机制写进 `tools/local/README.md`。
- 本机跑本票 spec 和最直接的几份存量 spec（05b-main-menu-routing、33a、32d），全仓回归交 leader 在远端跑，交付时列出受影响面。

**验收**：
- 正文四条原验收，加两个范围追加各自的验收；
- 视觉 ≥ 3 轮，en / ja 各看一遍；
- 改过的 `.svelte` 跑 impeccable `detect --json`；
- `npm run check` 退出 0。
- 「拔线即红」由 `/tdd` 的先红后绿满足。
