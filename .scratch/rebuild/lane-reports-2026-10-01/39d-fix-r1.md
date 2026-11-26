# 39d 修复轮 1（实现）—— 工作文件

半成品记录：每完成一项在下面「进度」追加一行。R1 是首轮实现，工作树 39d 地盘此前无改动（`git status` 已核实为空）。

## 尺寸规则表（逐元素，出处 = `$OW_REF_ROOT/osu` @ `pinned-b11b274d` 或 `$OW_REF_ROOT/osu-framework`）

| 模式 | 元素 | 官方规则 | 出处 | 本仓当前 | 结论 |
| --- | --- | --- | --- | --- | --- |
| osu | 命中圈 body | Sprite 无显式 Size ⇒ 按贴图 DisplayWidth/Height 画，`WithMaximumSize(OBJECT_DIMENSIONS*2=256)` 居中裁切 | `LegacyMainCirclePiece.cs:54,80-98` | `OsuPlayfieldRenderer.ts:357` 拉成 `2*radius*scale` | **改**：body 按自身显示尺寸（裁 256）×`radius/64`×`transform.scale`；导入皮肤未命中时（`getTextureScale` 为 `undefined`）保留旧公式 |
| osu | 命中圈 overlay | 同上，独立 Sprite 独立 `WithMaximumSize(256)`，不共享 body 的尺寸 | `LegacyMainCirclePiece.cs:88-98` | `:358` 与 body 拉同一个 `diameterCanvasPx` | **改**：overlay 独立算一遍同一公式（各自的贴图/scale） |
| osu | 滑条头/尾 | 复用 `LegacyMainCirclePiece`（`LegacySliderHeadHitCircle` 内部仍是同一个 piece 类），无独立公式 | `LegacySliderHeadHitCircle.cs`（类名即用途，内部委托 `LegacyMainCirclePiece`） | 本仓滑条头/尾**不是**独立贴图对象——`circleStates`（`OsuRuleset.ts:938`）本就把滑条头当普通命中圈纳入同一个 `CircleVisual` 渲染路径（`OsuPlayfieldRenderer.ts:74` 注释："head 单独在 circleStates 里，与普通圆圈同款渲染"），滑条尾本仓从不画贴图（只有 tick 矢量图形，`:218` `if (n.kind==='tail') continue`） | **随命中圈修复自动覆盖**，不需要额外代码；滑条尾没有贴图渲染，本票不新增 |
| osu | approach circle | `LegacyApproachCircle` 是 lazer 自带 classic 素材专用，**不对用户 `.osk` 贴图生效**（`OsuLegacySkinTransformer` 里 approach circle 走的是固定 128/118 缩放动画，不经过 `WithMaximumSize`/贴图尺寸这条线） | `LegacyApproachCircle.cs` | `:372` `diameterCanvasPx*approachScale` | **不改**：approach circle 官方本就不按贴图尺寸画，现状（几何缩放动画）本来就对；不在 D12 范围 |
| osu | 滑条球 `sliderb`/`sliderb-nd`/`sliderb-spec` | `WithMaximumSize(MAX_FOLLOW_CIRCLE_AREA_SIZE = OBJECT_DIMENSIONS*3=384)`，`LegacySliderBall` 本身 `AutoSizeAxes=Both`（贴图裁切后尺寸即最终尺寸），外层由 `DrawableSliderBall` 再乘 CS 缩放（未逐行追踪该缩放点，超出「尺寸」判据但影响最终像素） | `LegacySliderBall.cs:38-51` | `:265` `sliderball` 纹理已预加载但未使用其尺寸，球固定拉成 `2*radius*scale`（`:232`） | **本票不改**：可解析到真实贴图（`legacyNames.ts:35`），理论在范围内，但精确复刻需要额外追踪 `DrawableSliderBall` 的 CS 缩放应用点（未在参照树里定位到具体乘数行号，贸然实现会是"合理推断"而非"源码钉死"，违反 CLAUDE.md 红线）——登记新 DEBT，交后续票 |
| osu | 跟随圈 `sliderfollowcircle` | `RelativeSizeAxes=Both`，尺寸由父容器 `DrawableSliderBall.FOLLOW_AREA` 与一串状态相关的 `ScaleTo` 动画（1x/2x/2.2x/1.6x/4x）共同决定，**不是静态贴图尺寸参与** | `LegacyFollowCircle.cs` 全文 | `:236-237` `2*(tracking?radius*1.1:followRadius)*scale` | **不改，进表即可**：官方这层是容器相对尺寸+动画缩放，不满足"贴图显示尺寸参与"的判据，本票范围是"贴图自身显示尺寸"不是"跟随圈的官方动画曲线"（后者是另一张票的范围） |
| osu | 反向箭头 `reversearrow` | `AutoSizeAxes=Both`，`WithMaximumSize(OBJECT_DIMENSIONS*2=256)`，外加命中/循环动画的 `Scale` 乘数 | `LegacyReverseArrow.cs:44-51` | `:248` `diameterCanvasPx*0.5` | **可实现，本轮未做，登记 DEBT**：贴图可解析（`legacyNames.ts:32`），裁切规则与命中圈同（256），复用同一 helper 成本不高，但不在 D12 证据表与本票「要建什么」点名范围内，本轮不做 |
| osu | 转盘 disc/ring/glow | Sprite 无 Size（=贴图 DisplayWidth/Height）、**无 `WithMaximumSize` 封顶**，整体外包一层 `scaleContainer.Scale=SPRITE_SCALE`（常量，未在本轮定位具体数值）+ 命中进度动画缩放 | `LegacyNewStyleSpinner.cs` 全文 | `:319-322` 固定 `300*scale`，disc/glow/ring 用写死比例 0.85/1/0.7 | **本票不改**：官方转盘是完全不同的容器化动画架构（`scaleContainer`+`SPRITE_SCALE`+进度缩放），不是"贴图尺寸+固定上限"这个模式，照抄公式必须先钉死 `SPRITE_SCALE` 常量值与 `SPINNER_Y_CENTRE`，超出本票"贴图按自身显示尺寸画"的叙事——登记新 DEBT（转盘完整 legacy 架构移植另开票） |
| taiko | 鼓点底色 `taikohitcircle` | `GetAnimation(prefix+"circle", maxSize:160)` ⇒ 贴图自身显示尺寸，裁 160；随后 `Update()` 里 `c.Scale = DrawHeight/128`（`circle_piece_size.Y=128`）统一乘到全部子层 | `LegacyCirclePiece.cs:35,58-64,104-109` | `TaikoPlayfieldRenderer.ts:502,508` 固定 `diameter`（=`barHeight*(0.5 或 0.5*STRONG_SCALE)`） | **改**：`size = min(nativeDisplay,160) * (diameter/128)`；无导入贴图时（scale undefined）保留旧 `diameter` |
| taiko | 鼓点 overlay `taikohitcircleoverlay` | 独立 Sprite，同一 `getDrawableFor` 走同一 `maxSize:160`，同一个 `DrawHeight/128` 缩放系数（与底色**同一系数、各自显示尺寸**） | `LegacyCirclePiece.cs:56-64,104-109` | **本仓无此元素**——`legacyNames.ts` 未映射 `taikohitcircleoverlay`，渲染器只有单个 `visual.sprite`，没有第二层 | **本票不改**：这是"完全缺失的可视层"（missing feature），不是"已有贴图但尺寸算错"——D12 证据表本身也只点名了尺寸问题，不是缺层问题。新增贴图层涉及新 `legacyNames.ts` 映射 + 新默认 SVG 资源 + 新 Sprite 对象 + 独立视觉验证，超出本票"尺寸"叙事——登记新 DEBT，交后续票新增 overlay 图层后复用本票落地的裁切/缩放 helper |
| taiko | 大鼓（strong/big note） | 同一 `LegacyCirclePiece`，`prefix` 从 `"taikohit"` 换成 `"taikobig"`（缺失回落 `taikohit`），**尺寸公式完全相同**，只是最终 `DrawHeight` 更大（由外层大小决定，不是贴图层的事） | `LegacyCirclePiece.cs:53-64` | `TaikoHitState.isStrong` 已经把 `diameter` 算大（`0.5*STRONG_SCALE`），但纹理**始终**用 `taiko-don`/`taiko-kat`（`taikohitcircle`），从未尝试 `taikobighitcircle` | **本票不改纹理查找**（那是贴图完整性缺口，orthogonal 于尺寸公式），但**大鼓的尺寸公式自动复用同一处改动**——`diameter`（含 `STRONG_SCALE`）本就是"目标 DrawHeight"，改成 `size=min(nativeDisplay,160)*(diameter/128)` 后大鼓/普通鼓用的是同一行代码，天然覆盖。`taikobig*` 贴图查找缺口登记新 DEBT |
| mania | note（tap）/hold 头/hold 尾 | 宽 = 列宽（`DrawWidth`），高 = `texture.DisplayHeight × (WidthForNoteHeightScale ?? DrawWidth) / texture.DisplayWidth`；无 `WithMaximumSize` 封顶（grep 确认 `LegacyNotePiece.cs` 全文没有 `WithMaximumSize` 调用） | `LegacyNotePiece.cs:57-64`（head/tail 继承同一 `Update()`，仅 `GetAnimation` 查找的贴图名不同，`LegacyHoldNoteHeadPiece.cs`/`LegacyHoldNoteTailPiece.cs` 只覆写 `GetAnimation`） | `ManiaPlayfieldRenderer.ts:314-315,343-347` 高度固定 `TAP_HEIGHT=22` | **改高度**：`height = widthBasis * (nativeDisplayH/nativeDisplayW)`。**`widthBasis` 是本仓自己的适配，不是官方公式原样**——官方 `noteHeight` 取的是未打折扣的 `DrawWidth`（整列宽），但本仓宽度本来就固定按 `columnWidthLogical*gameScale*0.9` 画（0.9 是既有列间隙设计，与 D12 无关，本票不改宽度公式）；为了让贴图不变形（高:宽比仍等于贴图自身 dH:dW），高度换算必须用**本仓实际画出来的宽**（含 0.9）作基准，不是官方的整列宽——两者相差一个已知的 0.9 常数，报告里明确这不是「抄官方公式」而是「保持本仓既有宽度设计下的贴图不变形」。无贴图/默认皮肤时保留 `TAP_HEIGHT`。`WidthForNoteHeightScale`：`legacyManiaSkinDecoder.ts:197` 已解析进 `LegacyManiaSkinConfig.widthForNoteHeightScale`，但 `grep widthForNoteHeightScale src/modes/mania/maniaSkinConfig.ts` 零命中——**核实确认未接进 `resolveManiaSkinConfig`/渲染器**，本票不新接，按 `undefined`（`?? widthBasis`分支）处理，登记新 DEBT |
| mania | 无封顶佐证 | grep `WithMaximumSize` 于 `LegacyNotePiece.cs`/`LegacyHoldNoteHeadPiece.cs`/`LegacyHoldNoteTailPiece.cs` 零命中 | 同上三文件全文 | — | mania 没有"裁切上限"这条验收路径，第二条 e2e 改用另一个非标准宽高比样例，不做裁切测试（源码没有裁切这回事） |
| mania | hold 身体 `mania-note1L` | `RelativeSizeAxes=Both`+`Size=Vector2.One`（Stretch 模式，本仓/多数皮肤默认）——**按设计拉伸铺满，不读贴图尺寸** | `LegacyBodyPiece.cs:80-90,143-149` | `ManiaPlayfieldRenderer.ts:348-350` 拉伸铺满 head/tail 之间 | **不改**：现状与官方 Stretch 模式一致（都是"贴图不参与尺寸，铺满可用空间"），进表即可 |
| mania | key 图 `mania-key`/`mania-key1D` | 宽 = 列宽（`RelativeSizeAxes=Axes.X, Width=1`）；**高 = 贴图自身 DisplayHeight，不做任何相对/封顶换算**（`osu-framework Sprite.cs:184-185`：`Texture` setter 在 `Size==Zero` 时把 `Size` 设成 `(DisplayWidth,DisplayHeight)`；`LegacyKeyArea` 只在初始化里覆写了 `Width`，从未碰过 `Height`，遗留的就是贴图原生高度） | `LegacyKeyArea.cs:44-57`；`osu-framework` `Sprite.cs:184-185`（`pinned-framework-2026.629.0`） | `ManiaPlayfieldRenderer.ts:391-392` 高度固定 `KEY_STRIP_HEIGHT=36` | **改高度**：`height = nativeDisplayH * gameScale`（不乘列宽/不乘 0.9——官方这里没有相对换算，是纯粹的贴图原生像素高度），宽度不变；无贴图（scale undefined）时保留 `KEY_STRIP_HEIGHT`。**`renderKeyStrips` 每帧按 `pressed` 重新赋值 `sprite.texture`（`:394`）**，`getSkinTextureScale` 必须查**当帧实际选中的那个名字**（`pressed?'mania-key-pressed':'mania-key'`），不能固定查 `'mania-key'` |

