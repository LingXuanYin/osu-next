# 38f：全局动作处理器、音量 OSD 与设置变更提示条（追加票）

**Status:** done

**阻塞于**：**38 已关**，无未关的阻塞票。`App.svelte` 与 16b / 32c / 41 串行（见「红线」）。
**性质**：功能补漏（全局壳层）+ 功能 parity。**起因**：45 号对账（2026-10-14）查出 spec 故事 334、336、374 从未开票，故事 375、376、529、530 部分交付，故事 286 从未开票。

## 现象

- **没有音量浮层**：只有游玩屏的滚轮调主音量（`src/screens/Gameplay.svelte:311` 的 `handleGameplayWheel`，步长自定 0.05/格，注释自陈「不做官方那套全局 VolumeOverlay 累加/加速度」）。选歌页、结算页、加载页都没有，也没有自动收起的音量条。
- **全局动作处理器只有一半**：`src/settings/keybinds.ts:349-353` 登记了 `increaseVolume` / `decreaseVolume` / `previousVolumeMeter` / `nextVolumeMeter` / `toggleMute` 的默认绑定，玩家能在改键界面重绑；但 `src/App.svelte:244` 的 `handleGlobalKeydown` **只处理 `toggleToolbar`**（`if (hits.includes('toggleToolbar'))`），其余全局动作没有处理器——重绑了也不会有任何效果。
- **皮肤切换快捷键只有登记没有处理**（故事 286）：`src/settings/keybinds.ts:297-299` 有 `randomSkin`（Ctrl+Shift+R）、`previousSkin`（Ctrl+Shift+E）、`nextSkin`（Ctrl+Shift+T），三个都没有处理器。32 票面没写这条机制。
- **设置变更提示不是「新替旧」**：`src/settings/osd.ts:60` 每次 `pushInfo` 都生成新 id，连续改同一项会并排堆叠，不是替换。
- **没有快捷键提示**；三条音量键 `tracked = false`（`src/settings/schema.ts:45` 一带），皮肤切换也不在追踪集里。

## 要建什么

1. **官方规则表**，逐行带 `file:line`（`pinned-b11b274d`）：
   - `osu.Game/Overlays/VolumeOverlay.cs`：浮层的形态（音量条的位置、尺寸、显示的数值与百分比、自动收起时长、多音量总线怎么切换）。
   - `osu.Game/Overlays/Volume/VolumeMeter.cs` / `MasterVolumeMeter.cs`：条本身的 UI（刻度、填充、`adjust_step`）。
   - `osu.Game/Input/Bindings/GlobalActionContainer.cs` 的 `audioControl` 分类：每个动作的语义（`increaseVolume` 是调**当前选中的那条**总线吗？`previousVolumeMeter` / `nextVolumeMeter` 怎么切）。
   - `osu.Game/Overlays/OnScreenDisplay.cs` 与 `Overlays/OSD/TrackedSettingToast.cs`：提示条的形态（标题 + 当前值 + 可选的快捷键提示），以及「新替旧」的机制（同一个设置项再改时替换而不是堆叠）。
   - `osu.Game/Configuration/OsuConfigManager.cs` 里 `TrackedSetting` 的登记（plan.tsv 写 `:280-312`，**开工时逐行核实**）；`OsuGame.cs` 的皮肤切换动作（plan.tsv 写 `:1636-1657`，同样核实）。
2. **全局动作分发**：`App.svelte` 的 `handleGlobalKeydown` 从「只处理 toggleToolbar」扩成一张动作表，覆盖：
   - 三条音量动作 + 静音；
   - 皮肤切换三条（`randomSkin` / `previousSkin` / `nextSkin`）——需要 `SkinManager` 一侧的「随机挑一个 / 上一个 / 下一个」能力（39c 已关，管理入口在）。
