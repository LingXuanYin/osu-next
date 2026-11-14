# c-osu2 收尾批次段报告

分支 `impl/c-osu2`（基于集成分支 `5880645f`；收尾时集成分支前进到 `<pruned>`（c-res 的 47a / 48m / 56 / 48o，只碰 `src/scores`、`src/audio/ui`、`src/screens/Results*`、`App.svelte`，与本段文件没有重叠），已并入，合并提交 `2a7e03b8`，无冲突）。两张票各一个产品提交，后面三个只改测试：

| 票 | 提交 | 内容 |
| --- | --- | --- |
| 48r | `09560248` | 皮肤 cursor-ripple 顶替内置涟漪；star2 驱动 break / kiai 两路光标粒子 |
| 48w | `ced11e4f` | osu! 判定光（皮肤 `lighting`） |
| 48w | `23aae4db` | 端到端 spec 修正（含 48r 粒子截图时机）：只改测试 |
| 48w | `214c0a24` | 端到端 spec 再修：暂停后拨到命中后 150 ms 重画一帧再读数、截图：只改测试 |
| 48w | `dd4e94fd` | 端到端 spec 多留一张命中后 900 ms 的淡出截图（不断言）：只改测试 |

证据目录：`c-osu2/<票号>/`（先红、后绿、端到端、截图 `shots/`），`c-osu2/regress/`（远端回归），`c-osu2/check-last20.txt`（`npm run check` 末 20 行）。
门禁：`npm run check` 在并入后的 `2a7e03b8` 工作树上退出 0（9185 / 9185，0 失败；并入前在 `dd4e94fd` 上也是 0，9157 / 9157）。`check-last20.txt` 是并入后那一次的末 20 行。

## 48r 旧版皮肤 cursor-ripple 与 star2 光标粒子

**核实**（逐条对官方 `pinned-b11b274d`）：brief 的说法都成立，没有跳过的条。
- 涟漪：`OsuLegacySkinTransformer.cs:221-241` 单张 `cursor-ripple`；`CursorRippleVisualiser.cs:72-90` 缩放 0.1 → 1（700 ms Out）、整体 1 → 0 线性。**一处要补的细节**：brief 说「缩放与透明曲线与内置相同」，内置环的峰值 alpha 0.1 属于 `RingPiece` 的外观，不在 visualiser 里，皮肤图的透明度是 1 → 0（不乘 0.1），所以皮肤涟漪用新函数 `legacyCursorRippleAt`，缩放曲线同内置，透明度不同。皮肤图按 `SkinnableDrawable` 默认的 NoScaling 居中在按下处、取自身显示尺寸（像素 / `@2x` 倍率）× 光标尺寸 × 曲线。
- 粒子：`LegacyCursorParticles.cs`、`ParticleSpewer.cs` 全部参数与 brief 一致；`BreakTracker.cs:54-68` 即 `isBreakTimeFor` 的三支。

**做法**
- `osuLegacyCursor.ts`：`LegacyCursorSkins` 加 `ripple`（皮肤链上第一个有 `cursor-ripple` 的层）与 `particles`（第一个有 `star2` 的层，颜色 = `StarBreakAdditive`，缺省 255,182,193）。
- `osuCursorParticles.ts`（新，纯逻辑）：两路喷口（break 20/s、kiai 60/s）、初速区间、光标速度项（×40，> 15 ms 窗口，激活状态一变重置）、寿命 / 重力 / 角度 / 缩放，未来的粒子不画、间隔 > 1000 ms 只出一颗；kiai 激活判据（`cursorParticleKiaiActive`：当前在 kiai、kiai 滑条在跟随或转盘在被转，物件的 `Kiai` 取 `startTime + 1`）。
- `osuCursorLayer.ts`：80 个粒子精灵构造时预建（20 + 60，稳态零分配），层在涟漪之上、光标之下；按键状态用动作队列维护，seek 之后用 `OsuRuleset.isCursorActionDownAt`（新增）重算。皮肤涟漪换纹理，设置关时两种都不出。
- `OsuPlayfieldRenderer.ts`：每帧把 break 状态（复用 `isBreakTimeFor` 与渲染器已有的 `visibility` 配置）与 kiai 跟随状态写给光标层。**没有碰 `Gameplay.svelte`**，不需要那边接线。
- `LegacySkinLayer.ts`（范围外一行）：`OSU_SKIN_COLOUR_KEYS` 加 `StarBreakAdditive`，否则 `[Colours]` 里这个键读不出来。
- 读数钩子 `__owOsuCursorLayer` 增加涟漪的 `source` / `heightPx` / `textureWidthPx` 与 `particles`。

**已知近似**：官方粒子在 `OnMouseMove` 里取光标速度，这里按帧轮询（位置比上一帧变了算一次移动、`Clock.ElapsedFrameTime` 取谱面时间差、速度用画布像素）。`cursor-smoke` 按 brief 不做。