## 关键判据：「导入皮肤 vs 默认皮肤」分支信号（要建什么 #3 的落点）

`currentSkin.getTextureScale?.(name)`（`ComposedSkin.getTextureScale`）在元素**真的从谱面层/玩家导入层解析到**时才返回定义值（1 或 2）——`LegacySkinLayer.getTextureScale` 只在 `#findImage` 命中时写缓存（`LegacySkinLayer.ts:136`），`DefaultSkin` 完全不实现这个可选方法。⇒ `getTextureScale(name) !== undefined` 是逐元素级别、可靠、已有基建的"这张贴图来自 legacy 皮肤"判据，不需要新增任何接口。**默认皮肤路径（scale===undefined）恒定保留改动前的几何公式，不读贴图尺寸**——这不是凑数值凑出来的近似，是官方真实架构的镜像（`Skinning/Legacy/*` 只在 legacy 皮肤生效，lazer 默认皮肤走完全不同的类，本仓 `DefaultSkin` 对应的正是"非 legacy"那一侧，天然不吃这条规则）。

验证（osu/taiko 侧）：默认 SVG 贴图原生尺寸已经等于官方基准盒（`osuTextures.ts:17` `DIAMETER=128=OBJECT_DIMENSIONS`；`taikoTextures.ts:9` `NOTE_SIZE=128=circle_piece_size.Y`）——但这不是本票依赖的机制（依赖的是上面的分支判据），只是恰好验证了"就算走新公式，默认贴图在 scale=1 假设下也会算出同一个数"，双重保险。mania 的默认 SVG（`NOTE_WIDTH=80`/`NOTE_HEIGHT=28`）**不**满足这个巧合（`22` 是与贴图尺寸无关独立选的常量），进一步印证「必须靠分支判据、不能靠巧合」这条结论。

