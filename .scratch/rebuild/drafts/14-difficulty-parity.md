# Spec 草稿 · 难度计算 / 数值 parity 验收

> 本文件只翻译已有裁定，不做新决策。每条决策与故事都标注出处（题号 / 票号 / 官方类名 / 归档文件）。
> 官方参照：`$OW_REF_ROOT/osu` @ `pinned-b11b274d`。归档实现：`<repo>/src/`（当前工作树，
> 等价于 `bd291d0` / `archive/2026-09-06/*`）。研究底稿：`docs/ALGORITHMS.md`（自称直接读官方源码、
> 非二手转述，钉在同一个 commit）。

## 0. 区域边界

本区域拥有：四模式的 `DifficultyCalculator` 等价物（osu!/taiko/catch/mania，**只做 current**，
map.md Notes 第 6 条）、`beatmap/difficultyRanges.ts` 等价物（AR→preempt / OD→窗口 / CS→半径映射的
唯一来源）、星级计算的 worker 架构（`worker.ts`/`workerClient.ts`/`chunkYield.ts` 等价物）、
HR/EZ/DA 对 CS/AR/OD/HP 的标量变换公式（数值契约本身，供难度计算器消费）、以及 19 号票《数值 parity
的验收线定到哪》给出的**整份验收线政策**（12 个验收面、四档容差、失败处置分层、夹具策略）——这份政策
是跨区域的，本文档负责把它写全一次；各区域自己的测试决策一节只引用与自己相关的行，不重复整份政策。

本区域**不拥有**、只作为消费方或提供方与之接线：
- **计分 / HP / 判定语义 / 结算统计**：`ScoreProcessor`/`HealthProcessor` 等价物、判定语义真值表、
  mod 分数倍率表、UnstableRate、HP 拟合搜索——全部在计分/HP/结算区域（对应验收面 3/5/6/7/8/9/21），
  本区域只是它们的上游（命中窗口/AR preempt 的公式来源）。
- **`.osu` 解析、控制点/滑条控制点解析、stacking、timing 控制点冗余语义**——在谱面导入/谱面库区域
  （对应验收面 13/14/15/19）。
- **滑条曲线求值（`PathApproximator` 等价物的像素级实现）**——在 osu!standard 渲染区域；本区域只处理
  "官方也没有黄金坐标"这件事本身要不要单独列一条验收面（见 §2.8），不实现曲线插值算法。
- **`skin.ini` 解析**（验收面 18）——在皮肤区域。
- **mod 目录/UI、mod 对分数的倍率表、Mirror/Random/mania 键位重映射等游玩层 mod 效果**——在 mod 区域；
  本区域只拥有 HR/EZ/DA 这三个"改写 CS/AR/OD/HP 供难度计算器读取"的标量公式（因为它们是难度计算的
  直接输入），不拥有 mod 目录本身的选中/互斥/图标/面板逻辑。
- **pp / `PerformanceCalculator`**：19 号票所有者裁定**整个功能不做**，见 §2.6——本区域只需确保
  难度计算器不再产出任何被 pp 消费的中间结构，不需要实现或保留计算逻辑本身。

## 1. 用户故事

### 1.1 星级本身

1. 作为在选歌页浏览谱面的玩家，我想要看到每个难度的星级数值，以便判断这张图是否在我的水平范围内。
2. 作为对比同一首歌不同难度版本的玩家，我想要星级排序结果与官方 lazer 客户端一致（同一份 `.osu`
   算出同一个星级），以便我对"几星"这个数字的经验判断能直接套用到这个项目上。
3. 作为打 taiko 原生谱面的玩家，我想要滑条→顺劈连打/擂转换里的 `VELOCITY_MULTIPLIER` 与擂的时长/
   tick 数学被正确实现，以便我的星级不会因为「这段数学只服务于转谱」这个错误假设而被漏掉——即使
   这个项目不做跨模式转谱，它仍然参与原生 taiko 谱面自身的星级计算，不是转谱专属逻辑（Q19 追加
   发现；官方 `TaikoBeatmapConverter`）。
4. 作为需要用 CS/AR/OD/HP 换算命中判定窗、AR preempt、圆形物件半径的任何模式实现者（渲染、判定、
   难度计算三方都要用到），我想要一个唯一权威的 `difficultyRanges` 等价模块负责这几个换算公式，
   以便这三方不会因为各自重新推导而在某个边界值上悄悄算出不一样的数字（CLAUDE.md《跨文件不变量》
   已确认这条现状，本区域负责把它继续维持成唯一来源）。

### 1.2 mod 与难度

5. 作为在 mod 面板里勾选 DT/HT/HR/EZ/DA 的玩家，我想要星级随所选 mod 实时反映变化，以便知道加了
   mod 之后这张图到底有多难。
6. 作为同时开着 HR 与自定义 DA 的玩家（互斥场景），我想要难度计算器读到的 CS/AR/OD/HP 与游玩时
   判定实际用的完全是同一次 mod 变换的结果，以便我在选歌页看到的星级真实反映我实际打的那一局
   （对应 CLAUDE.md「四条接缝」的 `DifficultyCalculator.calculate(beatmap, mods?)` 契约、
   applyMods 等价模块「clone 一份 beatmap，在构造 ruleset 之前把 mod 烤进去，两条消费路径读同一份
   结果」这条既有不变量）。
7. 作为开着 DT/NC 类变速 mod 打图的玩家，我想要星级计算把整曲当成单一常数倍率（`clockRate`）喂进
   每个物件的间隔计算，以便这个项目算出的星级与官方客户端保持一致——即使这不是"动态变速"理论上
   最精确的处理方式，**官方自己也是这么近似的**（`ModUtils.CalculateRateWithMods` 只在 `time=0`
   取一次 rate，源码注释原文承认这是已知简化，没有更精细的官方算法可抄）。
8. 作为读到 taiko/catch/mania 三个模式 DT 变体星级的开发者，我想要这三个数字（taiko
   `4.4551414906554987`/200、catch `5.1527173897800873`/127、mania `2.797245912537965`/242）
   与 nomod 值一样有官方黄金向量覆盖，以便速率变换这条路径不是唯一没被验证过的分支。

