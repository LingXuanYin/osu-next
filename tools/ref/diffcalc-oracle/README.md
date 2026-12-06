# diffcalc-oracle：官方 osu! 难度计算与可玩谱面的实跑 oracle

编译钉住版本（`2026.1117.0-lazer` = `078f5a22`，#158 起；此前为 `pinned-b11b274d`）的**官方** osu! 代码并实际运行，产出官方自己算出的数字：带 mods 的星级、
最大连击、`GetPlayableBeatmap(ruleset, mods)` 的物件摘要。输入只用仓库里 ppy 自造的 MIT 合成夹具。
产出写进 `src/difficulty/fixtures/oracle/`，供难度计算器与谱面转换的验收当**只读参照**（票 22c）。

本目录只含我们自己写的代码，**不含官方源码**：官方源码由 `run.mjs` 用 `git archive` 导出到
`.tmp/diffcalc-oracle/osu-<shortsha>/`（gitignored），编译产物与 NuGet 缓存也都在 `.tmp/diffcalc-oracle/` 下。
不在共享参照树（`../ppy-osu-ref`）里生成任何文件：对参照树只做 `git rev-parse` 与 `git archive`。

## 前置条件

| 需要 | 本次使用 | 说明 |
| --- | --- | --- |
| .NET SDK ≥ 10 | 10.0.404 | `2026.1117.0-lazer` 起官方各项目的目标是 `net10.0`（`pinned-b11b274d` 是 `net8.0`，用 `--tag` 回到它时 SDK 10 会从 NuGet 取 `Microsoft.NETCore.App.Ref 8.x`）。没装 SDK 的机器可用微软的 `dotnet-install` 脚本装进工作区内的目录，命令行临时把它放到 PATH 前面即可。 |
| .NET 运行时 ≥ 10 | 随 SDK 10.0.404 | `DiffcalcOracle.csproj` 的目标是 `net10.0`，设了 `RollForward=Major`：机器上只有更新的运行时时也能跑（用 `dotnet DiffcalcOracle.dll` 启动，`UseAppHost=false`）。 |
| Node ≥ 22.18（原生去类型） | 24.14.0 | `run.mjs` 直接 `import` 产品的 `src/mods/catalogue.ts` 与 `src/mods/challengeCatalogue.ts` 来取 mod 清单，不手抄一份。 |
| `git`、`tar` 在 PATH 上 | Git for Windows 自带 | 导出参照树用（`git archive | tar -x`）。 |
| 能访问 nuget.org | 经代理 | 首次还原约 2 GB（其中 `ppy.osu.Game.Resources` 2026.1112.1 约 118 MB，oracle 并不使用它，只是 `osu.Game` 的依赖）。代理断流时 NuGet 对大包不续传，重试几次后还原失败：可先用 `curl -C -` 把那几个 `.nupkg` 下到一个目录，核对 nuget.org 返回的 `Content-MD5`，再带环境变量 `RestoreAdditionalProjectSources=<该目录>` 跑（MSBuild 把环境变量当属性读，不用改 `nuget.config`）。 |
| 参照树 `../ppy-osu-ref/osu`，含 tag `2026.1117.0-lazer` | `tools/ref/fetch-ref-trees.sh` 取 | 用 `OW_REF_ROOT` 指向别处（目录里要有 `osu/`），`--tag` 换 tag（缺省 `2026.1117.0-lazer`）。 |

官方仓库根的 `global.json` 钉了 SDK（`2026.1117.0-lazer` 是 10.0.100，`rollForward: latestFeature`），**不会生效**：`dotnet` 只从当前目录向上找
`global.json`，而 `run.mjs` 在 `.tmp/diffcalc-oracle/`（仓库内，仓库没有 `global.json`）里调用它。仓库路径里的 `!`（`<repo>`）实测不影响构建与运行。

## 步骤

```
node tools/ref/diffcalc-oracle/run.mjs              # 导出 → 构建 → 校准 → 生成 → 写入 src/difficulty/fixtures/oracle/
node tools/ref/diffcalc-oracle/run.mjs --clean      # 先删构建产物（保留 NuGet 缓存）再全流程重跑
node tools/ref/diffcalc-oracle/run.mjs --no-copy    # 产出只留在 .tmp/diffcalc-oracle/out/
node tools/ref/diffcalc-oracle/run.mjs --calibrate-only
node tools/ref/diffcalc-oracle/run.mjs --profile 22f   # 22f：只跑「带 mod 设置」的作业清单，产出写进 src/mods/fixtures/oracle-22f/
```

环境变量 `OW_ORACLE_NUGET_DIR`（可选）：用这个目录当 NuGet 包缓存，代替 `.tmp/diffcalc-oracle/nuget`（省磁盘：指向另一份检出里已有的缓存）。不设时行为不变。
环境变量 `OW_ORACLE_WORK_DIR`（可选）：用这个目录代替 `.tmp/diffcalc-oracle/` 当整个工作目录（导出树、构建产物、未另设 `OW_ORACLE_NUGET_DIR` 时的 NuGet 缓存、dotnet home、临时目录、产出），`run.mjs` 同时把它作为 `-p:OracleWorkDir` 传给构建。不设时行为不变。下文的 `.tmp/diffcalc-oracle/` 都指这个工作目录。
`--profile 22f` 与默认运行互不影响：默认运行（不带这个选项）的清单、字段、产出路径与产出字节都不变（22f 段 A2 前后各跑一遍，六个产出文件逐字节相同）。