## 实现结构

- 新文件 `src/skin/legacyTextureSize.ts`（本票地盘）：导出 `cropTextureToMaxDisplaySize(texture, textureScale, maxDisplaySize)`（逐轴裁切，Pixi `Texture({source, frame})`，与 `CatchPlayfieldRenderer.ts` 里那份逐字同构但独立文件——重复实现，报告里记「待 leader 合并，本票不改 catch 那份」）与 `legacyDisplaySize(texture, textureScale) => {width,height}`。
- `src/modes/osu/skinTextureBridge.ts` / `src/modes/taiko/skinTextureBridge.ts` / `src/modes/mania/skinTextureBridge.ts`：各自新增 `getSkinTextureScale(name)`（读 `currentSkin.getTextureScale?.(name)`，逐字镜像 catch 的 `getSkinTextureScale`）；`getSkinTexture()` 内部在纹理 resolve 之后、写入 `resolved`/`cache` 之前，用 `cropTextureToMaxDisplaySize` 裁一次（osu 传 256，taiko 传 160，mania 不裁——不调用这个函数，直接存原纹理）。
- 三个渲染器：命中圈/鼓点/note 的尺寸计算按上表公式替换，`getTextureScale` 返回 `undefined` 时严格保留原公式（不是"新公式在 scale=1 时凑巧等于原公式"，是显式 if/else 分支）。

