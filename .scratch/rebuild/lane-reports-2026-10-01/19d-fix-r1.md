# 19d 号票 实现轮 1（catch 接盘堆叠与清盘）

依据：`<repo>/<leader-scratch>/resume-2026-09-24/lane-19d.md` +
`.scratch/rebuild/issues/19d-catch-plate-stack.md` + `.scratch/rebuild/spec.md` §1.5 故事 89/90
（F-CATCH-022/023）+ DEBTS D26。

开工前状态：`git status --porcelain` 显示工作树是 19b 提交（`a03e121`）之后的干净状态，`src/modes/catch/**`
无未提交改动，从零开始。

## 规则表（每行出处；`git show pinned-b11b274d:<path>` 只读核对，2026-09-27）

### 1. 接住后放到盘上

| 规则 | 数值/公式 | 出处 |
| --- | --- | --- |
| 只有 Fruit / Banana / Droplet 会被放上盘（TinyDroplet 恒不放） | `getCaughtObject` 对 `TinyDroplet` 返回 `null`，`placeCaughtObject` 里 `if (caughtObject == null) return` | `Catcher.cs:333-347`（`getCaughtObject`）、`:308`（`placeCaughtObject` 早退） |
| 放盘物件整体缩小到 0.5 倍 | `caught_fruit_scale_adjust = 0.5f`，`caughtObject.Scale *= caught_fruit_scale_adjust` | `Catcher.cs:82`（常量）、`:313`（应用） |
| 放盘容器整体位置修正 | `caughtObjectContainer`：`Anchor=TopCentre, Origin=BottomCentre, Y=-5`（相对接盘再往上偏移 5px，"更好地贴在盘子上方"） | `Catcher.cs:155-160` |
| 放盘容器整体反向抵消接盘缩放 | 每帧 `caughtObjectContainer.Scale = new Vector2(1/Scale.X)`（`Scale` 是接盘自己随 CS 变化的缩放，抵消掉后放盘物件的视觉尺寸只受 0.5 那个专属系数控制，不随 CS 二次缩放） | `Catcher.cs:288` |
| 初始堆叠位置 | `position = (fallingObject.X - catcherX, 0)`（Y 从 0 起，只有真的和别的物件碰撞才会被往上推） | `Catcher.cs:207`（`OnNewResult` 调用处：`computePositionInStack(new Vector2(palpableObject.X - X, 0), ...)`） |
| **堆叠防碰撞抖动**（逐条随机横向错开、纵向堆高） | `lenience_adjust=10/OBJECT_RADIUS(64)=0.15625`；`adjustedRadius=displayRadius*lenience_adjust`；`checkDistance=adjustedRadius²`；只要新位置与盘上任一已有物件的欧氏距离平方 `<checkDistance`，就循环：`position.X += RNG.NextSingle(-adjustedRadius,adjustedRadius)`（横向抖动，可正可负）、`position.Y -= RNG.NextSingle(0,5)`（纵向恒向上堆，0-5px） | `Catcher.cs:317-331`（`computePositionInStack`） |
| **随机源 = 不可复现**——**逐字核对过，不是猜测** | `RNG` 是 `osu.Framework.Utils.RNG`，内部 `private static readonly Random random = new Random()`——**无种子、进程级共享、每次运行结果不同**，不是本仓其它地方见过的 `StatelessRNG`（那个才是按 `RandomSeed` 可复现的）。官方本身对"堆叠抖动的具体像素位置"就没有做回放确定性保证——只有"这一刻盘上有几个物件、分别缩小到多大"是确定性的（由判定序列决定），**具体错开到哪个像素不是**。⇒ 本仓照官方语义实现：抖动源用 `Math.random()`（非确定、非跨局一致），**不追求 seek/回放时抖动像素位置复现**，只追求"盘上物件的数量/身份/缩放在 seek 到某一刻时精确对应"（issue 验收条件 2 的"堆叠数量"，不是"堆叠像素坐标"） | `osu-framework` `osu.Framework/Utils/RNG.cs:13`（`private static readonly Random random = new Random();`，无参数构造 = 系统熵源播种，非确定） |
| Droplet 放盘后立即弹开（永不真正堆叠） | `CaughtDroplet.StaysOnPlate => false`；`placeCaughtObject` 里 `if (!caughtObject.StaysOnPlate) removeFromPlate(caughtObject, Explode)`——放上去的那一帧立刻走单独一份 Explode 动画飞走 | `CaughtDroplet.cs:9`、`Catcher.cs:314-315` |
| Fruit / Banana 放盘后正常堆叠 | `CaughtObject.StaysOnPlate` 基类默认 `true`，两者都没覆写 | `CaughtObject.cs:29` |

### 2. 连击收尾清盘（炸开 / 掉落）

