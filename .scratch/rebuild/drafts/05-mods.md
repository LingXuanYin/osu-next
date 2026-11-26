# Spec 草稿 · Mods（四模式全部）

> 本文件只翻译已有裁定，不做新决策。每条决策与故事都标注出处（题号 / 票号 / 官方类名）。
> 官方参照：`$OW_REF_ROOT/osu` @ `pinned-b11b274d`。归档实现：`<repo>/src/`（当前工作树，
> 等价于 `bd291d0` / `archive/2026-09-06/*`）。

## 0. 区域边界（先划清楚，避免与相邻区域重复）

本区域拥有：mod 目录数据（四模式全部 mod 的定义、互斥关系、可配置项、官方分数倍率）、
mod 选择/应用的运行时状态、mod 面板 UI 的行为规则（热键风格、搜索框）、
mod 预设的存取、Cinema 的产品语义、变速类 mod（含官方"变速是否变调"的行为差异与动态变速）
对播放时钟提出的契约要求。

本区域**不拥有**、只作为消费方或提供方与之接线：
- **`ScoreState`/HP/评级/结算页统计**（Scoring/HP/Results 区域）：本区域只提供"这局选了哪些 mod、
  每个 mod 的官方分数倍率是多少"，倍率如何 `round(标准分×合成倍率)` 接入总分、Muted/AccuracyChallenge
  的失败否决钩子如何驱动 HealthProcessor，都是 Scoring 区域的职责（见 07 号草稿 §0 的对称声明）。
- **`AudioClock` 本体的实现**（Audio/引擎区域）：本区域只提出"必须能在播放中就地重锚速率"这条
  契约要求（Q18 §2.4），不实现 `AudioClock` 类本身；DT/HT/NC/DC/WindUp/WindDown/AdaptiveSpeed 都是
  这条契约的消费方，不是提供方。真正的时间伸缩 DSP（变速不变调）算法选型同样不在本区域实现，
  但**必须在本区域的 spec 里显式列为待攻关项**（地图 Notes 明文要求，见 §2.4 与 §5.1）。
- **seek 的逐物件判定回退架构**（Replay/Autoplay 区域拥有）：Q12 定的"回放携带 mods"只要求
  mod 列表与 setting 值随回放存取、观战复用与实况相同的施加路径；`judgedEntries` 栈、
  `RevertResult` 差值回退这条架构要求本身属于 Scoring（判定处理器）与 Replay（seek 驱动）两个区域，
  本区域只是这条链路上"mods 要不要参与"这一环的答案（要）。
- **观看控制面的具体组件与常量**（0.05x–2x 倍速滑条、逐帧步进、±1s/±10s、信息横幅）：Q12 已裁定
  的这些细节属于 Replay 区域；本区域只关心其中与 mods 相关的那半句——观战时 `Score.Mods` 与实况
  `Mods.Value` 走同一份；Cinema（CN）也复用这条观战路径（§1 的 Cinema 故事）。
- **谱面自带打击音 / 谱面连击色 / 皮肤覆盖**（Skin/Audio 区域，Q7）：与本区域无关，但 §2.7 提到
  Muted 需要一条"节拍器"打击音，若默认皮肤没有这个音色，需要 Skin 区域补一份合成 WAV，本区域
  只提出这条跨模块依赖。
- **mania/taiko/catch/osu! 各自渲染层如何画出 Hidden/FadeIn/Cover/Flashlight 的遮罩、mania 双舞台
  `GridContainer` 并排布局、taiko 的 Swap/Constant Speed 转换逻辑**：这些的**数据层**（谱面变换、
  遮罩系数公式）属于本区域（因为它们是 mod 的定义本身），但**具体渲染实现**（Pixi 层怎么画、
  两个舞台怎么摆放像素）属于各自模式区域（OSTD/TAIKO/CATCH/MANIA）。本文档给出官方公式与常量，
  渲染落地由模式区域负责接线。
- **搜索语法 `keys=N`、随机选歌、mania 键数搜索**（Q22 前五件事）：IMPORT/SongSelect 区域拥有；
  本区域只拥有 Q22 里与 mod 面板直接相关的两件（F1 热键 + 热键风格设置、搜索框默认展开设置）。

## 1. 用户故事

### 核心集：难度与自动化（默认保留，已有裁定确认覆盖面不变）

1. 作为想要挑战更高强度的 osu!/taiko/catch/mania 玩家，我想要 Hard Rock 把 CS/AR/OD/HP 按官方比例
   放大（HP/OD/AR ×1.4 封顶 10，osu! 的 CS 单独用 ×1.3 这个不同的比例），以便难度提升的手感与官方
   一致而不是被简化成统一倍率。（F-MODS-006，默认保留）
2. 作为新手或想放宽难度的玩家，我想要 Easy 把 CS/AR/OD/HP 都 ×0.5，并且在 osu!/catch/mania 上
   额外获得 2 条可配置（0–10）的免死重试次数（taiko 没有这条，官方 `TaikoModEasy` 不继承
   `ModEasyWithExtraLives`），以便降低门槛的同时保留官方逐模式的真实差异而不是四模式整齐划一地
   发免死次数。（F-MODS-004 + F-MODS-005，均默认保留；taiko 无额外命由本次核实确认，见 §2.1）
3. 作为想要精确手调某一项难度参数的玩家，我想要 Difficulty Adjust 直接把 CS/AR/OD/HP（taiko 是
   Scroll Speed）设成绝对值而不是按比例缩放，且它与 EZ/HR 互斥，以便在不改变谱面物件排布的前提下
   单独试验某个难度维度。（F-MODS-007，默认保留）
4. 作为想要减少视觉干扰来练手感的玩家，我想要 Hidden 让物件提前淡出、Flashlight 把可视范围压缩成
   随连击缩小的光斑，两者四模式全覆盖，以便用同一套心智模型在不同模式里做视觉限制训练。
   （F-MODS-008 + F-MODS-009，默认保留）