## 进度

（每完成一项追加一行）

- 尺寸规则表 + 关键判据写完（advisor 两轮校对，纠正 mania 0.9 措辞与反向箭头措辞）。
- 子 agent 委派完成核心实现：新建 `src/skin/legacyTextureSize.ts`（`cropTextureToMaxDisplaySize`/`legacyDisplaySize`）；
  `src/modes/{osu,taiko,mania}/skinTextureBridge.ts` 各加 `getSkinTextureScale`（osu/taiko 额外做加载期裁切，256/160）；
  `OsuPlayfieldRenderer.ts`/`TaikoPlayfieldRenderer.ts`/`ManiaPlayfieldRenderer.ts` 尺寸公式按表替换。
  产出逐字比对 diff 核对通过（git diff 与 brief 逐行核对，无偏离）。
- `npm run check` 本机跑通，EXIT=0（1921/1921 单测通过，svelte-check/tsc/check-style-blocks 全绿）。
- 云端回归（overlay=osu/taiko/mania/skin，39b + 39c-mania + 39c-catch）：39c-mania 2 条绿；39b 4 条全红
  （命中圈公式正确实现后，8×8 像素的 hitcircle.png 夹具按官方公式算出的直径远小于旧几何直径，
  +20px 偏移采样点落到背景——非实现错误，是官方行为的正确体现，39b 属 05b 道所有，红线不碰，
  已发消息给 leader 请裁定）；39c-catch 3 条红，与 catch 是否在 overlay 内无关（钉到 HEAD 仍红），
  重跑一次仍复现同 3 条，判定为既有环境态问题，已发消息给 leader、不在本票范围内处理。
