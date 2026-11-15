# 收尾批次 c-mania2：77 → 47j → 79

分支 `impl/c-mania2`，基于集成分支 `ce605eb0`，最后并入集成分支 `f53afeee`（合并提交 `11a966e3`；之前几次：`aec4c564` → `9945aa0a`，`36429544` → `f75e649e`，`3fc89b98` → `82e714fe`）。证据在同名子目录 `c-mania2/`：`77/`、`47j/`、`79/`、`remote/`（合并后的远端各批）。
77 改 `src/modes/mania/**` 与 mania 单测；47j、79 只改测试与 `tests/helpers/input25e.ts`。没有改 `.svelte` / CSS，impeccable 不适用（见文末）。

| 票 | 处置 | 提交 | 先红 |
| --- | --- | --- | --- |
| 77 | 做了 | `03d58723` | 渲染器新单测 13 条（内置、旧版 × 6 个场景 + 内置高光）改前全红（pass 0 / fail 13）；规则层 `resultTimeMs` 7 条实现中途红 2 条；视觉三轮 |
| 47j | 做了 | `7df57d6e` | (b) 夹具去掉 HitPosition ×5 红、去掉 hint 图 ×5 红（像素断言）、产品变异 m1 / m2 各红（像素断言）；(a) 本机 ×8、远端 ×7 读数全部 ≤ 1，注释换成实测数 |
| 79 | 做了 | `bb64006e` | 旧夹具把 `down` 截图钉在小节线扫过键区的时刻：第 3 列差 20–42；新夹具同样钉住差 0；变异 m1 红（207）、m3 红，brief 的 m2 仍绿（已记） |

门禁：最后一次合并后（`11a966e3`）`npm run check` 退出 0，9398/9398（`check-tail20-306d6c98.txt`）；回归见文末「回归与受影响面」。

---

## 77：mania 判定之后照官方处理（命中当即消失，Miss 150 ms Easing.In；长条整条跟长条本身的结果走）

### 核对

brief 的说法与现行代码、官方逐条对得上，没有要跳过的：
- 官方 `DrawableManiaHitObject.cs:73-85`：`ArmedState.Miss` → `FadeOut(150, Easing.In)`，`ArmedState.Hit` → `FadeOut()`（时长 0）；变换起点 `DrawableHitObject.cs:688` 的 `HitStateUpdateTime = Result.TimeAbsolute`，`TimeAbsolute = min(RawTime, 物件结束 + MaximumJudgementOffset)`，`RawTime` 是判定那一帧的 `Time.Current`；
- `DrawableHoldNote.cs:278-293`：长条的结果跟尾走（`Tail.IsHit` 走 `ApplyMaxResult`，否则 `MissForcefully`）；`DrawableHoldNoteHead.cs:56-65` 压掉头自己的变换、随父；`DrawableHoldNote` 判定前没有 alpha 变化，0.85 在官方没有出处；
- 本仓旧行为：`FADE_OUT_MS = 200`，起点是物件时刻（单点取音符时刻、长条取尾时刻），未判未按住的长条 0.85。

### 改动

- `ManiaTapState` / `ManiaHoldState` 各加只读的 `resultTimeMs`（未判为 null）：单点 = `time + min(偏移, Miss 窗)`（命中取按下的时刻；被动 Miss 取判 Miss 那一帧；note lock 强制 Miss 取触发它的那次按键）；长条 = `tailTime + min(判定时刻 − tailTime, Miss 窗 × 1.5)`（官方 `TimeAbsolute` 的上限，`Miss 窗 × 1.5` 与 `RELEASE_WINDOW_LENIENCE` 一致）。判定撤销闭包里清回 null，所以往回 seek 就恢复。
- 新纯函数 `src/modes/mania/maniaHitState.ts`（`maniaHitAlpha`，参照 catch 的 `catchHitState.ts`）：判定前（含 null）为 1；命中从判定时刻起为 0；Miss 为 `1 − Easing.In(Δ/150)`，Δ ≥ 150 为 0。
- 渲染器：删 `FADE_OUT_MS`；单点、长条（内置、旧版两条路径）的不透明度都改走它；长条头、头帽、身、尾、按住高光（`updateHoldHighlight`）、尾灯一起乘；读数钩子 `__owManiaScroll()` 的 `taps[].alpha`、`holds[].headAlpha/bodyAlpha/tailAlpha`（以及帽的 `alpha`）是实际写进 Pixi 的值。