**红**：`48r/red-unit.txt`——把 4 份新增 / 改动的单测放进集成分支基线（`5880645f`）的 `src/` 副本上跑：`OsuPlayfieldRenderer.cursorRipple.test.mts` 4 条里 3 条红（`source` 读不到），`OsuPlayfieldRenderer.cursorParticles.test.mts` 10 / 10 红，`osuCursorParticles.test.mts`、`cursorVisuals.test.mts` 因缺导出整份无法加载。
**后**：`48r/green-unit.txt`（4 个文件 73 / 73）。
**端到端**：`tests/48r-cursor-ripple-particles.spec.ts` 4 条，见下面「端到端」。

## 48w osu! 判定光（皮肤元素 lighting）

**核实**：brief 的说法成立，**一处与官方不符，没硬做**：brief 写「滑条取滑条尾的位置（`:48-57`）」。`DrawableOsuJudgement.cs:50-52` 的 `DrawableSlider` 分支只有滑条自己的判定走得到，而滑条自己的判定只在 Classic 下显示（`DrawableSlider.cs:58` `DisplayResult => HitObject.ClassicSliderBehaviour`，本仓不做 Classic，决策地图 Q6），`osuJudgementLayer.ts` 头注释早已记过。本仓滑条的头是普通命中圈（取头的位置出光），尾与 tick 是 tick 类（`IsTick` 含 `SliderTailHit`），光透明。所以「滑条尾位置的光」这一条够不着，单测断言的是「滑条只有头出光、尾位置没有光」。其余（`:29-35` 加色 / Depth、`:46` 强调色、`:59` 缩放、`:73-87` 曲线、`SkinnableLighting.cs:46` 颜色规则）逐条对过。

**做法**
- `osuLegacyFeedbackCurves.ts`：`writeJudgementLighting` / `judgementLightingAt`（缩放 0.8 → 1.2 用 600 ms Out；透明度 0 → 1 用 200 ms、保持 200 ms、再 1000 ms 到 0；设置关时为空）、`judgementLightingLit`（命中且非 tick 类）、`JUDGEMENT_LIGHTING_LIFETIME_MS = 1400`。
- `osuLegacySkin.ts`：`LegacyFeedbackSkin.lighting`（皮肤链上第一个有 `lighting` 图的层，单张、不裁尺寸）。
- `osuJudgementLightingView.ts`（新）：判定光的视图，节点池化、逐帧不分配；容器插在 `below` 的第 0 位（官方 `Depth = float.MaxValue`，在该判定的环爆、旧版主体与粒子后面；判定文字在物件层之上的 `above` 里）；强调色只在出生或结果变了时取一次。皮肤没有 `lighting`（或「命中光效」关）时不建视图，连容器都没有。
- `osuJudgementLayer.ts`：圆（含滑条头）与转盘命中且非 tick 类时摆光，与判定画的是 Argon 还是旧版贴图无关。
- `OsuRuleset.ts`：`OsuSpinnerState.accent`（SY 取转盘开始时刻的时值色，`OsuModSynesthesia.cs:41-44` 对所有物件一视同仁；此前转盘没有强调色）。`osuAccent.ts`（新）：`accentOf` 从渲染器抽出来，渲染器与判定光共用。
- 钩子：`__owOsuFeedback().lightings`、`__owOsuFeedbackStats().pools.judgementLighting`。
- 「命中光效」设置：本仓没有这个设置项（官方默认开，`OsuConfigManager.cs:146`），判定层选项 `hitLighting` 缺省 `true`、产品里不传，只给单测证「设置关时为空」。若要给玩家这个开关，是另一张票的事（设置页 + 把 `getSetting` 接进 `OsuJudgementLayer` 构造）。

**红**：`48w/red-curves.txt`（曲线单测，模块缺导出、整份无法加载）、`48w/red-renderer.txt`（渲染器单测 15 条在旧渲染器上全红：没有 `lightings` 读数与 `judgementLighting` 池）。
**后**：`48w/green-unit.txt`（23 / 23：曲线 8 + 渲染器 15）。

## 端到端

命令（本机，独显）：`node tools/local/e2e.mjs c-osu2 42650 --gpu tests/48r-cursor-ripple-particles.spec.ts tests/48w-judgement-lighting.spec.ts`（拿浏览器锁排队，退出码 75 时 45 秒后重跑）。