5. 作为想要不掉线继续打完整局的玩家，我想要 No Fail 让血量归零也不结束游玩，以便专注刷分或练习
   而不被中途淘汰打断。（F-MODS-010，默认保留）
6. 作为想要脱离手部操作、专注瞄准或专注节奏的 osu!/taiko/catch 玩家，我想要 Relax 自动处理点击/
   长条判定但仍需要我自己控制光标或鼓面走位，以便单独练习"半自动"这条技能线。（F-MODS-011，默认保留）
7. 作为想要免去转盘操作的 osu! 玩家，我想要 Spun Out 自动完成转盘，以便把注意力留给圆圈和滑条。
   （F-MODS-012，默认保留）
8. 作为想要镜像练习或打乱记忆型练习的玩家，我想要 Mirror 翻转物件/音符位置、Random 带种子随机
   重排物件/音符/咚咔分类，以便反复刷同一张图时仍有新鲜感。（F-MODS-013 + F-MODS-014，默认保留）
9. 作为一次失误就想立刻知道的玩家，我想要 Sudden Death（单次 miss 即结束）与 Perfect（非最高判定
   即结束）两个严格失败变体可选，以便自我施压做无失误挑战。（F-MODS-018 + F-MODS-019，默认保留）

### 变速类：静态倍率 + 动态曲线（Q18，两件都做）

10. 作为想要放慢练习但不想被"降调"干扰听感的玩家，我想要 Half Time / Daycore 默认走官方的
    "变速不变调"（Tempo 通道），并可以手动勾选切换到"变速变调"（Frequency 通道），以便按自己
    的听觉偏好选择。（F-MODS-002，Q18 裁定；官方 `AdjustPitch` 默认 `false`）
11. 作为想要加速刷图但同样不想被升调干扰的玩家，我想要 Double Time 默认同理不变调、可选切换。
    （F-MODS-001）
12. 作为习惯官方 Nightcore/Daycore 那种恒定"合唱团变调"听感的玩家，我想要 NC/DC 始终变调（没有
    "是否变调"这个开关），且它们的实际播放速度仍可像 DT/HT 一样调节，以便获得与官方一致的、
    带辨识度的变速体验而不是被简化成 DT/HT 的换皮。（F-MODS-001/002 的 NC/DC 分支）
13. 作为想要有个热身过程、避免一上来就被最终速度打乱手感的玩家，我想要 Wind Up 从谱面第一个物件
    到 75% 进度处线性从 1.0x 爬升到设定的目标速度、之后保持不变，以便循序渐进地适应加速。
    （F-MODS-025，Q18 裁定）
14. 作为想要模拟"体力下降变慢"效果或做减速专项训练的玩家，我想要 Wind Down 同样按 75% 进度线性
    降到目标速度、之后保持不变，与 Wind Up 互斥。（F-MODS-026）
15. 作为想让游戏根据我实际打击节奏自动匹配速度的玩家，我想要 Adaptive Speed 按最近 8 次命中的
    相对时机做一致性加权与指数阻尼来连续调整速度（miss 固定按 0.95 的比例处理），以便速度感受
    始终贴着我的真实手感走而不是固定曲线。（F-MODS-027；catch 官方没有这个 mod，不补齐）
16. 作为在意分数是否反映速度挑战的玩家，我想要变速类 mod 都携带官方定义的分数倍率（且明确知道
    NC/DC 会带来比同速率 DT/HT 略高的加分是因为官方本就用了不同的取整/惩罚公式），并且四个模式
    对同一速率给出的倍率不一定相同（osu! 与其余三模式用完全不同的两套倍率公式），以便分数体现
    的挑战程度与官方一致。（F-MODS-020 的变速分支，见 §2.3）

### 挑战 / 输入限制类（Q17，五个都做，按官方覆盖面逐模式落）

18. 作为想要靠视觉记忆而非听觉线索打歌的四模式玩家，我想要 Muted 随连击增长让音乐主音轨渐弱、
    同时让一个节拍器音效渐强（`InverseMuting` 打开时方向相反），以便专门训练脱离音乐的手感。
    （F-MODS-024，四模式全做）
19. 作为想要给自己设一条"准确度必须维持在多少以上"红线的四模式玩家，我想要 Accuracy Challenge
    在实时准确度（或"最大可能准确度"两种模式可选）跌破设定阈值（默认 90%，60.0%–99.9% 可调）时
    立即失败，以便把准确度压力贯穿全场而不是只在结算页看结果。（F-MODS-028，四模式全做）
20. 作为想要单纯练瞄准、不想操心点击时机的 osu! 玩家，我想要 Autopilot 接管光标移动、但点击仍由
    我自己完成，且它与 Relax/Autoplay 互斥（因为语义会重叠），以便获得与 Relax 互补的另一种半自动
    练习方式；同时我知道这是官方唯一标记为"不可计入排名"、且分数会被打 0.1 倍的挑战/辅助 mod，
    与其余四个（都是官方 1.0x 满额排名）待遇不同。（F-MODS-029，仅 osu!）
21. 作为想练"只用一个键打完整局"的 osu!/taiko 玩家，我想要 Single Tap 拦截并吞掉不符合规则的
    按键（谱面开头与每段 break 结束到下一物件前有宽限），以便专注单键手感训练；taiko 版是独立实现
    （don/kat 各自一条限制轨道，允许强音符双击的第二下放行，但没有 osu! 版那种倒放重置与红色
    光标闪烁反馈——这是官方两个实现本身的差异，不需要在本项目里"修平"）。
    （F-MODS-030，osu! + taiko）
22. 作为想练"必须交替按不同键"的 osu! 玩家，我想要 Alternate 拦截连续两次使用同一个键的按键，
    与 Single Tap 在客户端合并成同一个互斥二选一的 UI 槽位（类似 DT/NC 那种搭配呈现），以便清楚
    知道这两个 mod 是同一类操作限制的两个方向。（F-MODS-031，仅 osu!）