两处 brief 没点到、不改就会出错的细节：
1. **判定之后的底边剔除**：渲染器在物件滚出判定线下方一段后不再画（`belowRel`）。旧版路径下被动 Miss 的单点在淡出走完之前（约判定后 215 ms）就被这条剔除掉（读数里 alpha 还有 0.73），所以已判且仍在淡出的物件免于底边剔除（`ManiaPlayfieldRenderer.ts:1968-1969`、`:2023-2024`）。变异 m2（去掉这个豁免）红 3 条，证明它是必要的。
2. **旧版皮肤的长条光**：官方长条光放在列的顶层容器里，自己 120 ms 淡出（`LegacyBodyPiece.cs:132-137`），不随长条消失。长条尾命中当即不再画之后，光要继续淡完，所以渲染器把已经离开 `assignedHolds` 的长条的光态继续喂给旧版舞台（`ManiaLegacyStage.holdLightIndices()`、`ManiaPlayfieldRenderer.ts:1188-1192`）。变异 m1（不喂）让既有 `ManiaPlayfieldRenderer.legacyPieces.test.mts` 的「长条光：松开后 120 ms 线性淡出」红。

### 先红（`77/`）

- `red-01-renderer.txt`：渲染器新单测 13 条（内置、旧版 × 早按命中 / 被动 Miss / note lock / 往回 seek / 长条命中 / 长条整条 Miss，外加内置的高光）改前全红（pass 0 / fail 13）；
- `red-02-resultTime.txt`：规则层 7 条，实现中途跑到两条红（被动 Miss 一次跳很远没钳、撤销没清）；
- 纯函数 `maniaHitState.test.mts` 5 条随实现一次写好（`maniaHitAlpha` 先不存在，import 即红）。

### 改后与回归

- mania 单测全集 642/642（`after-01-mania-unit-642.txt`；改前 624/624，`mania-unit-base.txt`）；`npm run check` 退出 0，9271/9271（`check-tail20.txt`）。
- 既有 `ManiaPlayfieldRenderer.failDrop.test.mts` 三条的桩补了 `result` / `resultTimeMs`，期望从旧的 200 ms 线性改为 150 ms Easing.In（失败掉落期间已判 Miss 的单点，t=1500 + 150 起不再画，掉落动画本身不变，现有断言保持绿）；`tests/39d-mania-legacy-texture-sizes.spec.ts` 的两处注释里写着「0.85」，改成与行为一致（判据没变）。
- 远端 4090（`77/regression-remote-*.txt`，标签 `c-mania2-77-reg1`，提交 `03d58723`）：20 个 mania 相关 spec，122 条全过（NVIDIA WebGL）。

### 视觉三轮（`77/shots/`，28 张 × 3 轮，每张带渲染器读数 `r*-log.txt`）

夹具：4K OD5 120 BPM；列 0 单点不按（被动 Miss）、列 1 单点按中、列 2 长条整条不按（整条 Miss）、列 3 长条按住到尾（命中）。内置外观（Argon）与导入旧版皮肤各一组。
- 第 1 轮（下行，1280×720）：内置外观的命中、Miss（J 为 1，J+75 为 0.75，J+140 约 0.13，J+153 不再画）、长条整条 Miss（J / J+75 / J+140 / J+155）与读数一致；**旧版组暴露夹具问题**：我给的键图 200 高，盖住了判定线以下的整片，淡出看不见。产品行为没问题，改夹具（键图高 12）。
- 第 2 轮（下行，改夹具）：旧版组里 Miss 的单点 J 全白、J+75 灰（0.75）、J+140 近乎看不见、J+153 消失；列 3 长条尾命中后整条不见，判定线上的长条光还亮着（尾命中后约 60 ms，旧版长条光继续淡完，m1 变异就是挡这个）。
- 第 3 轮（上行，设置里切方向）：内置、旧版两组同样的行为（淡出方向朝上，位置照常随滚动走）。

### impeccable

没改 `.svelte`、CSS、版式文案，只改渲染器的不透明度与读数，不适用，不跑。

## 47j：39c 的 HitPosition 恢复像素级证据；20h 颜色容差依据换成实测数

只改测试，产品源码零改动（`7df57d6e`）。

