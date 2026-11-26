# 39d 修复轮 3（实现）—— 工作文件

背景：核实方 opus 独立对抗核实（`.tmp/39d-verify-r1.md`）判定 canClose=false。默认皮肤三模式无影响
（已证实），但导入皮肤路径有 39d 自己引入的回归（裁切上限一刀切 256/160，裁坏了跟随圈/转盘/taiko
swell/drum-roll）、3 处票面范围内 parity 未完成、3 处守护缺口、证据纪律不达标（predictions 没独立
落盘、round-B 默认命中圈被裁成方块「看了没看出来」、16/16×3 轮的日志本机只找到 1 份）。裁定原文见
`lane-39d.md` 「修复轮 3」1-13 条。

## 待做清单（对应 lane 文件 1-13 条）

一、回归修复
1. 裁切上限按元素名逐个对齐官方（不是一律 256/160）：
   - osu：命中圈/overlay/滑条头尾=256，sliderball=384，sliderfollowcircle=384（新增，
     `OsuLegacySkinTransformer.cs:167`），反向箭头=256，转盘贴图不裁（`LegacyNewStyleSpinner.cs:50-89`）。
   - taiko：只有 LegacyCirclePiece 系（don/kat/overlay/big/big-overlay）=160；swell、drum-roll
     不裁（`LegacySwell.cs:101`、`LegacyDrumRoll.cs:54,60`）。
   端到端：带边框夹具的跟随圈与转盘贴图，overlay 边框必须可见（与纯 HEAD 一致）；拔线（恢复「一律
   256/160」）整份精确红。

二、票面范围内没做完的 parity
2. taiko 鼓点各层按各自显示宽高画（不强制 width=height）。
3. taiko overlay 查帧序列（`taikohitcircleoverlay-0` 优先，`LegacySkinExtensions.cs:67-81`），
   big overlay 同样。
4. mania 导入皮肤时 key 宽、hold body 宽 = 整列宽（不再 ×0.9/×0.8）；`tests/39c-mania-skin.spec.ts`
   靠列间隙分列的断言要跟着改，列 changedExistingAssertions。
5. 滑条尾 sliderendcircle（缺失回落 hitcircle）、滑条头 sliderstartcircle（缺失回落 hitcircle）。
6. 滑条球/反向箭头颜色对齐官方：滑条球只在 `AllowSliderBallTint` 为真时吃连击色，否则用 SliderBall
   颜色或白；反向箭头只在白/黑之间切，不吃连击色。**round 2 把错误行为锁进了 spec**（期望色还
   import 了产品代码 normaliseComboColour）——本轮改正实现+spec，期望色手算不 import。
7. 贴图名回落链：sliderb 先找 sliderb0 再 sliderb；mania hold 头尾回落 note1H/note1。

三、守护缺口（每条变异必须整份精确红）
8. N1：默认皮肤"圆被裁成方块"——量角落/非中心行，不是中心行（中心行宽不变量不出裁切）。
9. N2：hold 头/尾高度端到端用真实 hold note，恒回落 TAP_HEIGHT 的变异必须红。
10. N3：tap 宽度判别力加强（容差 2 倍以上差距）。
11. 滑条球裁切测试换带框夹具（不是纯色）。

四、证据纪律
12. 视觉 ≥1 轮（`round-E/`）：predictions.txt 独立落盘、写像素数、时间早于 PNG。
13. ≥4 道×≥3 轮零红（每批≤3槽，留日志）；回归面含 osu pooling/tracer；npm run check 0 红。

## 进度

（每完成一项追加一行）

- **预检三项完成**（advisor 建议）：(1) `OsuCircleState.sliderRef` 已存在，可判定滑条头，不需要碰
  `OsuRuleset.ts`（24c 地盘）。(2) `AllowSliderBallTint` 已有完整解析链（`config.ts`/
  `legacySkinDecoder.ts`/`LegacySkinLayer.ts`），只需在渲染器里 `currentSkin.getConfig<boolean>
  ('AllowSliderBallTint')` 读。(3) `tests/39c-mania-skin.spec.ts` 靠 key strip 间 0.1 倍列宽间隙
  分列，改整列宽后间隙消失、4 列会拼成一条同色带，逐列宽度断言必须重新设计（见下）。
- **源码逐行核对完成**（$OW_REF_ROOT/osu @ pinned-b11b274d）：`OsuLegacySkinTransformer.cs`
  （滑条头/尾/跟随圈/球的 case 分支）、`LegacyMainCirclePiece.cs`（`priorityLookupPrefix` 耦合回落，
  body 用了 priority 名时 overlay 也必须用 `{priorityName}overlay`，不能独立回落）、
  `LegacySliderHeadHitCircle.cs`（`base("sliderstartcircle")`）、`LegacyReverseArrow.cs`（颜色公式
  `textureIsDefaultSkin && 亮度>阈值 ? Black : White`——导入皮肤时 `textureIsDefaultSkin` 恒假，
  颜色恒为 White，不吃连击色）、`LegacySliderBall.cs`（`AllowSliderBallTint` 门控，默认颜色是皮肤
  `SliderBall:` 配置或白，不是连击色）、`LegacyCirclePiece.cs`（taiko `c.Scale=DrawHeight/128`
  统一乘到每层，但缩放前基准是各层自己贴图的宽/高，不强制方形；overlay `animatable:true` 查
  `-0` 帧序列，底色 `animatable:false` 不查）、`LegacySkinExtensions.cs`（`GetTextures`/
  `WithMaximumSize` 逐像素确认按轴独立裁切、帧命名 `{name}{sep}{i}`）、`LegacyNewStyleSpinner.cs`
  （全部裸 `GetTexture`，转盘贴图不裁）、`LegacySwell.cs`/`LegacyDrumRoll.cs`（同样裸
  `GetTexture`，taiko-swell/taiko-rollbody 不裁）、`LegacyKeyArea.cs`/`LegacyBodyPiece.cs`（key/
  hold body 都是 `RelativeSizeAxes` 相对列宽 100%，无 0.9/0.8 折扣）。
- **三份子 agent brief 并行派发并落地**（osu/taiko/mania，`.tmp/39d-shots/agent-{osu,taiko,mania}-r3.log`）：
  - osu：crop 上限按元素名（sliderfollowcircle=384、spinner*=Infinity）；滑条球/箭头 tint 改成
    `AllowSliderBallTint` 门控+恒白（箭头）；`sliderb0` 优先于 `sliderb`；滑条头
    （`c.sliderRef!==null`）换 sliderstartcircle+耦合 overlay 回落；**新增滑条尾渲染**
    （`tail`/`tailOverlay` 精灵，静态显示/隐藏，sliderendcircle+耦合回落，尺寸公式复用
    `legacyCircleElementSize`）。
  - taiko：crop 上限（taiko-rollbody/taiko-swell=Infinity）；overlay 帧序列候选加 `-0` 优先；
    鼓点各层按自己的宽高分别缩放（`drumBaseWidth`/`drumBaseHeight`/`overlayWidth`/
    `overlayHeight`，不再强制方形）。
  - mania：hold 头/尾贴图回落链（`mania-note1H`→`mania-note1`、`mania-note1T`→`mania-note1H`→
    `mania-note1`）；key/hold body 导入皮肤时整列宽（无 0.9/0.8）。
  - **风险记录（结果正确但过程有隐患）**：三份 brief 并行跑，其中 osu/taiko/mania 三份 brief的
    第一步都改了同一个共享文件 `src/skin/import/legacyNames.ts`——事后 `grep` 核对，三处改动全部
    正确落地、无互相覆盖，但这是运气，不是设计——以后同一文件被多份并行 brief 触碰要避免，本票
    以后的子 agent 派发会检查文件交集。
  - `npx tsc --noEmit -p tsconfig.app.json` EXIT=0（干净编译）。`git diff` 逐行核对：全部六个源文件
    改动与 brief 规格逐字一致，无偏离、无越界改动（未碰 `OsuRuleset.ts`/`cursorTrack.ts`）。
  - 一处规格内部小矛盾（osu brief 第六步散文说"最后一个 tail 事件"，给的代码是 `.find()` 取第一个）：
    子 agent 如实按代码执行、未擅自改。核实：`generateSliderEvents` 里 tail 事件只在函数末尾 push 一次，
    每条滑条永远只有一个 tail 事件，"第一个"与"最后一个"是同一个元素，规格措辞不精确但代码正确，
    不需要改。
- **`tests/39c-mania-skin.spec.ts` 重新设计完成**（changedExistingAssertions，advisor 提前预警的
  连锁项）：导入皮肤时 key 变整列宽后 4 条 key strip 无缝拼接、零间隙、全部同色——原来靠 0.1 倍
  列宽间隙切 4 段游程逐列比宽度的手法失效（这是"颜色统一+零间隙"的代数必然，不是实现疏漏：任何
  两种内部分配不同但总和相同的假设，渲染出的像素完全无法区分）。改成量"4 条 key strip 拼起来的
  总跨度"左右边界，探针点卡在"本用例版式跨度内、其余候选版式跨度外"：
  - 用例 1（皮肤 [32,32,32,192]，跨度 [368,656)）：6 个探针分辨"皮肤版式" vs "本仓无皮肤默认
    360 宽" vs "官方旧版默认 192 宽"三种假设。
  - 用例 2（官方旧版默认全等宽 48，跨度 [416,608)）：4 列本来就等宽，"逐列顺序读没读对"这里从
    一开始就无意义；4 个探针只分辨"旧版默认" vs "本仓无皮肤默认"。
  - 逐列内部数值（不等列宽场景下具体谁是谁）交给 `tests/39d-mania-legacy-texture-sizes.spec.ts`
    的 note 宽度用例覆盖（那边测的是"某个已知列自己的渲染宽度"，不依赖相邻列颜色区分，不受这次
    改动影响）——两份文件合起来仍然覆盖"总跨度对不对"+"单列数值对不对"两条线，没有净损失覆盖面，
    只是覆盖点从"同一份 key strip 断言"拆到了两份文件。
  - 原来的两处单点采样（`skinPixel`/`defaultPixel`/`legacyPixel`）不依赖游程切分，未受影响，原样保留。