- 新建夹具 `tests/helpers/skin39d.ts`（PNG 编解码复制自 39b/39c、run-scan 通用化、osu/taiko/mania 三套 .osk/.osz 构造）。
- 新建 4 个 spec：`tests/39d-osu-legacy-texture-sizes.spec.ts`（2 条：非标准尺寸+裁切）、
  `tests/39d-taiko-legacy-texture-sizes.spec.ts`（2 条：非标准尺寸+裁切）、
  `tests/39d-mania-legacy-texture-sizes.spec.ts`（2 条：note 宽高比+key 原生高度，mania 无裁切上限，
  已用 grep 核实 `LegacyNotePiece.cs`/`LegacyHoldNoteHeadPiece.cs`/`LegacyHoldNoteTailPiece.cs`
  零 `WithMaximumSize` 调用，第二条不做裁切测试）、`tests/39d-default-skin-unaffected.spec.ts`
  （3 条：osu/taiko/mania 各一，验证未导入皮肤时仍是改动前的纯几何公式）。
- 下一步：云端跑通这 4 个新 spec（未变异一次绿）→ 每处接线服务器副本拔线 → 单测变异（如适用）→
  视觉验证 ≥3 轮 → 全部收尾、槽位清理、写最终报告。

## 调试记录（新 spec 首跑 8/9 红 → 全绿，逐条根因，供核实方复核）

1. **ResizeObserver 异步纠正画布尺寸**：`Gameplay.svelte` 首次挂载时 `el.clientWidth` 量到的可能
   还不是最终布局尺寸，`renderer.resize()` 在 `ResizeObserver` 回调里追加纠正——测试里 `import
   OszAndStart` 后加 400ms + 一帧settle 再读 `stageBox`。
2. **播放态 seek 会漂移**：`seekToTrackTime` 不暂停时间，游戏继续按真墙钟推进——seek 到物件自己的
   时刻后，taiko/mania 会在截图前就已经判定 miss/滚出屏幕。改用 `tests/39c-catch-gameplay.spec.ts`
   `seekToTrackTimeForScreenshot` 头注释里"暂停后 seek 天然确定"的技巧：Escape 暂停 → 隐藏
   `pause-menu` 遮罩 → 再 seek，此后完全确定。
3. **osu 连击数字打断中心行扫描**：`OsuPlayfieldRenderer.ts` 在圆心叠一个白色连击数字，字号固定用
   旧几何直径*0.4——沿圆心水平扫描会被数字切成两段、量出腰斩的假直径。非默认皮肤两条用例改成往上
   偏移 32px 绕开（且把 overlay 原生尺寸从 60 调大到 150，确保偏移量仍在 overlay 半径内）；默认
   皮肤那条改用「跨度」（最左到最右命中像素，允许中间不连续）而不是「连续游程」，因为默认命中圈
   本身是四层同心圆渐变，任何单一精确色都会被其它层切断。