### (b) 39c HitPosition 像素证据

核对：brief 与代码、官方一致。官方 `LegacyHitTarget.cs:27,45,53-55`（hint 图 `mania-stage-hint`，纵向缩放 `0.9 × 1.6025`、横向铺满舞台宽）；本仓 `ManiaLegacyStage.ts:727-765` 同样（皮肤里没有这张图就不画，已知偏离）；`legacyStageLayout.ts:50-55` 的 `judgementHintSpec` 让中心落在判定线上。

做法：夹具皮肤（`buildManiaSkinOsk()` 的副本，不动共享夹具，36c 也用它）加一张纯色品红、高 40 的 `mania-stage-hint.png`。用例暂停并定格在谱面时刻 1000 再读屏上像素（实时游玩里夹具的小节线与 4000 处的音符会扫过探针点），原有的渲染器读数断言保留。探针：
- 皮肤 HitPosition 算出的判定线 y（逻辑 480）上下 10 与 24（hint 半高 = 40 × 1.4422 / 2 = 28.84 之内）读到品红；
- 半高之外 34（上下各）读不到；缩放写成 1（半高 20）会让 ±24 落到外面，写成别的会让 ±34 落进来；
- 舞台左右边界内侧 8 读得到、外侧 8 读不到；
- 内置外观的判定线 y（628）同一列读不到。
列 0 与列 3 各一遍。key strip 的跨度探针用的是另一张实时截图与另一种颜色（绿），不受 hint 图影响。

先红后绿：
- 夹具 skin.ini 去掉 HitPosition：×5 全红（`red-fixture-no-hitposition-x5.txt`，判定线读到 603，这一条先在读数断言上红，像素断言没机会跑）；
- 夹具里去掉 hint 图：×5 全红，在像素断言上红（`red-fixture-no-hint-x5.txt`：「列 0 判定线之上 10 应是 hint 色，实际 0,0,0」），渲染器读数断言仍过，说明像素断言独立于读数；
- 产品变异 47j-m1（hint 图画到 628）：红在像素探针（`mutation-47jm1-…txt`），读数断言仍过；产品变异 47j-m2（hint 图不画）：同样红在像素探针（`mutation-47jm2-…txt`）；
- 没变异的构建 ×5 全过（`green-39c-x5.txt`）。

### (a) 20h 颜色容差依据

本机 `--gpu`（ANGLE D3D11，RTX 4060 Laptop）×8（两批各 4 次成功读数）：Good 与 Perfect 每次逐通道差都是 1；远端 ×7（gl-egl，RTX 4090 D；一次在 77 的回归里、六次在探针批里）：差 0 或 1。没有 ≥ 6 的读数，所以没有需要追查的偏差；旧注释的「差 1 与 3」和门禁修 20j 转述的「3–6」都没复现，也没留下当时的读数，注释里照实写「来由查不到」。`PIXEL_TOL = 8` 不动（白字 / 灰字缺陷实测差 34 / 53 的依据保留）。读数在 `colour-local-run-a/b.txt` 与 `remote/` 下各批的 results。

### 顺带修掉的用例问题

颜色用例本机 ×10 里 2 次红在「应当判出 Perfect」。两次的 annotation 一致：第一次派发 ok，第二次派发越界（> 5 ms）后 helper 退到选歌页整局重开（`tests/helpers/gameplayReady.ts:339-363`），第一次判出的 Perfect 随之丢掉。两次按键原来分两次调用 `playCirclesPreciselyUntilTimedIn`，改成一次调用派发两个目标（越界即整体重开，两条判定总是同一局的）。其它 spec 里同一个文件多次调用该 helper 的（22h4-silver-rank、22m）都是不同用例或不同分支，不是同一用例里连续调用，没有同类隐患。

## 79：20j 键区像素对照用例，小节线扫过键区时假红

只改测试，产品源码零改动（`bb64006e`）。

### 核对

brief 与代码、官方一致：夹具缺省拍长 500、4/4，一小节 2000 ms，小节线 0、2000、4000…（官方 `BarLineGenerator.cs:51`）；`DrawableBarLine.cs:54` 过判定线后 150 ms 淡出；Argon 小节线遮罩是整个舞台内容框（`Stage.cs:97-106`）；键区背景静止时透明（`ArgonKeyArea.cs:68`）。键区 [621.2, 738]、判定线 628，所以小节线约在谱面时刻 1983 进键区、2150 淡完。