| 规则 | 数值/公式 | 出处 |
| --- | --- | --- |
| 触发时机 = "下一个物件开始新连击"那一刻的**上一个**物件，不是"当前物件自己是不是新连击" | `UpdateComboInformation`：只有当**当前**物件 `NewCombo\|\|lastObj==null\|\|lastObj is BananaShower` 成立时，才把 `lastObj.LastInCombo=true`——`lastObj` 是这次判定的对象的**前一个**，本票消费的是 `hitObject.LastInCombo`（当前判定对象自己是不是"某个连击组的最后一个"，这个标记是**它自己被判定时**已经提前定好的，不是在判定时反向计算） | `osu.Game/Rulesets/Objects/Types/IHasComboInformation.cs:85-101`；catch 覆写版本同逻辑再排除 BananaShower 自身，`osu.Game.Rulesets.Catch/Objects/CatchHitObject.cs:155-172` |
| **全谱面最后一个物件永远不会 LastInCombo=true——逐字核对过，反直觉但是官方真实行为** | `BeatmapProcessor.PreProcess()`（`UpdateComboInformation` 的唯一调用点）只在**遍历到下一个物件**时才回填上一个物件的 `LastInCombo`；循环结束后最后一个物件没有"下一个"来触发这次回填，也没有任何收尾特判 | `osu.Game/Beatmaps/BeatmapProcessor.cs:20-29`（`PreProcess` 全文，逐行确认无收尾特判） |
| 本仓等价推导（`comboColourIndex` 已经是官方 `ComboIndex` 同源实现——本票只需要在它的基础上派生，不重新实现 combo 分组） | `isLastInCombo(i) = (i+1 < objects.length) && objects[i+1].comboColourIndex !== objects[i].comboColourIndex`——**故意不包含 `i===objects.length-1` 这个分支**，与上一行的反直觉行为对齐 | 本仓 `convert.ts` 现有 `comboColourIndex` 字段（19b 之前的票已验证过与官方 `ComboIndex` 同步递增） |
| 命中收尾 ⇒ 炸开；漏接收尾 ⇒ 掉落；Banana 收尾恒炸开（不管命中漏接） | `ShouldExplodeFor` 默认 `result.IsHit`；`CatchBananaJudgement` 覆写恒 `true` | `CatchJudgement.cs:18`、`CatchBananaJudgement.cs:13` |
| 清盘范围 = 当前盘上全部物件（不分是哪个物件触发的） | `clearPlate` 一次性 `SaveState` 全部 `caughtObjectContainer.Children`、`Clear(false)`、逐个转成 `droppedObjectTarget` 的独立对象再各自播动画 | `Catcher.cs:339-361`（`clearPlate`） |
| 掉落（Drop）动画 | 位移：`Y += 75`，750ms，`Easing.InSine`；同时 `FadeOut(750ms)` | `Catcher.cs:369-372` |
| 炸开（Explode）动画 | ① 先转换到 dropped 层坐标系算出 `originalX`（相对接盘容器缩放后的水平偏移）；② `Y-=50`（250ms,`OutSine`）接 `Y+=50`（500ms,`InSine`）——上抛再落回，总 750ms；③ 同时 `X += originalX*6`（1000ms，无 easing 参数=`Easing.None` 线性）——往"原来那一侧"甩得更远（`originalX` 符号决定甩向哪边）；④ `FadeOut(750ms)`（750ms 时已透明，X 位移仍会跑到 1000ms，但看不见了） | `Catcher.cs:374-380` |
| 动画结束后的生命周期收尾 | `d.LifetimeStart = Clock.CurrentTime; d.Expire();`——供回放倒放时正确处理 | `Catcher.cs:383-384` |

### 3. seek / 回退

| 规则 | 出处 |
| --- | --- |
| `OnRevertResult`：把 `caughtObjectContainer` 与 `droppedObjectTarget` 里**匹配这个判定的 HitObject** 的条目**原样移除**（`RemoveAll(d => d.HitObject == result.HitObject, false)`），不重放动画、不重新计算堆叠——回退后"盘上还剩什么"由"还剩哪些 `OnNewResult` 没被撤销"直接决定，不是重新跑一遍堆叠算法 | `Catcher.cs:257-268` |
| 本票落地口径：seek 到某一刻时，盘上数量与身份必须与该刻 `OnNewResult` 累积调用序列（减去被回退的那些）精确对应；**不要求**堆叠的横纵坐标跟回放一致（第 1 节已经证明官方自己都做不到，`RNG` 无种子） | 综合上两节 |

### 4. hit lighting（HitExplosion）

| 规则 | 数值/公式 | 出处 |
| --- | --- | --- |
| 触发条件 | 只在 `result.IsHit` 分支内，`if (hitLighting.Value) addLighting(...)`——漏接不触发；触发时机与放盘同一帧 | `Catcher.cs:210-211` |
| 设置项 | `OsuSetting.HitLighting`，本仓 `src/settings/schema.ts` **grep 零命中**——没有对应开关（05b 只读，不新增）。官方默认值 `true`（`OsuConfigManager.cs:146` `SetDefault(OsuSetting.HitLighting, true)`）。**本票按这个默认值实现成恒开，不加设置项**，由 leader 决定要不要另开设置票 | `OsuConfigManager.cs:146`；本仓 `grep -rn hitlighting src/settings/schema.ts` 零命中（2026-09-27 实测） |
| 视觉：位置/缩放/颜色 | `X=entry.Position`（判定点相对接盘的横向偏移，即 `positionInStack.X`）；`Scale=entry.HitObject.Scale`（命中物件自身缩放，不是放盘后的 0.5 倍那份）；颜色取物件 `AccentColour`（= 连击色，本仓 `comboColourTint`/`fallbackKindColour` 同一套） | `DefaultHitExplosion.cs:56-59`（`Animate`） |
| 视觉：动效——**官方用 GPU 高斯发光（`EdgeEffect`/`Glow`），本仓按"照结构不照像素"降级**，不做像素级模糊，用叠加的半透明圆/椭圆近似同一套时序 | `largeFaint`：`Size 0.8→4,1`（横向拉伸 5 倍）250ms×2=`duration*2`=800ms 内 `FadeOut`，`ResizeTo` 用 400ms `OutQuint`；整体 `FadeInFromZero(50ms)` 再 `FadeOut(400ms,Out)`——本仓落地成一个"闪一下"的圆形/椭圆 sprite，50ms 淡入、400ms 淡出，总时长约 450ms | `DefaultHitExplosion.cs:63-90`（`applyTransforms`，`duration=400`） |
| 视觉：方向性抖动——**这条是确定性的，随机源与堆叠抖动不同**，逐字核对过 | `directionalGlow1/2.Rotation = StatelessRNG.NextSingle(-15,15,randomSeed,4/5)`——`StatelessRNG` 按 `randomSeed=entry.HitObject.RandomSeed=(int)StartTime` 播种，**可复现**（与本仓已有的香蕉配色随机同一条纪律：`nextInt(count, Math.trunc(timeMs))`） | `DefaultHitExplosion.cs:73-75`；`randomSeed` 定义见 `CatchHitObject.cs:146`（`RandomSeed => (int)StartTime`） |
| 本票落地口径 | 位置/缩放/颜色/触发条件精确复刻；发光动效结构近似（一次性淡入淡出的光斑，约 450ms，颜色跟随命中物件连击色）；方向性抖动用本仓已有的 `nextInt`/`StatelessRNG` 等价实现（按 `Math.trunc(startTime)` 播种），保持"确定性、可拔线测试"这条关键约束，不需要追求两条发光条的精确旋转角度 | 综合上述 |

### 5. CatchComboDisplay（catch 专属连击显示）