### mania 专属与双舞台（Q5，全都要做）

23. 作为打 12K/14K/16K/18K 原生 mania 谱面的玩家，我想要舞台自动渲染成左右并排的两组独立键区
    （这与"Dual Stages" mod 无关，是官方 `ManiaBeatmapConverter` 对任何超过 10 键单舞台上限的
    谱面都会做的结构性拆分），以便这些本就存在的原生谱面能被正常游玩而不是被裁掉或挤在一个舞台里。
    （Q5 裁定，官方 `MAX_STAGE_KEYS = 10`）
24. 作为打奇数键数（11/13/15/17K）谱面的玩家，我接受官方那条已知缺陷——奇数键会被整数除法截断、
    静默丢最后一列（例如 11K 会变成两个 5 键舞台、只剩 10 列）——因为这是官方自己的行为，不是
    本项目要"修正"的 bug。（Q5 裁定，`ManiaBeatmapConverter` 已知缺陷）
25. 作为想要"打点节奏"而不是按住的 mania 玩家，我想要 Invert 把长条与普通音符互换；作为不想处理
    长条的 mania 玩家，我想要 Hold Off 把所有长条换回普通音符（两者互斥）。（F-MODS-054 的 IN/HO）
26. 作为想练"提前松手也不扣分"的 mania 玩家，我想要 No Release 让长条尾部只要在按住状态下就直发
    最高判定、真正提前松手才退回正常判定窗口（这是判定代码层面的改动，不是单纯的谱面变换）。
    （F-MODS-054 的 NR）
27. 作为不想被谱面绿线速度变化影响下落节奏的 mania 玩家，我想要 mania 专属 Constant Speed 让音符
    下落速度恒定；我知道这与 taiko 的同名 Constant Speed 是完全独立的两个实现，只是恰好共用官方
    Acronym "CS"，面板里两者按各自模式互不干扰地呈现。（F-MODS-054 的 mania CS，见 §2.2 的
    acronym 二级查找解决方案）
28. 作为想练"看不到判定线附近区域"的 mania 玩家，我想要 Cover（可调遮罩比例 0.2–0.8）、Fade In
    （音符临近判定线才显现）、以及已默认保留的 Hidden/Flashlight（矩形光带，随连击变窄，`FL` 的
    默认尺寸在 mania 是四模式里最小的 50）逐一可选，且这四者两两互斥。（F-MODS-054 的 CO/FI +
    默认保留的 HD/FL）

### taiko 专属（默认保留）

30. 作为想要打乱咚咔记忆的 taiko 玩家，我想要 Swap 把谱面里所有咚和咔互换身份。（F-MODS-016）
31. 作为不想被谱面绿线速度变化影响卷动节奏的 taiko 玩家，我想要 Constant Speed 让音符移动速度
    全程恒定。（F-MODS-017）

### 读谱辅助中的 mod：Synesthesia（Q20，三样读谱辅助之一，做成可选设置）

32. 作为想按节拍分数快速分辨音符类型的 osu!/catch 玩家，我想要 Synesthesia 把物件按其判定时值
    （1/1、1/2、1/3、1/4…）着色，且这套配色与 mania 的 Timing-based Note Colouring 共用同一套
    色板，以便两种读谱辅助在视觉语言上保持一致。（F-MODS-033，Q20 裁定；色板本身由设计系统交付，
    不在本区域范围）

### 面板组成

33. 作为浏览 mod 面板的 mania 玩家，我想要 `Dual Stages` 与 `1K`–`10K` 十个键位 mod 照官方作为普通的
    可选转换类 mod 出现在面板里，效果也照官方（`ManiaModDualStages.cs`、`ManiaKeyMod.cs`：作用于
    转谱，原生 mania 谱面不受影响），以便面板组成与官方一致。（Q5、Q39，F-MODS-015；落法见 302）
34. 作为使用桌面浏览器键鼠的玩家，我不希望 mod 面板里出现只对触屏设备才有意义的 Touch Device
    选项——它已被整体删除，而不是保留成一个对我毫无意义的空选项。（Q1 裁定，F-MODS-034 删除；
    口径是"本期不进"而非"永不做"）
35. 作为好奇某些 osu! 专属花活 mod（Barrel Roll/Blinds/Bloom/Bubbles/Grow/Deflate/Magnetised/
    Repel/Wiggle/Traceable/FreezeFrame/Depth/Approach Different/Spin In/Transform/
    Target Practice/Strict Tracking）、taiko 的 Simplified Rhythm、catch 的 Floating Fruits/
    Moving Fast、以及跨模式 No Scope 的玩家，我知道这一批本轮明确不做（不是技术上做不到，是
    本轮范围裁剪），面板里不会出现这 20 个选项。（Q3 裁定）

### mod 面板本身（Q22 里与 mod 面板直接相关的两件）

36. 作为习惯用键盘呼出 mod 面板的玩家，我想要按 F1 就能开关 mod 选择界面。（Q22 裁定，
    `GlobalAction.ToggleModSelection`，且这个快捷键本身也走 Q15 全局快捷键可重绑机制）
37. 作为打字比点鼠标快的玩家，我想要一进面板搜索框就默认展开可以直接打字筛选（这本身是一个可以
    在设置里关掉的选项，默认开）。（Q22 裁定，`ModSelectTextSearchStartsActive` 默认 `true`）
38. 作为习惯 stable 时代一键命中一组互斥 mod（例如按一次键就同时选中 HD+HR）的玩家，我想要能在
    设置里把 mod 面板热键风格从默认的 Sequential（按当前可见顺序打字母、无固定绑定）切换成
    Classic（写死的 stable 1:1 映射表），以便延续旧习惯；作为新玩家，我想要默认的 Sequential
    风格不需要记忆任何固定映射。（Q22 裁定，`ModSelectHotkeyStyle` 默认 `Sequential`，两个风格
    都做成设置项）