### 先证原因（改测试之前，旧用例）

brief 说「在拍 down 截图之前插一句等谱面时刻 ≥ 2010，必红」。实测这个做法本身站不住：旧用例平时截图本来就落在谱面时刻约 2300–2800（`down` 之前的按键、读数、轮询已经把时间耗到 2050 之后，截图再花 100–500 ms），插「等 ≥ T」只会更晚、不会更早。远端 4090 扫 T = 1500 / 1700 / 1850 / 2010 各 ×6（`cause-wait-sweep-remote.txt`）：24 次里只有 T = 2010 的 3 次红（截图前读到 2048、2050、2239），差只有 15、3、4——截图落在小节线淡出的尾巴上。

所以改成把截图时刻钉死：按下 d 之后暂停、藏掉暂停菜单与 HUD、seek 到指定谱面时刻再拍 `down`（其余原样，两列的差、底噪与谱面时刻记进 annotation；`cause-pinned-shot-remote.txt`，远端 4090 ×6）：
- 旧夹具钉在 2060（线在键区里）：第 3 列差恒 ≥ 20：4 次差 20、噪声 0 → 红；另 2 次差 31 / 42，但噪声也是 31 / 42——基线截图 baseB 实时拍得太晚，本身已被同一条线污染，噪声把断言吞掉了（这是这条用例的第二个弱点：线在 baseB 里时断言不报红也不报对）；
- 旧夹具钉在 1500（线在键区之外 200 多像素）：6 次里 4 次差 0，1 次噪声 12 差 12，1 次差 32 噪声 0（baseB 又被线污染）；
- 新夹具（拍长 3000）同样钉在 2060：6 次第 3 列差都是 0、噪声 0。
钉死之后第 0 列的差没有意义（暂停会松开按键，键区的松开动画走墙钟），所以这组探针只看第 3 列。

### 改动与变异

- `tests/helpers/input25e.ts`：`mapOsz25e` 加可选 `beatLengthMs`（缺省 500）。缺省输出逐字节相同：把改前、改后的函数在 4 组参数下各出一份比较（`mapOsz25e-default-byte-identical.txt`，`byte-compare.mjs.txt`）。使用方：17c、17e、20j、22g、25e、47u、48l、48m。
- `tests/20j-mania-argon.spec.ts`：这条用例的夹具拍长 3000（小节线 0、12000，音符 9000）；取样从谱面时刻 800 起，在 9000 的音符与 12000 的小节线进入键区之前结束；最后一张截图之后读一次谱面时刻，早于「下一条小节线 / 音符进入键区的时刻」（到达判定线的时刻减去键区上沿高出判定线的那段 ≈ 16.7 ms）才往下断言，否则以「前提不成立：谱面时刻 X 已到小节线（12000 到达判定线）进入键区的时刻 Y」失败；头注释更正为同时算音符和小节线，写官方依据。断言（第 0 列差 > 12、第 3 列差 ≤ 底噪 + 2）与比较区域不变。
- 变异副本（`node tools/local/mut-copy.mjs`，`--from` 跑本机 `--gpu`）：
  - m1（按下第 0 列时所有列的键区都亮）：红在「第 3 列键区不应变化」，差 207；
  - m3（第 0 列键区所有随按下变化的部件都不画，读数照旧）：红在「按下时第 0 列键区的像素应变化」，差 0；
  - **brief 的 m2（只把第 0 列键区背景盒藏起来、读数照旧）仍绿**：键区矩形里叠层、灰线、上下图标也随按下变化，足以让差 > 12，所以这条断言盯的是整个键区而不是背景盒。m3 替它证明断言挡得住「键区整个没画出来」；m2 记在这里，没有收紧比较区域（brief 要求不缩小）。

### 回归

- 远端 `--repeat-each=10`（20j:178）：合并后的提交 `f75e649e` 10/10 全过（`remote/c-mania2-79-rep10-2-*`）；上一次合并 `82e714fe` 也是 10/10（`remote/c-mania2-79-rep10-*`）。
- 本机 `--gpu` 按复现条件（20j 接在 17c、20b、20c、20h 之后，批 F，见文末「回归与受影响面」）：20j 6 条全过，其中 :178 过。
- 25e 各份（`mapOsz25e` 的使用方）、20j 整份：本机与远端的结果见文末「回归与受影响面」。