- **结论：不做**。`spec.md` 全文 grep `combo.*display`/`连击.*数字`/`连击.*显示` 只命中 39e 票面里"连击数改用皮肤自带数字图集"（`.scratch/rebuild/issues/39e-skin-number-fonts.md:6`）——那是**皮肤字体**范围，不是"catch 专属浮动连击计数器该不该单独实现"。`spec.md` §1.5 故事 89/90 全文没有提到浮动连击数字。官方 `CatchComboDisplay` 只是把通用 `LegacyComboCounter` 平移到接盘正上方（`CatcherArea.cs:66-71`：`Margin={Bottom=350f}, X=CatchPlayfield.CENTER_X`），本仓连击数已经是"通用 DOM HUD"（沿用票面原话），换成接盘上方浮动数字属于纯观感的位置调整、没有 spec 故事撑腰——按 lane doc"默认不做，除非 spec 有明确故事"的裁定，本票不实现。

### 6. 层序（在 19b 三层基础上插入，逐层出处）

官方完整层序（`CatchPlayfield.cs` 外层 + `CatcherArea.cs` 内层 + `Catcher.cs` 最内层，`AddRangeInternal`/`Children` 数组顺序 = 渲染顺序，越后越靠上）：

1. `droppedObjectContainer`（掉落/炸开中的物件） — `CatchPlayfield.cs:68`
2. `Catcher.CreateProxiedContent()`（= `caughtObjectContainer` 的代理，盘上堆叠） — `CatchPlayfield.cs:69`（`CreateProxiedContent` 定义于 `Catcher.cs:174`）
3. `HitObjectContainer.CreateProxy()`（下落中的果实/水滴/香蕉——= 19b 已有的 `objectsLayer`） — `CatchPlayfield.cs:70`
4. `CatcherArea`：
   - `catcherContainer`→`Catcher`：`body`（接盘贴图，= 19b 已有的 `catcherLayer`）早于 `hitExplosionContainer`（本票新增） — `Catcher.cs:151-160`（`InternalChildren` 数组顺序）
   - `CatcherTrails`（= 19b 已有的 `trailsLayer`，在 `catcherContainer` 之后） — `CatcherArea.cs:59-60`
   - `comboDisplay`（第 5 节已裁定不做）

⇒ 本票在 19b 固定三层 `objectsLayer<catcherLayer<trailsLayer` 基础上插成 **6 层**（PixiJS `stage` 子容器，从下到上）：

```
droppedLayer < plateStackLayer < objectsLayer(19b) < catcherLayer(19b,仅接盘贴图) < hitExplosionLayer < trailsLayer(19b)
```

**M9A/M9B 是 19b 的哪两条层序守护，本票必须保持精确红**：`grep -n "M9A\|M9B" .tmp/19b-*.md` 待实现阶段查一遍具体断言内容，写清楚保持红的证据（不是假设"没碰就还红"）。

## 待做（按票面验收 1-4 + lane doc 1-6）

- [ ] 落地层序（6 层容器，droppedLayer/plateStackLayer/hitExplosionLayer 新增，M9A/M9B 保持精确红）
- [ ] 盘上堆叠：数据结构（CaughtEntry：物件种类/贴图/颜色/位置/缩放/hyperdash标记）+ `computePositionInStack` 等价实现（随机抖动用 `Math.random()`，写清不可复现）
- [ ] 清盘触发：`isLastInCombo` 派生 + explode/drop 判定（Banana 恒 explode）
- [ ] Drop/Explode 动画（位移/淡出时长与缓动照官方数值）
- [ ] hit lighting（结构近似的发光斑 + 确定性方向抖动）
- [ ] seek/回退：`OnRevertResult` 等价的精确移除
- [ ] 导入皮肤时盘上果实贴图跟随（复用现有 texture 选择逻辑）
- [ ] 新 spec + 夹具（`tests/19d-*.spec.ts`、`tests/helpers/catch19d*.ts`）
- [ ] 视觉 ≥3 轮
- [ ] 回归面（19b/39c-catch/four-modes/pause-fail/real-input）
- [ ] 新 spec ≥4 道×≥3 轮零红
- [ ] `npm run check` 0 红

## 进度记录（每完成一项追加一行）

## 2026-09-30 本机续作

**开工前状态更正**：本文件第 1 节说「从零开始，`src/modes/catch/**` 无未提交改动」——这是错的。
`git diff --stat -- src/modes/catch/CatchPlayfieldRenderer.ts` 显示 +594/-10（本轮续作前），核心
六层容器/7 个纯函数/三套对象池/`updateCatchStackAndDrops` 全部已经在树里，是上一个被暂停的实现轮
（委派 coder）产出的、从未逐行核对过。本轮从 `git diff` 现状开始复核，不重写。

### A. 规则表订正（见 `.tmp/19d-plan-r1.md` 文件末尾「2026-09-30 订正」小节，本文件不重复全文）

`git show pinned-b11b274d:<path>` 逐行核对（`$OW_REF_ROOT/osu`，HEAD 已确认 = `b11b274d1c...`，
与 tag 一致）：

- `BananaShower.cs:14`：`public override bool LastInCombo => true;`——逐字核对，行号准确。
- `CatchBeatmapProcessor.cs:55-56`：`if (obj.LastInCombo && obj.NestedHitObjects.LastOrDefault() is
  IHasComboInformation lastNested) lastNested.LastInCombo = true;`——逐字核对，行号准确。
- 结论：「全谱面最后一个物件永远不会 LastInCombo」只对 Fruit/JuiceStream（及其嵌套 Droplet/
  TinyDroplet）成立，**谱面以 banana shower 收尾时不成立**——已确认 `Fruit.cs`/`Droplet.cs`/
  `TinyDroplet.cs`/`JuiceStream.cs` 均未覆写 `LastInCombo`，只有 `BananaShower` 覆写。
- **生产代码已修复**：`src/modes/catch/CatchPlayfieldRenderer.ts` 的 `isLastInCombo`——
  `if (!next) return false` 改成 `if (!next) return objects[index]!.kind === 'banana'`。
  修复前的行为：谱面以 banana shower 收尾时，最后一个 banana 永远不会触发清盘，盘上残留的
  果实/水滴会一直卡在盘上直到游戏结束——真实功能缺陷，不是纸面推导。