## 2026-09-30 本机续作

- 读完 ENV-ADDENDUM / RESTART-RULES / SHARED-RULES / lane-39d.md「修复轮 3」/ 本文件既有进度 / `git diff --stat`。
  确认 leader триage：round 3 的 7 项产品代码改动确已在树上（`git status --porcelain` 核对：
  `OsuPlayfieldRenderer.ts`/`skinTextureBridge.ts`×3/`TaikoPlayfieldRenderer.ts`/`ManiaPlayfieldRenderer.ts`/
  `legacyNames.ts` 均为 M，`src/skin/legacyTextureSize.ts` 为 ??）。读码逐行核对 osu/taiko/mania 三个渲染器与
  三份桥接层，确认：裁切上限已按元素名对齐（osu 256/384/Infinity，taiko 160/Infinity）、taiko 鼓点各层已按
  自身宽高分别缩放（`drumBaseWidth`/`drumBaseHeight`/`overlayWidth`/`overlayHeight`）、taiko overlay 帧序列
  候选已加 `-0`（`legacyNames.ts` `taiko-hit-overlay`/`taiko-big-overlay`）、mania key/hold body 已按整列宽
  （`bodyScale===undefined?...*0.8:...*1`）、滑条头/尾已新增专属渲染（`sliderstartcircle`/`sliderendcircle`
  耦合回落，`OsuPlayfieldRenderer.ts:439-465,266-297`）、滑条球/箭头颜色已改为 `AllowSliderBallTint` 门控+
  恒白（`:211-219`）、`sliderb0`/`sliderb` 与 mania hold 回落链已在 `legacyNames.ts` 里按官方顺序登记
  （`sliderball:['sliderb0','sliderb']`、`mania-note-head:['mania-note1H','mania-note1']`、
  `mania-note-tail:['mania-note1T','mania-note1H','mania-note1']`）。**这 7 项本身的产品代码判定为已完成，
  本轮未发现需要改动产品代码的新缺陷**（除下面「补充发现」一条待核实项）。
- 补充 `tests/helpers/skin39d.ts`：新增 `buildOsuSpinnerFixtureOsz`/`OSU_SPINNER`/
  `OSU_SPINNER_SAFE_SCREENSHOT_TARGET_MS`（转盘夹具）、`buildOsuSliderHeadTailFixtureOsz`/
  `OSU_SLIDER_HEADTAIL`（`slides:1` 单程滑条，头尾落在不同坐标，供滑条头/尾耦合回落用例用，
  不能复用 `OSU_SLIDER` 的 `slides:2`——那个尾端折回起点会与头重叠）、`buildManiaHoldFixtureOsz`/
  `MANIA_HOLD_HEAD_TIME_MS`/`MANIA_HOLD_TAIL_TIME_MS`（mania hold note 夹具，`type=128`）。
  未改动任何既有导出的签名/行为。
- `tests/39d-osu-legacy-texture-sizes.spec.ts` 追加 6 条新用例（item 1 跟随圈/转盘裁切上限对齐、
  item 5 滑条头/尾专属贴图+耦合回落、item 7 osu 一半 sliderb0/sliderb 候选顺序），逐条见下方
  「新增用例清单」。
- `tests/39d-taiko-legacy-texture-sizes.spec.ts` 追加 1 条用例（item 3 大鼓 overlay 帧序列一半，
  镜像既有普通 overlay-0 用例，改用 taikobigcircle+taikobigcircleoverlay-0、strong note）。
- `tests/39d-mania-legacy-texture-sizes.spec.ts` 追加 2 条用例（item 9 N2 真实 hold 头/尾高度
  端到端 + body 整列宽、item 7 mania 一半 note1H/note1T 回落链），并在 `tests/helpers/skin39d.ts`
  新增 `buildManiaHoldFixtureOsz` 供其使用。**本节写时共 9 条新用例**；其后 advisor 复核一轮又补了
  osu `AllowSliderBallTint:1` 正路径 + taiko 鼓连打/大音符不裁共 3 条（见文末一节）——
  **最终计数**：osu spec 11 条、taiko spec 10 条、mania spec 6 条。

### 尺寸规则表增补（本轮新查/新增的行，出处 = `$OW_REF_ROOT/osu` @ `pinned-b11b274d`；旧表见 `.tmp/39d-fix-r1.md`「尺寸规则表」）

| 模式 | 元素 | 官方规则 | 出处 | 本仓当前（round 3 后） |
| --- | --- | --- | --- | --- |
| osu | 跟随圈 sliderfollowcircle 裁切上限 | `MAX_FOLLOW_CIRCLE_AREA_SIZE = OBJECT_DIMENSIONS*3 = 384` | `OsuLegacySkinTransformer.cs:38,167` | `src/modes/osu/skinTextureBridge.ts:34-36` `maxDisplaySizeFor` 已按元素名返回 384（此前误用一律 256，见 `.tmp/39d-verify-r1.md` 第二节） |
| osu | 跟随圈显示尺寸 | 容器相对尺寸+官方动画曲线（1x/2x/2.2x/1.6x/4x），不读贴图尺寸 | `LegacyFollowCircle.cs` 全文 | `OsuPlayfieldRenderer.ts:313-314` 纯几何 `2*(tracking?radius*1.1:followRadius)*transform.scale`，**裁不裁切不改变这个数值**，只改变贴图内容——本轮新用例断言的是"边框图案是否残留"，不是尺寸数值 |
| osu | 转盘 spinnerdisc/ring/glow 裁切上限 | 无裁切（`GetTexture` 全部裸调用，从未 `WithMaximumSize`） | `LegacyNewStyleSpinner.cs:50-89` | `skinTextureBridge.ts:37-40` 已返回 `Infinity`（此前误用一律 256） |
| osu | 转盘显示尺寸 | 完全不同的容器化动画架构（`scaleContainer.Scale=SPRITE_SCALE`+进度缩放），不读贴图尺寸 | `LegacyNewStyleSpinner.cs` 全文 | `OsuPlayfieldRenderer.ts:402,405` 纯几何 `300*transform.scale*ratio`（ratio: disc 0.85/glow 0.7/ring 1，字面常量未导出）；**转盘完整 legacy 架构移植不在本票范围，交 39f**（`.scratch/rebuild/issues/39f-legacy-spinner.md`，D24） |
| osu | sliderstartcircle / sliderstartcircleoverlay | 皮肤有 hitcircle 时画 `LegacyMainCirclePiece("sliderstartcircle")`（内部即 `LegacySliderHeadHitCircle`），找不到回落 hitcircle；body 用了回落名时 overlay 也必须用回落名的 overlay（耦合，不独立回落）；上限同命中圈 256 | `OsuLegacySkinTransformer.cs:185-187`；`LegacySliderHeadHitCircle.cs`（`base("sliderstartcircle")`） | `OsuPlayfieldRenderer.ts:439-456`（本轮新增渲染分支）+ `skinTextureBridge.ts:23-24`（256 上限）——本轮新增 6 条 e2e 覆盖正常/耦合缺失/整体回落三种组合 |
| osu | sliderendcircle / sliderendcircleoverlay | 同上，滑条尾专属；找不到回落 hitcircle | 同上 | `OsuPlayfieldRenderer.ts:266-297`（本轮新增渲染分支，静态显示/隐藏，见文件内头注释「不做预判淡入/pop 缩放动画，本轮范围收窄」） |
| osu | sliderball 候选顺序 | `GetTextures("sliderb",...)` 优先帧序列第 0 帧 `sliderb0`，找不到才退裸名 `sliderb` | `LegacySliderBall.cs:38` | `src/skin/import/legacyNames.ts:36` `sliderball:['sliderb0','sliderb']`——本轮新增 2 条 e2e（同时提供两者验证优先级 + 只提供 sliderb 验证回落） |
| osu | 滑条球颜色（AllowSliderBallTint） | 只在 skin.ini `AllowSliderBallTint` 为真时绑连击色，否则用皮肤 `SliderBall:` 颜色或默认白 | `LegacySliderBall.cs:47,91-95` | `OsuPlayfieldRenderer.ts:217-218` `currentSkin.getConfig<boolean>('AllowSliderBallTint') ?? false` 门控——本仓未解析 `SliderBall:` 颜色键，缺省按白处理（**已知偏离，登记见下方「本轮未做」**） |
| osu | 反向箭头颜色 | 只在白/黑之间切（导入皮肤路径下 `textureIsDefaultSkin` 恒假 ⇒ 恒白），从不吃连击色 | `LegacyReverseArrow.cs:71` | `OsuPlayfieldRenderer.ts:219` `visual.arrow.tint = 0xffffff`（恒白）——修复轮 2 曾把"吃连击色"锁进 spec，本轮已改正实现与 spec（见 `.tmp/39d-fix-r2.md`/`.tmp/39d-verify-r1.md` 第五节） |
| taiko | taiko-swell（→spinner-osu）裁切上限 | 无裁切（裸 `GetTexture`） | `LegacySwell.cs:101` | `src/modes/taiko/skinTextureBridge.ts:17-19` 已返回 `Infinity`（此前误用一律 160） |
| taiko | taiko-rollbody（→taiko-roll-middle）裁切上限 | 无裁切（裸 `GetTexture`） | `LegacyDrumRoll.cs:54,60` | 同上，`skinTextureBridge.ts:17-19` |
| taiko | 鼓点各层显示尺寸 | 各层按自己贴图的宽/高独立缩放（不强制方形），统一乘 `c.Scale=DrawHeight/128` | `LegacyCirclePiece.cs:104-109` | `TaikoPlayfieldRenderer.ts:545-553` `drumBaseWidth`/`drumBaseHeight`/`overlayWidth`/`overlayHeight` 各自独立（此前 `drumBaseSize` 只取 `texture.width` 强制方形，round 3 已修，`.tmp/39d-verify-r1.md` 第四节第 1 条） |
| taiko | taiko-hit-overlay 帧序列候选 | `getDrawableFor("circleoverlay", animatable:true)` 优先 `taikohitcircleoverlay-0` | `LegacySkinExtensions.cs:67-81` | `legacyNames.ts:65` `['taikohitcircleoverlay-0','taikohitcircleoverlay']`——既有用例已覆盖 |
| taiko | taiko-big-overlay 帧序列候选 | 同上，大鼓 overlay 同一套规则 | `LegacySkinExtensions.cs:67-81`、`LegacyCirclePiece.cs:53-64` | `legacyNames.ts:71` `['taikobigcircleoverlay-0','taikobigcircleoverlay']`——**本轮新增 e2e 补上**（此前只有普通 overlay 的帧序列用例，大鼓那一半没有独立守护） |
| mania | mania-note-head 回落链 | `GetAnimation` 用 `??` 串联：头找不到专属图退到普通 note 贴图 | `LegacyHoldNoteHeadPiece.cs`（覆写 `GetAnimation`，回落基类 `LegacyNotePiece`） | `legacyNames.ts:98` `['mania-note1H','mania-note1']`——本轮新增 e2e 补上（正常命中 + 回落两条） |
| mania | mania-note-tail 回落链 | 尾找不到专属图先退头的图，再退普通 note 贴图 | `LegacyHoldNoteTailPiece.cs` | `legacyNames.ts:100` `['mania-note1T','mania-note1H','mania-note1']`——同上 |
| mania | hold 头/尾/note 高度 | `DisplayHeight × (WidthForNoteHeightScale ?? DrawWidth) / DisplayWidth`，无裁切上限 | `LegacyNotePiece.cs:57-64` | `ManiaPlayfieldRenderer.ts:373-393`——tap 已有既有 e2e，**hold 头/尾本轮首次用真实 hold note 覆盖**（此前 4 份 spec 零 hold，核实方 N2 指出的空洞） |
| mania | key 宽 / hold body 宽（导入皮肤） | 均为整列宽（`RelativeSizeAxes=X,Width=1`），不打 0.9/0.8 折扣 | `LegacyKeyArea.cs:55-56`；`LegacyBodyPiece.cs:90-92`+`DrawableHoldNote.cs:106-112` | `ManiaPlayfieldRenderer.ts:339,375,386,399` 四处 `Scale===undefined?...*0.9/0.8:...*1`（key 高度既有 e2e 已覆盖；body 宽度本轮随 hold 用例首次覆盖；`tests/39c-mania-skin.spec.ts` 已按 key 整列宽重新设计，见本文件上一节「进度」） |