4. **mania 版式：导入了 skin.ini（即使没有 `[Mania]` 段）不等于「没有导入皮肤」**：前者回落官方
   旧版默认几何（`LegacyManiaSkinConfiguration.cs:67-80`：ColumnWidth=48、HitPosition=124.8，
   **两者都已经是 x768 空间**，不再乘 1.6）；后者才是本仓自己的 90 等宽/`STAGE_BOTTOM_MARGIN+
   HIT_LINE_FROM_BOTTOM` 默认。39d 的三个非默认 spec 都导入了皮肤，之前误用了后一套公式，
   云端量出真实游程中心（572 vs 预测 572.5、y=604 vs 预测 603）后改用前一套公式，精确吻合。
5. **宽判据「与背景不同」会连带扫进邻近的其它 UI 元素**：taiko 默认鼓点左边紧邻一个静态鼓面控件图
   （`drumBody`/`drumRim`/`drumCentre`），同样"与背景不同"，量出近两倍直径；mania 默认音符与它
   正下方贴着判定线的 key strip 同理会连成一片。taiko 改成比对默认贴图的精确颜色（`taikoDon()`
   两层同心圆分别乘 `DON_TINT`，求并集）；mania 音符高度测量改成只扫判定线以上半段再乘 2，key
   高度测量改成先把暂停定格的音符 seek 到屏幕外再截图。
6. **左上角不是安全的背景采样点**：HUD 进度条正好压在那里，采过的"背景色"本身就不是背景——改用
   右下角。
7. 39c-catch-gameplay.spec.ts 的 `pauseGameplay`/`seekToTrackTimeForScreenshot` 与
   `tests/39c-mania-skin.spec.ts` 的默认/旧版列宽推导是这一轮的两处关键参照，均只读不改。

## leader 裁定后续（2026-09-26）

- 已切换显式 overlay（不再整目录带 `src/modes/osu`，排除 `cursorTrack.ts`/`OsuRuleset.*` 给 24c）。
- 已复核：`tests/39c-catch-gameplay.spec.ts`/`tests/39c-skin-manage.spec.ts` 工作树里的改动确认是
  19b（画布诊断监听）/05b（`page.reload()→reloadToSongSelect`）的并发在制品，不是我引入的，未touch。
- 授权范围内开始修 39b 命中圈夹具尺寸（8×8→官方标准）+ 采样点重推 + 39c-catch A/B 对照 + 全量回归面。
- osu 裁切测试的假阳性已修（`beyondCapX` 反证：裁切边界外 20px 处采样，裁切失效时仍会是中心色）——
  server 拔线复测过（mutation B：跳过裁切，2 条测试原先都误判为绿，加反证后需要重新拔线确认）。
- 39b 已修（8×8→128=OBJECT_DIMENSIONS，数值与旧几何公式重合，采样点零改动）；云端 39b 4/4 绿。
- 回归面（overlay=taiko+mania+skin+显式两个 osu 文件，manifest 核对 overlayFiles=91）：39d 新 4 spec、
  39c-mania、gameplay-four-modes/real-input/pause-fail 全绿（35 passed）；`tests/39c-skin-manage.spec.ts`
  同类 8×8 问题（helper `tests/helpers/skin39c-manage.ts:139-141`），leader 授权后已修（同 39b 手法），
  HEAD+overlay 与纯 HEAD 各跑一次都 5/5 绿（`tests/` 不受 `overlay` 影响，纯 HEAD 场景下
  helper 已是新尺寸但 src/ 是旧公式，天然兼容，不是真正的双向验证但按裁定跑过了）。