### 1.3 不卡界面

9. 作为导入了一个包含数万物件超大难度的谱面集的玩家，我想要展开这个谱面集、切换 mod 面板时界面
   不冻结，以便流畅浏览而不用干等一次同步计算跑完。
10. 作为在低端设备上使用这个项目的玩家，我想要难度计算完全跑在后台线程上，以便即使某一次计算本身
    耗时数秒（病态谱面），也只是那次计算慢，不会连累其他任何界面交互（滚动、点击、动画）卡顿。
11. 作为负责维护难度计算代码的开发者，我想要"往循环里插一次 `await` 让出时间片"这件事被构造性地
    保证不改变任何数值结果（让出只能发生在两次完整外层迭代之间，不能发生在算一个物件的过程中），
    以便性能优化和数值正确性这两件事完全解耦，谁都不用小心翼翼地检查对方有没有被自己动过。

### 1.4 数值可验证性（Q19 验收线本身）

12. 作为负责在重建过程中验证移植正确性的开发者，我想要难度计算结果能对照 ppy 官方自带的黄金测试
    向量逐位核验（`CHECK_PRECISION=0.00001`），以便在没有第三方实现可比对 current 算法的情况下，
    依然能证明这条路径没有算错——而不是像归档实现那样，全部靠"注释里贴了一段 C#"自证。
13. 作为要为四个模式的难度计算写测试的开发者，我想要能一次性拉到每个模式的合成夹具（`diffcalc-test`/
    `zero-length-sliders`/`very-fast-slider`/`nan-slider`/`diffcalc-test-strong` 等）连同官方字面
    期望值一起搬进仓库，以便这些测试在任何人的机器上、离线也能跑。
14. 作为要为难度计算补齐"真实谱面"覆盖面的开发者，我想要一个按 beatmap id 动态拉取 `.osu`、本地
    缓存、不进 git、无网时跳过对应用例的机制，以便既不把真实社区谱面的版权内容带进仓库历史，又不
    放弃这部分覆盖率（例如 osu! 的 `801165` 号「real world test」用例）。
15. 作为审查某次浮点验收面压线超差该不该挡发布的维护者，我想要一条清晰、提前写死的规则（精确匹配
    类超差直接阻塞；浮点容差类压线超差记已知偏离并开追踪票，相对误差 >1% 才阻塞），以便重建能按
    规则持续推进，而不必每次都临场争论"这算不算真的错"。
16. 作为发现某个验收面官方压根没有黄金数据的开发者（判定窗字面 ms 值、滑条曲线几何求值），我想要
    一份写清楚"这类空白该怎么办"的替代判据（自洽回归锁死当前公式/算法，而不是伪造一个"官方黄金值"
    出来），以便这两处空白不会被误当成"忘了写测试"。
17. 作为负责把归档 TS 实现改造成可信版本的开发者，我想要清楚知道归档的四个 current 难度计算器全部
    是从 `docs/ALGORITHMS.md` 的**叙述性总结**转录而来、而非逐行对照官方源码，且从未有任何数值夹具
    验证过（taiko/mania 的若干「parity 修正」尤其如此），以便重建时把"这段代码曾经存在过"和"这段
    代码被验证过是对的"这两件事分开看待，不因为代码已经写好看着像那么回事就默认信任它。

### 1.5 pp 裁剪的连带

18. 作为在结算页查看这局成绩的玩家，我想要页面上不出现一个我们自己都不信任其正确性的 pp 数字，
    以便看到的每一个数字背后都有真实依据——这是所有者的主动裁剪（19 号票 Q5=ii），不是缺陷。
19. 作为维护这份代码库的开发者，我想要难度计算模块不再对外暴露任何 `PerformanceCalculator`/
    `ScoreInput` 形状的接口，以便未来没有人误以为这条能力"只是还没接上 UI"而重新把它捡回来。

<!-- 12 条以上「做」的裁定 × 逐条覆盖，另加 difficultyRanges 单一来源与 pp 裁剪的连带故事，共 19 条 -->

## 2. 实现决策

### 2.1 `DifficultyCalculator` 接口（简化自归档 `difficulty/types.ts`，来源：map.md Notes 第 6 条 + 19 号票 Q5）

归档接口带一个 `DifficultyCalculatorVersion = 'classic' | 'current'` union，`DifficultyAttributes`
带 `version` 字段，另有平行的 `PerformanceCalculator`/`ScoreInput`。重建时：

- **去掉 classic/current 的版本选择**——只有一套实现，接口不再需要 `version` 参数/字段，`registry`
  从 `Record<RulesetId, Record<Version, Calculator>>` 简化为 `Record<RulesetId, DifficultyCalculator>`。
- **`PerformanceCalculator`/`ScoreInput` 整体不建**（19 号票 Q5=ii）；归档里依赖它们的
  `scoreInput.ts`（结算页 `ScoreState → ScoreInput` 的转换）随之整体删除，不留孤儿文件——不要重演
  `beatmap/serializer.ts` 那种"删了唯一 importer 却把文件本身留在树里"的漂移（map.md《文档与代码
  的漂移》一节记录的先例）。
- **接口形状**（沿用四条接缝里已确认的部分，`readonly mode` + `calculate`）：

  ```
  interface DifficultyCalculator {
    readonly mode: RulesetId
    calculate(beatmap: Beatmap, mods?: string[]): Promise<DifficultyAttributes>
  }
  ```

  `calculate` 保持 `Promise` 返回（不是"改成同步"，2026-07 的主线程冻结修复是既有教训，见 §2.5）。
- **`DifficultyAttributes` 逐模式扩展字段**沿用归档形状（字段本身是对官方 `*DifficultyAttributes`
  类的直接映射，不是产品决策）：osu! 额外有 `aimRating`/`speedRating`/`flashlightRating`/
  `readingRating`/`sliderFactor`；taiko 额外有 `rhythmRating`/`colourRating`/`staminaRating`/
  `readingRating`/`monoStaminaRating`；catch 额外有 `approachRate`；mania 目前无额外字段。