### 覆盖审计（对照 lane-39d.md「修复轮 3」逐条，标注本次续作前/后的 spec 覆盖状态）

| 编号 | 内容 | 续作前 | 续作后 |
| --- | --- | --- | --- |
| 1 | 裁切上限按元素名对齐（sliderfollowcircle=384/spinner=∞/taiko-swell/rollbody=∞） | 产品代码已改，**零 e2e**（跟随圈/转盘此前只有命中圈/滑条球/taiko 鼓点三类裁切用例，没有跟随圈/转盘/taiko-swell/rollbody 各自的） | 新增 4 条：osu 2 条（「跟随圈 sliderfollowcircle」「转盘 spinnerring」）+ taiko 2 条（「鼓连打 rollbody 不裁」「大音符 swell 不裁」）。**全部子项均有 e2e**（taiko 两条为 advisor 复核后本轮内补，见文末一节） |
| 2 | taiko 鼓点各层按自身宽高（不强制方形） | 已覆盖（`tests/39d-taiko-legacy-texture-sizes.spec.ts`「非正方形贴图按自己的宽/高各自缩放」） | 不变，沿用既有用例 |
| 3 | taiko overlay 查帧序列 -0（含大鼓 overlay） | 只覆盖普通 overlay（「只提供带帧号的 taikohitcircleoverlay-0」），大鼓 overlay 一半零覆盖 | 新增 1 条（「taiko 大鼓 overlay：只提供带帧号的 taikobigcircleoverlay-0」），两半都覆盖 |
| 4 | mania key/hold body 整列宽（导入皮肤） | key 宽度既有 tap/`WidthForNoteHeightScale` 用例间接覆盖；`tests/39c-mania-skin.spec.ts` 已重新设计（changedExistingAssertions，见上节「进度」）；hold body 零覆盖 | body 宽度本轮随新 hold 用例（「mania hold 头/尾：真实 hold note...body 按整列宽画」）首次直接覆盖 |
| 5 | sliderstartcircle/sliderendcircle 命中 + 回落 | 零覆盖（产品代码已实现，`.tmp/39d-verify-r1.md` 第四节指出这是阻塞项之一） | 新增 2 条（「存在但 overlay 缺失…耦合」「都缺失时整体回落」），覆盖正常命中、耦合缺失、整体回落三种组合 |
| 6 | 滑条球/反向箭头颜色对齐官方（AllowSliderBallTint 门控 + 恒白） | 产品代码 round 3 已改；既有 3 条滑条球/箭头用例的期望色已在 round 3 改正为"不吃连击色"（不再 import `normaliseComboColour`），但**没有专门验证 `AllowSliderBallTint:1` 时确实会吃连击色**这条正向路径 | **已新增 1 条**（「皮肤声明 AllowSliderBallTint:1 时球吃连击色」），正向路径补齐（本轮内，见文末一节） |
| 7 | 贴图名回落链（sliderb0/sliderb；mania note1H/note1T） | `legacyNames.ts` 候选表本身已按官方顺序登记（osu 首轮/round 2 就写对了），**零 e2e 验证候选顺序本身**（此前用例全部只用 sliderb0/note1H 这些"首选"名字，从没测过"两个候选都在时选哪个"或"只给次选/末位候选时能不能回落") | 新增 4 条：osu 2 条（sliderb0 优先 / 只给 sliderb 回落）、mania 2 条（真实 hold 用 note1H/note1T + 只给 note1 的回落链） |
| 8 | N1：默认皮肤"圆被裁成方块"守护（量角落） | 已覆盖（`tests/39d-default-skin-unaffected.spec.ts` 两条用例都有「圆心 45° 方向偏移 0.48*直径」角点检查） | 不变 |
| 9 | N2：hold 头/尾高度端到端（真实 hold note，防回落 TAP_HEIGHT） | **零覆盖**（4 份既有 spec 全部只用 tap，`.tmp/39d-verify-r1.md` 第六节明确指出这是"4/4 全绿"的空洞——不是变异跑不红，是从来没跑过 hold 这条路径） | 新增 1 条（「mania hold 头/尾：真实 hold note 端到端…不回落写死的 TAP_HEIGHT」），头/尾各自独立断言，容差内旧写死值 22\*gameScale 与新期望值相差 3-4 倍，判别力充足 |
| 10 | N3：tap 宽度判别力（列宽 160，容差 2 倍以上差距） | 已覆盖（`tests/39d-mania-legacy-texture-sizes.spec.ts`「导入皮肤声明 WidthForNoteHeightScale…」用例注释里写明「列宽改大到 160 后同样的 0.9 折扣差出 15px，是容差 4px 的 2 倍以上」） | 不变 |
| 11 | 滑条球裁切用带框夹具（不是纯色） | 已覆盖（「osu 滑条球：超过 384 上限…改用带框夹具」，头注释明确写了这是本轮补的守护缺口） | 不变 |

### 本轮未做（登记，不在本轮范围内继续深挖，交后续判断）

> ⚠️ **本节写于本机续作的早期，其中两项后来已在本轮内补做**（见文末「2026-09-30 后续：advisor 复核后」
> 一节与覆盖审计表行 1/6 的修订）。保留原文以便追溯当时的判断，但**结论以文末一节为准**：
> taiko-swell/rollbody 不裁 e2e、`AllowSliderBallTint:1` 正向路径 e2e **都已在同一轮内补齐**。

- ~~**item 1 taiko-swell/taiko-rollbody 的裁切-不裁 e2e 仍是零覆盖**~~ → **已补**（本轮内）：
  `tests/39d-taiko-legacy-texture-sizes.spec.ts` 新增「鼓连打 rollbody 不裁」「大音符 swell 不裁」两条。
  更正当时的一处错判：**本渲染器并非"grep 未见可视化实现"**——`TaikoPlayfieldRenderer.ts:678`
  确有 `taiko-rollbody` 的 sprite（`body.tint = 0xffb84d` 在 `:680`）、`:700/:702` 确有 swell 的
  `icon`（`icon.tint = 0xffe066`），
  正是这两条新用例采样的两个可视层。此前"怀疑缺失特性"的判断是错的，已撤销。
