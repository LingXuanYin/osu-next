# 19d 实现计划（供子 agent 直接落地到 src/modes/catch/CatchPlayfieldRenderer.ts）

背景与官方出处见同目录 `19d-fix-r1.md` 的规则表，本文件是可执行的落地设计，照着写就行，不需要重新决策。
只改 `src/modes/catch/CatchPlayfieldRenderer.ts` 一个文件。改完运行 `node --check` 或本仓已有的
tsc 检查确认语法正确即可，不需要跑 vite build / playwright（那些本沙箱跑不动）。

## 1. 六层容器（替换现有三层结构）

现有构造函数里：
```ts
this.objectsLayer = new Container()
this.catcherLayer = new Container()
this.trailsLayer = new Container()
this.stage.addChild(this.objectsLayer)
this.stage.addChild(this.catcherLayer)
this.stage.addChild(this.trailsLayer)
```
改成六层，**从下到上（addChild 调用顺序）**：
```ts
this.droppedLayer = new Container()
this.plateStackLayer = new Container()
this.objectsLayer = new Container()
this.catcherLayer = new Container()
this.hitExplosionLayer = new Container()
this.trailsLayer = new Container()
this.stage.addChild(this.droppedLayer)
this.stage.addChild(this.plateStackLayer)
this.stage.addChild(this.objectsLayer)
this.stage.addChild(this.catcherLayer)
this.stage.addChild(this.hitExplosionLayer)
this.stage.addChild(this.trailsLayer)
```
新增三个 `private readonly` 字段：`droppedLayer`、`plateStackLayer`、`hitExplosionLayer`（类型同现有三个，`Container`）。
`dispose()` 方法里现有对 `objectsLayer`/`catcherLayer`/`trailsLayer` 调 `destroy({children:false})` 的三行，
照抄再加三行给新的三个容器。

**不要改动** `objectsLayer`/`catcherLayer`/`trailsLayer` 互相之间的相对顺序、也不要改它们已有的任何用法——
只是在它们前后插入新层，现有 `acquire()`/`acquireTrailVisual()`/`renderCatcher` 里 `addChild` 到这三层的代码原样保留。

## 2. 新增纯函数（导出，供测试直接调用，放在文件里其它同类纯函数——如 `trailAlpha`、`afterImageScaleMultiplier`——附近）