- **建议新增**（本区域内的实现决策，非裁定）：每个模式的计算器内部保留一个字面量版本戳（对齐官方
  `*DifficultyCalculator.Version`的 `yyyyMMdd` 做法：osu!/taiko/catch 为 `20260706`、mania 为
  `20241007`），供 `libraryMeta` 之类的持久化星级缓存做失效判断——不是产品可见的 classic/current
  切换，只是"这个持久化的星级数字是用哪一版算法算出来的"这个内部标记，为将来算法本身被修正（例如
  发现某个 `APPROX:` 常数抄错了）之后，能让已缓存的旧星级失效重算，而不是永远沉默地保留旧值。

### 2.2 四模式的难度计算模块与官方对应关系（来源：`docs/ALGORITHMS.md` §5.0–§5.4，Version 号来源同上）

四个模式各自一个计算器模块，结构对齐官方（模块划分可以照抄归档的文件切分，具体算法要重新核实，
见 §3）：

- **osu!standard**（`OsuDifficultyCalculator`，`Version=20260706`）：Snap/Agility/Flow 混合的 Aim、
  基于 HarmonicSkill 的 Speed 与 Reading、带 flat-sum override 的 Flashlight（StrainSkill 基类），
  p-norm 组合出最终星级。`DifficultyHitObject` 构造需要单一常数 `clockRate`（§2.4）。
- **osu!taiko**（`TaikoDifficultyCalculator`，`Version=20260706`）：5 个 skill（不是常被记住的 3 个）
  ——Rhythm/Reading/Colour/Stamina 四个参与星级组合，另有独立的 mono-stamina 分项。色彩模式分组走
  `MonoStreak → AlternatingMonoPattern → RepeatingHitPattern` 三层聚合。
- **osu!catch**（`CatchDifficultyCalculator`，`Version=20260706`）：单一 `Movement`（接球手定位）
  strain skill，没有跨 skill 组合这一步。**版本号本身就是信息**——catch 与 osu!/taiko 一样落在
  2026-07 那次重构范围内，"catch 两版一致"只是"因为本项目只做 current，所以不需要 classic 分支"
  这个产品结论的表述，不是"catch 的算法这些年没变过"（那是 mania 的情况，两者原因不同，不要混淆，
  见 §3 对归档同一句话的更正）。
- **osu!mania**（`ManiaDifficultyCalculator`，`Version=20241007`）：单一 `Strain` skill，两个衰减
  累加器（列内的快衰减 jack/roll 分量 + 全局的慢衰减和弦/长条分量）。这是四个模式里唯一一个「本轮
  重构未触及」的计算器，`Version` 自 2024-10 没变过，可信度基线相对更高。

四个计算器都消费 `beatmap/difficultyRanges.ts`（§2.3）算 preempt/半径，不允许各自重新推导这些换算。

### 2.3 `difficultyRanges.ts`：AR→preempt / OD→窗口 / CS→半径的唯一来源（来源：CLAUDE.md《跨文件不变量》）

这是一个纯函数模块（`difficultyRange(diff, min, mid, max)` 分段线性插值原语 + 逐用途的具体换算：
`arToPreemptMs`、`preemptToFadeInMs`、`csToScale`/`csToRadius`），对齐官方
`IBeatmapDifficultyInfo.DifficultyRange`。**四个难度计算器与所有游玩层渲染/判定代码必须共享同一
份实现**——这不是新决定，是延续 CLAUDE.md 已经写明的现状（`src/` 下 19 处 + 1 个测试引用点）。
本区域拥有这个模块本身；具体的 OD→命中窗口 ms 映射函数（`ScoreProcessor` 侧的判定窗口本身）落在
计分/HP 区域的数据契约里，但底层的分段线性插值原语与 AR/CS 两类换算属于本区域。

### 2.4 mod 对难度输入的标量变换：HR/EZ/DA（来源：研究 02 号 row 10；官方源码已核实，见 `applyMods.ts`
 头注释的逐条 raw.githubusercontent.com 引用）

这是研究 02 号文档标出的"有但不完整"验收面：DA 的设置覆盖**语义**有官方测试（`ModDifficultyAdjustTest.cs`，
~10 条，精确匹配），HR/EZ 的具体标量系数**没有**配套黑盒数值单测，只能对源码抄公式：

- **EZ**（`ModEasy.cs` 基类 + `OsuModEasy.cs` 子类）：CS/AR/HP ×0.5（基类），OD 由 osu! 专属子类
  额外乘 ×0.5（基类本身不碰 OD）——**无 clamp**。
- **HR**（`ModHardRock.cs` 基类 + `OsuModHardRock.cs` 子类）：HP ×1.4（clamp 到 10）来自基类；
  OD ×1.4（clamp 10）、AR ×1.4（clamp 10）、**CS ×1.3（clamp 10，故意用不同的比例**，源码注释原文
  "CS uses a custom 1.3 ratio"）来自 osu! 专属子类。
- **DA**（`ModDifficultyAdjust.cs`）：每个 ruleset 无条件覆盖 HP/OD；osu!/catch 额外覆盖 CS/AR，
  taiko 覆盖的是 Scroll Speed（不是 `DifficultySection` 字段）。每个滑块是**替换谱面原值**，不是
  比例——玩家没改的滑块跟随谱面自身数值（对齐官方 `ReadCurrentFromDifficulty`）。DA 与 EZ/HR 互斥
  （`IncompatibleMods`），故不存在需要处理"两者都套用"的顺序问题。
- **速率类 mod（DT/HT/NC/DC/WindUp/WindDown/AdaptiveSpeed）完全不改写 `BeatmapDifficulty`**（研究
  21 号 facts 已核实：`IApplicableToDifficulty` 的实现类全仓只有 `ModDifficultyAdjust`/`ModEasy`/
  `ModHardRock` 三个，速率类 mod 一个都不在其中）。命中窗口/AR preempt/HP drain 全部仍以"谱面时间
  (ms)"为参照系不变，速率只连续作用在播放时钟上。**但难度计算器本身需要吃到这个速率**——
  `clockRate = ModUtils.CalculateRateWithMods(mods)` 取的是 `time=0` 处的一次性静态值，喂给
  `DifficultyHitObject` 构造函数，官方自己的源码注释承认这对"动态变速"是已知简化（`ApplyToRate`
  的 TODO），移植时对齐这个近似取法即可，没有更精细的官方权威算法可抄。

