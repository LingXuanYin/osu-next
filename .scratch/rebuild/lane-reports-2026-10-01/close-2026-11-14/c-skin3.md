# c-skin3：48u 报告

分支 `impl/c-skin3`，基于集成分支 `afd5bcd7`。逐票提交，提交信息以票号开头，没有署名行。证据在同名子目录 `c-skin3/`。

交付前并入集成分支三次，都自动合并、无冲突：
- `185bc6f2`，合并提交 `644b3ad8`。
- `1ffe1564`（含 49f），合并提交 `1727ae9a`。两边都改过的只有 `src/screens/Gameplay.svelte`：49f 改的是音轨解码与缓存释放，48u 改的是换层登记与放行前等待，区域不重叠。
- `18a7c172`（含 c-play4 的 48j、47x），合并提交 `f551515e`。两边都改过的仍只有 `Gameplay.svelte`：c-play4 改的是 HUD 显隐与按键动作，区域不重叠。

每次合并后都核过 48u 在 `Gameplay.svelte` 里的接线（换层登记、渲染器交接、放行前等待，共 11 处）都还在。

| 票 | 提交 | 结果 |
| --- | --- | --- |
| 48u | `637b77e9` | 做完（已知偏离与一处限制见下） |

## 核对

brief 与代码、官方相符（HEAD `afd5bcd7`）：
- `src/skin/currentSkin.ts:466-475`：`applyDeferred` 时 `setSkinSwitches` 只写 `pendingSwitches`、持久化、通知开关订阅者，不调 `currentSkin.setSwitches`。
- `src/App.svelte:881` 进游玩屏前 `setSkinApplyDeferred(true)`，离开时 `:1117`、`:1359`、`:1395` 置回。brief 写的 `:874` 等行号因集成分支前移了几行，事实不变。
- 挂起的原因属实：四个模式的纹理桥同步取纹理必须先预载，例如 `src/modes/osu/skinTextureBridge.ts:106` 抛 `not preloaded`。
- 官方 `BeatmapSkinProvidingContainer.cs:44-46`：三个开关一变就 `TriggerSourceChanged`。官方的 HUD 也在这个皮肤源之下：`Player.cs:366` 把 `createOverlayComponents()`（含 `HUDOverlay`，`:484`）加进 `rulesetSkinProvider` 之下的 `failAnimationContainer`。本票范围之外，见「范围外发现」。

## 做法

**两段式换层**（`currentSkin.ts` 的 `SkinSwapParticipant`）。游玩屏挂着时改「谱面皮肤」或「谱面颜色」，流程如下：
1. 按目标开关取一份合成皮肤快照（`ComposedSkin.snapshot`），所有登记的参与方按这份快照预载。
2. 预载期间 `currentSkin` 继续答旧开关，画面也是旧的。
3. 全部预载完后，在同一个同步段里依次做三件事：换开关、`onSkinChanged` 通知一次、按登记顺序调各参与方的 `commit`（纹理桥 order 0 在前，游玩屏 order 1 在后）。

这个同步段中间没有渲染帧，所以贴图与颜色在同一帧整体换上，这就是票面写的已知偏离。

几种中途变化的处理：
- 预载期间又改了一次：作废前一轮（参与方收到 `abort`），按最后一次的开关重来；改回画面上正在用的开关，就直接作废，不换。
- 离开游玩屏：作废进行中的那一轮，目标开关当场套用。
- 皮肤层变了（`setBeatmapSkinLayer`、套用玩家皮肤）：按同一个目标重开一轮。
- 「谱面打击音」：不开换层，照旧在放行时读（范围外）。

**参与方**：