- 附带订正一处出处引用：原注释「+ CatchHitObject.cs:155-172」不准（155-172 实际跨
  `ApplyDefaultsToSelf` 尾部到 `UpdateComboInformation` 开头，`UpdateComboInformation` 真实定义在
  `:158-182`）；已在代码注释里改成准确引用（`IHasComboInformation.cs:88-107` 的共享机制 +
  `CatchBeatmapProcessor.cs:55-56` 的嵌套传播，两步分开引用，不再混成一步）。

### B. 逐行核对：发现并修复的真实缺陷

| # | 位置 | 官方出处 | 判定 | 修复 |
| --- | --- | --- | --- | --- |
| B1 | `isCatchable` 排除 `tinyDroplet` | `Catcher.cs:405-421`（`getCaughtObject`，**原注释引用的 333-347/308 两处行号都是错的**，逐字核对过）——`switch(source){case Fruit:...;case Banana:...;case Droplet:...;default:return null;}` 是 C# 类型模式匹配，`case Droplet:` 同时匹配 `Droplet` 与其子类 `TinyDroplet`（`TinyDroplet.cs:9` `class TinyDroplet : Droplet`），**不会**对 tinyDroplet 返回 null。`DrawableTinyDroplet:DrawableDroplet:DrawablePalpableCatchHitObject` 确认它完整参与 `OnNewResult` 的放盘/hit lighting 分支。 | **真实缺陷**：tinyDroplet 命中后应该像 droplet 一样立即弹开（`CaughtDroplet.StaysOnPlate=>false` 对两者同一分支生效）+ 触发 hit lighting（`addLighting` 不按种类过滤）。原实现完全跳过 tinyDroplet，两者都没有。 | `isCatchable` 加入 `'tinyDroplet'`；`if (o.kind==='droplet')` 分支扩成 `if (o.kind==='droplet'\|\|o.kind==='tinyDroplet')`。 |
| B2 | hit lighting 的 `localOffsetX` 重新用 `o.x - ruleset.catcherX` 算 | `Catcher.cs:218-224`：`computePositionInStack` 只调用一次，同一个（含抖动的）`positionInStack.X` 同时喂给 `placeCaughtObject` 与 `addLighting`。 | **真实缺陷**：原实现在放盘逻辑里算出抖动后的 `x`（存进 `entry.localOffsetX`），但在下面单独的 hit lighting 分支里**重新算了一遍**未抖动的候选 X——一旦 `computePositionInStack` 因为盘上已有同位置物件而触发抖动，hit lighting 的横向位置就会和它标记的那个物件的真实盘上位置对不上。 | 把 hit lighting 的生成合并进放盘逻辑同一个 `if` 块，直接复用已经算好的 `x`（等于 `entry.localOffsetX`），删除重复计算。 |
| B3（防御性，非可达缺陷） | `clearFadeAlpha` 只夹了下限 | 与 `dropOffsetY`/`explodeOffsetY`/`explodeOffsetX`/`hitLightingAlpha` 的双端夹取风格不一致——`elapsedMs<0` 时会算出 >1（例如 -750 → 2）。 | 生产不可达：`droppedEntries`/`hitLightingEntries` 的 `startTimeMs` 固定等于 `o.judgedAtMs`，`o.judged` 恒说明 `o.judgedAtMs<=trackTimeMs`（`CatchRuleset.ts` seek 头注释），渲染时 `elapsed` 不会是负数。仍然补齐上限，消除防御性写法不一致。 | `return Math.min(1, Math.max(0, 1 - elapsedMs / 750))`。 |

**逐条核对过、判定「已经是对的、不需要动」的部分**（避免下一个人重新怀疑一遍）：

- `shouldExplodeOnClear`：`CatchJudgement.cs:18`（`:18` 行号准确）+ `CatchBananaJudgement.cs:13`
  （`:13` 行号准确）——banana 恒 true、其余按 `isHit`，`CatchDropletJudgement`/`CatchTinyDropletJudgement`
  都没有覆写 `ShouldExplodeFor`，同一份基类逻辑天然覆盖 droplet/tinyDroplet，不需要额外分支。
- easing 下标：`storyboard/easing.ts` 的 `EASING_FUNCTIONS` 数组逐个数过——`15=InSine`
  （`1-cos(t*pi/2)`）、`16=OutSine`（`sin(t*pi/2)`）、`1=Out`（`t*(2-t)`）三个下标全部核对准确，
  `applyEasing(easing,time)` 签名匹配。
- `dropOffsetY`/`explodeOffsetY`/`explodeOffsetX`/`hitLightingAlpha` 的公式、时长、分段点逐一
  对照 `Catcher.cs:369-380` 与 `DefaultHitExplosion.cs:83-97` 手算验证，与源码一致（数值见下方
  单测）。
- 层序（六层 `addChild` 顺序）：`droppedLayer<plateStackLayer<objectsLayer<catcherLayer<
  hitExplosionLayer<trailsLayer`——19b 固定的三层 `objectsLayer<catcherLayer<trailsLayer` 相对顺序
  未被打乱（新层只插在前后，不插在三者之间），`tests/19b-catch-dash-afterimage.spec.ts:597` 那条
  D19 像素测试（暂停在物件判定前 1ms，此刻不会有任何 19d 新增的 plate/dropped/hitLighting 条目，
  三个新层全空、不产出任何像素）静态核对不受影响；M9A/M9B（19b 核实报告里对 objects/catcher 与
  catcher/trails 两对相对顺序的拔线守护）依赖的正是这条相对顺序不变——本机没有浏览器，无法重跑
  云端拔线，这条只做到静态代码核对，见下方「待云端」。
- `caughtObjectContainer.Scale=1/Scale.X`（官方用于抵消接盘自身 CS 缩放对盘上物件的二次影响，
  `Catcher.cs:288`）在本仓不需要对应实现：本仓 `plateStackLayer`/`droppedLayer` 直接挂在 `stage`
  下（不是挂在某个"接盘缩放过的父容器"下面），`kindRadius`/`texturedKindSize` 已经是绝对
  osu!px 尺寸，乘 `transform.scale*0.5` 就是最终屏幕尺寸——官方需要抵消的"父容器缩放"在本仓的
  扁平坐标架构里根本不存在，不加这一步反而是对的（不是漏做）。