**边界重申**：这四条公式本身（数值契约）属于本区域，因为它们是难度计算器的直接输入；HR/EZ/DA 作为
mod 的目录项、图标、互斥关系 UI 由 mod 区域拥有。供应这批数值的代码模块必须能在 Node/worker 环境下
被 import（不含任何 Svelte runes），这样才能被 §2.5 的 worker 直接调用而不报
`ReferenceError: $state is not defined`——与归档 `difficulty/modCatalogue.ts` 对自己的同一条约束
一致（CLAUDE.md）。

### 2.5 Worker 架构与让出闸门（来源：CLAUDE.md 四条接缝 · `DifficultyCalculator`；归档 `worker.ts`/
`workerClient.ts`/`chunkYield.ts`）

- **星级计算在 worker 里跑**是既定架构（非本票新决定），理由与官方一致——即使某次计算本身要跑几秒
  （病态谱面），也只让那次计算慢，不阻塞任何用户能看见的界面。
- **闸门本身不是解法，是解法的一半**：`chunkYield.ts` 的 `createChunkGate(checkIntervalIterations,
  budgetMs)` 让"在循环里插一次 `await`"这件事对数值结果完全透明（让出只能发生在两次完整外层迭代
  之间，never mid-iteration），但**单次外层迭代本身可能任意昂贵**（例如某个无界窗口扫描）——没有
  任何让出频率能解决这个问题，真正的解法是把整个计算搬到 worker 线程本身，`chunkYield` 只是让
  "同一份计算逻辑在主线程也能跑（Node 测试环境的 fallback）"这条路径不至于把主线程锁死太久。这条
  表述以 `worker.ts` 自己的头注释为准，**不要**照抄 `chunkYield.ts` 现有头注释里"这就是主线程冻结
  问题的解法"这句话——map.md《文档与代码的漂移》已指出这句话本身是错的，重建时顺手写对。
- **传进 worker 的 beatmap 必须先做一次可结构化克隆的快照**（Svelte 响应式 Proxy 无法结构化克隆，
  在归档里曾经静默抛 `DataCloneError` 并把结算页数值永久钉在占位符上）——这条约束在 UI 调用侧
  （不在本区域内，但本区域的 `calculate()` 签名必须允许调用方传入的是一个普通对象，不能要求或假设
  一个响应式对象）。
- **Node/无 Worker 环境下的 fallback**：`typeof Worker === 'undefined'` 时直接在调用线程本地跑
  `getDifficultyCalculator(mode).calculate(beatmap, mods)`——这不是"只给测试用的简化路径"，是与
  `chunkYield.ts` 自己对 `requestAnimationFrame`/`setTimeout` 的判断同一种运行时守卫模式，两条路径
  跑的是完全相同的代码，唯一区别是有没有真实 Worker 线程可用。
- **建议新增（本区域内实现决策，未被任何票裁定，见 §5 缺口 1）**：`workerClient` 等价物应当对"同一
  个 beatmap + mode + mods 组合"的并发重复请求做在途去重，而不是无条件各发一条 worker 消息——归档
  没有这层去重，`baseline-survey.md` R5 记录了后果（排序比较器在一帧内触发 O(N²) 次重复计算请求）。
  这不是产品决策，是纯粹的实现质量问题，留给实现阶段处理，但既然是从这个模块的既有教训里直接推出
  来的，值得在这里写清楚。

### 2.6 pp 整个功能不做的连带（来源：19 号票 Q5=ii，范围裁剪）

- **不建** `PerformanceCalculator`（四模式合计 4 套实现，官方 `osu.Game.Rulesets.*/Difficulty/
  PerformanceCalculator.cs`）——因为官方自己的测试仓库里没有任何黑盒 pp 期望值（研究 02 号文档
  第 13 节逐一确认），而唯一原本设想的交叉校验路径（classic 难度计算器 + rosu-pp/oppai-ng）已经
  随 Note 6 砍掉 classic 一并失效：rosu-pp v4.0.1 对齐的是 2025-10-29 那轮重构，不含本项目钉的
  2026-07-03 那轮；oppai-ng 只覆盖 osu!standard 旧 ppv2，连 catch/mania 都没有。四模式里只有 mania
  （`Version=20241007`，早于 rosu-pp 已吸收的两轮重构）理论上还有一条活的比对源，但所有者裁定
  **整个功能不做**，不是"只做 mania 那一个能验的"。
- **结算页不显示 pp**，**不建** `ScoreInput`（`ScoreState → ScoreInput` 的转换、`scoreInput.ts`
  等价文件整体不写）。
- **难度计算（星级）完全不受影响**——它在 pp 的上游，四个模式都有官方黄金值（见 §2.7 第 1 行），
  裁掉 pp 不改变星级本身需不需要做、需不需要验收。
- 连带后果（已由 07 号区域文档记录，此处仅重申边界）：结算页 pp 分项对比图取消，catch 的结算统计
  面板因此完全为空（官方 `CatchRuleset.CreateStatisticsForScore` 只返回这一项），taiko/mania 同样
  失去主要统计项——这是 pp 区域，不是难度区域，本区域只需保证自己不产出任何后续会被期待接 pp 的
  中间数据结构。

### 2.7 数值 parity 验收线总纲（来源：19 号票《数值 parity 的验收线定到哪》Answer 全文；本节是该票的
完整翻译，作为跨区域共享的权威版本——各区域自己的测试决策一节只需引用行号，不需要重复整份表）

**覆盖面判定原则**：凡是零版权成本（纯代码或全合成夹具、MIT 可提交）能拿到官方字面期望值的验收面，
一律列为**必须**，不是"尽力而为"。