| 部件 | 预载 | 提交 |
| --- | --- | --- |
| 四个模式的纹理桥 | 纹理按合成皮肤分套（`skinTexturesFor(skin)`），把在用那一套用过的名字为快照那一套全部预载 | 整套换成 live |
| osu 渲染器（`prepareSkinSwap`） | 必需贴图、可选贴图、命中圈数字字体、旧版转盘、旧版判定、旧版光标，都按快照装好 | 放掉在场物件的可视对象，下一帧按新贴图与新连击色重取；判定层重建；光标层新建后接上旧光标的状态（`continueFrom`：按键、扩缩相位、拖尾淡出、边框），放在原层序位置 |
| catch 渲染器 | 果实贴图、接盘帧组、连击数字体 | 两张贴图表整表替换（果实、盘上、掉落、残影、接盘本来每帧按表与当前连击色重画）；连击数按新字体重建场景图，计数与动画状态接着用（官方 `CatchComboDisplay.SkinChanged` 换掉计数器后 `UpdateCombo(currentCombo)`，`CatchComboDisplay.cs:46-50`） |
| taiko 渲染器 | 可选贴图、分数字体、旧版爆炸 | 放掉在场物件的可视对象；旧版条、kiai 光、滚动背景、鼓、判定圈按新皮肤重建；内置部件的显隐先复位再按新皮肤重判；层序重排 |
| mania | 渲染器每帧按纹理代数（`skinTextureGeneration`）重算贴图计划，不用接 | 同上 |
| 故事板 `UseSkinSprites` | 按目标开关另建一份帧计划，皮肤帧的缓存键带代数（`skin:<代>:名`，冒号不会出现在归档路径里），只预取键变了的精灵 | 换上新计划 |
| kiai 喷泉 | 粒子贴图按快照重解（官方 `StarFountain` 是 `SkinReloadableDrawable`，`StarFountain.cs:31-35`） | 换上；解码失败保留旧贴图 |
| 游玩屏（`Gameplay.svelte`） | 等渲染器装好，汇总上面三方的提交函数 | 在纹理桥之后提交，再按新皮肤重读 ruleset 的皮肤开关（39f 转盘音变调） |

另外两处时序：
- 过渡屏阶段改：放行前 `await whenSkinSwapSettled()`，放行后第一帧起就是新开关。没有换层在途时，这只让出一个微任务。
- 装配失败或退出时，等渲染器的预载就此放手，换层不会一直挂着。

连击色：提交后重取，取色规则仍是 48g 的（`ComposedSkin.getComboColour` 两种序号）。

**已知限制**（不影响验收，记在这里）：mania 的部分贴图名是渲染中途才第一次请求的，换层时如果还没请求过就不在预载清单里。提交后这些名字的头一两帧会先画内置图，解码完再换上。在用的名字都已预载，所以实际只出现在「这一局还没出现过的元素恰好在换层后第一次出现」的时刻。

## 先红后绿

**单测**（接缝按 brief 验收 1、2）：
- `src/skin/currentSkin.liveSwitch.test.mts`（新，5 条）：
  - 预载完成之前仍是旧开关，也不通知；完成后切到新开关，贴图与颜色在同一次通知里生效。
  - 预载期间又改一次：前一轮收到 `abort`，只按最后一次提交、只通知一次。
  - 预载期间离开游玩屏：当场套用、只通知一次，之后预载完成也不再通知。
  - 预载期间才登记的参与方：拿到同一份快照，提交等它。
  - 只改「谱面打击音」：不开换层、不通知纹理。

  改前 5/5 红（`registerSkinSwapParticipant` 不存在），证据 `c-skin3/unit-red-currentSkin-liveSwitch.txt`。
- `src/skin/currentSkin.test.mts` 里 16e 那条按新语义改写：画面开关经换层落定才生效、只通知一次。
- 四个模式的纹理桥各一条，`src/modes/{osu,catch,taiko,mania}/skinTextureBridge.liveSwap.test.mts`，共用 `src/modes/shared/skinSwapTestKit.mts`：游玩中关掉「谱面皮肤」，落定之后同步取纹理不抛错、取到玩家层的图。osu 还验落定之前仍是谱面层、再打开换回谱面层；catch 还验接盘；mania 还验判定帧组。
  - 改前 4/4 红：osu 取到的仍是谱面层；catch、taiko、mania 抛 `not preloaded`。证据 `unit-red-osu-bridge.txt`、`unit-red-catch-taiko-mania-bridges.txt`。
- 改后这 8 个单测文件 61/61 绿（`unit-green-skin-seams.txt`）。