- ~~**item 6 的正向路径（AllowSliderBallTint:1）没有新增 e2e**~~ → **已补**（本轮内）：
  `tests/39d-osu-legacy-texture-sizes.spec.ts` 新增「皮肤声明 AllowSliderBallTint:1 时球吃连击色」。
- 两项均已在本轮内补齐，不再写 `.scratch/DEBTS.md`（该文件归 leader，本道不改）。

## 待云端（本机写完，未跑；云端连上后逐条照单执行）

云端暂不可用（`ENV-ADDENDUM.md`「云 GPU 服务器暂时连不上」），以下全部未验证，只是可执行清单。

### 本轮新增用例清单（共 12 条：前 9 条为本机续作首轮，10–12 为 advisor 复核后补；逐条执行细节）

1. **`tests/39d-osu-legacy-texture-sizes.spec.ts` › `osu 跟随圈 sliderfollowcircle：官方上限 384（不是命中圈的 256），未超过 384 的导入贴图完整使用、不裁`**
   - 未变异先跑整份 `tests/39d-osu-legacy-texture-sizes.spec.ts`，确认这条与其余全绿（基线）。
   - 拔线：`src/modes/osu/skinTextureBridge.ts:32-44` 的 `maxDisplaySizeFor` 整个函数体替换成
     `function maxDisplaySizeFor(elementName: string): number { return 256 }`（删掉 switch，恢复
     round 3 之前"一律 256"的回归）。整份重跑，预期精确红：本条 + `osu 转盘 spinnerring：…`
     + 既有 `osu 滑条球：超过 384 上限（比命中圈/反向箭头的 256 更大）…`（3 条）；其余全绿
     （命中圈 256 用例不受影响，因为 256 本来就没变）。
   - 截图：`.tmp/cloud-<槽位>/test-results/39d-visual/osu-followcircle-nocrop.png`。预测：跟随圈
     圆环边缘能看到一圈洋红色描边（`BORDER_RGB=[255,0,255]`），中心是绿色（`CENTER_RGB=[0,255,0]`）；
     拔线后描边应完全消失，只剩纯绿色圆。
   - 判据：`edgePixel` 命中 `BORDER_RGB`（容差 12/通道）且 `centerPixel` 命中 `CENTER_RGB`；容差见
     用例内 `isBorderColour`/`isCenterColour`。

2. **同文件 › `osu 转盘 spinnerring：官方无裁切上限，即使导入贴图原生尺寸远超命中圈的 256/跟随圈的 384 也整图使用`**
   - 拔线与上一条共用同一处（`maxDisplaySizeFor` 恢复一律 256），同一次整份重跑即可看到两条一起变红。
   - 截图：`.../39d-visual/osu-spinner-nocrop.png`。预测：转盘圆环边缘能看到一圈黄色描边
     （`BORDER_RGB=[255,255,0]`），中心天蓝色（`CENTER_RGB=[0,180,255]`）；拔线后描边消失。
   - 判据同上，容差 12/通道。

3. **同文件 › `osu 滑条头/尾：sliderstartcircle 存在但 sliderstartcircleoverlay 缺失时头部 overlay 整体隐藏（耦合，不回落 hitcircleoverlay）；尾部两张都提供时正常使用专属贴图`**
   - 拔线：`src/modes/osu/OsuPlayfieldRenderer.ts:444` 的
     `const priorityHeadTexture = isSliderHead ? this.optionalTextures.get('sliderstartcircle') ?? null : null`
     改成 `const priorityHeadTexture = null`（强制头部永远回落 hitcircle）。整份重跑，预期精确红：
     本条（头部不再是 `sliderstartcircle` 的红色 `[220,40,40]`，而是变成 `hitcircle` 蓝色
     `[10,10,200]`，`isStartColour` 扫不到）；下一条（`都缺失时整体回落…`）不受影响仍绿（它本来
     就没提供 `sliderstartcircle`，这一行改不改结果一样）；其余不受影响。
   - 截图：`.../39d-visual/osu-slider-headtail-coupled.png`。预测：头部圆圈是红色
     `[220,40,40]`（sliderstartcircle 专属色），且头部**没有**任何绿色（hitcircleoverlay，
     `[10,200,10]`）或蓝色（hitcircle，`[10,10,200]`）像素；尾部圆圈是橙色
     `[220,150,0]`（sliderendcircle）叠一层紫色描边（`[180,0,220]`，sliderendcircleoverlay）。
   - 判据：头部 `startRun` 命中且直径 ≈ `140*factor`px；头部区域 `hitAtHeadRun`（蓝或绿）必须
     `null`；尾部 `endRun`/`endOverlayRun` 命中且各自直径 ≈ `160*factor`/`70*factor`px；容差
     `max(4, transform.scale*4)`px。

4. **同文件 › `osu 滑条头/尾：sliderstartcircle/sliderendcircle 都缺失时整体回落 hitcircle/hitcircleoverlay（耦合，不是半套贴图，不报错）`**
   - 拔线：把上一条的同一行改成 `null` 不会影响本条（本条一开始就没提供专属贴图）。要让本条单独
     变红，改 `OsuPlayfieldRenderer.ts:448` 的 `visual.body.texture = priorityHeadTexture ?? getSkinTextureSync('hitcircle')`
     成 `visual.body.texture = getSkinTextureSync('hitcircleoverlay')`（故意让头部 body 贴错纹理，
     模拟"耦合回落接错贴图"这类缺陷）——同一份整份重跑应只有本条变红（头部会显示
     `HIT_OVERLAY_RGB` 而不是 `HIT_RGB`，`bodyRun` 命中的仍是"body 或 overlay 混合判据"因此可能
     假绿，**如果云端复现假绿，改用更直接的手法**：改成
     `visual.body.texture = Texture.EMPTY`（需要在文件顶部已导入的 `Texture` 基础上直接引用，
     不需要新增 import）让头部整体消失，`bodyRun`/`overlayRun` 都会因为找不到 `HIT_RGB` 而红。
   - 截图：`.../39d-visual/osu-slider-headtail-fallback.png`。预测：头/尾两个圆圈外观完全相同，
     都是 `hitcircle` 蓝色 `[30,160,210]` 叠 `hitcircleoverlay` 橙色 `[240,90,20]`。
   - 判据：头/尾两个位置都要能扫到 `bodyRun`/`overlayRun`，直径分别 ≈ `130*factor`/`95*factor`px，
     容差同上。

5. **同文件 › `osu 滑条球：sliderb0 与 sliderb 同时提供时优先命中 sliderb0（官方 GetTextures 帧序列查找顺序）`**
   - 拔线：`src/skin/import/legacyNames.ts:36` 的 `sliderball: ['sliderb0', 'sliderb']` 改成
     `sliderball: ['sliderb', 'sliderb0']`（交换顺序）。整份重跑，预期精确红：本条（球会变成
     `sliderb` 的蓝色 `[60,60,255]` 而不是 `sliderb0` 的红色 `[255,60,60]`）；下一条（只提供
     `sliderb` 的回落用例）不受影响仍绿（候选表里只有一个候选存在时顺序不影响结果）。
   - 截图：`.../39d-visual/osu-sliderb0-priority.png`。预测：滑条球是红色 `[255,60,60]`（若拔线，
     变成蓝色 `[60,60,255]`）。
   - 判据：`run0`（sliderb0 色）命中且 `runB`（sliderb 色）为 `null`；直径 ≈ `120*factor`px，
     容差 `max(4, transform.scale*4)`px。

6. **同文件 › `osu 滑条球：只提供 sliderb（无 sliderb0）时仍正确回落渲染，不报错、不使用默认皮肤几何`**
   - 拔线：`src/skin/import/legacyNames.ts:36` 改成 `sliderball: ['sliderb0']`（删掉 `'sliderb'`
     候选）。整份重跑，预期精确红：只有本条（球贴图解析失败 → `getSkinTexture('sliderball')`
     reject → 渲染循环里 `getSkinTextureSync('sliderball')` 抛错 → `collectPageErrors` 应该会
     抓到一个页面错误，`expect(errors).toEqual([])` 先红，或者球整体不可见导致 `run` 为 `null`
     先红——两者哪个先触发以云端实测为准，报告里写清楚）；上一条（都提供两者）不受影响仍绿。
   - 截图：`.../39d-visual/osu-sliderb-fallback.png`。预测：滑条球是绿色 `[90,220,40]`。
   - 判据：`run` 命中，直径 ≈ `140*factor`px，容差同上；`errors` 为空数组。

7. **`tests/39d-taiko-legacy-texture-sizes.spec.ts` › `taiko 大鼓 overlay：只提供带帧号的 taikobigcircleoverlay-0（无裸名）时优先命中，与普通 overlay 同一套帧序列规则`**
   - 拔线：`src/skin/import/legacyNames.ts:71` 的
     `'taiko-big-overlay': ['taikobigcircleoverlay-0', 'taikobigcircleoverlay']` 改成
     `'taiko-big-overlay': ['taikobigcircleoverlay']`（删掉带帧号的候选）。整份重跑
     `tests/39d-taiko-legacy-texture-sizes.spec.ts`，预期精确红：只有本条（`taiko-big-overlay`
     解析失败 → `tryLoadOptionalTexture` 捕获后返回 `null` → overlay 不可见 → `run` 为 `null`）；
     既有「只提供带帧号的 taikohitcircleoverlay-0」（普通 overlay，`legacyNames.ts:65`，未改动）
     仍绿。
   - 截图：`.../39d-visual/taiko-big-overlay-frame0.png`。预测：大鼓中心叠一小块橙色
     `[255,120,0]`（overlay）；拔线后这块橙色消失，只剩大鼓底色。
   - 判据：`run` 命中，直径 ≈ `70*(diameter/128)`px（`diameter=barHeight*0.5*STRONG_SCALE`），
     容差 4px。