**容差按验收面性质分四档，全部照抄官方各自实际使用的数**（否掉"全局统一 1e-5"这个看似省事但两头
都错的选项——对真值表/整数太松，对拟合搜索太紧）：

| 档 | 用在哪 | 值 | 出处 |
| --- | --- | --- | --- |
| 精确匹配 | 语义真值表 / 枚举 / 整数 / 解析输出 / 布尔阈值表 | — | 官方本身无容差概念 |
| 机器精度 | 纯乘除的 mod 分数倍率、UnstableRate | `Precision.DOUBLE_EPSILON` | 无超越函数误差源，比 1e-5 更严 |
| `1e-5` | 难度计算（含 `Pow`/`Cbrt`/`Exp`） | `CHECK_PRECISION = 0.00001` | 官方注释：平台相关的 `Pow`/`Cbrt`/`Exp` 会有微小差异 |
| `0.1E-5` | HP 拟合掉血率 | 官方 `.Within(0.1E-5)` | 搜索收敛容差，收紧会卡在迭代步长而非真错 |

**失败处置分层**：精确匹配类超差 = 直接阻塞发布（没有"平台差异"这个借口，只可能是抄错）；浮点容差
类压线超差 = 记为已知偏离 + **必须开独立追踪票**，相对误差 >1% 才升级为阻塞——这条口子是留给"JS/C#
浮点累积路径未必相同"这类真实存在的差异，不是给"懒得修"开的后门。

**净结果**：21 个原始候选验收面 → 6 个因 Q4（不做跨模式转谱）/Q6（不做 Classic）/Q13（不做 `.osr`
互通）出局 → 1 个因 pp 不做而消失 → 2 个官方本来就没有黄金数据（走替代判据，§2.8）→ **12 个构成
实际验收线**——这是 19 号票 Answer「一、覆盖面」原文亲自列出的清单：mod 分数倍率表、判定语义真值表、
Standardised 计分、HP 拟合掉血率、各模式失败阈值真值表、控制点冗余语义、`.osu` 解析、slider 控制点/
分段解析、stacking、`skin.ini` 解析、`UnstableRate`，**加上**难度计算本身，共 12 个，逐行列出
（"区域"列标注本文件之外由谁负责该行的具体测试实现，本区域只对第 1 行负全责，第 4/12 行是本区域
独有的补充判据，其余行只为完整性列出、避免任何区域漏看整份政策）：

| # | 验收面 | 容差档 | 失败处置 | 区域 |
| --- | --- | --- | --- | --- |
| 1 | 难度计算（四模式基础 + DT 变体 + osu! `TestTimedExtended` 13 个时刻点） | 1e-5 | 阻塞 | **本区域** |
| 3 | 判定语义真值表（16 枚举 × 6 表 ≈ 96 条） | 精确匹配 | 阻塞 | 计分/HP/结算区域 |
| 4 | 判定窗字面 ms 值（**不在 12 面之内**，官方无此黄金数据，替代判据见 §2.8） | 无官方黄金，替代判据 | 见 §2.8 | **本区域**（`difficultyRanges.ts` 是唯一来源） |
| 5 | 计分 Standardised（Classic 半部分因 Q6 不适用） | `.Within(0.5d)` | 阻塞 | 计分/HP/结算区域 |
| 6 | 每 mod 分数倍率（四模式全量 ≈ 210+ 条，Classic 版本分支因 Q6 不适用） | `Precision.DOUBLE_EPSILON` | 阻塞 | 计分/HP/结算区域（含 mod 区域） |
| 7 | mania rank 边界（12 条）/ taiko 端到端总分（1 条，`453745`） | 精确 / `.Within(0.0001)` | 阻塞 | 计分/HP/结算区域 |
| 8 | HP 掉血率拟合搜索（osu!，4 条） | `.Within(0.1E-5)` | 阻塞 | 计分/HP/结算区域 |
| 9 | 各模式 HP 失败阈值真值表（Classic 维度因 Q6 不适用） | 布尔精确 / 区间 | 阻塞 | 计分/HP/结算区域 |
| 12 | 滑条路径几何（`PathApproximator` 曲线求值，**不在 12 面之内**，官方无此黄金数据，替代判据见 §2.8） | 无官方黄金，替代判据 | 见 §2.8 | osu!standard 渲染区域实现，**本区域**只定义"该怎么办"这条判据本身 |
| 13 | 控制点/滑条控制点解析（约 40 条 + 2 条长度断言） | 精确匹配 | 阻塞 | 谱面导入/谱面库区域 |
| 14 | hit object stacking | 精确整数匹配 | 阻塞 | 谱面导入/谱面库区域（osu!standard 消费） |
| 15 | `.osu` 解析（49 个合成夹具，4 个真实谱面放弃） | 精确匹配 | 阻塞 | 谱面导入/谱面库区域 |
| 18 | `skin.ini` / mania 皮肤配置解析 | 精确匹配 | 阻塞 | 皮肤区域 |
| 19 | timing / 控制点冗余判定语义（约 15 个测试方法） | 精确整数匹配 | 阻塞 | 谱面导入/谱面库区域 |
| 21 | `UnstableRate` | `Precision.DOUBLE_EPSILON` | 阻塞 | 计分/HP/结算区域 |

（表内序号沿用研究 02 号文档与 19 号票原始 21 行编号，故不连续；出局/不适用/已消失的行——2 跨模式
转谱、5/6/9 的 Classic 半部、11 HR-catch 镜像、16/17 `.osr`、20 pp——不在表中重列，见 19 号票 Answer
原文与各区域自己文档的边界节。第 4/12 两行**不计入「12 个」**——它们是官方本来就没有黄金数据的空白，
走替代判据而非验收线本身，之所以仍列在这张表里，是因为它们同样需要一行"由谁负责"的归属声明，
不列出反而会让人误以为没人管。**mod 对谱面属性变换的标量公式（HR/EZ/DA，研究 02 号文档 row 10）
同理不在 19 号票的「12」清单内**——它没有官方黄金数值、只有 DA 的语义测试，本区域把它作为 §2.4/§4.3
的**自建补充回归**收编，不冒充成验收线正式的第 13 个面。）