### mod 预设（Q30，最小形态）

39. 作为每天开局都要重新勾选同一组 mod（比如 HD+HR+DT）的玩家，我想要把当前选中的 mod 组合（含
    每个 mod 的具体 setting 值，例如 DA 调好的具体数值）存成一个有名字的预设，下次在 mod 面板里
    一键应用，以便跳过逐个重新勾选的重复劳动。（Q30 裁定，F-MODS-021）
40. 作为预设列表变多想清理的玩家，我想要能删除一个不再需要的预设，且删除是直接生效、没有"回收站"
    或撤销机制，以便保持这个功能足够轻量。（Q30 裁定，明确不做撤销删除）

### Cinema

41. 作为想不受干扰地看完一张谱面（背景、视频、故事板）的玩家，我想要 mod 面板 Automation 栏里有
    官方的 Cinema（CN）mod：自动游玩，收起游玩区、HUD、休息段浮层与回放面板，背景和故事板不受我的
    暗化设置影响，且与 Autoplay 互斥（`MultiMod(AT, CN)`）。（照官方 `ModCinema.cs`）

### 分数倍率的可信度（Note 1 三层 parity + 19 号票验收线）

42. 作为关心"开 mod 之后分数是不是被公平放大/缩小"的玩家，我想要每一个已实现 mod 在每一个适用
    模式下的分数倍率都与官方逐字节一致（官方测试有 210+ 条内联用例、机器精度容差），而不是像
    归档现状那样四模式都把倍率恒定写死成 1，以便"开 HD 分数应该更高"这类基本预期成立。
    （F-MODS-020，Note 1 降级为默认保留，19 号票列为必须验收面）

### 本地记录里"官方不可排名"这件事该怎么标（本区域提供事实，UI 呈现属于其他区域，见 §5）

43. 作为在本地成绩浏览面里回顾历史记录的玩家，我想知道哪些成绩用了 Autopilot 这类官方标记为
    "不可排名 + 0.1x 倍率"的辅助 mod，以便区分"认真打的成绩"和"辅助练习记录"（本条只提供事实
    依据，UI 呈现方式未被任何一题裁定，见 §5 的缺口 1）。

## 2. 实现决策

### 2.1 mod 目录（catalogue）的数据形状

模块职责：纯数据 + 纯函数，描述"官方有哪些 mod、每个 mod 属于哪些模式、mod 之间怎么互斥、
每个 mod 有什么可配置项、每个 mod 在每个模式下的分数倍率是多少"。这一层**不能**引入 Svelte
runes（CLAUDE.md 的既有约束：`modSelection.svelte.ts` 之类的运行时选择状态用 `$state` 构造单例，
纯数据必须能被非 Svelte 环境的测试直接 `import`，理由是 Playwright 的部分 spec 走 Node 侧 TS
加载器而非 Vite）。归档 `modCatalogue.ts` 已经按这个约束把数据拆成独立文件，这个拆分原则保留
（见 §3）。

数据契约（散文描述，不是最终类型定义）：一个 mod 定义至少包含——

- `acronym`：官方字面缩写（"HD"/"AC"/"WU"…），**只在其所属 ruleset 内唯一**，不是全局唯一
  （见 §2.2 的 acronym 二级查找）。
- `appliesTo`：适用的 ruleset 列表。多数核心集 mod 四模式全适用，但覆盖面本身要**逐模式如实
  登记**而不是假设对称——例如 Autopilot/Alternate 仅 osu!、Single Tap 是 osu!+taiko、
  Synesthesia 是 osu!+catch、AdaptiveSpeed 是 osu!/taiko/mania（catch 没有）、No Scope 类
  仅 osu!+catch（本轮不做）。这条不对称性是官方架构本身的事实，不是移植遗漏（20 号票 §H 已核实）。
- `type`：官方六分类之一（DifficultyReduction / DifficultyIncrease / Automation / Conversion /
  Fun / System），用于面板分组，四模式共用同一套分类枚举（这是 `ModType` 这个官方共享类型，不是
  只有 mania 才有）。
- `excludes` / `incompatibleWith`：互斥组，覆盖官方 `IncompatibleMods` 的效果（EZ↔HR↔DA、
  DT↔HT↔NC↔DC↔WindUp↔WindDown↔AdaptiveSpeed 这一整簇变速类两两互斥、SingleTap↔Alternate、
  Autopilot↔Relax↔Autoplay↔Magnetised↔Repel↔TouchDevice〔已删除〕、AccuracyChallenge↔
  NoFail↔Cinema↔EasyWithExtraLives↔Perfect、mania 的 Invert↔HoldOff↔NoRelease 三者互斥、
  Hidden↔FadeIn↔Cover 三者互斥且整族与 Flashlight 互斥）。
- `settings`：与归档 `ModSliderSetting`/`ModSelectSetting` 同形的可配置项（滑杆/单选），
  新增需要覆盖的官方配置：EZ 的 `Retries`（默认 2，范围 0–10，osu!/catch/mania 有、taiko 没有）、
  AccuracyChallenge 的 `MinimumAccuracy`（默认 0.9，60.0%–99.9%，步进 0.1%）与
  `AccuracyJudgeMode`（Standard / MaximumAchievable 二选一）、WindUp/WindDown 的
  `InitialRate`/`FinalRate`（各自范围见下）、Muted 的 `InverseMuting`/`EnableMetronome`/
  `MuteComboCount`（默认 100，0/1–500）/`AffectsHitSounds`、mania Cover 的 `Coverage`
  （0.2–0.8，步进 0.1，默认 0.5）、DT/HT/WindUp/WindDown/AdaptiveSpeed 共有的 `AdjustPitch`
  开关（DT/HT 默认 `false`，WindUp/WindDown/AdaptiveSpeed 默认 `true`；NC/DC **没有**这个开关，
  是恒定变调）。