- **48r**：4 / 4 过（`48r/local-e2e-48r.txt`）。
- **并入集成分支最新提交之后**（合并提交 `2a7e03b8`）：本地 `--gpu` 把 48r + 48w 一起再跑，**7 / 7 过，无新红**（`local-e2e-merged-48r-48w.txt`）。这是交付前的最终本地读数。
- **48w**：最终 spec 本地 3 / 3 过（`48w/local-e2e-48w.txt`，并入前）。三条断言读两类东西：钩子 `__owOsuFeedback().lightings`（位置、尺寸、透明度、着色、加色、所在层，期望值是 spec 里手写的官方公式，不 import 产品曲线），以及真实画布截图里光斑那一帧减光过期之后的差值（差值 = 强调色 × 一个公共系数）。三条：连击色、开 SY（蓝 0x4d8cff）、皮肤没带 `lighting`（没有节点，池 live 0 / free 0）。
- 过程里 48w 红过两轮，**红因都在 spec 自己，不是产品**：Autoplay 局里 Esc 是退出游玩不是暂停（换成真实按键命中，页内到点按 Z）；暂停那一刻画布停在「最后一次渲染」的帧，可能是命中之前或命中后十几毫秒（光的透明度约 0.05），读数里没有光（改成暂停后用暂停态 seek 重画命中后 150 ms 的帧再读数、截图）。
- **远端**（4090 D，Linux + NVIDIA，4 槽）：提交 `214c0a24` 上 48r + 48w 7 / 7 过（`48w/remote-new-2-summary.txt`、`remote-new-2-detail.txt`），合并提交 `2a7e03b8` 上再 9 个 spec 文件 56 过（见「回归」）。**与本地读数没有分歧**；若以后分歧，以本地 `--gpu` 为准。

## 视觉验证（三轮，PNG 在 `48r/shots/`、`48w/shots/`，每轮都用读图模型看过）

- 第 1 轮：48w 光不可见（截图停在命中前一帧 / 光透明度约 0.05）。查出原因是上面说的取帧问题，没有去改产品。48r 第 1 轮：star2 粒子截图在粒子还没出来的帧，换成 700 ms 之后截。
- 第 2 轮（`combo-light.png`、`sy-light.png`、`none-light.png`、`combo-after.png`）：命中后 150 ms，圆心周围一团柔光，连击色局是绿、SY 局是蓝，不带 `lighting` 的皮肤没有光，光过期之后背景回到纯暗。48r：`ripple-skin.png` 青色圆环（皮肤 cursor-ripple），`particles-break.png` 橙色星形粒子（StarBreakAdditive）围着光标。
- 第 3 轮（`combo-fade.png`、`sy-fade.png`）：命中后 900 ms，光比 150 ms 时大（缩放近 1.2）也暗（透明度约 0.5），和官方曲线一致。

只有玩家的眼睛能定的一处：光的柔边与官方原图的像素观感（本仓的 `lighting` 图是自绘的 SVG 径向渐变，照结构不照像素）。

## 回归（受影响的 spec 面）

远端 `c-osu2-reg-1`（提交 `23aae4db`，8 个 spec 文件，`regress/remote-reg-1-*.txt`）：**51 过 / 0 红 / 7 跳过**（跳过的是 22l 的 V1–V7 视觉取证用例，该文件自己写的 `test.skip(!process.env.OW_22L_SHOTS)`，不是本段造成的）。覆盖：17b（判定层与池化）、17c（光标层、涟漪、拖尾，含 P1 池化）、22l（Synesthesia 取色）、24c-blocked、25d（回放分析）、39g（皮肤 ini：光标族与滑条）、39m（旧版判定 / 跟随圈 / 命中圈）、gameplay-osu-pooling。之后只改了测试文件，产品代码没有变。受影响的面还有 48r、48w 自己的两个 spec。

并入集成分支最新提交之后，在合并提交 `2a7e03b8` 上再跑一遍（远端 `c-osu2-merged-1`，9 个 spec 文件，`regress/remote-merged-1-*.txt`）：**56 过 / 0 红 / 7 跳过**（同上，22l 的 V1–V7）：48r、48w、17b、17c、22l、39g、39m、gameplay-osu-pooling、25d。这一轮没有再带 24c-blocked（远端清单一次最多 9 行；它只管按下被门拦下之后的按住状态，与 c-res 并进来的 `src/scores`、`src/audio/ui`、结算页无关，并入前一轮已 2 / 2 过）。

## 接线交代

不需要 `Gameplay.svelte` / `src/replay/**` 的任何接线：48r 的 break / kiai 状态由渲染器自己算；48w 的判定光由渲染器自己摆。**唯一和接线相关的**：「命中光效」设置本仓还没有（见 48w 做法末条），若要给玩家开关，另开票把 `getSetting` 接进 `OsuJudgementLayer` 构造。

## 范围外的发现

- `src/skin/import/LegacySkinLayer.ts`：`OSU_SKIN_COLOUR_KEYS` 加了 `StarBreakAdditive`（官方 `LegacyCursorParticles.cs` 取这个色键）。这是范围外的一行，48r 读 `[Colours]` 必须有它。
- 官方 `DrawableSlider.cs:58` `DisplayResult => ClassicSliderBehaviour`：滑条自己的判定只在 Classic 下显示，本仓不做 Classic，所以 48w brief 里「滑条取滑条尾位置出光」够不着（上面「核实」一节）。
- `.impeccable/config.json`（未跟踪的既有文件，不提交）：为两个新 Playwright spec 写进了 `broken-image` 的窄忽略（`impeccable hooks ignore-value broken-image "*" --file <spec>`，规则对这些 spec 里的 `data:` 图片误报）。没有改 `.svelte` / CSS，impeccable 对产品文件没有发现需要处理的条目。`.claude/settings.local.json` 也是既有未跟踪文件，没有动。