## 回归与受影响面

### 最终门禁

最后一次并入集成分支（`f53afeee`，合并提交 `11a966e3`）后：`npm run check`（`set -o pipefail`，TEMP 指进 `.tmp/c-mania2-tmp`）退出 0，9398/9398（`check-tail20-306d6c98.txt`）。再往前：`9945aa0a` 上 9380/9380（`check-tail20-fd3a15a8.txt`），`f75e649e` 上 9350/9350（`check-tail20-998e2e97.txt`），`82e714fe` 上 9342/9342（`check-tail20-final.txt`）。
后两次并入（`aec4c564` 的 c-play3 / c-ss3，`f53afeee` 的 c-menu2 50h 视差）没有碰 mania 源码，也没有碰我的 spec 与 `tests/helpers/input25e.ts`，也没有碰下面「受影响的 spec」里的任何一份（合并后 `git diff --name-only HEAD~1 HEAD` 在这些路径上为空；只动了 `tests/helpers/firstRunStorage41.ts`，50h 的 `parallaxOffAtBoot`）。50h 新增的视差缺省开，作用在主菜单按钮与背景（游玩屏背景 0.1 系数，约 0.6 px，跟光标走）：我的三份像素用例读的是舞台里的键条 / 判定文字 / 键区，夹具没有背景图，光标不动，本机与远端在 `11a966e3` 上都全过（见本节末），没有加 `parallaxOffAtBoot`。
下面各批次是在更早的合并上跑的，最后一次合并后另跑了一批，见本节末「最后一次并入之后」。

### 受影响的 spec

产品源码只有 77 动了：`ManiaRuleset.ts`、`ManiaPlayfieldRenderer.ts`、`ManiaLegacyStage.ts`、新文件 `maniaHitState.ts`。改了行为的面是 mania 物件判定之后的不透明度与旧版长条光，所以回归挑的是读 mania 物件 / 键区 / 判定文字像素或读数的 spec，再加 `mapOsz25e`（79 改了它）的全部使用方：
20b-mania-pooling、20b-mania-scroll-settings、20c、20d、20f、20h、20i、20j、21e-fail-visuals、22d、22h4-mania-cover、22h4-mania-exclusion、22h4-flashlight、25e、39c、39d、39h、39k、48h、48i（mania）；17c、17e、22g、47u、48l、48m（`mapOsz25e` 使用方）。

### 本机 `--gpu`

`node tools/local/e2e.mjs c-mania2-chain 42818 --gpu --reporter=line,json <17 份，17e 除外>`（17e 有已知的本机 R1 红，只在远端跑），构建 `82e714fe`，104 条，32.2 分钟：**101 过 3 红**（`local/local-chain-F-03d46489*`）。这一批同时是 79 的复现条件（20j 接在 17c、20b、20c、20h 之后）：20j 6 条（含 :178）、20h 9 条（含颜色）、39c 2 条全过。

三条红都不在本段改动的路径上，重跑与对照如下（HEAD = `f75e649e`）：

| 红 | 现象 | 重跑 / 对照 | 结论 |
| --- | --- | --- | --- |
| `20b-mania-scroll-settings:373`（长条高光，染色开） | 「按下时刻应在长条头附近」：3297.9，期望 3250，容差 40 | 本机 HEAD ×8（16 条）1 红（3292.5，差 42.5，染色关）；**原提交 `36429544` 的 mania 源码（换掉 77 的三个文件）上同条件 ×8（16 条）3 红**（差 40.7、56.8、43.9）；远端 ×8（16 条）全过 | 本机偶发，原来就有，不是 77 引起。读的是渲染器第一帧看到「按住」的游玩时刻（`ManiaPlayfieldRenderer.ts:2133`），本机帧延迟抖 40 ms 以上就红，不经过 alpha |
| `25e-playback-input-feedback:204`（taiko T3） | 回放里 centreLeft 峰值 0.348，要求 ≥ 0.4 | 本机 HEAD ×8 全过；远端 ×8 全过 | taiko，不碰 mania；偶发 |
| `39h-mania-legacy-skin-columns:546`（现 :536） | 开局 `data-play-state` 一直 loading，60 s 超时 | 本机 HEAD ×8 全过；远端 ×8 全过 | 开局加载偶发，没读到像素 |