**端到端** `tests/48u-skin-switch-during-play.spec.ts`（新，3 条）：

夹具：
- 合成谱面，`[Colours]` 全红；内置色板里没有纯红。
- osu 带纯白不透明的 `hitcircle.png`；catch 带四种果实的纯白图。
- 设置预置「连击色归一化」0，颜色原样读出。
- 每 4 个物件开一个新连击，内置色板下画面上同时有几种颜色，「混帧」才可能被看到。

读法：页内 rAF 循环每帧读一次渲染器钩子（osu `__owOsuFeedback().circles[]` 的 `kind`、`accentTint`；catch `__owCatchObjects()` 的 `look`、`skinSprite.tint`，含盘上物件），整段序列在 Node 侧判。

1. 过渡屏右栏关「谱面皮肤」后立刻放行（换层的预载此刻多半还没完）。断言：开局后每一帧，含第一帧的命中圈都是内置外观（`argon`），颜色仍是谱面的红；pageerror 为空。
2. osu 回放中，在回放设置面板关「谱面颜色」。断言：
   - 逐帧没有混帧，即同一帧里不同时有红和内置色、也没有别的颜色；
   - 关之前全红，换色之后再没有红；
   - 每帧的命中圈都是谱面的图（`legacy`）；
   - 换色在 2 s 内；
   - 谱面时刻逐帧不倒退；
   - 换层后判定照常，连击 = 已判数，换层后又判了至少 4 个；
   - pageerror 为空。
3. catch 回放，同 2，外观是 `skin`。

先红：src 停在 `afd5bcd7`、只带这份 spec 的提交 `5eaf2530`（不挂在任何分支上），远端 3/3 红（`c-skin3/e2e-red-remote.txt`）：
- 用例 1：开局第一帧起是 `legacy:#ff0000`（谱面的图）。
- 用例 2、3：关开关之后 10 s 颜色都没换（「关掉「谱面颜色」之后颜色换掉了」超时）。

改后：
- 远端，提交 `a8dc0b47`（与 `637b77e9` 树相同）：3/3 绿（`e2e-green-remote.txt`）。
- 并入集成分支之后的 `644b3ad8`，远端 `--repeat-each=3`：48u 9/9 绿（`e2e-merged-100c849f-x3-remote.txt`）。
- 关开关到整帧换色的延迟：osu 3–4 帧（65–77 ms），catch 3 帧（52–54 ms）。
- 本机 `--gpu`：见「本机与终态」一节。

第一次远端跑（`a8dc0b47` 之前的版本），catch 那条红在「换层之后仍在判定 > 10」。原因是用例的量法：用的是整局累计的已判数，catch 夹具的物件从 1000 ms 起，读数时才判了 6 个。改成「换层前后的已判数之差 ≥ 4」，并且连击 = 已判数。产品代码没改。

## 回归（远端）

在 `a8dc0b47` 上跑了 43 个相关 spec，分三组：
- A 组：osu、过渡屏、喷泉。
- B 组：taiko、catch、故事板、回放控制。
- C 组：mania、皮肤库、旧版 HUD、排行榜。

证据 `regression-{a,b,c}-remote.txt`。

| 组 | 通过 | 跳过 | 失败 |
| --- | --- | --- | --- |
| A | 124 | 11 | 3 |
| B | 93 | 0 | 4 |
| C | 79 | 0 | 0 |

7 条失败都与本票无关：
- `39e-skin-number-fonts.spec.ts:513`：已知红，82 号票，原因见 c-skin2 报告。
- `19f-hit-state.spec.ts:213`、`:359`：已知红，101 号票。
- `39j-taiko-legacy-playfield.spec.ts:214`、`:474`：在 `afd5bcd7` 上远端同样红。`:474` 的读数逐位相同（偏差 103.65）；`:214` 的「不同像素数」两次不同（改前 9991、改后 2778），像是随机的喷泉粒子落进了比较带。证据 `regression-39j-baseline-44d8acbd-remote.txt`。
- `39d-default-skin-unaffected.spec.ts:250`：在 `afd5bcd7` 上远端同样红，t=1500 哈希改前 `a58098ff`、改后 `2e5f3d84`，期望 `48ab1b3f`。t=1500 是 kiai 空场，两次哈希都不等于期望，也互不相等。证据 `regression-39d-05c-baseline-44d8acbd-remote.txt`。
- `05c-gameplay-kiai-fountains.spec.ts:287`（主菜单喷泉，不经游玩屏）：A 组里红了一次，读到粒子的 `background-image` 为空。在 `afd5bcd7` 上远端绿，在 `644b3ad8` 上远端 ×3 全绿。判为偶发。