**夹具版权策略按验收面分裂，不按夹具分裂**（所有者提案 + 实测修正，直接适用于本区域第 1 行）：

- **难度计算类真实谱面走动态拉取**：脚本按 beatmap id 从 `https://osu.ppy.sh/osu/{id}`（公开端点，
  实测无需登录、HTTP 200）取 `.osu`，本地缓存，**不进 git**，无网时该用例 skip 而非失败。已实测
  验证的三个样本：`378781` 逐字节与 ppy 树相同（可拉）；`801165`（osu! 难度 golden 用例）线上版本
  与 ppy 树差异全在 `AudioFilename`/`[Editor]`/`[Metadata]`——**不参与难度计算的段落**，`[TimingPoints]`
  往后逐字节相同，可拉；`557821`（`.osu` 解析用例，不属于本区域）ppy 手工加了一行 `Combo7`，线上
  没有，**不可拉**（这行本身就是解析测试要验的东西）。
- **判断一个 ppy 夹具能不能动态拉取，要看该验收面读的是文件的哪一段，以及 ppy 有没有为测试改过它**
  ——不能按"是不是真实谱面"一刀切。合成夹具（`diffcalc-test`/`zero-length-sliders`/`very-fast-slider`/
  `nan-slider`/`diffcalc-test-strong`）全部 MIT，直接连 `.osu` 带期望值一起提交仓库。

### 2.8 两处无官方 golden 的替代判据（来源：19 号票 Answer 第五段"净结果"；研究 02 号文档第 4/12 行）

- **判定窗字面 ms 值**（OD→Great/Ok/Meh 窗口的具体毫秒数）：官方生产代码里有公式，但**没有**配套
  `[TestCase(od, expectedMs)]` 这类断言——不是本项目没找到，是官方自己的测试仓库里真的不存在。
  **替代判据**：以 `difficultyRanges.ts`（§2.3）为单一权威公式来源做**自洽回归**——给定 AR/OD 输入，
  断言输出严格等于公式推导值，防止未来任何人无意间改动这个常数而没人发现。是否额外做一次与第三方
  开源实现（rosu-pp/oppai-ng）的交叉比对，19 号票的备料材料标注为"所有者可选项，非硬性要求"，**这
  个可选项本身尚未被正式裁定要不要做**（见 §5 缺口 3）。
- **滑条路径几何**（`PathApproximator` 等价物的 bezier/catmull/圆弧/直线细分坐标）：官方自己也只有
  自洽性回归（算出的分段点再喂回同一条路径查询，不是外部给定的字面期望坐标）——这与本项目现状
  "曲线插值是近似而非 lazer 精确"（`'centripetalCatmullRom'` 实为 uniform Catmull-Rom、圆弧用弦长
  启发式）**并不矛盾**，因为连官方自己都没有把这层精度锁进可断言的测试里，第三方移植也就没有可比对
  的官方数字。**替代判据**：物理/视觉一致性测试（滑条末端落在预期长度处）+ §2.7 第 13 行"控制点
  解析"层的断言（验证解析出多少段/什么类型，不验证曲线求值本身）。**这不是本轮重建要顺手解决的
  遗留问题**——曲线插值算法本身是已经拍板过的产品决策（不追求逐比特精确），不因为这张验收线票而
  改变。

## 3. 归档搬运判断

判据（同其余区域）：该模块是否被某条裁定改了形状（改了就不能整体照搬）；`baseline-survey.md`
是否记录了它的根因缺陷（**教训，不是工作项**，但说明为什么不能盲目照搬）；它是否是纯粹的格式/算法
移植（这类最适合照搬）。

- **`beatmap/difficultyRanges.ts` 等价物 —— 照搬。** 纯函数、无状态、公式对齐官方
  `IBeatmapDifficultyInfo.DifficultyRange`（CLAUDE.md 已确认），没有任何裁定改变它的形状，是本区域
  内"格式/算法移植"最纯粹的一个例子。唯一需要核实的是 `csToRadius` 里的
  `BROKEN_GAMEFIELD_ROUNDING_FUDGE = 1.00041` 这类历史兼容常数是否真的对得上 `docs/ALGORITHMS.md`
  §2.3 的记录（文件注释自称已核实，抓个交叉核对即可，属于验证而非重写）。

- **`worker.ts`/`workerClient.ts`/`chunkYield.ts` 等价物 —— 参考重写。** 架构本身合理且与官方思路
  一致（星级计算搬到后台线程），闸门"只在两次完整外层迭代之间让出"这条构造性保证也值得保留。需要
  改的不是架构，是三处具体问题：(1) 因为不再有 classic/current 切换，`registry` 与 `workerClient`
  的类型签名要简化，去掉 `DifficultyCalculatorVersion` 参数；(2) `chunkYield.ts` 头注释目前把自己
  描述成"主线程冻结问题的解法"，与 `worker.ts` 自己的头注释矛盾（`baseline-survey.md` R15 实测确认
  了这条矛盾，map.md 也记录在案）——重建时两处应该只保留 `worker.ts` 那个更准确的表述；(3) 建议顺手
  补上 §2.5 提到的在途去重（`baseline-survey.md` R5 记录的教训：SongSelect 星级慢路径在归档里完全
  没有去重，一帧内能触发 O(N²) 次重复 worker 请求）。

- **osu!standard 难度计算器（`osu/current.ts` + `osu/current/*.ts` 一组 evaluator）—— 参考重写，
  且必须先补一步验证再谈"重写"。** 归档头注释自陈"从 `docs/ALGORITHMS.md` 的叙述性总结转录，不是
  逐行对照官方源码"，没有发现显式 `APPROX:` 标记（四个模式里唯一一个零标记的），但这不等于"零近似"
  ——只是这个文件没有像 taiko 那样主动标出来。`computeEffectiveMissCount` 一处有重写记录
  （`baseline-survey.md` R14 指出它在本项目当前数据模型下有一段死代码分支），说明这批
  "parity 修正"从写下的那一刻起就从未被任何数值夹具验证过。**重建时的动作**：结构与 evaluator
  划分（Aim 的 Snap/Agility/Flow 混合、Speed/Reading 的 HarmonicSkill、Flashlight 的 flat-sum
  override）可以作为参考骨架保留，但每一个具体常数在合入前都要对照 `osu.Game.Rulesets.Osu/
  Difficulty/*`（`pinned-b11b274d` 树，`git show` 只读访问）重新核实一遍，再用 §2.7 第 1 行的官方
  黄金向量收尾验证——这是这批代码第一次真正"可证伪"，不要浪费这个机会，继续凭信任搬运。