诊断（`22h-3b` 加，不改变 `run.mjs` 的任何行为；要现成的编译产物，先跑一次 `run.mjs` 或 `run.mjs --no-copy`）：

```
dotnet .tmp/diffcalc-oracle/build/bin/Release/net10.0/DiffcalcOracle.dll diagnose-osu \
  --osu-root .tmp/diffcalc-oracle/osu-078f5a22 --repo-root . --commit <sha> --tag 2026.1117.0-lazer --sdk <ver> \
  --fixture src/difficulty/osu/fixtures/diffcalc-test.osu --mods FL --out .tmp/<你的槽位>/official-fl.jsonl
```

逐物件一行 JSON（评估器的每一步中间量）+ 一行 summary（技能持有的 `totalObjects`、strain 峰值、星级组合的各项输入）。
`22h-3d` 起，每个物件另有完美叠放分支（`ReadingEvaluator.cs:137`）的输入：`preemptClock`、`prevClockStartTime`、`opacityAtPrevHidden`，三个条件各自一个布尔值（`condLazyJumpZero`、`condOpacityAtPrevZero`、`condPrevStartAfterPreempt`），以及它们的与 `perfectStackBranch`。只读，不改评估器。

`run.mjs` 做的事，按顺序：

1. `git -C $OW_REF_ROOT/osu archive 2026.1117.0-lazer` 导出到 `.tmp/diffcalc-oracle/osu-078f5a22/`（已导出过且 `.exported-from` 标记的提交一致就复用）。
2. `dotnet build --disable-build-servers -c Release tools/ref/diffcalc-oracle/DiffcalcOracle.csproj -p:OsuRoot=<导出目录>/`。
   **`--disable-build-servers` 必须带**：否则 MSBuild 节点复用与编译器服务会在构建后留成孤儿后台进程。不要跑 `dotnet build-server shutdown`（会同时停掉别的会话的构建服务）。
3. 按产品的 mod 目录生成作业清单 `.tmp/diffcalc-oracle/jobs.json`。RD 不在其中（`run.mjs` 的 `SEED_DEPENDENT`）：它的种子缺省为空，官方每次处理谱面都随机抽一个，没有可复现的星级；RD 的作业在 `--profile 22f`，每个都带种子。
4. **校准**（`DiffcalcOracle.dll calibrate`）：复算官方四份 `*DifficultyCalculatorTest` 的全部向量；任何一行超出 `CHECK_PRECISION = 0.00001`（星级）或连击不等就 **退出码 2、不写任何产出**。校准不过说明 oracle 不可信，**不要改工具去迁就**，先报告。
5. 生成（`DiffcalcOracle.dll generate`），写进 `src/difficulty/fixtures/oracle/`。有作业失败时退出码 3、不拷贝（产出留在 `.tmp/diffcalc-oracle/out/`）。
   **官方版本里没有的 mod 或设置：跳过，不算失败**（#158）。作业清单取自本仓的 mod 目录，本仓可能已经有官方更晚版本才加的 mod 或设置。`generate` 先逐个作业查编译进来的官方版本：目标 ruleset 的 `CreateModFromAcronym` 返回空，或作业写的设置键不在该 mod 的设置里，这个作业就不运行，写进该产出文件的 `skipped[]`（带原因），控制台打一行 `skipped:`。设置的**值**被官方 bindable 拒绝仍是失败。`difficulty.json` 头部的 `officialMods`（官方各 ruleset `CreateAllMods()` 的缩写）是 `src/difficulty/oracle.test.mts` 覆盖面检查的依据：只要求官方有的 mod 有行。

耗时（本机，i9-14900HX，SDK 10.0.401）：首次（空 NuGet 缓存，含下载还原约 2 GB）构建约 67 s；`--clean` 之后重新导出 + 构建约 25 s；校准约 1.3 s；生成约 0.8 s。
`2026.1117.0-lazer` 重跑（另一台机器，SDK 10.0.404，经代理首次还原约 20 分钟、大包断流见「前置条件」）：还原好之后构建约 6–8 s；校准约 2.1 s；生成约 3 s（973 个难度作业）。