`npm run check`：
- `637b77e9`（提交前）退出 0，单测 9417/9417。
- 第一次并入后的 `644b3ad8` 退出 0，单测 9424/9424（`check-tail20-100c849f.txt`）。
- 第二次并入后的 `1727ae9a` 退出 0，单测 9442/9442（`check-tail20-8019f8d3.txt`）。
- 第三次并入后的 `f551515e`（终态）退出 0，单测 9455/9455（`check-tail20-350889b2.txt`）。

## 视觉三轮

在本机用 `--gpu` 跑（RTX 4060，1280 × 720）。截图脚本是 `c-skin3/shot-48u.mjs.txt`，夹具与 e2e 相同，每张图旁边记一份同一时刻的钩子读数（`readings.json`）。每轮的 PNG 都看过，留存的样张在 `c-skin3/shots-r1/`、`shots-r2/`、`shots-r3/`。

**第一轮**（`20261115-220657`）跑了五个场景：
- A：osu 回放关谱面颜色。
- B：catch 回放关谱面颜色。
- C：过渡屏关谱面皮肤后放行。
- D：osu 回放关谱面皮肤，谱面带 `UseSkinSprites` 故事板精灵。
- E：taiko 回放关谱面皮肤。

看到的情况：
- A：关之前，白方块命中圈与渐近圈都是谱面的红；点下后的下一张（`burst-1`）整屏换成内置色：同屏五个圈分属三种颜色，渐近圈同色，没有残留的红圈。
- B：下落的果实从全红整列换成内置色板的七种颜色。接盘处还有一道红色的竖光，是换层之前接到的那个果实的打击光效，颜色在接到的那一刻定下。这与官方一致：官方 `Catcher.cs:402-403` 的 `addLighting` 把颜色存进 `HitExplosionEntry`，之后不随皮肤变。
- E：taiko 的音符从谱面的方块贴图（白底叠深灰 overlay）整体换成内置的红色咚；飞出的小音符同样换掉了。
- C 的截图不对：开局几张拍到的都是过渡屏本身。原因是脚本用手动钟面，放行后钟面停住，过渡屏的退场动画也就停住了，这是脚本的问题。
- D 的故事板精灵（白图）被 70 % 压暗后与背景同灰，看不出来。

**第二轮**（`20261115-223532`）。脚本改了三处：
- 放行后把钟面推到 9000 ms；
- 故事板精灵加颜色指令染成青色；
- 加场景 F 作对照：开局前就关着谱面皮肤。

看到的情况：
- C：开局第一张（谱面时刻 328 ms）就是内置外观的红色命中圈（`loader-2-first-circles-0.png`），之后各张同样。
- D：关之前，左侧有青色的故事板方块，中间是谱面的白方块命中圈。点下后的下一张，命中圈换成内置外观，青色方块与命中圈在同一张图里消失。
- F：开局就关着谱面皮肤时，故事板方块同样不在。说明精灵消失是这种开关状态本来就有的行为，不是换层引起的，见「范围外发现」第 2 条。

**第三轮**（`20261115-225415`），补看前两轮没覆盖的两条渲染器路径：
- G：osu 回放关谱面皮肤，谱面另带纯绿方块 `cursor.png`。关之前，光标是绿方块；点下后的下一张，光标换成内置光标，位置不变；命中圈同一张换成内置外观，颜色仍是谱面的红。
- H：catch 回放关谱面皮肤。下落的果实与盘上的果实从谱面的白图（染红）整体换成内置的果实，颜色仍是谱面的红。

三轮里与本票有关的画面都是整帧切换，没有发现半新半旧的帧。