```ts
/** 官方 Catcher.cs:317-331 computePositionInStack。lenienceAdjust=10/64=0.15625（OBJECT_RADIUS=64，
 *  已在本文件别处定义为常量，复用它，不要重新硬编码 64）。displayRadiusPx 是落下物件的显示半径*2
 *  即显示宽度（调用方传 kindRadius(...)*2 或已有的等价宽度）。existingPositions 是当前盘上所有
 *  条目的 {x,y} 局部坐标（不含本次要放的这个）。随机源用 Math.random()（官方 RNG 无种子、不可
 *  复现，见规则表——不要引入任何 seeded RNG）。返回最终 {x,y}。纯函数,但因为用了 Math.random()
 *  不是确定性纯函数——测试侧对这个函数的验证走"多次调用统计学分布/边界值"而不是精确等值断言，
 *  调用方在生产代码里正常调用即可。 */
export function computePositionInStack(
  existingPositions: readonly { x: number; y: number }[],
  candidateX: number,
  displayRadiusPx: number,
): { x: number; y: number } {
  const lenienceAdjust = 10 / OBJECT_RADIUS
  const adjustedRadius = displayRadiusPx * lenienceAdjust
  const checkDistanceSq = adjustedRadius * adjustedRadius
  let x = candidateX
  let y = 0
  let guard = 0
  while (existingPositions.some((p) => (p.x - x) ** 2 + (p.y - y) ** 2 < checkDistanceSq) && guard < 1000) {
    x += (Math.random() * 2 - 1) * adjustedRadius // RNG.NextSingle(-r,r)
    y -= Math.random() * 5 // RNG.NextSingle(0,5)，恒向上
    guard++
  }
  return { x, y }
}

/** 官方 IHasComboInformation.cs:85-101 + CatchHitObject.cs:155-172——下一个物件 comboColourIndex
 *  变化时，"上一个"物件是 LastInCombo。**故意不特判数组最后一个物件**（官方也不特判，见规则表
 *  "全谱面最后一个物件永远不会 LastInCombo"这条，逐字核对过 BeatmapProcessor.PreProcess）。 */
export function isLastInCombo(objects: readonly CatchObjectState[], index: number): boolean {
  const next = objects[index + 1]
  if (!next) return false
  return next.comboColourIndex !== objects[index]!.comboColourIndex
}

/** Banana 恒炸开；其余按这次判定是不是命中。官方 CatchJudgement.cs:18 + CatchBananaJudgement.cs:13。 */
export function shouldExplodeOnClear(kind: CatchObjectState['kind'], isHit: boolean): boolean {
  return kind === 'banana' ? true : isHit
}

/** 官方 Catcher.cs:369-372 Drop：Y+=75(750ms,InSine)。返回这一刻相对起点的 Y 偏移（正值向下）。
 *  elapsedMs>=750 时钉在 75（动画结束定格,供防御性调用；调用方应在 elapsedMs>=750 时整体移除条目）。 */
export function dropOffsetY(elapsedMs: number): number {
  const t = Math.min(1, Math.max(0, elapsedMs / 750))
  return 75 * applyEasing(15 /* InSine，storyboard/easing.ts EASING_FUNCTIONS 数组下标注释已核对 */, t)
}

/** Drop 与 Explode 共用：FadeOut(750ms)，官方没传 easing 参数=线性。 */
export function clearFadeAlpha(elapsedMs: number): number {
  return Math.max(0, 1 - elapsedMs / 750)
}

/** 官方 Catcher.cs:376-378 Explode 的 Y 分量：前 250ms OutSine 从 0 到 -50，随后 500ms InSine 从
 *  -50 回到 +50（一共 750ms）。 */
export function explodeOffsetY(elapsedMs: number): number {
  if (elapsedMs <= 250) {
    const t = Math.min(1, Math.max(0, elapsedMs / 250))
    return -50 * applyEasing(16 /* OutSine */, t)
  }
  const t2 = Math.min(1, Math.max(0, (elapsedMs - 250) / 500))
  return -50 + 100 * applyEasing(15 /* InSine */, t2)
}

/** 官方 Catcher.cs:379 Explode 的 X 分量：MoveToX(x+originalX*6,1000ms) 无 easing=线性。
 *  originalX 是"这一条在盘上相对接盘中心的局部偏移量"（近似，见 19d-fix-r1.md 第 6 节对官方双重
 *  坐标转换的简化说明）——调用方传 entry 自己的 localOffsetX。 */
export function explodeOffsetX(elapsedMs: number, localOffsetX: number): number {
  const t = Math.min(1, Math.max(0, elapsedMs / 1000))
  return localOffsetX * 6 * t
}

/** 官方 DefaultHitExplosion.cs applyTransforms：FadeInFromZero(50ms) 再 FadeOut(400ms,Easing.Out)。
 *  总窗口约 450ms，调用方在 elapsedMs>=450 时整体移除条目。 */
export function hitLightingAlpha(elapsedMs: number): number {
  if (elapsedMs < 0) return 0
  if (elapsedMs <= 50) return elapsedMs / 50
  const t = Math.min(1, Math.max(0, (elapsedMs - 50) / 400))
  return 1 - applyEasing(1 /* Out，storyboard/easing.ts EASING_FUNCTIONS 数组下标注释已核对 */, t)
}
```
`explodeOffsetY`/`dropOffsetY`/`hitLightingAlpha` 用到的 `applyEasing` 已经在本文件顶部 import 了
（`trailAlpha` 等函数已经在用）——下标已经核对过 `src/storyboard/easing.ts` 的 `EASING_FUNCTIONS`
数组下标注释：`15=InSine`、`16=OutSine`、`1=Out`（与已知的 `13=OutQuint`、`2=InQuad` 同一份数组），
上面代码块里已经是核对过的最终数字，直接照抄，不需要再查一遍。