重跑本机：`c-mania2-g`，`--repeat-each 8`，三条各自的行，32 条 31 过 1 红（`local/rerun-F-reds-x8-HEAD-998e2e97*`）；对照：`local/20b-373-baseline-807ee815-mania-src-x8*`，做法见 `local/20b-373-compare-command.sh.txt`（对照的第二半——同一批在我的源码上再跑 16 条——因为本机浏览器锁排队太长，停掉没跑，HEAD 那一份用上面 G 批的 16 条）。
20h 颜色用例 HEAD 本机 ×6 全过、远端 ×6 全过，Good / Perfect 逐通道差全部 ≤ 1（`local/20h-colour-x6-HEAD-998e2e97.txt`、`remote/c-mania2-20h-colour-2-*`）。

### 远端 4090（`<remote-runner>`）

HEAD `f75e649e`，上面 26 份（`remote/c-mania2-final-2-*`）：**156 过 1 红**（49 + 73 + 34 过，第 3 块一红）。远端另有：79 的 20j:178 ×10 全过；红三条的 ×8 共 32 条全过；20h 颜色 ×6 全过。上一次合并 `82e714fe` 上的同样一批（`final-1`）也是 156 过 1 红，红的是同一条。

那一红是 `48m-results-retry-restart:88`「首次进场不放重开音效」（期望 0，实际 1）。**它在不含本段改动的原提交上同样会红**：第 3 块（17c、17e、22g、47u、48l、48m 共 35 条）按同样顺序单独跑：

| 提交 | 次数 | 红的次数 |
| --- | --- | --- |
| `36429544`（原提交，没有 77 / 47j / 79） | 6 | 2（d、e） |
| `f75e649e`（我的，只第 3 块） | 2 | 1（b） |
| `f75e649e` / `82e714fe`（整批里的第 3 块） | 2 | 2 |

各批在 `remote/c-mania2-ch3-*`。单独跑这一条（不接在链后面）原提交与我的各 ×6 全过（`remote/c-mania2-48m-*`）。红的那次这条用例只用了约 16 s，过的约 17.4 s。

原因（推断，没有逐条抓到是哪一条采样）：这条用例的探针 `installRestartProbe` 数的是「时长在 0.17 ~ 0.19 s 之间的缓冲起播」，把它当成重开音效；但 `src/audio/ui/uiSamples.ts:65、66、102、114、129` 里有五条 180 ms 的 UI 采样（对话框弹出 / 收起、logo 重拍、楔形收起、结算页顶部出现）也落在这个窗口里，结算页一出来其中一条恰好在读数之前起播，就多数出一次。这是用例本身的竞态，与 mania 无关；本段没有改它。

### 最后一次并入之后（`11a966e3`）

- `npm run check` 退出 0，9398/9398。
- 远端 4090，10 份（20h、20j、39c、20b-mania-scroll-settings、21e-fail-visuals、22h4-mania-cover、25e、39k、48h、48i）：**74 过 0 红**（`remote/c-mania2-fin4-*`）；前一次合并 `9945aa0a` 上同一批也是 74 过（`remote/c-mania2-fin3-*`）。
- 本机 `--gpu`（`node tools/local/e2e.mjs c-mania2 42812 --gpu tests/20h-mania-judgements.spec.ts tests/20j-mania-argon.spec.ts tests/39c-mania-skin.spec.ts`）：**17 过 0 红**（20h 9、20j 6、39c 2）；`11a966e3` 与 `9945aa0a` 各一次（`local/20h-20j-39c-HEAD-306d6c98*`、`local/20h-20j-39c-HEAD-fd3a15a8*`）。
- 其余的受影响 spec（上面 26 份里没列在这一批的）没有在最后几次合并之后重跑：后三次并入都没碰它们的路径与 mania 源码，它们在 `f75e649e` 上的读数是远端 156 过 1 红（红的是 48m:88，原提交同样会红）、本机批 F 101/104（三红都已对照）。

## 范围外发现（没开票，交 leader 定）