- **taiko 难度计算器（`taiko/current.ts`）—— 参考重写，风险最明确的一个。** 头注释**自陈**是从
  `docs/ALGORITHMS.md` §5.2 的"叙述性总结"转录、非逐行对照源码，且**明确标出 5 处 `APPROX:`**
  （`effectiveBPM` 的滚动速度调整 BPM、`RepetitionInterval` 的计算方式"我们没有源码"、色彩难度的
  最近节奏比惩罚等）。`baseline-survey.md` 1.6 节额外记录了"七项 parity 修正"，其中
  `buildDifficultyHitObjects` 从 `i=0` 改成 `i=2`——**每一张 taiko 图的星级都会因此改变**，而这条
  改动同样从未有数值验证。**重建时的动作**：这 5 处 `APPROX:` 与 7 项 parity 修正必须逐条对照
  `osu.Game.Rulesets.Taiko/Difficulty/*` 源码重新核实（不是对照 ALGORITHMS.md 的转述），核实不了的
  地方允许保留为有意的近似，但要在代码里重新写清楚"这是近似，官方源码里也没有更精确的可读依据"，
  而不是延续现在这种"看起来像抄对了"的模糊状态。

- **catch 难度计算器（`catch/calculator.ts`）—— 参考重写，四个里可信度最低的一个。** 文件头注释
  **明确声称** classic 与 current 两版算法完全相同（"unlike osu!standard/taiko, this is unchanged
  between the 'classic' and 'current' calculator versions"），但 `docs/ALGORITHMS.md` 记录的
  `CatchDifficultyCalculator.Version = 20260706` 说明 catch **恰恰在** 2026-07 那次重构范围之内
  （`baseline-survey.md` R14 已指出这条矛盾，且两处矛盾的注释都不在归档最近一次 diff 里，是更早
  就存在的既有漂移）。既然本项目只做 current（Note 6），这个矛盾不影响"要不要做 classic 分支"这个
  产品问题，但**它直接动摇了这份实现本身算的到底是不是真正的 20260706 版算法**——不能假设归档代码
  已经对，必须对照 `osu.Game.Rulesets.Catch/Difficulty/*` 源码逐项重新核实，把这个矛盾从注释层面
  更正的同时，顺带确认算法本身没有跟着抄错。

- **mania 难度计算器（`mania/calculator.ts`）—— 相对最接近"照搬"的一个，但仍要过验收关。**
  `Version=20241007` 未变的说法本身是真的（与 catch 那句性质不同的两句"表面相似但一真一假"的话）
  ——mania 是四个模式里唯一没有被 2026-07 那次重构触及的，`baseline-survey.md` 也没有对它的核心
  strain 算法提出正确性质疑（只提到 `OverallStrainEvaluator` 曾被重写、组合方式从
  `base*mult + holdAddition` 改成 `(1+holdAddition)*holdFactor`，这条改动同样从未被数值验证过）。
  结构（单一 `Strain` skill，双衰减累加器）可以直接作为骨架保留，但仍然要跑 §2.7 第 1 行的官方
  黄金向量收尾——"可信度基线更高"不等于"不需要验证"。

- **`registry.ts`/`types.ts` 等价物 —— 参考重写（接口简化，见 §2.1）。**

- **`applyMods.ts` 里 HR/EZ/DA 影响 CS/AR/OD/HP 的那一小段 —— 参考重写，价值高于其余部分。** 归档
  这个文件的头注释逐条引用了 raw.githubusercontent.com 的官方源码 URL 与摘录片段，可信度明显高于
  四个难度计算器本身（后者是从二手转述文档转录，这一小段是直接抄官方源码）。搬运时只取 CS/AR/OD/HP
  这四个字段的变换逻辑（§2.4），不搬 Mirror/Random/mania 键位重映射等游玩层效果——那些不是本区域
  拥有的东西。

- **`osu/classic.ts`/`taiko/classic.ts`（以及 catch/mania 里理论上的 classic 分支）—— 不搬运，
  直接删除。** Note 6 已经裁定只做 current；这些文件的历史价值（`osu/classic.ts` 头注释记载过 classic
  常数曾用 rosu-pp `v2.0.0` 交叉校验过）随着 pp 功能整体裁剪（19 号票 Q5）一并失去意义，不必保留
  代码本身，删除时无需担心丢失"唯一还能验证的东西"——因为它本来就不是验证 current 路径的手段。

- **`scoreInput.ts`/`PerformanceCalculator` 相关文件 —— 不搬运，直接删除。** 见 §2.1/§2.6。

## 4. 测试决策

只测外部行为（给定 `(beatmap, mods)` → `DifficultyAttributes`），不测实现细节（内部 skill/evaluator
的中间累加值、strain 曲线的逐点数组）。

### 4.1 有官方 golden 向量的部分（本区域直接拥有，§2.7 第 1 行）

- 四模式各自的基础用例（nomod）：osu! `6.5243170265483581`/239、taiko `3.3190848563395079`/200、
  catch `4.039861734717169`/127、mania `2.3493769750220914`/242，容差 `1e-5`，超差阻塞。
- taiko/catch/mania 的 DT 变体：taiko `4.4551414906554987`/200、catch `5.1527173897800873`/127、
  mania `2.797245912537965`/242。
- osu! 专属的 `TestTimedExtended`：同一夹具在 13 个具体时刻（500ms 到 74600ms）上的星级 + 连击字面
  期望值——这不是一个可选的附加检查，官方每条基础用例本身就**隐式**要求"逐时刻星级收敛到总星级"
  这条不变量同时成立（`UsingPropertiesComparer()`），只搬单一期望值、不验证 `CalculateTimed` 的
  收尾值等于漏测一半覆盖面。