- `ranked`：官方 `Ranked` 语义的移植——多数 mod 是 `true`（或 `SpeedChange.IsDefault`/
  `UsesDefaultConfiguration` 这类条件式），**唯一例外是 Autopilot：恒 `false`**（且伴随
  0.1x 分数倍率）。本项目没有在线排名，这个字段的消费方是本地成绩记录（§5 缺口 1），但字段
  本身必须存在并如实取值，不能因为"反正没有在线排名"就省略。
- `scoreMultiplier`：见 §2.3，是一个函数而不是常量（多数 mod 是常量函数，变速类是依赖
  `SpeedChange` 的函数）。

出处：Q3（20 条不做）/ Q5（mania 全做 + 双舞台）/ Q17（五个挑战/输入限制）/ Q18（变速静态+动态）/
Q39（1K–10K 照官方）/ 20 号票研究 §A/§B/§H（mania 双舞台与逐 mod 代价）/ 21 号票研究
Q17/Q18 节（逐 mod 常量与机制，含证伪镜头核实过的 Acronym、`Ranked`、`IncompatibleMods` 精确值）。

### 2.2 acronym 不是全局命名空间：两级查找解决 taiko/mania 的 "CS" 撞名

Q40 裁定"实质为空"：官方从来没有全局 acronym 索引，`Ruleset.CreateModFromAcronym` 是**每个
ruleset 实例自己的方法**，只在该 ruleset 自己的 mod 表里查。本项目的目录数据结构必须遵循同一
形状——**按 ruleset 分桶存储，acronym 只在桶内唯一**（例如 `Record<RulesetId, Record<Acronym,
ModDef>>`，而不是一个扁平的 `Record<Acronym, ModDef>`）。任何"先查 acronym 再确定是哪个模式"
的查找路径都是错的，必须先确定当前处于哪个 ruleset 的上下文，再查该 ruleset 桶内的 acronym。
这不只是 taiko/mania 的 "CS" 需要它——HD/FL/NF/SD/PF/EZ/HR/DT/HT/NC/DC/RD/MR/AC/MU/WU/WD/AS
这批核心集与挑战类 mod 本来就是"同一个官方概念、四个模式各自一个子类、共用同一个 acronym"的
常态，两级查找从一开始就是唯一站得住的设计，"CS" 只是让这条设计原则第一次被迫显影。

`.osr` 编解码（Q13 裁定已退化为纯 IndexedDB 序列化格式）与本项目自有的 mod 序列化格式也要遵循
"先定 ruleset、再查 acronym"，不得引入一个需要全局唯一 acronym 才能工作的格式。

出处：Q40 裁定 + 20 号票研究 §C。

### 2.3 分数倍率：per-ruleset 查表，不是一张跨模式共用的表

**关键事实（21 号票研究 Q18 节证伪镜头核实）**：官方对同一个变速 mod，四个 ruleset 用的分数
倍率公式**并不相同**——osu! 有独立的 `doubleTimeMultiplier`/`halfTimeMultiplier`/
`timeRampMultiplier` 三个函数（分段线性 + 惩罚项，DT 默认 1.5x→1.23x，HT 默认 0.75x→0.55x，
WindUp/WindDown 按起止两端倍率做固定 80/20 加权）；taiko/catch/mania 三者共用另一个单一公式
`rateAdjustMultiplier`（不区分 DT/HT 方向），WindUp/WindDown 在这三个模式里是**扁平常数 0.5x**
（不做速率插值）；AdaptiveSpeed 在 osu! 是 0.1x，在 taiko/mania 是 0.5x，在 **catch 里这个
mod 根本不存在**（不是倍率缺失，是 catch 官方压根没注册 AdaptiveSpeed，§1 已注明）；mania 的
DoubleTime/Nightcore 虽然是合法可选 mod，但官方计分器里**完全没有登记对应倍率**（未登记 = 
贡献倍率 1.0，与 osu! 的 ~1.23x 形成对照）。

因此本区域的分数倍率实现**必须按 `(ruleset, acronym, 已生效的 setting 值)` 三元组查表**，
不能假设"一个 mod 在哪个模式下加分比例都一样"，也不能把 osu! 的公式当成四模式通用范式。

**版本分支**：官方还区分 `ScoreMultiplierCalculatorV1`（服务 `TotalScoreVersion < 30000017`
的旧分数）与 V2（当前）。Q6 已裁定完全不做 Classic/stable 兼容层、只保留 lazer 现行标准化计分，
本项目产出的分数版本恒等价于官方 V2 分支，因此**只需实现 V2 一套查表**，V1 不需要移植。

**验收线**：19 号票把"每 mod 分数倍率全表（四模式 ≈ 210+ 条）"列为**必须、机器精度容差**
（`Precision.DOUBLE_EPSILON`，比难度计算的 `1e-5` 更严，因为这是纯乘除法没有超越函数误差源）
的验收面，超差直接阻塞发布，不接受"平台浮点差异"这个借口。

出处：F-MODS-020（Note 1 降级默认保留）/ 19 号票 Answer §一/§二 / 21 号票研究 Q18 节
"分数倍率取值"条目与证伪镜头（V1/V2 分支、per-ruleset 公式差异、catch 无 AdaptiveSpeed、
mania NC/DT 未登记倍率）。

### 2.4 变速类 mod 对 AudioClock 提出的契约要求（待攻关项，spec 必须显式标注）

**已确认不冲突的部分**：命中窗口 / AR preempt / HP drain 完全不随速率联动——官方
`IApplicableToDifficulty` 全树只有 `ModDifficultyAdjust`/`ModEasy`/`ModHardRock` 三个
实现，变速类一个都没有。这与全站不变量"速率是时钟属性、判定停留在 beatmap time"完全一致，
动态变速**不要求**把速率下推到 ruleset 层，四个模式的判定逻辑不需要为此新增任何分支。