8. **`tests/39d-mania-legacy-texture-sizes.spec.ts` › `mania hold 头/尾：真实 hold note 端到端量出头/尾高度（各自贴图宽高比 × noteHeightBasis），不回落写死的 TAP_HEIGHT；body 按整列宽画`**
   - 拔线：`src/modes/mania/ManiaPlayfieldRenderer.ts:378` 的
     `if (headScale === undefined || headTexture.width === 0) {` 改成 `if (true) {`，以及
     `:389` 的 `if (tailScale === undefined || tailTexture.width === 0) {` 同样改成
     `if (true) {`（两处都改，复现 N2 的"恒回落 TAP_HEIGHT"）。整份重跑，预期精确红：只有本条
     （头/尾高度会变成 `22*gameScale`，与期望的 `76.8*gameScale`/`120*gameScale` 相差 3-4 倍，
     远超容差）；下一条（回落链用例）不受影响仍绿（它断言的重点是"用了哪张贴图"，不是绝对高度
     数值本身对不对——但注意：若拔线后头/尾高度也变成 TAP_HEIGHT，下一条用的 `expectedHeightCanvasPx`
     也是按贴图比例算的，同样会红——**据实报告，不要预设它必然绿**，云端跑出来两条都红也是正确
     结果，只是不在本条的"精确"证据范围内，报告里如实写「N2 拔线命中了两条用例」）。
   - 截图：`.../39d-visual/mania-hold-headtail.png`。预测：判定线正下方是一小段红色
     `[220,60,60]`（hold 头，矮而扁——高宽比 1.6:1），判定线上方隔一段是一小段蓝色
     `[60,60,220]`（hold 尾，更细长——高宽比 2.5:1），中间一整条绿色 `[60,200,60]`
     （hold body，铺满整列宽）。
   - 判据：头高 ≈ `48*gameScale*1.6`px、尾高 ≈ `48*gameScale*2.5`px、头/尾/body 宽都 ≈
     `48*gameScale`px；容差 `max(4, gameScale*4)`px；旧写死值 `22*gameScale` 作对照写进断言消息。

9. **同文件 › `mania hold 头/尾贴图缺失时回落链 note1H→note1、note1T→note1H→note1：不报错，回落后仍按回落到的那张贴图的宽高比定尺寸`**
   - 拔线：`src/skin/import/legacyNames.ts:98` 的
     `'mania-note-head': ['mania-note1H', 'mania-note1']` 改成
     `'mania-note-head': ['mania-note1H']`，以及 `:100` 的
     `'mania-note-tail': ['mania-note1T', 'mania-note1H', 'mania-note1']` 改成
     `'mania-note-tail': ['mania-note1T']`（两处都改，删掉回落终点）。整份重跑，预期精确红：
     只有本条（只提供 `mania-note1.png` 时头/尾都解析不到候选 ⇒ 落到 `DefaultSkin` 的默认贴图，
     颜色不是 `NOTE1_RGB`，`headRun`/`tailRun` 都应为 `null`）；上一条（用例 8，提供了完整的
     `note1H`/`note1T`/`note1L`）不受影响仍绿。
   - 截图：`.../39d-visual/mania-hold-fallback-chain.png`。预测：判定线上下都能看到土黄色
     `[200,140,20]`（回落到 note1 的颜色），拔线后这两块会变成本仓默认皮肤的 hold 头/尾贴图外观
     （不是土黄色）。
   - 判据：`headRun`/`tailRun` 命中，高度 ≈ `48*gameScale*2.5`px，宽度 ≈ `48*gameScale`px，容差同上。

10. **`tests/39d-osu-legacy-texture-sizes.spec.ts` › `osu 滑条球：皮肤声明 AllowSliderBallTint:1 时球吃连击色（正路径，守护负路径之外的变异）`**
    - 未变异先跑整份 osu spec 确认基线全绿。
    - 拔线：`src/modes/osu/OsuPlayfieldRenderer.ts:218` 的
      `visual.ball.tint = allowSliderBallTint ? rgbToPixiTint(currentSkin.getComboColour(s.comboIndex)) : 0xffffff`
      整行替换成常量 `visual.ball.tint = 0xffffff`（抹掉门控的正向分支）。整份重跑，预期精确红：
      只有本条（球仍是白色，`isRedDominant` 扫不到任何红主导游程 ⇒ `run` 为 `null`）；
      同文件另两条 sliderb 负路径用例不受影响（它们本就期望白球）。
    - 截图：`.../39d-visual/osu-sliderb-allow-tint.png`。预测（变异前）：滑条球位置一整行是**纯红**
      `[217..255, 0, 0]` 主导的实心圆点（白贴图 × 归一化纯红连击色 `[255,0,0]`（已单独跑公式确认
      纯红是不动点））。变异后：同一位置变成**灰阶**球（贴图原色透传，R≈G≈B），红色游程消失。
    - 判据：`run` 命中，游程宽 ≈ `120 * factor`px（`BALL_NATIVE=120`），容差 `max(4, transform.scale*4)`px；
      主导通道判据 `p[0] > p[1]+80 && p[0] > p[2]+80`（合成后 R≥217、非主导通道 ≤38，阈值 80 裕度充足）。

11. **`tests/39d-taiko-legacy-texture-sizes.spec.ts` › `taiko 鼓连打 rollbody：官方无裁切上限（Infinity），超过圆形贴图 160 上限的导入贴图整图使用、不裁`**
    - 未变异先跑整份 taiko spec 确认基线全绿。
    - 拔线：`src/modes/taiko/skinTextureBridge.ts:17-19` 的 `case 'taiko-rollbody': case 'taiko-swell': return Infinity` 里
      **只把 `taiko-rollbody` 那行**改成 `return 160`（保留 `taiko-swell` 的 `Infinity`，以证明两条用例
      各自独立命中自己的元素名）。整份重跑，预期精确红：只有本条（`taiko-rollbody` 被裁到 160 ⇒
      250 原生图的 45px 洋红边框整块被丢 ⇒ 左边缘采样点 `rollLeftX+2` 直接是绿色内芯，
      `rollIsBorder` 为 false）；swell 那条（用例 12）不受影响仍绿。
    - 截图：`.../39d-visual/taiko-drumroll-nocrop.png`。预测（变异前）：判定线右侧长条，
      最左一小段是**洋红边框**（tint `0xffb84d` ⇒ `(255,0,77)`，R 主导）、往右是**绿色内芯**（`(0,184,0)`，G 主导）。
      变异后：左边缘直接是绿色内芯，洋红边框带消失。
    - 判据：`rollLeftX+2` 处 `rollIsBorder`（`p[0] > p[1]+40 && p[0] > p[2]+40`）为 true，
      长条中部 `rollIsCenter`（`p[1] > p[0]+40 && p[1] > p[2]+40`）为 true。
      ⚠️ 这两条是**颜色存在性**判据，只证明"没被裁"，**不**独立钉住显示尺寸（见「能力边界」节）。

12. **同文件 › `taiko 大音符 swell：官方无裁切上限（Infinity），超 160 上限的导入贴图整图使用、外环不被裁掉`**
    - 拔线：同上把 `skinTextureBridge.ts:17-19` 里**只把 `taiko-swell` 那行**改成 `return 160`。整份重跑，
      预期精确红：只有本条（250 原生分环图被裁到 160 ⇒ 外环被丢 ⇒ 采样点 `centreX + 0.45*iconDiameter`
      落到绿色内芯，`swIsRing` 为 false）；rollbody 那条（用例 11）不受影响。
    - 截图：`.../39d-visual/taiko-swell-nocrop.png`。预测（变异前）：判定线处的图标是
      **洋红外环 + 绿色内芯**（tint `0xffe066` ⇒ 外环 `(255,0,102)` R 主导、内芯 `(0,224,0)` G 主导），
      图标带旋转但中心对称图旋转不变。变异后：外环消失，整个图标变绿。
    - 判据：中心 `swIsCenter`（G 主导）为 true，`centreX + 0.45*iconDiameter` 处 `swIsRing`（R 主导）为 true。
      同用例 11：颜色存在性判据，只证"没被裁"，不钉尺寸。

### 回归面（全部整份跑，`grep -l`/`ls` 机械列出，2026-09-30 核对）

`tests/39*-*.spec.ts`（8 份）：
```
tests/39b-imported-skin-gameplay.spec.ts
tests/39c-catch-gameplay.spec.ts
tests/39c-mania-skin.spec.ts
tests/39c-skin-manage.spec.ts
tests/39d-default-skin-unaffected.spec.ts
tests/39d-mania-legacy-texture-sizes.spec.ts
tests/39d-osu-legacy-texture-sizes.spec.ts
tests/39d-taiko-legacy-texture-sizes.spec.ts
```
四模式 gameplay + osu pooling/tracer（lane-39d.md「修复轮 3」第 13 条点名）：
```
tests/gameplay-four-modes.spec.ts
tests/gameplay-pause-fail.spec.ts
tests/gameplay-real-input.spec.ts
tests/gameplay-osu-pooling.spec.ts
tests/gameplay-osu-slider-spinner-pooling.spec.ts
tests/gameplay-osu-tracer.spec.ts
```
每份整份跑 ≥1 次，逐份写通过数；`tests/39b-imported-skin-gameplay.spec.ts` 本轮未改动（05b 那份未提交改动仍在工作树里，
只读不碰），预期与上一轮核实方的基线一致，若不一致立即停下回报，不要自己去改 05b 的改动。