3. **音量浮层**：任意屏幕滚轮调音量（各屏独立决定是否支持——故事 529 原文；游玩屏现在受 `gameplayScrollLocksVolume` 约束，那条行为保留）+ 自动收起的音量条。**选歌页照官方只收 Alt+滚轮**，纯滚轮归列表（2026-10-18 43m 票面「裁定（审第一阶段报告后）」第 1 条；官方 `osu.Game/Graphics/Containers/OsuScrollContainer.cs:60-66`）。43m-b 对 Alt+滚轮只 `preventDefault`、不 `stopPropagation`，本票的处理器照样收得到。
4. **提示条改替换式**：`osd.ts` 的 `pushInfo` 对同一个设置项改出新替旧；带快捷键提示。
5. **追踪集**：三条音量键进追踪集；皮肤切换进追踪集。

## 验收条件

1. 规则表逐条带出处，含每个全局动作的语义与官方行号。
2. 🔴 **端到端从真实入口**：
   - 在选歌页 **Alt+滚轮** → 音量条出现、数值变化、几秒后自动消失；纯滚轮不调音量（2026-10-18 改，见「要建什么」第 3 条）；拔线必须红。
   - 按 Alt+↑（或重绑后的键）→ 音量变化且提示条出现；**先重绑一次再按**，证明走的是改键表不是硬编码；拔线必须红。
   - 按皮肤切换键 → 当前皮肤真的换了；拔线必须红。
   - 连续改同一个设置项两次 → 提示条是**替换**不是堆叠（断言屏幕上同时只有一条）；拔线必须红。
3. 游玩屏的滚轮：`gameplayScrollLocksVolume` 的行为不变（回归）。
4. 回归：`tests/32b-settings-reach-game.spec.ts`、`tests/38c-jukebox-next-plays.spec.ts`、`tests/05b-main-menu-routing.spec.ts`（全局键处理面）；`npm run check` 退出 0。
5. 视觉循环 **≥3 轮**，亲眼看 PNG：音量条（三档视口）、提示条（带与不带快捷键提示）、多条时的替换行为。

## 红线 / 约束

- port 块：**42530**。
- `src/App.svelte` 与 16b / 32c / 41 串行（全局快捷键处理都在这一个文件）。
- **不并入 38b**：38b 管 toast 的交互差距，本票管 OSD 通道。

## 范围追加（2026-10-15，DEBTS D179，由 38g 第一阶段转来）

音乐热键（上一首、下一首、播放暂停）并进本票的全局动作分发。现象与官方出处见 D179。

- 照官方 `osu.Game/Overlays/Music/MusicKeyBindingHandler.cs:34-68` 实现：
  - 按键重复时，或「允许控制音轨」为假时，不处理；
  - 上一首、下一首在「选中被锁」时不处理；
  - 成功时弹出提示条（`MusicActionToast`，`:83-88`），复用本票改成替换式的那个提示条。
- 两把锁（选中锁、允许控制音轨）由 38g 落在点唱机层，本票只读它们，不另做判断。如果 38g 还没有关，本票排在它之后。
- 端到端：
  - 先重绑一次键位再按，证明走的是改键表；
  - 在结算页按上一首、下一首，不换曲；
  - 拔线必须红。
- 关票时核销 D179。

## 范围追加（2026-10-16，DEBTS D181，由 43l 第一阶段转来）

全局动作分发器不得照抄 `App.svelte` 原来的整体守卫，即「目标是 INPUT、TEXTAREA、SELECT 就整体返回」。

- 43l 会把这条守卫改成「只放过文本框自己处理的键」，并写成纯函数（D181，43l 票面「裁定（审第一阶段报告后）」第 5 条）。本票的分发器用同一个函数判断。
- 否则搜索框常驻焦点以后，选歌页上的音量、静音和音乐热键（D147、D179）都会失效。
- 如果本票先于 43l 开工，就先回 leader 排序，不要自己另写一套判断。

### 补充（2026-10-16，leader 关 43l 时）

上一节说的函数已经落地：`src/screens/textBoxKeys.ts` 的 `focusedControlHandlesKey(target, textKeyEventOf(e))`。调用样例是 `src/App.svelte` 的 `handleGlobalKeydown`。规则与官方出处写在该文件的头注释里。

## 范围追加（2026-10-18，leader 审 16b 第一阶段时，DEBTS D212）