**必须做的引擎改造**：动态变速要求 `AudioClock` 支持"播放中途重新设定速率而不产生时间跳变"。
现有的"单一锚点 + 常速率线性外推"模型（`getCurrentTimeMs() = startedAtTrackTime +
elapsedSeconds * 1000 * rate`）在播放中途直接改 `rate` 会把已经走过的整段时间一起重新缩放，
造成时钟当场跳变。正确形状是**每次速率变化都就地重锚**：把"此刻"重新记为新的锚点
（`startedAtTrackTime`/`startedAtContextTime` 都重置为当前实际读数），再套用新速率，使时间函数
变成分段线性而非单段线性。这与官方架构对应——`Player` 把每个 `IApplicableToTrack` mod（含
`ModRateAdjust`/`ModTimeRamp`/`ModAdaptiveSpeed`）接到同一个 `GameplayClockContainer.
AdjustmentsFromMods` 上，这个对象**同时**驱动音频 track 的 Tempo/Frequency 通道与
`IGameplayClock` 本身的时基——即听感与判定读数由同一条路径统一驱动，不存在"音频变速了但判定
时钟没变"或反过来的情况。WindUp/WindDown/AdaptiveSpeed 需要在每帧（对应官方
`IUpdatableByPlayfield.Update`）把计算出的目标速率写回这同一个通道。

另需照抄官方一处行为：`ModTimeRamp.ApplyToBeatmap` 每次加载谱面时把速率重置为默认值（1.0x）
再开始爬升/下降——即 Wind Up/Down **不延续**上一次的速率状态，retry/重开都从 1.0x 重新爬。

**已知简化点，照抄不重新设计**：星级/难度计算对可变速率 mod 只在 t=0 取一次 `ApplyToRate(0,
rate)` 当常数用（`ModUtils.CalculateRateWithMods`），官方自己注释承认这是不完整的近似，本项目
的难度计算入口保留同样的近似与同样的注释，不去发明一个官方没有的"更精细"算法。

**待攻关项（不得当作已解决，必须写进最终 spec）**：官方"变速不变调"走的是 osu!framework
音频抽象上的 `AdjustableProperty.Tempo` 通道（底层为 BASS/BASS_FX 的时间伸缩算法），这类算法
在 Web Audio 上**没有原生等价实现**（`AudioBufferSourceNode.playbackRate` 只能做"变速变调"，
等价于官方的 `AdjustableProperty.Frequency` 通道；`HTMLMediaElement.preservesPitch` 虽然能
变速不变调，但 media element 不能充当主时钟——`AudioClock` 建在 `AudioContext.currentTime`
上正是为了不产生相对音乐的漂移，这条理由不能放弃）。这意味着 DT/HT/NC/DC/WindUp/WindDown/
AdaptiveSpeed 的 `AdjustPitch=false`（或 NC/DC 的恒定变调）分支，在**技术选型完成之前**没有
可用的浏览器端实现路径。可选方向（相位声码器 phase vocoder、WSOLA、或某个 WASM 移植库）留给
实现阶段技术选型，本文档只钉死"必须存在、不得假装已解决"这条约束。

出处：Q18 裁定全文（含 21 号票研究 Q18 节的 `GameplayClockContainer.AdjustmentsFromMods`
接线证据、`ModTimeRamp.ApplyToBeatmap` 归零证据）/ 地图 Notes 第 2 条（"变速不变调需要时间伸缩
DSP，Web Audio 无原生等价实现，必须列为待攻关项，不得当作已解决"）。

### 2.5 mod 选择运行时状态

沿用归档 `modSelection.svelte.ts` 承担的角色（Svelte 5 runes 单例，按 ruleset 持有当前选中的
mod 集合与各自的 setting 值），但要扩展：
- 选中集合的互斥校验要覆盖 §2.1 列出的全部新增互斥组（不只是核心集那几组）。
- 需要暴露"当前选中集合合成后的分数倍率数值"，供 mod 面板做官方那种"实时倍率读数"展示——
  这是官方 UI 确有的元素，但**没有任何一题明确裁定是否要做**，见 §5 缺口 4。
- 变速类 mod 的 `AdjustPitch` 状态变化需要能触发 §2.4 的 AudioClock 重锚，这条状态变化不能
  只停留在 UI store 里，必须有一条明确的"选中 mod 变化 → 通知 AudioClock"的接线（游玩开始前
  是一次性生效，游玩中动态变速 mod 是每帧生效，两条路径都要接到同一个入口）。

### 2.6 mod 预设

官方 `ModPreset` 的形状（可直接作为本项目数据契约的起点）：一条预设记录 = 所属 ruleset（预设
**按模式分开存放和展示**，不是跨模式共享一个列表）+ 名称 + 描述 + 一组已配置好 setting 值的
mod（序列化成 mod 列表，不是裸 acronym 数组——DA 调好的具体数值、AccuracyChallenge 的阈值等
都要随预设一起存下来）。官方用 `ISoftDelete` 支持软删除，但 Q30 明确裁定**不做撤销删除**，
本项目走硬删除（数据层直接移除记录，不保留"已删除但可恢复"的标记）。

出处：Q30 裁定 + 官方 `osu.Game/Rulesets/Mods/ModPreset.cs`（`Ruleset`/`Name`/`Description`/
`Mods`/`ISoftDelete` 字段核实）。

### 2.7 Muted 的跨模块依赖：一条独立的、combo 驱动的音量通道