### 视觉验证循环 round-E（CLAUDE.md 硬规则，≥3 轮，本轮新元素全覆盖）

云端连上后按以下顺序执行，每轮独立目录 `.tmp/39d-shots/round-E-N/`（N=1,2,3,…），**predictions.txt 必须先于 PNG 落盘**
（写清楚每张图要看到什么、量出多少像素），再截图，再亲眼对照：

- round-E-1：跟随圈（用例 1 的截图脚本）+ 转盘（用例 2）——预测边框可见 + 量出的直径数值。
- round-E-2：滑条头/尾耦合（用例 3/4）+ sliderb0 优先级（用例 5/6）——预测头/尾颜色分工、
  滑条球颜色。
- round-E-3：taiko 大鼓 overlay（用例 7）+ mania hold 头/尾（用例 8/9）——预测大鼓 overlay 橙色块、
  hold 头/尾/body 三色分层。
- **第 4 轮（对应「≥4 道」）**：把 round-B（首轮实现留下的默认命中圈截图，`.tmp/39d-fix-r1.md`
  记录过"看了没看出来"的方块回归）与本轮 N1 角点断言的截图放一起复查一遍，确认默认皮肤三模式
  这次真的是圆（不是重复造轮子，是核实"续作没有引入新的默认皮肤回归"这条底线）。
- 每轮都要写「看到了什么」「与预测是否一致」，不一致要么改代码要么改预测重截，不能跳过直接判"通过"。

### 备注：本轮自查发现的一处假设风险（供云端验证时留意）

用例 1（跟随圈）的期望直径公式假设 `slider.tracking` 恒为 `false`（本用例全程不发送任何指针事件）。
这个假设在源码层面成立（`cursor.positionAt(timeMs)` 无输入记录时返回 `null` ⇒ `isTrackingAt` 返回
`false`，`OsuRuleset.ts:1220-1228`），但**没有在本机跑过真实浏览器验证**——云端跑出来若这条用例的
`edgePixel`/`centerPixel` 判定与预期不符，第一步先检查是不是 `tracking` 假设错了（截图看跟随圈实际
显示直径是否更接近 `2*radius*1.1*transform.scale` 而不是 `2*radius*2.4*transform.scale`），不要先怀疑
裁切逻辑本身。

### 本轮测试的**能力边界**（leader 要求显式写出，避免报告夸大）

1. **taiko 两条新用例只守护"没被裁"，不独立钉住显示尺寸。** `tests/39d-taiko-legacy-texture-sizes.spec.ts`
   的 rollbody/swell 两条断言的是**颜色存在性/通道领先**（边框/内芯是否还在），它们能分辨"裁了"与
   "没裁"，**不能**单独证明可见尺寸等于某个具体像素值。对 `Infinity` 上限的元素这是**正确的范围**
   （不裁切 = 尺寸由盒子几何定，而盒子几何另有既有用例覆盖），但报告不得声称这两条钉了尺寸。
2. **taiko 期望直径与渲染器的 `0.5` 是同一个量，不是完全独立的量。** 两条新用例的期望尺寸走
   `layout.barHeight * 0.5`，而 `TaikoPlayfieldRenderer.ts:539`（鼓点直径）与 `:601`（连打高度）
   用的是同一个 `0.5` —— 也就是说**如果那个 `0.5` 本身写错了，这两条用例看不出来**（期望与实现
   同源）。`0.5` 是官方值（`LegacyCirclePiece` 的 `circle_piece_size.Y` 语义 / 大鼓 `STRONG_SCALE`
   的配套比例），风险低，但这条依赖性必须诚实记录：这两条不是对 `0.5` 的独立验证。
3. **全部新用例的"实测像素是否符合源码推导"仍未被任何一次真实运行验证过**——本机只做了源码级
   路径核对。`tests/39d-*.spec.ts` 首次云端运行才是本道的真正验收门（见「待云端」），本机绿不构成
   证据（本轮 head/tail 的 `normaliseComboColour` 缺陷就是"本机推理 ≠ 实跑"的现成反例）。

## 收尾（本机续作完成，未跑云端）

- `set -o pipefail; npm run check`：**EXIT=0**，1989/1989 通过（style-blocks + svelte-check + tsc + 全部单测）。
  `npm run check` 不覆盖 `tests/`（CLAUDE.md 明文），本轮改动全在 `tests/`/`tests/helpers/`，这次 EXIT=0 只
  确认「本轮没有动过的产品代码」仍然健康，不构成对新 spec 本身的类型/断言正确性的证据——那部分证据是
  单独跑的 `npx tsc --noEmit`（临时 tsconfig，已在校验后删除，EXIT=0，覆盖本轮改动的 4 份 spec + 1 份
  helper + 3 份既有 helper 依赖）。
- 用例数：`tests/39d-osu-legacy-texture-sizes.spec.ts` 4→10（+6）、
  `tests/39d-taiko-legacy-texture-sizes.spec.ts` 7→8（+1）、
  `tests/39d-mania-legacy-texture-sizes.spec.ts` 4→6（+2）、
  `tests/39d-default-skin-unaffected.spec.ts` 3（未改）。`tests/helpers/skin39d.ts` 新增
  `buildOsuSpinnerFixtureOsz`/`OSU_SPINNER*`、`buildOsuSliderHeadTailFixtureOsz`/`OSU_SLIDER_HEADTAIL`、
  `buildManiaHoldFixtureOsz`/`MANIA_HOLD_*_TIME_MS` 三组新夹具，未改动任何既有导出的签名。
- `git status --porcelain` 自查：本轮只碰了 `tests/39d-*.spec.ts`（4 份，全部 M/??）、
  `tests/helpers/skin39d.ts`（??）；未碰 `tests/39b-imported-skin-gameplay.spec.ts`、
  `src/modes/osu/OsuRuleset.ts`、`src/modes/osu/cursorTrack.ts`（三者仍是别的道/别的票留下的既有
  改动，本轮没有新增改动）；`src/skin/legacyTextureSize.ts` 与 `src/modes/{osu,taiko,mania}` 下的
  产品代码文件是 round 3 早前（子 agent 落地）就有的改动，本轮**没有再改一个字节**（本轮任务是「spec
  writing only」，全程没有发现需要改产品代码的新缺陷——两处假设风险已登记在「本轮未做」与「待云端」
  备注里，不是缺陷，是"没时间验证的假设"）。
- 没有新增依赖、没有 `git add/commit/stash/checkout/reset/restore`。
- D12 不因本轮核销（本轮不是核实方，只是把云端恢复前能做的部分做完）；「本轮未做」两项与两处
  假设风险留给下一轮实现方或核实方处理，已写清楚可执行的下一步。

---

## 2026-09-30 后续：advisor 复核后的合成路径审计与测试修正

advisor 复核指出一条真实缺陷：跟随圈用例没考虑 `OsuPlayfieldRenderer.ts:315` 的
`visual.follow.alpha = s.tracking ? 0.9 : 0.4`，未跟踪时 40% 不透明度会把断言用的绝对色值弄错。
据此我对**全部新增用例**逐条走了「每个采样像素在本仓渲染器里的完整路径」并记录（leader 明确要求）。

### 每用例采样像素的渲染路径（position / size / alpha / z-order / tint / blend / 底下是什么）

文件/行号均指本仓工作树（`<remote-workdir>`），非官方参照树。