- **过渡屏上的滚轮调音量**：官方加载页挂了 `GlobalScrollAdjustsVolume`（`osu.Game/Screens/Play/PlayerLoader.cs:212`），滚轮改主音量并出 OSD。
- 16b 的过渡屏不带这一项（它的 `AllowGlobalTrackControl => false` 只管音轨选择，不管音量）。本票做完滚轮与 OSD 之后接进过渡屏，**注意与选歌页的同一手势不要冲突**：过渡屏期间选歌页已卸载。
- 16b 的裁定表把这行记为 38f（16b 票面「裁定（审第一阶段报告后）」第 10 条）。

## 范围追加（2026-10-28，leader，DEBTS D303）

- 三个全局动作登记了默认键、没有处理器：`toggleNotifications`（Ctrl+N）、`toggleFpsDisplay`、`takeScreenshot`（F12）。官方出处见 D303。
- 一并纳入「全局动作分发」那张动作表。`toggleSettings` 已由 32c 第一阶段补上（工具栏设置按钮的热键），`toggleNotifications` 照同一个写法（工具栏通知按钮的热键）。
- `takeScreenshot` 在浏览器里怎么落（下载 PNG 还是不做），开工时照官方 `ScreenshotManager.cs` 定，写明裁定。

## 派发（2026-10-29，leader）

- 第一阶段派出，不开浏览器，haiku max，[brief](../lane-reports-2026-10-01/38f-evidence/seg1-brief.md)。工作树 `.claude/worktrees/38f`，分支 `lane/38f`，起于集成分支 `1b308d00`。
- 拆段：`App.svelte` 现在归 32c、21e，`SongSelect.svelte`、`Gameplay.svelte`、`PlayerLoader.svelte` 也有别的道在改。第一阶段只做逻辑层（音量步长与加速、全局动作分发表、皮肤切换、音乐热键、提示条改替换式、追踪集），不写界面、不碰这几个文件。第二阶段等 `App.svelte` 轮到本票，接线、界面（impeccable 加视觉循环）、端到端一起做。
- `takeScreenshot` 的浏览器落法由实现方照 `ScreenshotManager.cs` 给建议，leader 裁定。

## 第一阶段中途裁定（2026-10-29，leader）

第一位实现方中途中断（读完官方与本仓、还没写代码，工作树干净），派了第二位从 `progress.txt` 接着做。第二位报来两件，leader 裁定后经消息发给它：

1. **切皮肤的三个快捷键不在本票做，挪到 [39l](39l-skin-library-and-cycle.md)（DEBTS D326）。**
   - 本仓只存一套导入皮肤（`src/skin/currentSkin.ts:119`），「恢复默认外观」删记录（`:126-131`），没有可循环的列表。
   - 官方的三个动作在已装皮肤的列表上循环（`osu.Game/Skinning/SkinManager.cs:145-232`），要先有多套皮肤的库，这是 spec 故事 283 没交付的那一半。
   - 本票的分发表先不给这三个动作登记处理器，单测与 spec 都不写。「要建什么」第 2 条的皮肤部分、「验收」第 2 条「按皮肤切换键」作废，由 39l 承接。
2. **三条音量键照官方不进追踪集。** 官方的音量不是 `TrackedSetting`，调音量的反馈走音量浮层，不走设置变更提示条。「要建什么」第 5 条的音量部分作废。皮肤切换进追踪集也随第 1 条挪到 39l。
3. 静音：本仓没有静音。照实现方核过的做法，写 `volumeMaster = 0` 并记住原值，取消静音时还原；不改 `src/audio/audioSettingsBridge.ts`。

## 第一阶段审查（2026-10-29，leader）

实现方的报告写在返回文本里；规则表与证据在 `lane/38f` 工作树的 `.tmp/38f/evidence/seg1/`（`notes-01-rules.txt` R1–R60）。代码由 leader 按路径提交在 `lane/38f`（`68864901`，9 个文件）。没开浏览器，spec 没跑。