## 3. 数据结构（新增 interface + 字段）

```ts
interface CatchPlateEntry {
  readonly sourceObject: CatchObjectState
  readonly kind: CatchObjectState['kind']
  readonly comboColourIndex: number
  readonly indexInBeatmap: number
  readonly isHyperDashFruit: boolean // 冻结在放盘那一刻，来自 sourceObject.hyperDashTarget!==null
  localOffsetX: number
  localOffsetY: number
}

interface CatchDroppedEntry {
  readonly sourceObject: CatchObjectState
  readonly kind: CatchObjectState['kind']
  readonly comboColourIndex: number
  readonly indexInBeatmap: number
  readonly isHyperDashFruit: boolean
  readonly animation: 'drop' | 'explode'
  readonly startTimeMs: number // 触发这次清盘的 judgedAtMs（不是"现在"，seek-safe）
  readonly worldX: number // 清盘那一刻 catcherX + localOffsetX，此后不再跟接盘移动
  readonly worldYBase: number
  readonly localOffsetXAtClear: number // 供 explodeOffsetX 用
}

interface CatchHitLightingEntry {
  readonly sourceObject: CatchObjectState
  readonly startTimeMs: number // judgedAtMs
  readonly comboColourTint: number // 与 fallbackKindColour/comboColourTint 同一份色值
  localOffsetX: number // 每帧用 catcherX+这个值算屏幕位置（跟接盘走，见规则表第 4 节）
}
```
类字段新增：
```ts
private plateEntries: CatchPlateEntry[] = []
private droppedEntries: CatchDroppedEntry[] = []
private hitLightingEntries: CatchHitLightingEntry[] = []
private readonly processedJudgements = new Set<CatchObjectState>()
```
以及各自的 Pixi 可视对象池（照抄 `trailFreePool`/`trailAssigned` 的模式，三套独立的池：
`plateFreePool`/`plateAssigned`（Map<CatchPlateEntry,...>）、`droppedFreePool`/`droppedAssigned`、
`hitLightingFreePool`/`hitLightingAssigned`）——具体可视对象内部用什么 Pixi 节点（Sprite/Graphics）
参考下面第 5 节。

## 4. `render()` 里新增一个处理段（放在现有下落物件循环之后、`renderCatcher`/`updateAndRenderTrails`
调用之前或之后都可以，建议紧跟着 `renderCatcher` 之后，因为要读当前 `catcherX`）：

```ts
this.updateCatchStackAndDrops(catchRuleset, transform, trackTimeMs)
```

新方法 `private updateCatchStackAndDrops(ruleset: CatchRuleset, transform: {...}, trackTimeMs: number): void`：

1. **撤销检测（seek 回退）**：先扫三个数组（plateEntries/droppedEntries/hitLightingEntries），
   凡是 `entry.sourceObject.judged === false` 的，从数组里删掉、释放它的可视对象回对应池、
   `this.processedJudgements.delete(entry.sourceObject)`。（`judged` 字段已经在 `CatchObjectState`
   上，`o.judged` 由 `CatchRuleset` 自己在 seek 回退时置回 false——直接读就行，不需要额外机制。）