| 用例 | 采样点 | 尺寸 | tint | alpha | z-order / 底下是什么 | 结论 |
| --- | --- | --- | --- | --- | --- | --- |
| osu 命中圈 body/overlay 非标准尺寸（既有，round 3 早前） | 命中圈边缘/中心 | `legacyCircleElementSize` 几何 | body 吃连击色、overlay 不吃 | 1（不透明，判定前） | 命中圈在最底层之一 | 绝对色断言成立（不透明）——既有用例本来就对 |
| osu 命中圈 overlay 超 256 裁切（既有） | 边缘/中心 | 裁到 256 | 不吃 | 1 | 同上 | 成立 |
| osu 滑条球/反向箭头非标准尺寸（既有） | 球边缘/中心 | 几何 | 球默认白 tint、箭头白 | 1 | — | 成立 |
| osu 滑条球超 384 裁切（既有） | 同上 | 裁到 384 | 白 | 1 | — | 成立 |
| **osu 跟随圈不裁**（本轮新增，**已修**） | 跟随圈边缘/中心 | `2*followRadius*scale` 几何 | 跟随圈贴图白、不吃 tint | **0.4**（未跟踪，`:315`） | follow 盖在 ball 之上（`acquireSlider` `:351` addChild 顺序），ball 是默认皮肤灰阶渐变（`TINT_BASE` 全 `hsl(0,0%,X%)`）；边缘点几何上落在滑条主体描边（灰阶） | **改为通道领先判据**（`p[0]/p[2] > p[1]+40` 为边框，`p[1] > p[0]+40 && p[1] > p[2]+40` 为中心）——底色灰阶 ⇒ 差值恒 102，与 alpha 无关 |
| osu 转盘 spinnerring 无上限（本轮新增） | 环边缘 | 几何 | 环白不吃 tint | **1**（`:400` 起） | 环最大、最上层，遮住 disc/glow | 成立，无改动 |
| **osu 滑条头/尾**（本轮新增，**已修**） | 头/尾 body/overlay 游程 | `legacyCircleElementSize` | **头 body 吃连击色（`:175-176`），尾 tail/tailOverlay 全文件无 `.tint=`（`:271-296`）** | 1（头在 750ms 已 FADE_OUT 窗口内之前？——头 `disappearAt=time+FADE_OUT_MS=1000`，750<1000 可见、alpha 由 fade 曲线但采样帧已 clamp 到 1） | tail/tailOverlay 排在 ball 之下（`:351`） | **改 comboColour 为 `[255,255,255]`**（乘法恒等）——否则头 body 颜色 = `START_RGB*200/255`，断言失败。**顺带记录一处 parity 偏差（见下）** |
| osu 滑条头/尾全部回落（本轮新增，**已修**） | 同上 | 同上 | 同上（回落后头仍走 circleStates、尾仍走 tail 分支） | 同上 | 同上 | **同上改白** |
| osu 滑条球 sliderb0 优先（本轮新增） | 球游程 | 几何 | 球默认白（`AllowSliderBallTint` 未声明 ⇒ `:218` 取 `0xffffff`） | 1（`visual.ball.alpha` 从不赋值） | 球之上有半透明 default 跟随圈细白环，但球色红/蓝饱和，细白环不改变通道领先 | 成立，无改动 |
| osu 滑条球只给 sliderb（本轮新增） | 同上 | 同上 | 同上 | 同上 | 同上 | 成立 |
| **osu AllowSliderBallTint:1 正路径**（本轮新增） | 球游程 | 几何 | **球吃归一化连击色（`:218` 真分支）** | 1 | 同上 | 白贴图 ⇒ 结果=tint 本身；纯红连击色经 `normaliseComboColour` 仍红主导 ⇒ 用通道领先判据（阈值 80） |
| taiko 鼓点非标准/超 160 裁切/overlay/大鼓（既有 4 条） | 鼓点中心/边缘 | 几何 | 吃 DON_TINT | 1（判定前） | — | 既有用例本来就对 |
| **taiko 鼓连打 rollbody（本轮新增）** | 长条左边缘/中部 | `max(2,endX-startX) × barH*0.5` 几何 | **`body.tint=0xffb84d` 固定（`:680`）** | **0.45**（未判定、无 tick ⇒ ratio=0，`:608`） | 底下是深色轨道条（`this.bar` `0x14141c` α0.92，`:496`） | 边框/内芯按同一 α 与同一底色混合 ⇒ **用通道领先判据且差值不受底色影响**（边框 R-G=255*0.45≈114.8>40；内芯 G-R=184*0.45≈82.8>40）。裁到 160 时边框整块消失⇒左边缘直接变内芯色，二值信号清晰 |
| **taiko 大音符 swell（本轮新增）** | 图标中心/外环 | `radius*1.1` 几何 | **`icon.tint=0xffe066` 固定（`:702`）** | **1**（未判定 ⇒ fadeOut=0，`:639`） | 图标之上只有半透明进度环（`ring` `:632`，α0.25/0.75 描边） | 不透明，绝对色可读；但**图标会旋转（`:636`）**⇒ 贴图必须中心对称（用 `buildConcentricRingsPng`），采样沿水平半径仍成立。裁到 160 ⇒ 外环消失、外环采样点变内芯色 |
| **mania hold 头/尾真实高度**（本轮新增，**已修**） | 头/尾/body 游程 | `noteHeightBasis（列宽）*gameScale*贴图宽高比` 几何 | **三 sprite 共用同一 `tint`（`:402-404`）= `divisorTint(closestBeatDivisor)`**；夹具头 4000ms/尾 5000ms 都是 500 的整数倍 ⇒ 除数 1 ⇒ `0xffffff` 白（`beatSnapColour.ts:53`） | **0.85**（未持有 ⇒ isHolding=false，`:401`） | 键条在第 1 帧 addChild（`:256`）、hold 容器之后 addChild（`:486`）⇒ **hold 盖在键条之上** | **改用纯三原色 + 通道领先判据（阈值 100）**：纯红头主导通道最低仍领先 ≥179（0.85*255 - 0.15*255），背景无关 |
| **mania hold 回落链**（本轮新增，**已修**） | 头/尾 body 游程 | 同上 | 同上（白） | **0.85** | 同上 | **NOTE1_RGB 改纯红 + 通道领先判据** |
| mania tap / key / WidthForNoteHeightScale / MinimumColumnWidth（既有 4 条） | 各自采样点 | 几何 | 白（整拍） | 1（tap） | — | 既有用例本来就对 |

### 审计中发现的一处**真实产品代码偏差**（本轮只记录，未修，不在票面范围）

**osu 滑条尾 body/overlay 从不吃连击色，而头部吃——与官方不对称。**

- 本仓：`OsuRuleset.ts:172` 注释 + `OsuPlayfieldRenderer.ts:175-176` 确认"head 单独在 `circleStates`
  里，与普通圆圈同款渲染"⇒ head body 被 `visual.body.tint = tint` 乘上连击色；而尾部渲染分支
  （`OsuPlayfieldRenderer.ts:271-296`）对 `visual.tail`/`visual.tailOverlay` 从不赋 `.tint`，
  全文件 grep `\.tint\s*=` 也证实尾两 sprite 从未被染色（只有 `:383` spinner disc、`:218` ball）。
- 官方：`OsuLegacySkinTransformer.cs:184-187` 的 `SliderTailHitCircle` 分支返回
  `new LegacyMainCirclePiece("sliderendcircle", false)`——**与 HitCircle/头部同一个类**
  `LegacyMainCirclePiece`，该类 `accentColour.BindTo(drawableOsuObject.AccentColour)`
  （`LegacyMainCirclePiece.cs:126`）统一驱动染色 ⇒ 官方尾部 body/overlay **也会**吃连击色。
- 影响：视觉 parity 偏差（尾部圆圈不随连击色变），非功能性错误。**本轮按"只记录不改"处理**（票面
  要求"发现真实缺陷则记录"）。登记为待修：建议给 `visual.tail`/`visual.tailOverlay` 在
  `acquireSlider` 里补 `.tint`（需一并确认回落到 hitcircle 时的 tint 也应生效）。

### 本轮（advisor 复核后）相对收尾段的增量改动

1. `tests/39d-osu-legacy-texture-sizes.spec.ts`：
   - 跟随圈用例：绝对色容差 → **通道领先判据**（`isBorderColour`/`isCenterColour` 重写，
     头注释写明 alpha=0.4 的合成公式与"底色灰阶⇒差值恒 102"的推导）。
   - 滑条头/尾两条用例：`buildOsuSkinOsk` 的 comboColour 由 `[200,200,200]` → `[255,255,255]`
     （头 body 吃连击色的乘法恒等修正），并登记上述 parity 偏差。
   - 新增 `AllowSliderBallTint:1` 正路径用例（第 11 条）。
2. `tests/39d-mania-legacy-texture-sizes.spec.ts`：
   - hold 两条用例：HEAD/TAIL/BODY/NOTE1 颜色改纯三原色；判据由绝对容差+`p[3]>190`（后者其实是
     无效信号——`page.screenshot()` 出来的 PNG 恒不透明）改为**通道领先量 > 100**；
     头注释写明 alpha=0.85 的合成公式、z-order 核实结论、最坏情形领先量 ≥179 的推导。
3. `tests/39d-taiko-legacy-texture-sizes.spec.ts`：
   - 新增 2 条：鼓连打 rollbody 不裁、大音符 swell 不裁（守护 round 3 的 `Infinity` 上限）。
4. `tests/helpers/skin39d.ts`：
   - `buildOsuSkinOsk` 加可选 `extraGeneral`（向后兼容，用于 `AllowSliderBallTint: 1`）。
   - 新增 `buildConcentricRingsPng`（中心对称分环图，供旋转的 swell 图标用）。
   - 新增 `buildTaikoDrumRollFixtureOsz`/`buildTaikoSwellFixtureOsz` + `TAIKO_DRUMROLL`/`TAIKO_SWELL*`。

### 收尾（增量改动后）

- `npx tsc --noEmit`（临时 tsconfig，覆盖 4 份 spec + `skin39d.ts`）：**EXIT=0**（临时目录已删）。
- `set -o pipefail; npm run check`：**EXIT=0**，1991/1991 通过（较增量前的 1989 多 2 条＝新增的
  2 条 taiko 用例）。
- 用例数更新：osu spec 10→11、taiko spec 8→10、mania spec 6（未再增减）。
- 仍未跑：云端 e2e（无 GPU/无云端 SSH，见「待云端」节）。所有新用例的"实测像素是否真的符合上述
  推导"仍待云端执行验证——本机只做了源码级路径核对，**不等于跑过**。

### 附加验证：纯红连击色的归一化输出

`AllowSliderBallTint:1` 用例依赖"纯红 `[255,0,0]` 经 `normaliseComboColour(amount=0.2)` 后仍红主导"。
独立复算（复制 `hspaColour.ts` 公式、不 import 被测模块，`/tmp/normcheck.mjs`）得
`[255,0,0] → {r:255,g:0,b:0}`（不变）——因为 HSPA 的目标感知亮度重建对纯红恰好回到同色。
阈值 80 判定 `p[0] > p[1]+80 && p[0] > p[2]+80` 对合成后 ≥217 的 R 有充分裕度。

---