1. `tests/helpers/catch19f-page.ts:67-77` 的 `pauseOnce` 要等 `__owBackdropState().dim`，没有背景图的夹具读不到这个钩子，表现是等待超时、报「背景的 dim 应过渡到默认值」（47j 写 39c 的定格读像素时撞上，改用 Escape + `hidePauseMenuForPixels` + `hideHudForPixels` + `seekPaused` 绕开）。其它没有背景图又想定格读像素的用例会撞同一处。官方依据不适用（测试基建）。
2. 远端 GPU 队列（`<remote-runner-dir>/<remote-runner>` / `<remote-runner>`）：槽位 1 有一次 bundle 校验失败（「missing prerequisite」/ REV-MISMATCH，同一槽位的 refs 被另一批同时改写），整批重跑才成功。基建问题，没有改。
3. `tests/48m-results-retry-restart.spec.ts:88`「首次进场不放重开音效」（期望 0、实际 1）：接在 17c、17e、22g、47u、48l 之后的链里约三成会红，**原提交 `36429544` 上 6 次红 2 次**，不是本段改动引起。探针 `installRestartProbe`（`:44-53`）数的是时长 0.17–0.19 s 的缓冲起播，`src/audio/ui/uiSamples.ts:65、66、102、114、129` 的 180 ms UI 采样也落在这个窗口里，推断是结算页一出来其中一条先起播（没逐条抓到）。建议把探针按缓冲的具体来源数、或用例读数前先等结算页的 UI 音落定。详见「回归与受影响面」。
3b. `tests/20b-mania-scroll-settings.spec.ts:373`（长条高光）本机偶发红：「按下时刻应在长条头附近」容差 40 ms（`:40`），渲染器取的是第一帧看到按住的游玩时刻（`ManiaPlayfieldRenderer.ts:2133`），本机帧延迟抖过 40 ms 就红；原提交的 mania 源码上 16 条 3 红、我的 HEAD 16 条 1 红，远端 ×16 全过。建议放宽或改读按键事件的时刻。
4. 20j 键区用例的第二个弱点：基线截图 `baseB` 是实时拍的，若恰好落在小节线扫过键区的时刻，底噪被同一条线抬高，断言不报红也不报对（79 的旧夹具探针里有 2/6 次这样）。79 用拍长 3000 的夹具让整段取样里没有小节线进键区，并在用例里核实这个前提，没有改比较方法（brief 要求不缩小比较区域）。
5. 79 的 brief 变异 m2（只隐藏第 0 列键区背景盒、读数照旧）不会让 20j 变红：键区矩形里叠层、灰线、上下图标也随按下变化，差仍 > 12。这条断言盯的是整个键区，不是背景盒。用 m3（第 0 列键区所有随按下变化的部件都不画）证明断言挡得住「键区整个没画出来」。
6. 79 的 brief 里「截图前插等谱面时刻 ≥ 2010 必红」的复现配方不可靠：旧用例平时截图本来就落在谱面时刻 2300–2800，插「等 ≥ T」只会更晚；远端 ×24 里只有 T = 2010 的 3 次红，且差只有 3–15。改用暂停 + seek 钉住截图时刻取证。
7. 77 的三处设计说明（brief 没点到、不改就出错）：
   - 被动 `resultTimeMs` 在一次跳很远的 seek / 恢复时钳在 `min(偏移, Miss 窗)`（`src/modes/mania/ManiaRuleset.ts:902`、`:959`），避免淡出起点落到物件时刻之后很远；
   - 已判仍在淡出的物件免于底边剔除（`src/modes/mania/ManiaPlayfieldRenderer.ts:1968-1969`、`:2023-2024`）；
   - 旧版皮肤长条光不随长条消失，继续喂给旧版舞台（`ManiaPlayfieldRenderer.ts:1188-1192`、`ManiaLegacyStage.ts:281`）。官方依据 `LegacyBodyPiece.cs:132-137`。
   - 旧版长条判定后身体变暗的差异另有 81 号票，没有碰。
8. 47j 顺带修的 20h 颜色用例偶发：第二次派发越界后 helper 整局重开（`tests/helpers/gameplayReady.ts:339-363`），第一次判出的 Perfect 随之丢失；两次派发合成一次调用。别的 spec 里同一 helper 多次调用的（22h4-silver-rank、22m）是不同用例或不同分支，没有同样的隐患。

## impeccable

77、47j、79 都没有改 `.svelte`、CSS、版式或文案（77 只改渲染器的不透明度与读数），impeccable 不适用，不跑。