- 39c-catch A/B 对照：纯 HEAD ×2（15/15、15/15）、HEAD+overlay ×2（15/15、15/15）全绿——此前偶发的
  3 条红**不是**我的 src/skin 改动带坏的（A/B 已排除）；但「环境态偶发（并发负载）」这个说法
  **没有证据支撑，已撤回**（leader 2026-09-26 指出）。更可能的成因：`tests/39c-catch-gameplay.spec.ts`
  当时是共享文件、由 19b 持续在制（`<leader-scratch>/resume-2026-09-24/RESTART-RULES.md` 归属表：
  「39c-catch 测试轮（7g 完成；7h 2026-09-26 在改）」），我第一次跑红的时间点（`.tmp/39d-r1-reg.log`
  mtime 2026-09-25 20:05、`.tmp/39d-r1-catchcheck.log` 20:10）很可能撞上了 7g 修复轮中途的半成品状态，
  而不是环境负载——19b 的核实方已经独立证实"19b 侧同样的 4 条红是这个原因"，本票没有能力回溯出
  当时那个半成品版本的精确 md5（该文件全程未提交，没有存过中间状态的快照，只有 mtime 这类间接证据）。
  我后续 A/B 全绿的 4 次跑（`.tmp/39d-abA1/abA2/abB1/abB2.log`，最后一次 mtime 2026-09-26 11:55）
  用的都是同一份**已经稳定**的 `tests/39c-catch-gameplay.spec.ts`（当前文件 md5
  `9a5be736fed08247547eef78873f43de`，2026-09-26 17:38 复核时仍是这个值）——这份证据只能证明
  "现在" 这份稳定版本在两种 overlay 下都绿，不能反过来证明"之前那次红"的根因，根因判断以 19b
  核实方的独立结论为准，不是本票自己验证出来的。
- changedExistingAssertions：
  1. `tests/39b-imported-skin-gameplay.spec.ts` hitcircle/hitcircleoverlay/approachcircle 8×8→128×128，
     数值不变（128=2×OBJECT_RADIUS，新旧公式在此尺寸下重合），采样点/断言零改动。
  2. `tests/helpers/skin39c-manage.ts` 同上，同一处理。
- 下一步：taiko/mania 剩余拔线变异（formula/无裁切）→ 重跑 osu 裁切拔线确认反证生效 → 视觉验证
  ≥3 轮 → npm run check → 收尾报告。

## 收尾（2026-09-26）

- 拔线变异全部补完，逐条精确红：
  - osu 公式（`legacyCircleElementSize` 恒回落 fallback）→ 两条 osu 用例全红。
  - osu 裁切（跳过 `cropTextureToMaxDisplaySize`）→ 只有裁切用例红，非标准尺寸用例仍绿。
    **过程中发现并修了两次真实的测试假阳性**（见下）。
  - taiko 公式（`drumBaseSize` 恒回落 `diameter`）→ 两条 taiko 用例全红。
  - taiko 裁切（跳过裁切）→ 只有裁切用例红，非标准尺寸用例仍绿。
  - mania tap 公式（高度恒回落 `TAP_HEIGHT`）→ 只有 tap 用例红，key 用例仍绿。
    **过程中发现并修了一次真实的测试假阳性**（见下）。
  - mania key 公式（高度恒回落 `KEY_STRIP_HEIGHT`）→ 只有 key 用例红，tap 用例仍绿。
- **测试假阳性修复记录（拔线变异揪出的，不是实现问题）**：
  1. osu/taiko 裁切测试原来只查"裁切边缘内部是不是中心色"——**中心色区域的渲染尺寸在"裁切"与
     "整图等比缩放"两种情形下代数上完全相同**（详见两个 spec 文件里的大段头注释），单独测它测不出
     裁切有没有真的生效。改成扫描一个足够宽的区域，断言边框色**一次都不出现**，才是能分辨"裁切"
     与"缩放"的证据。
  2. mania tap 用例原来 NOTE_H/NOTE_W=20/40=0.5，算出的期望高度（≈21.6px）与旧写死值
     TAP_HEIGHT=22 数值上太接近（因为发现 mania 版式其实是 legacy 默认 48 宽，不是本仓无皮肤默认
     的 90 宽，widthBasis 比最初以为的小），拔线变异测不出来。改成 NOTE_H/NOTE_W=60/40=1.5，
     期望值与旧写死值明显拉开距离。