2. **新判定处理**：遍历 `ruleset.objectStates`（同现有下落物件循环用的同一个数组），对每个
   `o`，若 `o.judged && o.result !== null && !this.processedJudgements.has(o)`：
   - `this.processedJudgements.add(o)`
   - `const isHit = isHitResult(o)`（本文件已有的函数，同现有 `updateVisual` 里用的那个）
   - `const isCatchable = o.kind === 'fruit' || o.kind === 'banana' || o.kind === 'droplet'`
     （**不含** `tinyDroplet`——官方 `getCaughtObject` 对 tinyDroplet 返回 null，见规则表）
   - 若 `isCatchable && isHit`：
     - `const displayRadiusPx = kindRadius(o.kind, circleSize) * 2`（复用已有 `kindRadius`，circleSize
       取当前帧的 `ruleset.circleSizeForRender`，与下落物件循环用的是同一个值）
     - `const { x, y } = computePositionInStack(this.plateEntries.map(e=>({x:e.localOffsetX,y:e.localOffsetY})), o.x - ruleset.catcherX, displayRadiusPx)`
     - `const isHyperDashFruit = o.hyperDashTarget !== null`
     - `const entry: CatchPlateEntry = { sourceObject:o, kind:o.kind, comboColourIndex:o.comboColourIndex, indexInBeatmap:o.indexInBeatmap, isHyperDashFruit, localOffsetX:x, localOffsetY:y - 5 }`
       （`-5` 是官方 `caughtObjectContainer.Y=-5` 那个固定偏移，规则表第 1 节）
     - 若 `o.kind === 'droplet'`（`StaysOnPlate=false`）：**不**推进 `plateEntries`，直接生成一条
       `CatchDroppedEntry`（`animation:'explode'`，因为 `removeFromPlate` 走的固定是 Explode 分支
       ——规则表第 1 节"Droplet 放盘后立即弹开"用的 `applyDropAnimation(obj, DroppedObjectAnimation.Explode)`），
       `startTimeMs: o.judgedAtMs!`，`worldX: ruleset.catcherX + entry.localOffsetX`，
       `worldYBase: <接盘判定线 Y，本文件已有 CATCHER_LINE_Y 常量，加 entry.localOffsetY>`，
       `localOffsetXAtClear: entry.localOffsetX`。
     - 否则（fruit/banana）：`this.plateEntries.push(entry)`。
   - 若 `hitLighting 条件`（`isHit` 且是 palpable catchable 种类——不含 tinyDroplet，理由同上，
     官方 `addLighting` 也在 `if(result.IsHit)` 分支里，同一个 if 块）：
     - `const colourTint = fallbackKindColour(o.kind, o.comboColourIndex, true, false)`（复用已有
       函数；`judged=true,isMiss=false`——命中态取连击色，与 `updateVisual` 里同一条逻辑一致）
     - push 一条 `CatchHitLightingEntry`：`startTimeMs:o.judgedAtMs!`, `comboColourTint:colourTint`,
       `localOffsetX: o.x - ruleset.catcherX`。
   - **清盘检查（在上面的放盘逻辑之后，同一个 o 的处理里）**：
     `const objIndex = ruleset.objectStates.indexOf(o)`（如果 `objectStates` 数组每帧都是新分配的
     不能存索引缓存，直接用当前这次遍历时的 `for (let i=0;i<objects.length;i++)` 的 `i`，不要用
     `indexOf`——**注意**：改成下标循环 `for (let i=0;i<objects.length;i++){ const o=objects[i]; ... }`
     而不是 `for (const o of objects)`，因为 `isLastInCombo` 需要下标）。
     若 `isLastInCombo(objects, i)`：
       - `const explode = shouldExplodeOnClear(o.kind, isHit)`
       - 对 `this.plateEntries` 里**当前全部**条目：各自转成一条 `CatchDroppedEntry`
         （`animation: explode?'explode':'drop'`，`startTimeMs:o.judgedAtMs!`，
         `worldX: ruleset.catcherX + entry.localOffsetX`，`worldYBase` 同上，
         `localOffsetXAtClear: entry.localOffsetX`），推进 `this.droppedEntries`。
       - `this.plateEntries = []`（一次性清空，官方 `clearPlate` 是整体 `Clear`）。

3. **清理过期的 droppedEntries**：`elapsedMs = trackTimeMs - entry.startTimeMs`；`drop` 动画
   `elapsedMs>=750` 时移除；`explode` 动画 `elapsedMs>=1000` 时移除（X 位移跑到 1000ms，虽然
   alpha 在 750ms 已经到 0）。清理过期的 `hitLightingEntries`：`elapsedMs>=450` 时移除。