- Droplet/TinyDroplet 的 `hyperDashTarget`：官方候选集用 `h is Fruit || (h is Droplet && h is not
  TinyDroplet)`（`CatchBeatmapProcessor.cs:215`），Fruit 与**普通** Droplet 都可能是 hyperdash
  源、只有 TinyDroplet 恒排除——本仓 `convert.ts` 已经这样做（19d 之前的既有实现），
  `isHyperDashFruit:o.hyperDashTarget!==null` 直接读这个既有字段，不需要 19d 自己重新判断种类。
- seek 撤销：三个数组的 `judged===false` 过滤 + 对 `processedJudgements` 整个 Set 的二次扫描
  （补"条目已自然到期但标记未清"这个缺口）逐一走过场景推演，行为正确，未发现问题。
- 清盘检查与放盘检查同帧顺序（先放盘、后清盘）——同一个物件既是"这次新接住的"又是"触发清盘的
  那个"时，会先进 `plateEntries` 再被同一次清盘扫到，与官方 `placeCaughtObject` 早于
  `if(HitObject.LastInCombo)` 分支的顺序一致，逐场景推演确认。

### C. 单测 + 变异

**新文件** `src/modes/catch/CatchPlayfieldRenderer.plateStack.test.mts`——8 个导出纯函数
（`computePositionInStack`/`isLastInCombo`/`shouldExplodeOnClear`/`dropOffsetY`/`clearFadeAlpha`/
`explodeOffsetY`/`explodeOffsetX`/`hitLightingAlpha`；票面说"7 个"，`computePositionInStack` 因为
用 `Math.random()` 单独按统计不变量测，全部一起数是 8 个），32 条断言全绿：
`node --test src/modes/catch/CatchPlayfieldRenderer.plateStack.test.mts` → `pass 32 fail 0`。

浮点注意事项：`Math.sin`/`Math.cos` 在 t=0/1 边界不保证恰好是 0/1（例如 `1-cos(pi/2)` 实测是
`0.9999999999999999`），涉及 easing 的断言统一用 `assertClose`（容差 1e-9）而不是 `strictEqual`；
纯线性/多项式（`Out=t*(2-t)`）的断言仍用 `strictEqual`，两类分开处理不是偷懒放宽断言。

**变异**（工作树一个字节都没有为变异改过——只在 `.tmp/19d-mut/`，`src/` 整棵拷贝，靠嵌套在项目
内让 `pixi.js` 等 npm 依赖沿目录树往上解析到真实 `node_modules`，不需要 symlink）：9 处变异，
每处改完立即跑单测、再从 `.tmp/19d-mut/CatchPlayfieldRenderer.pristine.ts` 还原，逐个记录：

| 变异 | 改法 | 结果 |
| --- | --- | --- |
| M1 | `computePositionInStack` 的 `while(...)` 条件改成 `while (false)`（禁用防碰撞抖动） | RED，2 条（"从不碰撞"两条不变量测试） |
| M2 | `isLastInCombo` 的 `if (!next) return objects[index]!.kind==='banana'` 改回 `return false`（还原成修复前的行为） | RED，1 条（"banana 恒 true"） |
| M3 | `isLastInCombo` 的 `!==` 改成 `===`（翻转比较） | RED，4 条 |
| M4 | `shouldExplodeOnClear` 的 `kind==='banana'?true:isHit` 改成 `isHit`（去掉 banana 特判） | RED，1 条（"即使是 miss"） |
| M5 | `dropOffsetY` 的常数 75 改成 50 | RED，3 条 |
| M6 | `clearFadeAlpha` 去掉刚补的上限夹取 | RED，1 条（"t<0 夹在 1"） |
| M7 | `explodeOffsetY` 第一段常数 -50 改成 -40 | RED，2 条 |
| M8 | `explodeOffsetX` 的乘数 6 改成 5 | RED，3 条 |
| M9 | `hitLightingAlpha` 去掉 `elapsedMs<0` 提前返回 0 的分支 | RED，1 条（"负的 elapsedMs 恒 0"） |

9/9 变异全部至少命中一条测试（每条命中日志见 `/tmp/mut_out_<name>.log`，本机 `.tmp` 之外的临时
目录，不受"不许整目录删 `.tmp`"约束，也不是共享目录）。变异结束后 `diff` 确认
`.tmp/19d-mut/src/modes/catch/CatchPlayfieldRenderer.ts` 与 `pristine.ts` 完全一致（已还原）。

### D. 待云端（云端恢复后逐条执行；本机只写完，没跑过）

**新增 spec**：`tests/19d-catch-plate-stack.spec.ts`（6 类共 8 条用例）+
`tests/helpers/catch19d-fixtures.ts`（7 个夹具构造函数）。所有夹具都让接盘留在默认 x=256 不动，
用"物件是否落在 256 附近"控制接住/漏接，不发送任何移动输入——与既有 catch 夹具同一手法。

1. **首次整份跑通**（未变异基线，必须先绿才能谈拔线）：
   8 条用例逐条记录通过/失败；失败的先看是不是下面第 5 条列的"已知风险"命中，不是的话回来改
   夹具或断言，不是改产品代码掩盖（除非发现新的真实缺陷）。

2. **已知风险：banana-shower 收尾两条用例可能因 `isComplete()` 提前把游戏切到结算页而在 4401ms/
   3201ms 采样时钩子已经消失**——spec 里已经让这两条用例在钩子缺失时抛出明确诊断信息而不是静默
   通过/跳过。云端第一次跑到这里：
   - 如果确实命中（异常信息里会写"很可能是 isComplete() 提前把游戏切到结算页"），需要换一种不
     破坏"banana shower 是全谱面最后一个物件"这个前提的采样手段——候选方向：a) 改用
     `page.waitForFunction` 在极短窗口内轮询抓住"已判定但还没导航走"的瞬间状态；b) 查
     `Gameplay.svelte`/`isComplete()` 的实现，看导航是不是绑在某个可以延后一帧的响应式效果上，
     `seekToTrackTime` 之后只等一次 `waitForNextRenderFrame` 是不是总能抢到窗口。
   - 如果没命中（钩子还在），删掉 spec 里这段防御性诊断分支的必要性说明注释即可，其余断言保留。