Muted 不是简单调用现有的音乐音量滑块——官方把它实现成**叠加在音轨与打击音总线之上的一层独立
乘法增益**（`AddAdjustment(AdjustableProperty.Volume, mainVolumeAdjust)`），随连击变化用
500ms `OutQuint` 缓动过渡，且**可选**同时影响打击音（`AffectsHitSounds`，默认开）。这与全站
"音乐进 musicGain、音效进 effectGain，串联 GainNode 相乘"的既有音量总线模型是同一种机制的
延伸——Muted 需要的是在这两条总线**各自**再串一个由 mod 状态驱动的 `GainNode`，而不是直接
改写用户的音量设置值。

Muted 打开 `EnableMetronome`（默认开）时，还需要播放一个随连击变化音量、随节拍触发的节拍器
音效——这是一个默认皮肤当前没有的音色，需要 Skin 区域补一份合成 WAV（遵守"运行期生成、纯
ASCII、不得使用官方二进制素材"的既有约束）。本区域只提出这条依赖，具体音色设计由 Skin 区域
决定。

出处：F-MODS-024（Q17 裁定四模式全做）+ 21 号票研究 Q17 节 ModMuted 逐字核实（`mainVolumeAdjust`/
`metronomeVolumeAdjust`/`MetronomeBeat`/`FrameStableComponents` 挂载点）。

## 3. 归档搬运判断

- **`modCatalogue.ts`（纯数据 + 类型定义骨架）——参考重写**。这份文件本身的架构决定（拆成
  不含 Svelte runes 的纯模块，供 Node 侧测试直接 import；`ModDef`/`ModSliderSetting`/
  `ModSelectSetting` 的字段设计）值得保留，是设计新目录结构的一个合理起点。但**不能整体照搬**，
  理由有三层：①覆盖面差距巨大——归档目前只登记了核心集 + mania 键位数 + taiko Swap/CS 一小批，
  §2.1 要求新增的字段（`ranked`、per-ruleset `scoreMultiplier`）在归档里根本
  不存在；②归档里已经出现了 CLAUDE.md 明令禁止的"可选却完全无效的 mod"——mania 的 DS/IN/HO/CO/
  FI 五个 acronym 已在 `modCatalogue.ts` 里注册为可勾选（含互斥关系），但 `ManiaRuleset.ts`
  对这些 acronym 没有任何实际读取，选中后完全没有效果，这正是要被真实实现
  替换掉的反面案例，不能连同这个违规状态一起搬过来；③`excludes` 这批互斥组的数据需要按 §2.1
  的新增 mod 全部重新核对一遍，不是简单的增量追加。
- **`applyMods.ts`（EZ/HR/DA 的静态难度折算）——照搬（结构性），逐字节比例与出处引用质量高**。
  该文件对 EZ ×0.5、HR HP/OD/AR ×1.4 封顶 10、CS 单独 ×1.3 这三条官方比例的引用精确到具体
  C# 类与文件行为描述，是归档里对齐质量最高的一份 mod 相关代码，可以直接作为 EZ/HR/DA 三个
  mod 折算逻辑的实现起点。但**文件整体定位需要参考重写**：它目前只覆盖"改变 clockRate"与
  "改变 difficulty 四维"这两件事，§2.1–§2.4 要求的新增能力（EZ 的额外命只影响 HP/Fail 逻辑、
  不改变 difficulty，属于 Scoring 区域接线；变速类的动态曲线与 AudioClock 重锚；mania 的
  IN/HO/NR 这类会改写 `HitObject` 数组本身而不是改 `difficulty` 字段的谱面级变换）都不在这份
  文件现有的两条职责范围内，需要新增至少一到两个平行模块（"谱面级 mod 变换" vs "difficulty
  折算" vs "动态速率曲线"三件事不应该硬塞进同一个文件）。
- **`modSelection.svelte.ts`（运行时选择状态单例）——参考重写**。runes 单例 + 按 ruleset 隔离
  选中集合这个骨架可以保留，但互斥校验规则需要覆盖 §2.1 的全部新增互斥组，且需要新增
  §2.5 提到的"合成分数倍率只读值"与"通知 AudioClock 重锚"两个新职责，改动面已经超出简单增量。
- **各模式 `scoring.ts` 里的 `scoreMultiplier` 形参——不搬运（已确认是死代码）**。归档的
  mania/catch/taiko `scoring.ts` 里都有一个从未被非 1 值调用过的 `scoreMultiplier` 形参
  （baseline-survey 与 09 号盘点票双重确认"无生产者"）。这不是一个可以直接接上真实倍率表的
  半成品，是需要在 §2.3 的查表函数写好之后，重新设计"倍率如何流入总分公式"这条接线，而不是给
  一个已确认从未被使用过的参数插一个值。
- **taiko/mania/catch 的转换与判定层（Swap/Constant Speed/mania 双舞台/HD-FL 遮罩）——从零写
  或参考重写，视各自模式区域现状而定，不在本区域判断范围**。本区域只对"这个 mod 做什么、常量
  是多少"负责；渲染与判定层的搬运判断属于 OSTD/TAIKO/CATCH/MANIA 各自的草稿。
- **mod 预设、Muted、Accuracy Challenge、Autopilot、Single Tap、Alternate、Wind Up/Down、
  Adaptive Speed、Cinema——全部从零写**。09 号盘点票逐条确认归档里这些功能"无"任何相关代码
  （`modCatalogue.ts` 没有对应 acronym、`SongSelect.svelte`/`modSelection.svelte.ts` 没有
  预设相关代码、`App.svelte` 没有 Cinema 相关代码），没有可参考的既有实现，只能依据 §2.1–§2.7
  的官方事实从零实现。
- **`AudioClock` 的重锚能力——从零写（属于 Audio/引擎区域，本区域只提出契约）**。归档
  `AudioClock.ts` 是"单一锚点 + 常速率线性外推"模型，§2.4 要求的"播放中途重锚"是一处需要新增
  的能力，不是对现有方法的小修。

## 4. 测试决策