- 视觉验证 3 轮，每轮独立目录（`.tmp/39d-shots/round-A|B|C`），预测先写进本文件再看图：
  - Round A（`round-A/`）：非标准尺寸 + 裁切共 6 张——osu 命中圈见嵌套双色方块（overlay 明显小于
    body）；osu 裁切见纯绿色方块、边框洋红色完全不可见；taiko 见 DON_TINT 染色方块；taiko 裁切见
    深蓝方块（CENTER_RGB×DON_TINT 算出来的颜色，边框黄色完全不可见）；mania tap 见明显比默认高的
    洋红条；mania key 见 4 条统一绿色、比 tap 场景里的默认 key 明显更高。全部符合预测。
  - Round B（`round-B/`）：默认皮肤（未导入）4 张——osu 是正常的多层同心圆渐变命中圈（不受影响）；
    mania note/key 都回到写死的矮尺寸。**一处离题观察**：taiko 默认鼓点视觉上是直角方块而非
    圆形（`taikoDon()`理论上用 SVG `circle()` 画），但这是 `src/skin/svg/taikoTextures.ts`
    （本票完全未碰的文件）的既有产出，不是本票引入的回归，只记录不处理，交 leader 判断要不要另开
    DEBTS。
  - Round C（`round-C/`）：把 Round A 的 6 个 + Round B 的 4 个测试在**独立的第三次云端运行**里
    重新跑一遍、重新截图——像素级与前两轮一致，确认不是偶发。
  - 截图证据保留在测试文件里：新增 `writeVisualPng()`（不用 `test.info().attach()`——实测通过的
    测试不会把附件写进 `test-results/`，云端 `scp -r test-results` 拉不回本机；改成 `fs.
    writeFileSync` 直接写文件，天然会被整份拉回），核实方可以直接复用同一份 spec 重新截图看，
    不用另外搭截图脚本。
- `npm run check`：本机 EXIT=0，1931/1931 单测通过，svelte-check 0 errors 0 warnings。
- 新 DEBTS（登记表由 leader 维护，这里只列出内容，待 leader 落表）：
  1. osu 滑条球（`sliderb`/`sliderb-nd`/`sliderb-spec`）未接入按显示尺寸画——贴图可解析
     （`legacyNames.ts:35`），裁切上限应为 384（`MAX_FOLLOW_CIRCLE_AREA_SIZE`），但 `DrawableSliderBall`
     的 CS 缩放具体应用行号未定位，贸然实现是推断不是源码钉死，未做。
  2. osu 反向箭头（`reversearrow`）未接入——裁切上限 256，同命中圈复用同一 helper 成本不高，
     本轮未点名不在范围内。
  3. osu 转盘（`spinnerdisc`/`spinnerring`/`spinnerglow`）——官方是完全不同的 `scaleContainer`+
     `SPRITE_SCALE`+进度动画架构，不是"贴图尺寸+固定上限"这个模式，需要单独一票研究 `SPRITE_SCALE`
     常量值后移植。
  4. taiko overlay（`taikohitcircleoverlay`）完全缺失——本仓 taiko 目前只有底色一层，新增需要
     `legacyNames.ts` 新映射 + 新默认 SVG + 新 Sprite 对象 + 独立视觉验证，超出本票"尺寸"范围。
  5. taiko 大鼓贴图查找（`taikobighitcircle`/`taikobighitcircleoverlay`）从未尝试——`isStrong`
     时尺寸公式已经自动放大（复用同一行代码），但纹理查找恒用 `taikohitcircle`，没有单独为大鼓
     查一遍 `taikobig` 前缀，是贴图完整性缺口，与本票尺寸公式正交。
  6. mania `WidthForNoteHeightScale` 已被 `legacyManiaSkinDecoder.ts:197` 解析进
     `LegacyManiaSkinConfig`，但未接进 `src/modes/mania/maniaSkinConfig.ts`/渲染器（`grep` 零命中，
     已核实非本票引入），本票 mania 音符高度公式按 `?? DrawWidth`（即 `?? widthBasis`）处理。
- D12（`.scratch/DEBTS.md`）：osu/taiko/mania 三模式按贴图显示尺寸画的核心公式与裁切均已落地、
  有拔线证据、有视觉证据，建议 leader 核销 D12，改登记上面 6 条新 DEBTS 作为后续票。