3. **拔线变异**（整份 spec 跑，不许 `--grep`，SHARED-RULES 第 2 节 d）——每处对应 A/B 节的一个
   修复，逐条验证"改回错误实现"会精确命中对应用例、其余用例保持绿：
   - a) 把 `isLastInCombo` 的 `if (!next) return objects[index]!.kind === 'banana'` 改回
     `return false`（本票 A 节的修复）→ 预期精确红「谱面以 banana shower 收尾…」这一条，
     「对照：谱面以 fruit 收尾…」保持绿。
   - b) 把 `isCatchable` 改回排除 `'tinyDroplet'`（本票 B1 的修复）→ 预期精确红
     「tinyDroplet 修复：…」这一条。
   - c) 把 hit lighting 的 `localOffsetX: x` 改回 `localOffsetX: o.x - ruleset.catcherX`
     （本票 B2 的修复）→ 预期精确红「hit lighting 修复：…」这一条。
   - d) 把 `shouldExplodeOnClear` 改回 `return isHit`（去掉 banana 特判，虽然本票没改这个函数，
     但它是"命中收尾 explode / 漏接 drop"两条用例的关键依赖，值得连带确认一次）→
     **预期：保持绿（负对照，不计入"变异命中"计数）。** 本 spec 里**没有任何 banana 落在盘上**——
     case 2 的两个 fruit 全是命中（漏接的第 3 个从未上盘，`isCatchable && isHit` 为 false，
     见 spec `:144-145`）、case 3 盘上是两个 fruit（`:203-204`）、case 4 无清盘（`:224`）、
     case 5 是 tinyDroplet（`:265-266`）；最后的 banana 是清盘**触发者**、不是 plate 条目。
     而 `kind==='banana'?true:isHit` 与 `isHit` 对**上述每一个对象都等价** ⇒ case 3 的
     `every(animation==='explode')` 在变异前后同样通过。**该变异在 e2e 层不可能变红**，
     它的强度已由 §C **M4** 在单测层证明（RED，1 条「即使是 miss」）。
     ⇒ 这一步的唯一价值是"fruit 场景不假绿"这个**负对照**，**跑出绿是预期、不是变异命中**；
     跑出红反而说明我对本 spec 的覆盖判断错了，优先当成发现而不是噪音。
   每处变异按 SHARED-RULES 第 2 节 b 的流程（服务器槽位副本 `cp -a`、删 `dist/logs/test-results/
   tmp`、`sed -i` 改一处、`grep -n` 打印改后的行作证据、跑整份 spec、贴证据）。

4. **视觉验证循环（CLAUDE.md 硬性 ≥3 轮，本机完全没做，是本轮最大的缺口）**：
   - 每轮独立目录 `.tmp/19d-shots-rN/`，`predictions.txt` 先于 PNG 写好文字预期。
   - r1 预测：`buildFixtureCatch19dStackOsz` 在 3401ms 暂停帧——盘上应该看到 3 个缩小到约一半
     大小的果实图标，横向大致沿接盘中心附近散开（若触发过抖动，个别会略微偏离正中心、纵向略微
     抬高），接盘本体（白色矩形/贴图）压在它们上层（六层顺序 `plateStackLayer<objectsLayer<
     catcherLayer`）。
   - r2 预测：`buildFixtureCatch19dClearExplodeOsz` 在清盘触发后约 100-300ms（`explodeOffsetY`
     第一段还在往上飘、`explodeOffsetX` 已经开始横向甩开）——应该看到原来盘上的果实正在向外上方
     飘散、逐渐变淡（`clearFadeAlpha` 750ms 内到 0）。对照同一时刻的 drop 场景
     （`buildFixtureCatch19dClearDropOsz`）：应该是直线下坠、没有横向甩开、同样逐渐变淡。
   - r3 预测：hit lighting——`buildFixtureCatch19dStackOsz` 任意一次判定后约 20-30ms（淡入阶段
     中途），接盘附近应该有一个短暂的、颜色跟随连击色的加法混合光斑（半透明、不应该让接盘本身
     的白色被"洗掉"变成有色——加法混合在已经接近纯白的底色上视觉效果本来就很弱，这条本身就是
     一个需要亲眼确认"看起来是不是几乎不可见"的点，不是预设一定能看清楚）。
   - 每轮改完看图后如果发现预测与实际不符，按视觉验证循环规则再改一轮，不是看一眼就收工。

5. **回归面**（`grep -l` 机械列出，逐份跑一次记通过数，不只跑新 spec）：
   - 直接点名：`tests/19b-catch-dash-afterimage.spec.ts`、`tests/39c-catch-gameplay.spec.ts`。
   - 四模式/暂停失败/真实输入通用 spec（票面点名）：`gameplay-four-modes`、`gameplay-pause-fail`、
     `gameplay-real-input`——用 `grep -rl` 在 `tests/` 下确认真实文件名后再跑（本机没有逐一确认
     这三个 slug 对应的确切文件名，云端跑之前先 `ls tests/ | grep -i "four-modes\|pause-fail\|
     real-input"` 核对一遍，不要凭票面 slug 直接猜文件名）。
   - 触碰 catch 的其它既有 spec：`grep -rl "Mode: 2\|catch" tests/*.spec.ts | grep -v 19d` 走一遍
     筛出遗漏项，本机没有实际跑这个 grep 确认结果，云端第一步先跑。
   - 每份 HEAD 版（本票改动之前）与本票改动之后各至少一次，通过数对照写清楚。

6. **新 spec 回归批次**：≥4 槽 × ≥3 轮零红（票面「关票条件」要求），每批 ≤3 槽（SHARED-RULES
   服务器磁盘约束），在**最后一次改动之后**跑（不是拿改动前的绿当证据——09 号票栽过这个坑，
   `ls --time-style=full-iso` 核对日志时间晚于源文件 mtime）。

7. **`npm run check`**：本机已经跑过一次（见下方结尾结论），云端恢复后如果又有新的改动，
   收尾前必须重新跑一次确认仍是 0 红。

### 收尾：`npm run check`

```
set -o pipefail; npm run check > /tmp/19d-check.log 2>&1; echo EXIT=$?
```
逐项结果：

- `check-style-blocks`：47 个文件全部正常。
- `tsc -p tsconfig.node.json`：无输出，通过。

### 进度记录（断点，按完成顺序）