**leader 复核**
- 直接：逐文件重跑单测，`volumeControl` 29/29、`globalActions` 11/11、`musicHotkeys` 10/10、`osd` 8/8。实现方的检查链第 4 次退出 0，单测 4315 全过。
- 回源：
  - `VolumeMeter.cs:311-385`：步长 0.01，乘子先用后乘 1.8、封顶 5，150 ms 不动就复位；`adjustVolume` 与它一致，连按序列 0.01、0.018、0.0324、0.05。
  - `GameplayScrollWheelHandling.cs`、`OsuConfigManager.cs:120`：官方 `MouseDisableWheel` 默认关，游玩中滚轮默认调音量。
  - `OsuGame.cs:1624`：F10（`ToggleGameplayMouseButtons`）由 `OsuGame` 处理；`ToolbarMusicButton.cs:105-110`：工具栏音乐按钮上滚轮调音量。
- 拔线 u1–u5 全红，读了表与红的消息。

**裁定**
1. 接受。
2. **首个音量键只出浮层、不改音量**：照官方（`VolumeOverlay.cs:100-112`）。票面「按 Alt+↑ → 音量变化且提示条出现」是写票时的简写，作废；T2 照官方。
3. **静音照官方不落盘**：官方静音在输出端乘 0，存储的音量不变，也不持久化。第一阶段写 `volumeMaster = 0` 的做法刷新后会丢原值，第二阶段改：静音是运行时状态，在音频桥的输出端乘 0。授权第二阶段改 `src/audio/audioSettingsBridge.ts`（只加静音的乘数），`volumeControl.ts` 的静音同步改。第一阶段中途裁定第 3 条作废。
4. **游玩中全局键**：`App.svelte:271` 的 `if (inGameplay) return` 让全局键在游玩中整体让位，官方 `OsuGame.OnPressed` 不按屏幕挡，游玩中音量键照常。第二阶段照官方：分发器不带这条守卫；游玩里有别的绑定与全局键冲突的，照官方的处理顺序核一遍，写进报告。
5. **截图**（D303 的 `takeScreenshot`）：采用实现方的建议。画布这一帧存成 PNG 下载，文件名照官方 `osu_yyyy-MM-dd_HH-mm-ss.png`（重名加序号），再走通知托盘。不写剪贴板。截图只含画布、不含 DOM 层，写进票面作为浏览器里的偏离。快门音照官方播。
6. **设置变更提示照官方走独立的 OSD 通道，不进通知托盘**（票面「红线」：不并入 38b）。第二阶段做 OSD 界面（时序照官方 500 + 1500 ms），`osd.ts` 不再往托盘推；`tests/32b-settings-reach-game.spec.ts:305` 读托盘文字的断言照这条改。
7. 同一个值再写不出提示（官方 `ValueChanged`）：接受。文案接受。
8. **三处票外的偏离并进本票第二阶段**，登记 D327：
   - F10 切换游玩鼠标按键：设置项与消费者都在，缺处理器，照 D303 那几条一并接进分发表；
   - 工具栏音乐按钮上滚轮调音量；
   - `gameplayScrollLocksVolume` 默认开，官方默认关（`OsuConfigManager.cs:120`），改成默认关。
9. 浏览器滚轮的 `deltaY`、`deltaMode` 到官方 `ScrollDelta`、`IsPrecise` 的映射，第二阶段实测后定，写进报告。

**第二阶段**：要改 `App.svelte`（32c、21e 在改）、`SongSelect.svelte`、`Gameplay.svelte`、`PlayerLoader.svelte`，排在 32c、21e 并入之后，开浏览器。

**第二阶段补一条（2026-10-29，leader，32c 2b 审查时查出）**：`src/settings/osd.ts` 头注释里的官方路径 `osu.Game/Overlays/OSD/OnScreenDisplay.cs` 在 `pinned-b11b274d` 里不存在，应为 `osu.Game/Overlays/OnScreenDisplay.cs`（`TrackedSettingToast` 才在 `Overlays/OSD/`）。`lane/38f` 重写过这个文件，第二阶段核一遍，错的一并改。

## 补充（2026-10-29，leader，32c 2c 审查）

- Ctrl+N（`toggleNotifications`）的处理器走 `src/App.svelte` 的 `handleToolbarNotifications`，与点工具栏通知按钮是同一条路：抽屉开着时关抽屉、展开托盘（官方热键就是点这个按钮，`osu.Game/Overlays/Toolbar/ToolbarNotificationButton.cs:27` 的 `Hotkey`）。见 `rebuild/issues/32c-settings-side-drawer.md`「第二阶段 2c 审查」第 3 条。