impeccable：本票改过的 `.svelte` 只有 `src/screens/Gameplay.svelte`，且只改了 `<script>`。`detect --json` 输出 `[]`（`c-skin3/impeccable-detect.txt`）。静态模式不覆盖渲染态规则。

## 本机与终态

终态是 `f551515e`（第三次并入后）：
- 本机：`node tools/local/e2e.mjs c-skin3 42950 --gpu tests/48u-skin-switch-during-play.spec.ts`，构建取自 `f551515e`，3/3 绿，换色延迟 osu 2 帧（55 ms）、catch 2 帧（52 ms）（`e2e-local-gpu-350889b2.txt`）。
- 远端：48u 3/3、16e 17/17，共 20 条全绿（`e2e-final-350889b2-remote.txt`）。
- `npm run check` 退出 0，单测 9455/9455。

更早的两次：
- `644b3ad8`：本机 3/3（`e2e-local-gpu-100c849f.txt`）。
- `1727ae9a`：远端 20/20（`e2e-final-8019f8d3-remote.txt`）。当时浏览器锁被别的槽位占着，本机没跑。

## 范围外发现

1. **HUD 不跟着换层**。
   - 官方 HUD 在 `rulesetSkinProvider` 之下（`Player.cs:363-366` 的注释与 `failAnimationContainer.Add(createOverlayComponents())`，`HUDOverlay` 在 `:484`），所以三个开关一变，HUD 的皮肤化部件（分数、连击、血条、按键计数）也重取。
   - 本仓 `src/screens/hud/ArgonHud.svelte:87-88` 在挂载时按 `currentSkin` 定一次计划（`planHudSkin`），并按计划装旧版 HUD 字体（`:99` 的 `loadLegacyHudKit`）。行号按 `f551515e`。注释写的前提是「游玩中套用被挂起」，48u 之后对这两个开关已不成立。
   - 后果：谱面自带 HUD 元素（如 `score-0.png`）时，游玩中关「谱面皮肤」，物件换了，HUD 仍是谱面的图，直到下一局。
   - HUD 是 c-play4 的区域，本段没动。建议开票：HUD 计划与旧版字体登记为换层参与方（`registerSkinSwapParticipant`，order 1），预载新计划所需字体、提交时换上。

2. **故事板 `UseSkinSprites` 精灵的名字撞上内置素材名时，精灵不画**（37c 起就有，不是 48u 引入的，48u 只是让它在游玩中也能触发）。现象是截图实测的，机理是读代码推断的。
   - 本仓的做法：
     - 内置层答所有内置目录里的逻辑名（`hitcircle`、`cursor`、`approachcircle`、`followpoint` 等，`src/skin/svg/catalogue.ts:74` 起），所以 `createSkinSpriteSource().has(name)` 为真（`src/storyboard/skinSpriteSource.ts:24`），帧键走皮肤。
     - 内置图是 SVG data URI。纹理缓存按缓存键猜 MIME（`src/engine/storyboardStage/textureCache.ts:168` → `src/engine/backdrop/imageTexture.ts:19-26`），键没有扩展名就猜成 `image/png`，Blob 带着这个类型去解码。
     - 浏览器只对位图做内容嗅探，SVG 必须带 `image/svg+xml` 才能解，于是解码失败，条目记为 missing，精灵不画。
   - 现象（视觉第二轮场景 D / F，读数在 `c-skin3/shots-r2/readings.json`）：谱面带 `UseSkinSprites: 1`、精灵路径 `hitcircle.png`、谱面目录里也有 `hitcircle.png`，玩家没导入皮肤。「谱面皮肤」开着时精灵画的是谱面层的图；关掉（开局前关、或游玩中关）后故事板里没有这个精灵。
   - 官方：`DrawableStoryboardSprite.cs:108-131` 是 `skin.GetTexture(path) ?? textureStore.Get(path)`，皮肤链给出图就画那张，给不出就用故事板自己的文件。精灵不会因为取不到图而不画。
   - 建议：解码 data URI 时取 data URI 自己的 MIME，不按缓存键猜。另一种是让内置层不答故事板问询，直接回落故事板自己的文件。前一种改动小。