## changedExistingAssertions 表（lane 文件 round-3 item 4 的**正式交付物**）

**范围**：本轮（round 3）**改动过既有断言期望值**的每一处。只含"旧断言在、期望值变了"——纯新增
用例不在表内（那些在「本轮新增用例清单」）。最后一行是显式声明：如果某处期望变动是**我们的新行为**
而非**官方 parity**，必须在行内标明（reviewer 必须看得到）。

| # | 文件:行 | 旧期望 | 新期望 | 新期望的官方出处（`pinned-b11b274d`） | 变动性质 |
| --- | --- | --- | --- | --- | --- |
| A | `tests/39c-mania-skin.spec.ts:96`（用例内原宽度断言，现 `:146-170`） | 「判定线下一整行扫到 **4 条** key strip 游程」，逐列宽 `ColumnWidth[i] × 0.9 × gameScale`，容差 `WIDTH_TOLERANCE_PX` | **改为探针点判据**：6 个逻辑 x 探针卡在"皮肤版式跨度内 / 其余候选版式跨度外"，逐点断言"是/不是 key 颜色"（`:169-170`） | `LegacyKeyArea.cs:55-56,62-63`：up/down sprite 均 `RelativeSizeAxes = Axes.X, Width = 1` ⇒ key 贴图铺满**整列宽**，无 0.9 折扣 | **官方 parity 驱动**：旧断言的 `× 0.9` 是本仓旧行为，官方没有 |
| B | `tests/39c-mania-skin.spec.ts:188`（原宽度断言，现 `:222-245`） | 同上，但列宽基准是旧版默认 48：`48 × 0.9 × gameScale`，逐列加容差断言宽度 | 改为 4 个探针点（旧版默认跨度 192 的左右边界内/外），断言"是/不是 key 颜色"（`:244-245`） | 同上（`LegacyKeyArea.cs:55-56`）+ 列宽回落值 `DEFAULT_COLUMN_SIZE = 30 * POSITION_SCALE_FACTOR`（`osu.Game/Skinning/LegacyManiaSkinConfiguration.cs:22,17`，`1.6` ⇒ 48；列宽回落值不变，只有"是否 ×0.9"变了） | **官方 parity 驱动** |
| C | `tests/39c-mania-skin.spec.ts` 的 4 条游程扫描断言（A/B 两用例内的 `expect(runs.length).toBe(4)`） | 「扫到 4 条独立游程」——依赖列之间在 0.9 折扣下留出的间隙把列切成 4 段 | 删去该断言（整列宽后相邻列贴图相接、不再被间隙切开，旧判据本身失效），改用探针点 | `LegacyKeyArea.cs:50` 注释「Key images are placed side-to-side… ClampToEdge must be used to prevent any gaps between each key」——官方明说**列与列之间不留缝** ⇒ 旧的"4 段游程"前提与官方相悖 | **官方 parity 驱动**（旧判据建立在本仓旧行为上） |

**没有其它既有断言期望值被改动。** 本轮对 osu/taiko 两模式的确做了染色/尺寸的 parity 改动，但那些
的守护是**新增用例**（follow-circle / spinner / 头尾 / taiko rollbody / swell / mania hold 等），
**没有**去改任何既有用例的期望值——即既有用例此前就是"不吃连击色/不裁"这一侧的正确断言，
本轮只是补上另一侧的缺口，不构成 changedExistingAssertion。

**一处需要 reviewer 特别注意的"性质判定"**：本表 A/B/C 三行虽然都是官方 parity 驱动，但它们的
**可视化前提也同时改变了产品行为**——`ManiaPlayfieldRenderer.ts:339,375,386,399` 的
`Scale===undefined ? …*0.9/0.8 : …*1` 分支是"导入皮肤路径才画整列宽"。也就是说：**同一份 spec
在默认皮肤路径下仍走旧几何**。A/B/C 用的都是导入皮肤夹具，所以按整列宽断言是对的；若将来有用例
在无导入皮肤下复用这些断言的**数值**，会踩到另一分支。已在此标注。

## 「待云端」补充：不可用 `git stash` 做 unpatched-baseline

⚠️ **本工作树此刻同时载着至少三条其它活跃 lane 的未提交改动**（`git status` 里除 39d 外，
还有 39b、gen、19d、24e、05b 等一大片 `M`/`??`）。**绝不能**用 `git stash` / `git checkout --`
去造"未打补丁的基线"——那会把别人的在制工作一并抽走（CLAUDE.md 明文禁止，本仓已因此出过事故）。

**正确做法**：绝对不要在本机工作树执行任何 `stash`/`checkout`/`reset`。

---

## 执行状态声明（2026-09-30，owner 指令：本机停测后）

- **本道（39d）的所有测试从未执行过。** 本机全程只做了源码级路径核对与编辑；`tests/39d-*.spec.ts`
  一次都没跑过（本机不跑浏览器/构建，见 CLAUDE.md）。**本道的验收门 = `tests/39d-*.spec.ts` 的首次
  云端运行**，不是本机任何绿。
- **`npm run check` 的最新数字**：最后一次成功的是 **EXIT=0 / 1991 通过**（再早一次 1989）。不再重跑确认（owner 已令本机停测）。⇒ 39d 侧能引用的、由本道改动产生的最终 check 数字就是
  **1991/1991（EXIT=0）**那次；此后本机不再新增任何测试/类型检查/构建记录。
- **本机停测令（owner 2026-09-30）**：不再运行 `npx tsc`/`npm run check`/`node --test`/`vite build`
  等任何测试/类型检查/构建命令。此前的临时 tsconfig 已删除。
- 一句话给 leader：**本道编辑完成、执行零次；本机绿不构成任何证据；等首次云端跑。**

---

## 2026-10-01 leader 复核：对 `.tmp/39d-verify-local-r3.md` 的采纳与驳回

核实方（2026-09-30 13:11）与该 spec（2026-09-30 12:55）相隔 16 分钟，两处结论已过期：

- **缺陷 A（核实方判「阻塞」）——驳回，已不存在。** 核实方说 `:570`/`:687` 两条用例
  「把纯白连击色当乘法恒等元」⇒ 头 body 会被 235/255 压暗 ⇒ `|p−[220,40,40]|` 的 R 差 17 > 10 必红。
  **这个修正已经在本文件（work file）里做完了**，就在同一批编辑中：`:647`
  `const expectedStartRgb = tinted(START_RGB)`、`:756` `hitBodyExpectedFor()` 的头部走 `tintedHit()`，
  而 `comboNorm = normaliseComboColour({255,255,255}, 0.2)` 由**真实模块**算出 `[235,235,235]`。
  核实方引用的是**修正前**的断言文本。⇒ 两条用例的正确代码期望值已经是 tint 后的值，不会因 A 变红。
  （核实方对"白不是不动点"这条事实的复算本身是对的，只是它核对的行号/文本是旧的。）
- **claim 5（滑条尾 body 不随连击色，官方随）——采纳，就地修。**
  已对着 `pinned-b11b274d` 亲自复核两条出处，与核实方一致：
  `osu.Game.Rulesets.Osu/Skinning/Legacy/LegacyMainCirclePiece.cs` 的 `LoadComplete()` 里
  `accentColour.BindValueChanged(...)` 只给 **`CircleSprite.Colour`** 赋值（还有 `KiaiGlowColour`），
  全文件没有任何 `OverlaySprite.Colour`；`:126` 是 `accentColour.BindTo(drawableOsuObject.AccentColour)`。
  尾部用的是同一个类（`new LegacyMainCirclePiece("sliderendcircle", false)`），所以**官方尾 body 染、
  尾 overlay 不染**；本仓 `OsuPlayfieldRenderer.ts` 尾分支（`:271-296`）一处 `.tint` 都没有
  （全文件 `.tint` 只在 `:176` 头 body、`:177` 头 approach、`:218` 球、`:219` 箭头、`:383` 转盘 disc）。
  ⇒ 头/尾不对称，玩家可见（同一滑条头尾不同色）。**本票「要建什么 1」点名「滑条头尾与球」，且这处
  不对称正是本轮拆分头/尾渲染时产生的 ⇒ 就地修，不另开票。** D31 在本票核销。

**给实现方的最小改动（leader 已定位到行）**：
1. `src/modes/osu/OsuPlayfieldRenderer.ts` 尾分支（`:271-296`，`visual.tail.visible = true` 之后）加
   `visual.tail.tint = rgbToPixiTint(currentSkin.getComboColour(s.comboIndex))`。
   **不要**给 `visual.tailOverlay` 加 tint（官方 overlay 不染；本仓头的 `visual.overlay` 也不染）。
   注意尾分支是**逐帧**执行的（不像头 body 在 `!visual` 的 acquire 块里只设一次），每帧重设同一值
   无害，但别把它挪进 `acquireSlider()`——那里拿不到 `s.comboIndex`，且池化复用会串色。
2. 两条用例的尾部期望要跟着改（**这是 changedExistingAssertion，必须进表**）：
   `:656` 附近 `isEndColour = colourMatch(END_RGB)` 与 `:756` 的 `hitBodyExpectedFor` 尾部一支，
   都要改成"乘 `comboNorm`"。对纯白归一化 `[235,235,235]`，`END_RGB=[220,150,0]` 的期望变成
   `[203,138,0]`，原值与新值 R 差 17 ⇒ 不改必红，改了才是对的。
   `END_OVERLAY_RGB` / `HIT_OVERLAY_RGB` **不动**。
3. 断言差值用现成的 `normaliseComboColour` 复算（别硬编码 235），与头那一侧同一手法。