1. 读完 ENV-ADDENDUM / RESTART-RULES / SHARED-RULES / lane-19d / 票面 / D26 / 19d-plan-r1 / 19d-fix-r1。
2. `git diff -- src/modes/catch/CatchPlayfieldRenderer.ts` 摸清已有实现现状（+594/-10，六层/7 纯
   函数/三池/`updateCatchStackAndDrops` 已存在，未逐行核对过）。
3. A 节：`git show pinned-b11b274d:<path>` 核对 `BananaShower.cs:14` + `CatchBeatmapProcessor.cs:
   55-56`，确认规则表订正成立，写进 `.tmp/19d-plan-r1.md` 追加小节，修复 `isLastInCombo`。
4. B 节：逐行核对 `Catcher.cs`/`CatchJudgement.cs`/`CatchBananaJudgement.cs`/
   `DefaultHitExplosion.cs`/`Droplet.cs`/`TinyDroplet.cs`/`PalpableCatchHitObject.cs` 等，发现并
   修复 B1（tinyDroplet 被错误排除）、B2（hit lighting X 位置漂移）、B3（`clearFadeAlpha` 上限
   夹取，防御性订正）三处缺陷。
5. C 节：新建 `CatchPlayfieldRenderer.plateStack.test.mts`（32 条断言，8 个纯函数），
   `node --test` 本地跑绿；`.tmp/19d-mut/` 拷贝整个 `src/` 做 9 处变异，逐处验证至少一条测试变红，
   结束后 diff 确认还原、`rm -rf .tmp/19d-mut`（只删自己建的目录，未碰其它 `.tmp/*`）。
6. 新增测试专用只读钩子 `window.__owCatchPlate()`（镜像既有 `__owCatchTrails` 的纪律：零产品
   调用点、只读、`dispose()` 里删除），供 D 节 spec 使用。
7. D 节：新建 `tests/helpers/catch19d-fixtures.ts`（7 个夹具）+ `tests/19d-catch-plate-stack.spec.ts`
   （6 类共 8 条用例，覆盖票面验收 1/2 + A/B1/B2 三处修复）——**只写完，本机无浏览器，一次都没跑
   过**，已在文件内与本文件「待云端」小节写清风险与执行步骤。

**本轮未做、明确留给云端**（见「D. 待云端」小节逐条）：新 spec 的首次真实运行、拔线变异（云端
服务器）、视觉验证循环 3 轮、既有回归 spec 的实测通过数、新 spec ≥4 槽×≥3 轮零红批次。
`.scratch/DEBTS.md` D26 与票面关票状态**不在本轮改动**（`.scratch/**` 归 leader）——本票离关票
条件还差以上云端项，D26 不能核销。

## 2026-09-30 订正 2：`Catcher.cs` 行号全量重核（核实方 §1 指出 ≥6 处错，本表为唯一权威）

上文规则表（本文件第 1 节）与 `.tmp/19d-plan-r1.md` 里的 `Catcher.cs` 行号**大面积失准**（首轮规则
表的原值 317-331 / 333-347 / 82 / 288 / 369-380 / 383-384 与中途补的 405-421 各成一套，互相矛盾）。
下面是本轮用 `git -C $OW_REF_ROOT/osu show pinned-b11b274d:osu.Game.Rulesets.Catch/UI/Catcher.cs`
配 `nl -ba` **逐行重推**的权威行号（本文件与 plan 里所有旧值以本表为准，旧值不再原地改写，见文件头
「append 不重写历史」的约定）：

| 官方法 | 权威行号 | 旧值（作废） |
| --- | --- | --- |
| `caught_fruit_scale_adjust = 0.5f` 常量 | **`:86`** | `:82` |
| `caughtObjectContainer` 的 `Y = -5` 容器偏移 | **`:155-160`**（`:158` 是 `Y = -5`） | — |
| `hitExplosionContainer` 在 `InternalChildren` 里的位置 | **`:161-165`**（在 `body`（`:160`）之后） | `:60-76` 附近（渲染器 `:811` 那处也不准，见下） |
| `placeCaughtObject` 的 `if (caughtObject == null) return;` | **`:372`**（方法体 `:368-383`） | `:308` |
| `caughtObject.Scale *= caught_fruit_scale_adjust` | **`:377`** | `:313` |
| `caughtObjectContainer.Scale = new Vector2(1 / Scale.X)` | **`:357`** | `:288` |
| `computePositionInStack` 全文 | **`:385-400`** | `:317-331` |
| `getCaughtObject` 全文（`:415 case Droplet:`、`:416 return caughtDropletPool.Get()`） | **`:405-421`** | `:333-347` |
| `OnNewResult` 里 `computePositionInStack` 调用 + place + addLighting | **`:218` / `:220-221` / `:223-224`** | （未改，本就对） |
| `LastInCombo` 分支（Explode/Drop 的选择） | **`:232-238`** | （未改） |
| `OnRevertResult` 的 `RemoveAll` | **`:276-277`** | （未改） |
| `clearPlate` | **`:435-458`** | （未改） |
| `removeFromPlate` | **`:460-468`** | （未改） |
| `applyDropAnimation` 全文 | **`:470-490`** | `:369-380` |
| ├ Drop 分支 `MoveToY(Y+75,750,InSine)` + `FadeOut(750)` | **`:474-477`** | `:369-372` |
| ├ Explode：Y 分量 `MoveToY(Y-50,250,OutSine).Then().MoveToY(Y+50,500,InSine)` | **`:481`** | `:376-378` |
| ├ Explode：X 分量 `MoveToX(X + originalX*6, 1000)` | **`:482`** | `:379` |
| ├ Explode：`FadeOut(750)` | **`:483`** | `:376-380` 那块的第三行 |
| └ `d.LifetimeStart = Clock.CurrentTime; d.Expire();` | **`:488-489`** | `:383-384` |

同时同步订正了 `src/modes/catch/CatchPlayfieldRenderer.ts` 里 5 处注释（`computePositionInStack`
的 doc、`dropOffsetY`、`clearFadeAlpha`、`explodeOffsetY`、`explodeOffsetX`）与 `isCatchable` 那处
B1 注释（补上 `:415`/`:416` 两个精确锚点）。

## 2026-09-30 订正 3