4. **渲染三层**：
   - `plateStackLayer`：遍历 `plateEntries`，屏幕位置用 `toCanvas(transform, ruleset.catcherX + entry.localOffsetX*<换算，注意 localOffsetX 单位是 osu!px 还是画布 px——照抄下落物件用 toCanvas(transform, worldOsuPxX, worldOsuPxY) 的方式，把 localOffsetX 当成 osu!px 偏移量直接加到 catcherX 上再传给 toCanvas>, CATCHER_LINE_Y + entry.localOffsetY)`，
     缩放整体乘 0.5（`caught_fruit_scale_adjust`——本文件已有果实基础缩放公式，在那基础上再乘 0.5，
     不要重新推一遍 CS 缩放公式，复用 `kindRadius`/`texturedKindSize` 现有实现）。贴图/颜色选择
     complete 复用 `texturedKindColour`/`fallbackKindColour`/`kindElementNames`（`judged=true,
     isMiss=false`，因为能进这里的都是命中且仍在盘上的）。
   - `droppedLayer`：遍历 `droppedEntries`，`elapsed=trackTimeMs-entry.startTimeMs`；
     `screenX = entry.worldX + (entry.animation==='explode' ? explodeOffsetX(elapsed, entry.localOffsetXAtClear) : 0)`；
     `screenYOffset = entry.animation==='explode' ? explodeOffsetY(elapsed) : dropOffsetY(elapsed)`；
     `alpha = clearFadeAlpha(elapsed)`；贴图/颜色同样复用现有函数（`judged=true`；
     `isMiss`：drop 动画对应的是"漏接/非爆炸"分支，但注意 drop 动画不代表这个特定物件本身漏接——
     它是"清盘方式=掉落"，物件本身很可能是命中过的（挂在盘上时已经是命中态）；`isMiss` 传 `false`，
     颜色沿用命中时定的连击色，不要因为触发方式是 drop 就误判成 miss 配色）。
   - `hitExplosionLayer`：遍历 `hitLightingEntries`，一个简单的 `Graphics` 圆形/椭圆（半透明、
     `blendMode='add'`，参考 `renderCatcher`/`updateTrailVisual` 里怎么设置 blendMode 的写法），
     半径给个固定像素值乘 `transform.scale`（比如 24px，不需要精确匹配官方发光半径），
     `alpha = hitLightingAlpha(elapsed) * 0.6`左右（乘个系数避免过曝，具体数值自行合理选取，
     写进注释说明是"结构近似，不是像素级还原"），颜色用 `entry.comboColourTint`，
     `position = toCanvas(transform, ruleset.catcherX + entry.localOffsetX, CATCHER_LINE_Y)`。
   - 三层都要做好对象池的 acquire/release（新条目分配可视对象、过期条目归还），
     照抄 `updateAndRenderTrails`/`acquireTrailVisual`/`releaseTrailVisual` 的现有模式。

## 5. dispose() 里补充

新增的三个 Map（`plateAssigned`/`droppedAssigned`/`hitLightingAssigned`）与三个数组
（`plateFreePool`/`droppedFreePool`/`hitLightingFreePool`）在 `dispose()` 里要清空/销毁，
参照现有 `trailAssigned`/`trailFreePool` 在 `dispose()` 里怎么处理的照抄一份。

## 6. 严格要求

- **不要改动** `objectsLayer`/`catcherLayer`/`trailsLayer` 现有的任何行为——19b 的层序守护测试
  （`tests/19b-catch-dash-afterimage.spec.ts` 的 D19 测试）必须原样保持通过，不能碰那个文件。
- **不要引入任何 seeded/确定性 RNG 给盘上堆叠抖动**——就用 `Math.random()`，理由见规则表。
- **不要给盘上堆叠加任何"回放确定性"包装**——官方自己都没有。
- 每个新公式的注释都要点出官方源码文件:行号（19d-fix-r1.md 规则表已经列好，照抄出处，不要自己编）。
- 完成后跑一次 `node --check` 或类似的语法检查（本沙箱能跑纯 node 检查），把结果写在你的回复里。
  **不要**尝试跑 `npm run build`/`vite`/`playwright`（会 EPERM，不是你的错，直接跳过）。

## 2026-09-30 订正（本机续作，不改上文，只追加）