工具自己的工作目录是 `.tmp/diffcalc-oracle/`；`run.mjs` 给子进程设了 `NUGET_PACKAGES`、`NUGET_HTTP_CACHE_PATH`、`NUGET_PLUGINS_CACHE_PATH`、
`DOTNET_CLI_HOME`、`TEMP/TMP`（都在该目录内）与 `DOTNET_CLI_TELEMETRY_OPTOUT=1`、`DOTNET_NOLOGO=1`、`DOTNET_ADD_GLOBAL_TOOLS_TO_PATH=false`、`DOTNET_GENERATE_ASPNET_CERTIFICATE=false`。
已知一处例外：NuGet 首次运行会在 `%LOCALAPPDATA%\NuGet\Migrations\` 下建一个 0 字节标记文件 `1`，这个路径不受上述环境变量控制。
2026-11-02 之前没设这两个变量，每个新工作树的首次运行都往用户级 PATH（注册表 `HKCU\Environment` 的 `Path`）加一条 `<工作树>\.tmp\diffcalc-oracle\dotnet-home\.dotnet\tools`。已经加上的 8 条留在那里，不删（工区外的东西不动）。

## 与官方测试的设置对齐

- 解码：`LegacyBeatmapDecoder`，**`ApplyOffsets = false`**，包进 `TestWorkingBeatmap`（与 `osu.Game/Tests/Beatmaps/DifficultyCalculatorTest.cs` 一致）。
- 原生谱面：`BeatmapInfo.Ruleset` = 被测 ruleset（官方测试同款）。
- **转谱（convert）**：谱面保持自己的 ruleset（osu!，`BeatmapInfo.Ruleset` = osu），由**目标 ruleset** 的 `CreateDifficultyCalculator(working)` / `GetPlayableBeatmap(targetRulesetInfo, mods)` 在内部转换——游戏里的 `BeatmapDifficultyCache` 也是这样调用的。
- 每个作业都**重新解码**谱面：原生谱面的转换与 mod（HR 翻转 Y）会就地修改物件，谱面对象不能跨作业复用。
- mods 用 `ruleset.CreateModFromAcronym(acronym)` 取官方默认设置；`DifficultyCalculator.Calculate` 与 `GetPlayableBeatmap` 各自按官方流程克隆 mods。

## 作业矩阵

| 项 | 内容 |
| --- | --- |
| 夹具 | 原生：`src/difficulty/{osu,taiko,catch,mania}/fixtures/*.osu`（`2026.1117.0-lazer` 重跑时 osu 16、taiko 3、catch 4、mania 4，目录内全部 `.osu`；`ow-` 开头的是本仓自造的，见下文「自造夹具」）。转谱：`src/difficulty/osu/fixtures/diffcalc-test.osu` 分别转 taiko / catch / mania。catch 的 `playable-catch.json` 另含 `src/mods/fixtures/catch-conversion/hardrock-*.osu`（osu! 谱转 catch）。 |
| mods（difficulty.json） | 无 mod；该 ruleset 在本仓 mod 面板上的每个 mod 单独一次（`coreModsForRuleset` + `challengeModsForRuleset`）；HR+DT、EZ+HT（四个 ruleset 都有）；HD+FL（22h-3c 加）：仅当该 ruleset 同时提供 HD 与 FL、且两者不在同一互斥组时加。HD+HR、HD+DT（22h-3d 加）：同样的条件。互斥组取 `EXCLUSION_GROUPS`（`catalogue.ts`）与 `challengeExclusionGroupsForRuleset(ruleset)`（`challengeCatalogue.ts`），`run.mjs` 的 `exclusive()` 直接查表，不按模式写死。当前 HD+FL 在 osu、taiko、catch 加，mania 的 HD/FL 互斥不加；HD+HR、HD+DT 四个 ruleset 都加。 |
| mods（playable-*.json） | taiko：无 mod / HR / EZ / DT；catch、mania、osu：无 mod / HR / EZ；catch 的 `hardrock-*`：无 mod / HR。 |
| 校准 | 官方 `Osu/Taiko/Catch/ManiaDifficultyCalculatorTest` 的全部 `TestCase` 行（含 DT 与 Classic）、`TestTimedExtended`；以及仓库夹具副本与官方资源的逐字节一致性核对（CRLF 归一化后的 SHA-256）。该核对的列表是显式写死的（`Calibration.cs` 的 `pairs`），只含官方来源的夹具；`ow-hidden-stack.osu` 是本仓自造的，不在列表里，也不需要在。801165 是官方的真实谱面行，只在校准里读取（取自导出目录），**不提交**。 |

### 自造夹具 `ow-hidden-stack.osu`（22h-3d）

不是 ppy 的夹具，也不是社区谱面，是本仓为 HD 的完美叠放分支写的。`ReadingEvaluator.cs:137` 的条件是 `lazyJumpDistance === 0 && opacityAt(prev, true) === 0 && prev.startTime > cur.startTime − preempt`；现有夹具没有一个差分物件走进去（22h-3b 交付报告 ⑧）。

- **AR 9，`TimePreempt` 600 ms**，不是 704。`StackLeniency: 0`：间隔为正的相邻物件不堆叠（官方 `OsuBeatmapProcessor.cs` 的 `calculateStackThreshold` = `(int)TP × StackLeniency` = 0），完全重合的物件保持同一坐标，`lazyJumpDistance` 为精确的 0。
- **阈值**：HD 下圆的 `TimeFadeIn` 是 0.4·TP = 240 ms，`opacityAt(prev, true) = 0` 当且仅当间隔 ≤ 0.3·TP = 180 ms。滑条的 `TimeFadeIn` 不被 HD 调整（默认 400），阈值只有 20 ms。
- **HR 与 DT**：HR 把 AR 改成 10，TP 450，圆的阈值 135 ms。DT 不改未缩放的 TimePreempt（600），只缩放 `Preempt`（400）；分支的第二个条件用未缩放的 `OpacityAt`，第三个条件用缩放后的 `Preempt`，`OsuDifficultyHitObject.cs:146-175`。

- **构成**：65 个物件（57 圆、7 滑条、1 转盘），64 个差分物件（差分下标 = 物件序号 − 1，第一个物件没有差分物件）。`lazyJumpDistance === 0` 的差分物件有 18 个：16 个是与前一物件完全重合的圆或滑条；另 2 个（下标 14 是转盘本身，下标 15 是转盘之后的圆）是官方 `setDistances` 遇到转盘时提前返回、留下的默认 0。下标 14 的第二个条件不成立（opacity 0.5），下标 15 的第三个条件不成立。尾部 16 个圆（19800–21675 ms，间隔 125 ms，转角不重复）让无 HD 的 reading 非零：nomod 0.110、HD 1.185、FL 的 flashlight 0.187（`diagnose-osu` 的 summary）。
- **走进分支的差分下标**（`diagnose-osu --mods HD` 的 `i`）：HD 为 4、8、16、18（滑条，间隔 10 ms）、20、21、43、47，共 8 个；HD+HR 为 16、20、21、43、47；HD+DT 与 HD 相同。
- **对照**（都不进分支）：间隔 100 ms 的滑条（i = 2、12、23、45）`opacityAt` 为 0.444，证明滑条的 `TimeFadeIn` 没有被调整；间隔 230 ms 的圆（i = 10）为 0.278，超过阈值 50 ms；间隔 700 ms 的圆（i = 25）第三个条件不成立。
- **判别力**：淡出起点退回读 `rawTimeFadeIn` 时，本夹具的 HD、HD+FL、HD+HR、HD+DT 行与 worker 路径变红；旧夹具的单独 HD 行仍绿（它们没有差分物件走进分支）。
- **注释行**：本夹具的 `//` 注释放在 `osu file format v14` 之后，官方 diagnose 与生成都实跑通过，读到 65 个物件。放在格式头之前的写法没有实跑，只按源码推断：官方 `Decoder.GetDecoder` 只看第一个非空行的格式头，注释放在它前面会被拒。之后的行由官方 `ShouldSkipLine` 与本仓 `src/beatmap/parser.ts` 的 `shouldSkipLine` 跳过，两边读的都是 `//` 开头的行。

### `--profile 22f`：带 mod 设置的作业（22f 段 A2）

只跑 Random / Mirror / Difficulty Adjust（RD / MR / DA）的 `playable-*.json`，不跑星级，产出写进 `src/mods/fixtures/oracle-22f/`（含校准结果 `calibration.json` 与自造夹具 `ow-rd-stack.osu`）。清单在 `run.mjs` 的 `jobs22f()`。

- **mod 设置**：作业里的一个 mod 可以写成 `{ "acronym": "RD", "settings": { "seed": 42, "angle_sharpness": 3 } }`，键是官方 `APIMod` 的 snake_case 设置名，值是 JSON 基本类型。`Common.cs` 的 `ModFactory.Create(ruleset, acronyms, settings)` 经官方 `APIMod.ToMod` 构造 mod（游戏读回成绩里的 mod 走的就是这条路）；`ToMod` 只在设置拷贝失败时写日志，所以再逐项读回官方 bindable 的值：键不存在、值被拒绝或被精度舍掉，都让这个作业失败，不会悄悄用默认值。枚举（`reflection`）写数值即可（0 水平、1 垂直、2 两者）。数组形式的 mod（`"HR"`）仍然可用，两种写法可以混写。
- **额外的物件字段**（只在 `--profile 22f` 时输出，见「产出字段」）。
- **作业**（共 osu 26、taiko 7、catch 7、mania 7）：
  - osu RD：`diffcalc-test.osu`（3 个种子 × AngleSharpness 7 与 3）、`ow-rd-stack.osu`（3 组种子与 AngleSharpness，含 1 与 10 两端与负种子）、`ow-hidden-stack.osu`（AngleSharpness 7 与 3.5）、HR + RD；以及上述谱面不带 RD 的作业（RD 之前的状态：HR 之后、堆叠之后，用来核对「RD 不改堆叠高度」）。
  - 鼓泡夹具 `ow-catmull-bulb.osu` 不带 mod 一个作业（D365）：默认产出只有滑条终点，这个作业带每根滑条的长度（`distance`）与每个嵌套物件的位置；比对在 `src/modes/osu/OsuRuleset.catmullBulbOracle.test.mts`。
  - osu MR：三种反射轴 × 两份谱面（只出 golden，比对在 22f 段 B）。
  - 四个模式的 DA：osu（CS/AR/OD/HP 各设、只设 AR、扩展域）、taiko（Scroll Speed 2 与 0.5、OD 扩展域）、catch（四项、`hard_rock_offsets`）、mania（OD/HP、扩展域 OD 14）（只出 golden）。
  - taiko RD：`diffcalc-test.osu` 3 个种子、`diffcalc-test-strong.osu`。
  - mania RD：4 个种子；mania MR。
  - catch MR：原生谱、osu!→catch 转谱的 ppy 谱面（水果、果汁流、香蕉）、`hardrock-stream.osu` 加与不加 HR。
- 所有谱面都是 ppy 的合成夹具或本仓自写的夹具，没有社区谱面。taiko、mania 只用原生夹具（本产品不做 osu!→taiko、osu!→mania 的转谱）。

### 自造夹具 `ow-rd-stack.osu`（22f 段 A2）

不是 ppy 的夹具，是本仓为 osu! 的 Random 写的：ppy 的夹具里没有 3/4 拍时间点、没有「圆叠在滑条末端」、没有够长的滑条。内容见文件头注释。40 个物件：叠放的圆（高度 2、1、0）、一个滑条与叠在它末端的圆（官方堆叠高度 −1、−2）、perfect curve / bezier（两个 span）/ linear（三个 span）/ catmull 滑条、一个转盘夹在圆之间、连续的「3 个以上物件后换连击」、跳到场地边缘的圆、3/4 拍时间点之后的物件（downbeat 与 beat 判断读拍号分子）、放不进场地的长滑条（水平 480 px、垂直 320 px）、四分之一拍的串。Catmull 滑条放在最后：本仓 `src/beatmap/sliderPath.ts` 没有官方 `OptimiseCatmull` 的那一步（推断，见 `src/modes/osu/osuRandom.test.mts` 文件头），它之后不能再跟别的物件，否则偏差会带进后面。

### 自造夹具 `ow-old-stack-v5.osu` / `ow-old-stack-v6.osu`（08d）

不是 ppy 的夹具，也不是社区谱面，是本仓为堆叠的两条算法写的：谱面格式版本 < 6 走 `applyStackingOld`，>= 6 走 `applyStacking`（`OsuBeatmapProcessor.cs:52-66`）。
两份文件的物件与坐标逐字相同，只有第 1 行的版本号不同；`//` 注释放在格式头之后，同 `ow-hidden-stack.osu`。AR 9、`StackLeniency: 0.7`，阈值 420 ms（HR 下 AR 10、315 ms）。
26 个物件，下标从 0 起算：

- 0–2：同一位置的三个圆，间隔 150 ms：两条算法都得到 2、1、0。
- 3–5：单程滑条（3）的路径终点上叠两个圆：两条都得到 −1、−2。
- 6–7：两段（slides 2，来回一趟）的滑条（6）结束后 100 ms，圆（7）落在路径终点：旧算法 −1（取路径终点），新算法 0（取滑条头）。
- 8–9：两段的滑条（8）结束后 50 ms，圆（9）落在滑条头：旧算法滑条 +1、圆 0；新算法滑条 0、圆 −1。
- 10–12：圆（10）与单程滑条（11）同位置，圆（12）在滑条开始后 600 ms：旧算法 1 / 1 / 0，新算法 2 / 1 / 0（新算法的窗口比较 EndTime，旧算法匹配后改用 StartTime）。
- 13–16：间隔 1500 ms 的两个圆；滑条（15）结束后 600 ms 的圆（16）落在它的路径终点：超出阈值，都不堆叠。
- 17–18：圆（17）与同位置的单程滑条（18），间隔 200 ms：两条都得到 1 / 0。
- 19–20：同位置的两个单程滑条，起点相距 450 ms（前一个结束后 50 ms 才到后一个的起点）：旧算法 1 / 0，新算法 0 / 0。
- 21–23：2 px 与 4 px 间隔的圆：只有 2 px 那一对堆叠。
- 24–25：三次往返的滑条（24）之后，圆（25）落在路径终点：两条都得到 −1。

**判别力**（官方 oracle 实跑，`playable-osu.json`）：不带 mod 与 HR 时，v5 与 v6 的 `stackHeight` 在物件 7、8、9、10、19 上不同；EZ（阈值 882 ms）时在 7、8、9、19 上不同。
拔线（08d 段一，`stacking.ts` 的副本）：版本 < 6 也走新算法，v5 的 oracle 作业在 7–10、19 红；旧算法的滑条末端改看来回次数，在 7 红；旧算法内层改用 EndTime，在 10 红（只有 oracle 作业红，`stacking.test.mts` 的内联用例没有这个场景）。

### 自造夹具 `ow-catmull-bulb.osu`（12c）

不是 ppy 的夹具，也不是社区谱面，是本仓为 osu! 滑条的 OptimiseCatmull（`SliderPath.cs:371-420`）写的：官方在 Catmull 分段折线化之后再精简一遍，结点重合时曲线会鼓出一个「泡」（bulb）；精简掉的那段长度从 `optimisedLength` 扣掉，`ExpectedDistance` 因此不拉长路径。ppy 的夹具里没有 Catmull 滑条带重合结点的，所以自写。每根滑条单独放在自己的位置、彼此远离，堆叠不进入画面（`StackLeniency: 0.7`，AR 9）。5 根滑条，下标从 0 起算：

- 0：鼓泡，相邻两个重合结点（`C|150:60|150:60|200:100`），一段。
- 1：鼓泡，头部三个重合结点（`C|300:100|300:100|360:60`），一段。
- 2：鼓泡，两对重合结点（`C|460:60|460:60|520:100|520:100`），一段。
- 3：对照，无重合结点的 Catmull（`C|160:250|220:200`），一段。
- 4：对照，无重合结点的 Catmull（`C|160:300|220:260|280:300|340:260`），两段。

**判别力**（官方 oracle 实跑，`playable-osu.json`，mods 为空的作业，`endX/endY`，本仓 `computeSliderGeometry` 取路径末端）：不开 OptimiseCatmull 时，鼓泡 2 的终点最大分量偏差 8.9 px，对照 3 最大分量偏差 3.2e-3 px；开了之后 5 根的终点残差（最大分量）分别为 9.45e-5、1.3e-5、3.0e-6、1.0e-5、0 px，最大 9.45e-5 px（剩余差的逐步来源未追到底）。鼓泡 0、1 的终点在开与关时于 5 位小数内相同（精简只减少折线点数：0 从 300 点到 42 点，1 从 200 到 24），所以它们不区分精简的开与关，只作为一致性的检查。判别靠鼓泡 2 与对照 3。

**官方星级**：原生谱的星级与最大连击由 `playable-osu.json`（作业）与 `difficulty.json`（nomod 与各 mod 行）读出，本仓星级 golden 与之逐行对照（`src/difficulty/oracle.test.mts` 自动覆盖）。

**注释行**：本夹具的 `//` 注释放在 `osu file format v14` 之后，同 `ow-hidden-stack.osu`（官方 diagnose 与生成实跑通过）。

### 自造夹具 `ow-drumroll-raw-length.osu`（18i）

不是 ppy 的夹具，也不是社区谱面，是本仓为原生 taiko 的鼓棒（滑条）时长写的。`Mode: 1`，滑条就是鼓棒（原生谱恒走 DrumRoll 分支，`TaikoBeatmapConverter.cs:207-211` 早退）。官方取 `.osu` 里写的原始长度 `ExpectedDistance.Value ?? 0`（`TaikoBeatmapConverter.cs:186`），不取路径长度。`//` 注释放在 `osu file format v14` 之后，同 `ow-hidden-stack.osu`。AR 9、CS 4、`SliderMultiplier` 1.4、`SliderTickRate` 1，一个时间点（BPM 120）。5 根滑条，下标从 0 起算：

- 0：长度字段缺省（只有 5 段）。官方解析后 `ExpectedDistance = null`，鼓棒距离取 0，时长 0；路径长 100。
- 1：路径最后两点重合（`L|200:200|200:200`），长度字段 400 比路径长 100。官方 `SliderPath.cs:450-454` 不延长路径，但鼓棒距离取原始 400，时长 1428。
- 2：长度字段为 0。`ConvertHitObjectParser.cs:97-99` 把它变成 null，时长 0。
- 3：长度字段为负数。`ConvertHitObjectParser.cs:97` 的 `Math.Max(0, …)` 把它变成 0，再变成 null，时长 0。
- 4：普通滑条，长度字段与路径长一致（100），时长 357（对照）。

**官方接受**：`playable-taiko.json` 的 nomod 作业里 5 根都保留为 `DrumRoll`，时长 0 / 1428 / 0 / 0 / 357，没有解析报错或丢弃。

**判别力**（18i 拔线，副本）：转谱入口（`src/modes/taiko/convert.ts`）或难度入口（`src/difficulty/taiko/objectModel.ts`）的距离改回路径长度，0–3 四根的时长都变成 357；缺省分支改成取路径长度（`?? pathDistance`），缺省那根变成 357。`oraclePlayable.test.mts` 的新夹具四个 taiko 作业（nomod / HR / EZ / DT）变红，两个 18i 单测变红。

**星级**：这份夹具上，鼓棒时长对星级没有可观测影响。修前、修后与两处拔线下，它的 20 个星级作业都在 1e-5 内、最大连击精确。

### 自造夹具 `ow-parse-limits.osu`（08e）

不是 ppy 的夹具，也不是社区谱面，是本仓为 `.osu` 数值字段的上限与数字写法（照官方 `Parsing.cs` 与 .NET 的 `NumberStyles`）写的。`Mode: 0`，AR 9、CS 4、OD 7、HP 5。`[Difficulty]` 的 `SliderMultiplier:0,3`（千分位写法，官方得 3）与 `SliderTickRate:1e400`（官方丢弃，得默认 1）；`[TimingPoints]` 第二条的 `TimeSignature` 是 -3（官方整条丢弃）。`//` 注释放在 `osu file format v14` 之后，同 `ow-hidden-stack.osu`。

23 个物件行，官方保留 8 个（1000、2000、3000、4000、20000、21000、22000、23000 ms），其余 15 行每行测一条越界或非法写法：

- 5000、6000：x = ±131073（超上界、超下界）；7000、8000：y = ±131073；
- 9000：x = `256abc`（尾随字符）；10000：x = `0x10`；11000：x = `Infinity`；12000：y = `NaN`；13000：x 为空；14000：y = `1e400`（溢出）；
- 15000：时间 = 2147483648（超 int.MaxValue）；16000：采样组没有冒号；
- 17000：滑条长度 131073；18000、19000：滑条路径顶点 x = ±131073。
- 边界与保留：3000、4000 的 x = ±131072 官方保留（`2026.1117.0-lazer` 起再夹到 512 与 0，见下节 A10）；20000、21000、22000 的 `" 300 "`、`"+200"`、`"1.5E2"` 官方保留（x = 300、200、150）。

物件数与星级由 `src/difficulty/oracle.test.mts`（22 个难度作业）与 `src/modes/oraclePlayable.test.mts`（3 个可玩作业）对照官方覆盖；解析边界的单测在 `src/beatmap/parseNumericLimits.test.mts`。拔线（08e 段一，副本）：去掉 x、y 上限、去掉滑条长度上限、去掉顶点上限、x、y 改回 `Number.parseFloat`，各自都使对应单测与 oracle 作业变红。

### 自造夹具 `ow-coordinate-clamp.osu`（#10 A10）

不是 ppy 的夹具，也不是社区谱面。`2026.1117.0-lazer` 起官方解析物件时先把 x、y 夹到 [0, 512]，再按格式版本决定是否 `(int)` 截断（`ConvertHitObjectParser.cs:57-62`，PR 38844 / beee8eb）；滑条路径顶点不夹，按夹过的头部取相对坐标。两份同名夹具，`//` 注释放在 `osu file format v14` 之后，同 `ow-hidden-stack.osu`：

- `src/difficulty/osu/fixtures/ow-coordinate-clamp.osu`（`Mode: 0`，v14，`StackLeniency: 0.7`，AR 9）：21 个物件。x 为 -40、-120、600、900.6，y 为 -30、-200、700，x、y 同为 130000；y = 450 在 [0, 512] 内照常保留（场地只有 384 高，官方也不夹）；1188 与 1375 两个圆夹后同在 (0, 192)，相隔 187 ms，于是堆叠；滑条头 x = -60（顶点 200 不夹）、贝塞尔滑条头 x = 560（顶点 x = 600 不夹）；转盘在 (-5, -5)；最后 8 个圆在 x = -30 与 540 之间来回（夹后是 0 与 512 的满宽跳）。
- `src/difficulty/catch/fixtures/ow-coordinate-clamp.osu`（`Mode: 2`）：catch 的水果位置直接取物件 x。20 个物件：x = -50、600、-10、700 的水果；头部 x = -40（指向 200:100）与 560（指向 300:50）的果汁流，顶点相对夹过的头部取差，路径方向因此改变；香蕉雨；8 个在 x = -30 与 540 之间来回的水果；最后 4 个水果 x = -40、10、560、300，相隔 900 ms，开 HR 时偏移的状态按夹过的 0 与 512 走（同 `src/modes/catch/convert.test.mts` 的 A10 用例）。- mania 没有单独的夹具：官方 mania 转谱取列时自己就把 `floor(x / (512 / 列数))` 夹在 `[0, 列数 - 1]`，x 的夹取不改变列。

判别力（拔线：副本里去掉 `officialParseHitObjectCoordinate` 的夹取）：`parseNumericLimits.test.mts` 的 3 个 A10 单测红；`oracle.test.mts` 里 osu 夹具的全部 32 个星级行、catch 夹具的全部 27 个星级行红（另有 `ow-old-stack-v5/v6.osu`、`ow-parse-limits.osu` 的行，这三份 ppy 之外的夹具本来就有越界坐标）；`oraclePlayable.test.mts` 里两份夹具的 nomod / HR / EZ 作业与 ppy 的 `hardrock-offscreen-x.osu [HR]` 红。

## 产出字段

所有产出文件的头部一致：

- `schema`：`diffcalc-oracle/1`。
- `generator`：`tool`、`officialRepository`、`officialTag`、`officialCommit`（完整 SHA）、`osuFrameworkAssembly`（`ppy.osu.Framework` 程序集的信息版本，`2026.1117.0+<framework commit>`；`pinned-b11b274d` 时是 `2026.629.0+…`）、`dotnetSdk`、`dotnetRuntime`（实际运行时）、`targetFramework`、`numberEncoding`。
- `fixtures`：本文件用到的每个夹具的 `仓库相对路径 → SHA-256`（CRLF 归一化为 LF 后算，不受 `autocrlf` 影响）。
- `skipped`：因官方版本没有某个 mod 或设置而跳过的作业（`fixture`、`sourceRuleset`、`targetRuleset`、`mods`、`reason`），见「步骤」第 5 条；通常为空数组。`difficulty.json` 另有 `officialMods`（每个 ruleset 的官方 mod 缩写，按字母序）。
- **没有时间戳**：同一台机器同一输入两次运行逐字节相同。`dotnetSdk` / `dotnetRuntime` 随机器而异。

数值编码：`double` 写成能无损还原为 float64 的最短十进制；C# `float`（位置、CS/AR/OD/HP、X 等）写成能无损还原为 float32 的最短十进制——读入后**再套一次 `Math.fround`** 才是官方的值；非有限数写成字符串 `"NaN"` / `"Infinity"` / `"-Infinity"`。

mod 记录：`{"acronym": "DT", "settings": {…}}`，`settings` 是该 mod **全部**设置项（官方默认值，键为官方 `APIMod` 的 snake_case）。

### `difficulty.json`

`entries[]`，每个作业一条：`fixture`（仓库相对路径）、`sourceRuleset`、`targetRuleset`（相同即原生，不同即转谱）、`mods[]`、
`starRating`、`maxCombo`、`difficultyCalculatorVersion`（官方 `DifficultyCalculator.Version`）；作业失败时没有这三项而是 `error`。

### `playable-{taiko,catch,mania,osu}.json`

`jobs[]`，每个作业：`fixture`、`sourceRuleset`、`targetRuleset`、`mods[]`、`difficulty`（可玩谱面**应用 mods 之后**的
`circleSize/approachRate/overallDifficulty/drainRate/sliderMultiplier/sliderTickRate`）、`objectCount`、`objects[]`（一行一个物件）。

通用字段：`type`（官方类名）、`startTime`、`endTime`（无时长的物件等于 `startTime`）。

| 文件 | 额外字段 |
| --- | --- |
| taiko | `Hit`：`hitType`（`Centre`/`Rim`）、`strong`；`DrumRoll`：`strong`、`velocity`、`ticks`（嵌套的 `DrumRollTick` 个数）、`nested`（全部嵌套物件数）；`Swell`：`requiredHits`。 |
| catch | `x`（`EffectiveX`，已含偏移）、`originalX`、`xOffset`、`hyperDash`（可接住的物件才有）；`JuiceStream` / `BananaShower` 另有 `nested[]`（同样字段；水滴、小水滴、香蕉）。 |
| mania | 作业级 `columns`（`ManiaBeatmap.TotalColumns`）、`stages`；物件 `type`（`Note`/`HoldNote`）、`column`。 |
| osu | `x`、`y`（HR 翻转之后的 `Position`）、`stackHeight`、`radius`；`Slider` 另有 `endX`、`endY`（`EndPosition`）。 |

`--profile 22f` 的产出另有：头部多一个 `profile` 字符串，作业的 `mods[].settings` 是该 mod 的全部设置（`DA` 的数值项未设时为 `null`）；`playable-osu.json` 头部多 `constants`（`OsuModRandom.playfield_diagonal` 用反射读出的值，与 `BASE_SIZE.LengthFast`、`BASE_SIZE.Length` 并列）。物件字段：

| 文件 | 额外字段（只在 `--profile 22f`） |
| --- | --- |
| osu | `stackedX`、`stackedY`（`StackedPosition`，读的时候由 `Position` 与 `StackHeight` 算出）、`scale`、`timePreempt`、`newCombo`、`indexInCurrentCombo`；`Slider` 另有 `repeatCount`、`distance`（`Path.Distance`）、`expectedDistance`、`controlPoints[]`（`x`、`y`、`type`，`Linear`/`PerfectCurve`/`Catmull`/`BSpline`，`BSpline` 带 `degree` 时是 B 样条，不带是 Bézier；`null` 表示沿用上一段）、`nested[]`（头、尾、重复点、tick：`type`、`startTime`、`x`、`y`、`stackedX`、`stackedY`、`stackHeight`，重复点与 tick 有 `pathProgress`）。 |
| taiko | `Hit` 另有 `samples[]`（采样名，`hitnormal`/`hitclap`/`hitwhistle`/`hitfinish`）。 |
| catch | 可接住的物件另有 `hyperDashTarget`（`x`、`startTime`，没有则 `null`）。 |

### `calibration.json`

`vectors[]`：官方每条向量的 `expectedStarRating`、`oracleStarRating`、`absDiff`、`expectedMaxCombo`、`oracleMaxCombo`、`timedLastEqualsFinal`
（官方测试还断言 `CalculateTimed().Last()` 等于 `Calculate()`）、`pass`；`fixtureIdentity[]`；`allPass`。

## 许可证

- osu!（ppy/osu）与 osu-framework 是 **MIT**。本目录不含官方源码，运行时只读导出副本。
- 还原到的 NuGet 包**只用于开发机上的本工具**，在 `.tmp/diffcalc-oracle/nuget/`（gitignored）里；**不得进入 `vite build` 产物**
  （产品不引用 `tools/`、`.tmp/` 与 `src/difficulty/fixtures/oracle/*.json`：`src/` 里没有 `import.meta.glob`，也没有任何模块导入这些 JSON）。
- 依赖图（`2026.1117.0-lazer`，`net10.0`）共 136 个包（`project.assets.json`），按 `.nuspec` 声明的许可证：MIT 100、`file:` 形式 11（`FFmpeg.AutoGen`、`Fody`、`MongoDB.Bson`、ppy 的 `ManagedBass` 分支、`SharpFNT` 等）、`url:` 形式 7（ppy 的 `Veldrid`/`managed-midi` 分支、`ppy.osu.Game.Resources`、`Remotion.Linq`）、Apache-2.0 6（`DiffPlex`、`Realm`、`SQLitePCLRaw.*`）、没有声明 4（`HidSharpCore`、`ppy.osuTK.NS20`、`ppy.SDL2-CS`、`ppy.Vk`）、旧式 Microsoft .NET 库许可证链接（`go.microsoft.com/fwlink/?LinkId=329770`）2、BSD-2-Clause 1（`Markdig`）、LGPL 5（下一条）。`pinned-b11b274d`（`net8.0`）时是 228 个包，多出的主要是 4.3.0 年代的 `System.*`/`runtime.*` 包。
- **LGPL（本仓 `CLAUDE.md` 的 copyleft 禁令点名的类别）出现在依赖图里**：`OpenTabletDriver`、`OpenTabletDriver.Configurations`、`OpenTabletDriver.Native`、`OpenTabletDriver.Plugin`（0.6.7，LGPL-3.0-or-later，经 `ppy.osu.Framework` 传入）和 `TagLibSharp` 2.3.0（LGPL-2.1-only，`osu.Game` 直接依赖）。它们只链接进这个开发机工具，不是产品依赖；**永远不要把它们、或 `.tmp/diffcalc-oracle/` 下的任何文件复制进 `src/`、`public/` 或构建产物**。
- **`ppy.osu.Game.Resources`（`2026.1117.0-lazer` 时 2026.1112.1，`pinned-b11b274d` 时 2026.710.0）不是 MIT**（官方 osu-resources 的许可，见 `CLAUDE.md` 「素材版权边界」）：它只是 `osu.Game` 的依赖，被还原到缓存里，oracle 不读取其中任何资源；同样不得进入仓库或产物。
- 完整的逐包清单可在构建后用 `.tmp/diffcalc-oracle/build/obj/project.assets.json` 与各包的 `.nuspec`（`.tmp/diffcalc-oracle/nuget/<id>/<version>/`）生成。

## 文件

| 文件 | 作用 |
| --- | --- |
| `run.mjs` | 导出、构建、造作业、校准、生成、拷贝；唯一入口。 |
| `DiffcalcOracle.csproj` | 控制台程序；`ProjectReference` 指向导出树里的四个官方 ruleset 项目（路径由 `-p:OsuRoot` 传入）。 |
| `Directory.Build.props` | 把本工具自己的 `obj/`、`bin/` 放到 `.tmp/diffcalc-oracle/build/`，不污染仓库。 |
| `nuget.config` | 只用 nuget.org，不受用户级 NuGet.Config 影响。 |
| `Program.cs` | 命令行（`calibrate` / `generate` / `diagnose-osu`）与文件头。 |
| `Common.cs` | 夹具解码（官方测试同款设置）、mod 创建与序列化、确定性 JSON 输出。 |
| `Calibration.cs` | 官方向量与校准逻辑。 |
| `Generate.cs` | 星级作业与四个 ruleset 的可玩谱面摘要。 |
| `Diagnose.cs` | **只做诊断**的 `diagnose-osu` 子命令：给一份夹具与 mods，逐物件输出官方 osu! Flashlight 管线的输入、评估器中间量、评估器结果与 strain（另有一条 summary）。不写 `src/`，不参与 `generate` / `calibrate`，用法见文件头注释。 |