只测外部行为（给定 mod 选择 + setting 值，断言目录查询结果 / 折算后的 beatmap 或时钟状态 /
分数倍率数值 / 面板可见性），不测内部实现细节（数据怎么分桶存储、runes 内部字段名）。

**接缝**：
- **纯数据层**：`(ruleset, acronym)` → `ModDef`（含 `settings`/`excludes`/`ranked`）
  的查询，不需要渲染或音频上下文，可在 Node 侧直接跑。
- **静态折算层**：`(beatmap, 已选 mods+settings)` → 折算后的 `difficulty` 四维 / 变换后的
  `HitObject` 数组（mania 的 IN/HO/NR/Mirror/Random）/ 静态 `clockRate`，纯函数、可脱离渲染
  上下文断言。
- **动态速率层**：`(WindUp/WindDown/AdaptiveSpeed 的 setting, 已流逝的谱面时间或最近 N 次
  命中时机)` → 当前应处的 `SpeedChange` 值，纯函数级回归（不需要真的驱动 AudioClock 就能验证
  公式本身）；AudioClock 重锚这条能力则需要一条"播放中途连续调用两次不同速率，断言
  `getCurrentTimeMs()` 在两次调用瞬间都不跳变"的引擎级测试，属于 Audio 区域但由本区域的动态
  速率 mod 触发验证需求。
- **分数倍率层**：`(ruleset, 已选 mods+settings)` → 合成后的分数倍率数值，这是本区域**唯一**
  有大规模官方 golden 数据可用的一层。

**验收面（19 号票净结果 12 面中，本区域直接对应的）**：

| # | 验收面 | 覆盖 | 容差 | 处置 |
| --- | --- | --- | --- | --- |
| 6 | 每 mod 分数倍率（四模式全量 ≈ 210+ 条，Classic 版本分支因 Q6 不适用） | 必须 | `Precision.DOUBLE_EPSILON` | 超差阻塞 |

其余验收面（判定语义真值表、计分公式本身、HP 拟合、失败阈值真值表等）属于 Scoring/HP 区域，
本区域只贡献"输入侧"（mod 选择产生的 difficulty 折算结果、fail-override 钩子是否被正确触发）。

**无 golden 但仍需覆盖的部分**：
- **mania 双舞台的奇数键截断**（11K→10 列丢一列）：官方无内联测试用例，只能自建回归——给定
  CS=11/13/15/17 的合成夹具，断言列数与舞台分组与"整数除法截断"公式吻合。
- **acronym 二级查找不产生撞名**：给定 taiko 与 mania 各自请求 acronym `"CS"`，断言各自解析到
  正确的 `ModDef` 且互不干扰——这是一条自洽性回归，不对应任何官方数值。
- **mod 预设的 CRUD**：保存 → 列表可见 → 应用后选中集合与 setting 值精确复原 → 删除后不可再
  应用，这是纯粹的本项目自有功能，无官方对照，走标准 CRUD 回归。
- **Muted/AccuracyChallenge 的失败否决钩子是否被正确调用**：官方语义本身在本区域验证（阈值
  比较、`InverseMuting` 方向），但"钩子触发后是否真的让 HealthProcessor 失败"是 Scoring 区域
  的验证范围，两边各测一半，避免重复也避免漏测。

## 5. 未被裁定覆盖的缺口

以下是 spec 必须回答、但 40 题裁定没有直接答案的点，**不擅自拍板**：

1. **Autopilot（以及已默认保留的 Relax）的"官方不可排名 + 0.1x 倍率"语义，在本地成绩浏览面
   （04 号票裁定的功能）里要不要有对应的视觉标记**。本项目没有在线排名，"不可排名"这个官方
   概念在纯本地语境下如何呈现（例如是否要在本地成绩列表里标注"练习/辅助记录"、是否影响是否
   计入"个人最佳"）没有任何一题回答。§1 第 43 条只提供事实依据，不代替这个产品决定。
2. **DSP 攻关未能在实现窗口内完成时的降级策略**。§2.4 已确认"变速不变调"是待攻关项，但如果
   攻关完成不了，`AdjustPitch=false` 的实际行为应该是什么——继续沿用现有"变速就跟着变调"的
   退化实现（这时 `AdjustPitch` 开关要不要临时隐藏），还是先不暴露这个开关直到 DSP 就绪——40 题没有回答这条 fallback
   策略。
3. **mod 面板要不要展示官方那种"当前选中组合的实时合成倍率"读数**。官方 UI 确有这个元素，
   §2.5 已提到运行时状态需要能算出这个数值，但"要不要在面板上显示它"是一个纯 UI 呈现决定，
   没有任何一题裁定。
4. **taiko `Single Tap` 缺少红色光标闪烁反馈与倒放重置这两点不对称，是否需要在本项目里补齐
   一致性**。§2.1 已明确"这是官方两个实现本身的差异，不需要在本项目里修平"，但这只是本文档
   基于"照官方做"这条通用取向给出的推论，不是任何一题针对这两个具体差异的裁定——如果设计阶段
   认为跨模式一致性比忠实复刻官方不对称更重要，需要一次明确的推翻。
5. **mania 的 `ManiaModDoubleTime`/`ManiaModNightcore` 官方计分器里没有登记倍率（等价 1.0x）
   这一事实，是否也要在本项目里如实复刻**（即 mania 玩家开 NC 不会像 osu! 玩家那样获得
   ~1.23x 加成）。§2.3 已经把这条写进"必须按 per-ruleset 查表"的实现要求，但没有任何一题
   专门确认"哪怕看起来像是官方的疏漏/不一致，也要原样复刻"这条通用原则是否适用于这一具体案例——
   按 Note 1"三层 parity 全部算数"的既有取向，默认应当照抄，但这里明确标注供设计/实现阶段
   核对，因为它是一条容易被"看起来不对就想统一"的直觉推翻的细节。

<!-- spec draft: Mods（四模式全部） -->