- **规则表第 2 节「全谱面最后一个物件永远不会 LastInCombo=true」不是全称成立**：只对 Fruit /
  JuiceStream（及其嵌套 Droplet/TinyDroplet）成立；**当谱面以 banana shower 收尾时不成立**。
  逐字核对（`git show pinned-b11b274d:<path>`，2026-09-30）：
  - `osu.Game.Rulesets.Catch/Objects/BananaShower.cs:14`：`public override bool LastInCombo => true;`
    ——get-only 覆盖，无条件返回 true，不读 PreProcess 回填的 backing field。
  - `osu.Game.Rulesets.Catch/Beatmaps/CatchBeatmapProcessor.cs:55-56`：
    `if (obj.LastInCombo && obj.NestedHitObjects.LastOrDefault() is IHasComboInformation lastNested)`
    `lastNested.LastInCombo = true;`——PostProcess 把顶层 `obj.LastInCombo` 传播到嵌套流的最后一个
    物件；对 BananaShower，`obj.LastInCombo` 恒真（上一条），所以这条传播**不依赖"是否存在下一个
    顶层物件"**——即使 BananaShower 是全谱面最后一个顶层物件，它最后一个嵌套 Banana 的
    LastInCombo 仍然是 true。
  - 已确认 `Fruit.cs`/`Droplet.cs`/`TinyDroplet.cs`/`JuiceStream.cs` 均未覆写 `LastInCombo`（只有
    `CatchHitObject.cs:127-131` 的 field-backed 默认实现，只能通过 PreProcess 的
    `UpdateComboInformation`（`osu.Game/Rulesets/Objects/Types/IHasComboInformation.cs:88-107`，
    条件在 `:100`：`if (lastObj != null) lastObj.LastInCombo = true;`，只在**存在下一个顶层物件**
    时才回填）——这几类确实是"全谱面最后一个顶层物件永远不会 LastInCombo"，规则表原话对它们仍然
    成立，只是不能推广到 banana。
  - 出处引用订正：原「+ CatchHitObject.cs:155-172」这行出处不准（155-172 实际横跨
    `ApplyDefaultsToSelf` 尾部到 `UpdateComboInformation` 开头，不是"下一个物件 comboColourIndex
    变化"这条推导的准确出处）；`UpdateComboInformation` 实际定义在 `CatchHitObject.cs:158-182`，
    本仓的推导更贴近同一份逻辑在 `osu.Game/Rulesets/Objects/Types/IHasComboInformation.cs:85-107`
    的共享实现（catch 版本的 `:169` 额外处理了 `lastObj is BananaShower` 强制新连击，两者殊途同归，
    但都是"顶层物件"机制，不直接解释"嵌套流内部相邻物件"的传播——那一步是
    `CatchBeatmapProcessor.cs:55-56` 单独做的，原描述把两步机制混在一起当成一步引用）。
- **已按上面订正修复生产代码**：`src/modes/catch/CatchPlayfieldRenderer.ts` 的 `isLastInCombo`
  改为「无下一个物件时，只有 `kind==='banana'` 才返回 true」，而不是恒定 false。修复前的实现会让
  「谱面以 banana shower 收尾」时，plate 上残留的果实/水滴永远不会在曲终清盘（因为触发清盘的最后
  一个 banana 从未被判定为 LastInCombo），是真实的功能缺陷，不是纸面推导。

## 2026-09-30 订正 2：本文件里 `Catcher.cs` 行号作废

上文（第 2 节代码块与第 6 节出处）引用的 `Catcher.cs:317-331`（computePositionInStack）、
`:369-372`（Drop）、`:376-378`（Explode Y）、`:379`（Explode X）**全部作废**。权威行号是

- `computePositionInStack` → **`:385-400`**
- Drop 分支 → **`:474-477`**；Explode 的 Y → **`:481`**，X → **`:482`**

完整对照表见 `.tmp/19d-fix-r1.md` 的「2026-09-30 订正 2」小节（本文件不重复整表，按「append 不重写
历史」约定，上面代码块里的旧行号保持原样、以此处订正为准）。