## 与 32d 的合并约定（2026-10-29，leader）

- 32d 2b 会往 `src/settings/osd.ts` 的 `DISPLAY_NAMES` 与 `ENUM_VALUE_LABELS` 各加一项帧率上限（键 `frameSync`，tracked，照 `osu.Framework/Configuration/FrameworkConfigManager.cs:62`）。本票重写 `osd.ts` 时保留这两项；两边谁先并入，后并的一方由 leader 合并时补上。
- Ctrl+F7 循环切换帧率上限是 D346，归本票第二阶段（32d 第一阶段审查裁定 1）。

## 工作树已删、分支保留（2026-10-30，leader）

D: 盘只剩 1.3 GB，闲置的工作树 `.claude/worktrees/38f` 已删。删之前按规程列过链接与 reparse point。删之前把工作树里没入库的证据拷进了 [38f-evidence/seg1/](../lane-reports-2026-10-01/38f-evidence/seg1/)。

分支 `lane/38f` 保留在 `68864901`。下一段开工前，leader 用 `git worktree add .claude/worktrees/38f lane/38f` 重建，再把集成分支并进来。

## 第二阶段 brief 与补充裁定（2026-10-30，leader）

[brief](../lane-reports-2026-10-01/38f-evidence/seg2-brief.md) 已写好，端口块 42530。派发前 leader 用 `git worktree add .claude/worktrees/38f lane/38f` 重建工作树，再把集成分支并进来。

补充裁定（接着「第一阶段审查」的编号）：

10. **截图只在有游戏画布的画面上做**：
    - 只在游玩、观看回放时做。主菜单、选歌页、结算页没有游戏画布，F12 不处理，返回 false。
    - 浏览器截不到 DOM 层。要截就得加一个把 DOM 画成图的依赖，官方截图是整帧，这样做也照不全，所以不加。
    - 这一条与裁定 5 的「不含 DOM 层」一起，写进本票作为浏览器里的偏离。
11. **音效不在本票做**：截图的快门音、提示条的开关音与改值音、音量条的刻度音与悬停音，样本都属于 `osu-resources`。本仓没有界面音效层，这几种声音都归 44（D401）。裁定 5 的「快门音照官方播」作废。
12. **Ctrl+F7 循环切换帧率上限（D346）看 32d 有没有并入**：
    - 帧率上限这一项（`frameSync`）在 `lane/32d` 上，还没并入集成分支。
    - 本票派发时 32d 已并入：本票做。
    - 没并入：本票不登记这个处理器，D346 改归 32d 2b。那时分发表已经在了，32d 2b 只加一个处理器。派发时 leader 改 DEBTS 的承接方。

## Comments

> *This was generated by AI during triage.*

### 分诊附注（2026-11-09）

音量条等界面音效：样本与播放层归 44；44 已并入时，本票落地时把这些出声点接上 44 的挂载接口，44 后并入则由 44 接（见 44 票面 Comments）。

- 2026-11-10 leader 关票：并入集成分支 `ee59ea70`。全局动作：全局键统一经 dispatchGlobalKey（游玩键位先收）；音量浮层（首键只出浮层、静音乘 0 不落盘）、全局滚轮（选歌页只收 Alt）、工具栏音乐按钮滚轮、gameplayScrollLocksVolume 默认 false；屏幕提示条（单槽、500+1500 ms、不进托盘）；F10、FPS、Ctrl+N、音乐热键（读 38g 两把锁）、Ctrl+F7 帧率上限、F12 截图。38f spec 16/16，check 6678/6678，impeccable []，视觉三轮（静音按钮按官方改）。搁置：皮肤三热键 → 39l（D326），界面音效 → 44（D401）。改了 32b、32c 的托盘读数为 osd-toast。范围外：Alt+←/→ 可能触发浏览器后退；ToolbarMusicButton ↑/↓ 未做；settingsHotkey.ts 无人用。