- taiko 的 `TaikoBeatmapConverter` 数学（`VELOCITY_MULTIPLIER=1.4` 与擂的时长/tick 计算）：虽然
  没有独立编号，但它是打通 taiko golden 值（原生 `Mode: 1` 谱面）的必经路径，必须实现并随 taiko
  基础用例一起验收，不能因为"跨模式转谱不做"就跳过。
- 夹具来源：合成夹具（`diffcalc-test` 等）直接提交仓库；`801165` 走 §2.7 描述的动态拉取 + 本地
  缓存 + 无网跳过路径。

### 4.2 无官方 golden、走替代判据的部分（§2.8）

- 判定窗字面 ms 值：对 `difficultyRanges.ts` 做自洽回归（给定 AR/OD 输入，断言输出等于公式推导值）。
- 滑条路径几何：不属于本区域实现，但本区域的验收线文档（§2.7 第 12 行）要求消费方（osu!standard
  渲染区域）采用"物理/视觉一致性 + 控制点解析层断言"的组合判据，而不是伪造一个官方黄金坐标。

### 4.3 mod 对难度输入的标量变换（§2.4，§2.7 第 10 行）

- DA 设置覆盖语义：~10 条，精确匹配，超差阻塞（官方测试直接可搬）。
- HR/EZ 标量公式：官方无黑盒数值单测，**自建**回归——给定输入 CS/AR/OD/HP，断言输出严格等于
  `applyMods.ts` 头注释里核实过的公式推导值（EZ ×0.5 无 clamp；HR HP/OD/AR ×1.4 clamp 10、
  CS ×1.3 clamp 10）。这类测试的期望值本身是自建的、不是官方黄金值，对不上时**先人工复核公式再
  定性**，不直接归入"阻塞"或"偏离"任一类。

### 4.4 Worker 架构的行为测试（无官方 golden，测状态机行为不测数值）

- **让出不改变结果**：同一份输入分别用「一次性同步跑完」与「插了若干次 `await gate.tick()`」两条
  路径各跑一遍，断言两次输出的 `DifficultyAttributes` 逐字段相等——这是验证 §2.5"让出只能发生在
  两次完整外层迭代之间"这条构造性保证真的成立的直接手段。
- **worker 出错要能被前端观察到**：模拟 worker 消息通道抛错，断言对应的 `Promise` 被 reject 而不是
  永远挂起；`error` 级事件（worker 脚本本身加载失败）要让所有在途请求一起 reject，不是静默丢弃。
- **Node fallback 路径与真实 Worker 路径产出相同结果**：这是本项目测试基础设施能不能信任的前提
  （CLAUDE.md 记录的既有测试套件大量依赖 `loadOsz()` 在 Node 环境直接调用难度计算，走的正是
  fallback 分支）。

### 4.5 已知的测试基础设施风险（非本区域决策，但会影响本区域测试能否跑通）

19 号票已经把"真实谱面驱动的难度测试"的网络依赖处理成"无网跳过"而不是"失败"——CI/本地跑测试时
如果这一层跳过逻辑没接对，会把"从没跑过这条用例"误报成"绿色通过"，需要在实现阶段确认跳过的用例
会在测试报告里显式标记为 skipped 而不是完全消失不见。

## 5. 未被裁定覆盖的缺口

以下是 spec 必须回答、但 40 题 + 19 号票裁定都没有直接答案的点，**不擅自拍板**：

1. **worker 请求的在途去重与结果缓存策略，谁负责、怎么做，没有任何票裁定过。**
   `baseline-survey.md` R5 记录了归档的真实后果（SongSelect 排序比较器一帧内触发 O(N²) 次重复
   worker 消息），§2.5 已给出建议方向，但这只是本文档作者的实现建议，不是所有者裁定——spec 需要
   明确这层去重到底放在 `workerClient` 内部（对所有调用方透明）还是留给每个调用方各自处理（例如
   SongSelect 自己维护在途集合），两种设计的接口形状不同。
2. **是否为"判定窗字面 ms 值"再做一层与第三方开源实现（rosu-pp/oppai-ng）的交叉比对。** 19 号票
   备料材料明确把这个标为"所有者可选项，非硬性要求"，但所有者的 Answer 段落没有正面回应这个可选项
   要不要做——目前只能确定"自洽回归是硬性要求"，第三方交叉比对这一层是真正悬而未决的。
3. **HR/EZ/DA 标量变换（§2.4/§4.3）这批测试最终收编进哪个区域的测试套件，本文档与 mod 区域的文档
   如果各自都不认领，会两边都漏掉；如果都认领，会重复。** 这不是产品裁定的缺口，是纯粹的稿件协调
   问题，留给 `/to-spec` 合并阶段显式裁决一次，不要让两份草稿都默认对方会处理。
4. **本区域内建议保留的"内部版本戳"（§2.1，供持久化星级缓存失效判断）是否真的要做，没有任何票问
   过这个问题。** 这是纯粹的实现质量建议，如果所有者认为"重建时就不该有历史包袱、直接不缓存或每次
   都重算"，这条建议就应该被否决，但那也是一次需要显式确认的选择，不是默认成立的。

**核实过但排除掉的两条**（记录在此，避免下一个读者重新花时间去查）：taiko 从 `fetched-fc819e0`
引入的那个额外设置是否影响难度计算路径——map.md 已经给出结论，两个 tag 之间"**四个模式的 golden
难度值逐字节相同**"，差异集中在编辑器与在线/观战，按这条事实，该设置不落在难度计算路径上，不需要
单独立一条缺口。catch 的 current 算法该由谁签字确认其正确性——§2.7/§4.1 已经给出答案：19 号票第 1
行的官方黄金向量（`1e-5`）本身就是签字标准，通过它即视为验收通过；§3 指出的版本矛盾只说明"不能盲目
信任归档代码已经对"，不代表"验收标准本身缺失"。

<!-- spec draft: 难度计算 / 数值 parity 验收 -->