### (1) `plateStack.test.mts` 的 import —— 静态核对通过，不是真缺陷

按 leader 要求**只读核对**（不再跑任何代码）：

- `src/modes/catch/geometry.ts:46` 确实 `export function csScaleNoFudge(...)`；`plateStack.test.mts:30`
  写的是 `import { csScaleNoFudge } from './geometry.ts'`，**拼写与导出名逐字符一致**。
- 该文件 `:12-31` 一共 import 15 个具名量（12 个来自 `CatchPlayfieldRenderer.ts`、`applyEasing`
  来自 `storyboard/easing.ts`、`HitResult` 来自 `scoring/hitResult.ts`、`csScaleNoFudge` 来自
  `geometry.ts`），逐个 grep 引用计数均 ≥3，**没有未使用的 import**（`noUnusedLocals` 不会红）。
- ⚠️ 这一条（以及下面 (3) 的测试计数）**未在本机执行验证**（所有者 2026-09-30 指令：本机不得再跑
  任何执行类命令）。判据是静态读，结论如此。

### (2) `kindDisplaySizeX` 的期望值 —— 我的订正 2 写错了，以官方数值重推

`:333`（订正前那版）断言 `kindDisplaySizeX('tinyDroplet') === kindRadius('tinyDroplet')*2*8`，
**这是我写错**，实现是对的。用官方数值（`git show pinned-b11b274d` 逐行核过）+ 本仓代码逐项相乘
（本机不做算术外的任何执行，下表是手算/Fraction 精确算，CS=4 ⇒ `csScaleNoFudge = (1-0.7*(-0.2))/2 = 0.57`）：

| 量 | 公式（本仓代码） | cs=4 |
| --- | --- | --- |
| `kindFallbackRadius(droplet/tinyDroplet)` | `OBJECT_RADIUS/4 = 16` | 16 |
| `kindFallbackRadius(fruit/banana)` | `OBJECT_RADIUS = 64` | 64 |
| `kindScaleFactor(tinyDroplet)` | `0.5`；其余 `1` | — |
| `kindRadius(droplet)` | `16·s·1` | **9.12** |
| `kindRadius(tinyDroplet)` | `16·s·0.5` | **4.56** |
| `kindDisplaySizeX(droplet)` | `128·s·1` | **72.96** |
| `kindDisplaySizeX(tinyDroplet)` | `128·s·0.5` | **36.48** |

⇒ 比值： **droplet 72.96/(9.12·2) = 4×**；**tinyDroplet 36.48/(4.56·2) = 4×** —— **两者都是 4×**。

teammate 主张「droplet 8×、tinyDroplet 4×」，那是把 `kindRadius` 里已经乘过的 `kindScaleFactor`
当成官方盒子那侧的因子、只在「按 16 去比 128」时成立（droplet 128/16 = 8 是**基准半径**之比，
不是 `kindRadius*2` 之比，因为后者自带 ScaleFactor=0.5）。更正后：**两个都是相对 `kindRadius*2`
的 4 倍**，我订正 2 里写的「4 倍 + 8 倍」和 teammate 的「8 倍 + 4 倍」**都错**，落到测试里应当是
**两条都断言 4×**（当前代码已经是这样，`kindDisplaySizeX` 无需改动）。
`kindDisplaySizeX` 头注释里「核实方写的「tinyDroplet 少 8 倍」是把 kindScaleFactor 数了两遍」这句
保留，并补一句 teammate 的 8× 是同一个坑的另一种犯法（比基准半径而非比 `kindRadius*2`）。

### (3) 夹具重写（静态完成，数值已由 sim 输出记录；此后不再本机执行）

- `buildFixtureCatch19dClearExplodeOsz` / `...ClearDropOsz` 重写为
  `3000(5) 3200(1) 3400(1) 3600(5)`（漏接版把 3400 挪到 x=10）。理由与实测值见下方。
- `buildFixtureCatch19dTinyDropletOsz` 重写：加 `[TimingPoints]`（`0,500,4,0,0,100,1,0`）、滑条
  改到 `256,200,...,L|296:200`（整条路径贴接盘）、去掉「500ms 结束」的错误注释。
- spec 侧断言同步改到 3300ms 采样、并加了一条「tinyDroplet 命中也应触发 hit lighting」。

**sim 输出（该次 sim 在所有者指令到达前已经跑完，只在下方如实记录其结果；之后不再重跑）**：

- `clear-explode`：`lastInCombo=true` 精确落在 **3400**（改对了）；`@t=3401: plate=0, dropped=3
  且三条都是 explode` ✅ 与 spec 断言一致。
- `clear-drop`：3400 那条 `miss`（|Δ|=246）、`@t=3401: plate=0, dropped=2 且两条都是 drop` ✅
  ——**证明漏接版不会再被误判成 explode**，正好是核实方指出的那处反转。
- 另存 `@t=3201` 一行作对照：explode 版 plate=2/dropped=0、drop 版 plate=2/dropped=0（说明清盘
  确实发生在 3400 而不是 3200）。
- `tinyDroplet`（新夹具）：`TimingPoints present = true`；`@t=3550: dropped` 已有 2 条 tinyDroplet
  且都是 explode（首个 tinyDroplet 判定在 3062.5ms、x=259.5 命中）；`@t=3800/4000` 同样 2 条；
  `@t=4700` 已按 1000ms 窗口过期 ⇒ **sampling 取 3300ms 落在窗口内**（我给 spec 用的是 3300，
  sim 当时没跑这个点，见待云端清单）。

### (4) 本轮**未在本机执行**的项（所有者 2026-09-30 指令后）

以下全部**没有跑过**，属于「静待云端」：`node --test`（含新的 39 条用例）、`npm run check`、
`npx tsc`、任何 `vite`/`playwright`。因此：

- 「单测 39 条 / 通过数」**未验证**（写这条时文件的 `test(` 计数 = 39，见待云端清单；上一次真正
  执行是 13:02 之前，结果为 38 pass / 1 fail，红在随后已被我修掉的 `kindDisplaySizeX` 8× 期望）。
- `kindDisplaySizeX` 与 `plateRenderY` 的改动**未经过任何执行**，只做了静态推演与手算。
- sim 的复核结论（上面那三行）来自**指令到达前已经跑完**的那一次；此后不重跑。
