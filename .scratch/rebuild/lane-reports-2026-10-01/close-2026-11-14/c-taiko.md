# 收尾批次 c-taiko：47m → 48e → 48f

分支 `impl/c-taiko`，基于集成分支 `9fd43737`。交付前已并入 `<pruned>`（合并提交 `<pruned>`）。证据在同名子目录 `c-taiko/<票号>/`。
三张都改了 `src/modes/taiko/**` 与太鼓 spec；没有改 `.svelte` / CSS，impeccable 不适用（见文末）。

| 票 | 处置 | 提交 | 先红 |
| --- | --- | --- | --- |
| 47m | 做了（测试仪器） | `fd914a98` | 拔线 m1 / m2 / m3 三处新判据红；m4（render 晚一帧，复现竞态）旧判据红、新判据绿 |
| 48e | 做了 | `9923dc71`；截图证据在合并之后的 `<pruned>` | 单测 `objectKiaiFlash` / `legacyExplosionFrames` 9 条先红；e2e `48e T1` `48e T2` 与 18b T5 新增的帧序号断言在改动前的副本上红 |
| 48f | 做了 | `a8b3a597`；测试修正、证据与本报告在分支末次提交里 | 单测 `objectsClip` 5 条先红；e2e `48f T1` `48f T2` 在 48e 快照（没有裁切）上红 |

---

## 47m：39j kiai 光圈宽度的判据

### 核对

brief 的说法与代码一致：
- `__owTaikoEffects()` 的 `legacyKiai.glow.widthPx` 读的是精灵包围盒，是上一次 `render()` 写进去的；
- `hits[].judgedAtMs` 读 `lastObjects`，也就是 ruleset 的实况数组；
- taiko 渲染器自挂 keydown，按键同步判定。

所以「按键落在一次 render 之后、读数之前」的那一帧，读数把新判定和旧宽度凑在一起。产品端用同一份状态算缩放（`legacyKiai.ts`），没有发现产品晚一帧。

### 改动

brief 给的两种做法取第一种：
- `LegacyKiaiGlowVisual.update()` 记下这次 render 用来算缩放的「kiai 中最近一次命中」时刻；
- 钩子 `legacyKiai.glow.scaleHitMs` 报出它，与 `widthPx`、`trackTimeMs` 出自同一次 render。

39j kiai 用例的逐帧断言改为：
- 判定出现之前，`scaleHitMs` 必须为 null；
- 判定出现之后，`scaleHitMs` 要么是 null（render 还没看到），要么等于这次判定时刻；
- 判定出现之后的第二条录到帧起（tau < 80 ms），`scaleHitMs` 必须等于判定时刻，消息是「render 还没按这次判定放大，晚了超过一帧」；
- 期望宽度按 `t − scaleHitMs` 算，容差仍 1.5 px，`pulsed > 0` 保留；
- 判定首帧的 `tau / renderSawHit / width` 写进 annotation `47m 判定首帧`。

单测 `TaikoPlayfieldRenderer.legacyKiai.test.mts` 锁住 `scaleHitMs` 在四个时刻的取值：判定前 null、判定时刻 2000、80 ms 边界仍 2000、过了 80 ms 为 null。

### 先红（`47m/`）

| 文件 | 人为缺陷 | 结果 |
| --- | --- | --- |
| `red-m1-scale-curve-removed.txt` | 产品端去掉放大曲线（brief 验收第 3 条） | 红：`taiko-glow 宽 150，应为 159.83` |
| `red-m2-render-drops-hit.txt` | render 丢掉这次命中 | 红：「render 还没按这次判定放大，晚了超过一帧」 |
| `red-m3-render-two-frames-late.txt` | render 晚两次才看到命中 | 红：同上 |
| `m4-one-render-lag-old-red-new-green.txt` | render 晚一次（人为复现原间歇红的状态） | 旧判据（HEAD 版 spec 的临时副本）红：`判定后 4.9 ms：宽 150，应为 174.8`；新判据绿，annotation `renderSawHit:false` |

m4 说明新判据放行的正是原来的假红形态，m2 / m3 说明它对真延迟仍然敏感。

### 改后

- `green-x10.txt`：工作树 `--repeat-each 10`，10/10 过。每次的判定首帧都是 `renderSawHit:true`，本机这 10 次没撞上竞态；竞态形态由 m4 覆盖。
- `check-staged-tree.txt`：提交前把暂存区导出跑 svelte-check、三份 tsc 与全量单测，9043/9043。

---

## 48e：鼓卷 / 摇铃的 kiai 闪，旧版帧序列爆炸

### 核对

| brief 的说法 | 核对结果 |
| --- | --- |
| 鼓卷、摇铃没有 kiai 闪 | 成立：HEAD 只有打击音符圈调 `kiaiFlashAlpha` |
| 官方鼓卷、摇铃继承 `ArgonCirclePiece` | 成立：`ArgonElongatedCirclePiece.cs:10`、`ArgonSwellCirclePiece.cs:13` |
| 命中白闪只给 `Hit` | 成立：`ArgonCirclePiece.cs:88` |
| 「只有帧序列、没有单张的皮肤，爆炸退回内置外观」（Current behavior） | **不成立** |

最后一条的实际情况：
- HEAD 的 `legacyNames.ts:110-114` 把 `taiko-hit*` 的候选写成 `['taiko-hit300-0', 'taiko-hit300']`（`-0` 在前）；
- 只带帧序列的皮肤因此会把第 0 帧当单张用：爆炸是旧版图，但静止在第 0 帧，并且做了 0.6 → 1.1 的缩放；
- 同时判定文字也被藏掉了（隐藏的门当时是 `legacyExplosions.great !== null`）。

这条只影响 Current behavior 的描述，Desired behavior 照做不变：帧序列要播、不缩放、判定文字的门只看单张。

### 改动

**鼓卷与摇铃的闪**（`TaikoPlayfieldRenderer.ts`）：
- 内置胶囊加一层白色、加色混合的闪层，摇铃中心圆在两个环之后、星号之前加一层；
- alpha 用同一个 `kiaiFlashAlpha` 算；
- 判定时刻：鼓卷取容器判定时刻，摇铃取 `swellJudgedAtMs`；
- 画旧版主体（`taiko-roll-middle`）或旧版摇铃时不加这一层。

**旧版爆炸帧序列**：
- 每档按皮肤链逐层用 `loadLayerAnimation`（osu 跟随圈、判定动画已在用，本票只把它导出）取 `名-0…` 或单张，强击图 `名k` 取自同一层；
- 帧序号用 `legacyAnimationFrameIndex`（同样是现成的）：帧长 1000/60，不循环，从判定时刻起算；
- 每帧按这一帧自己的显示尺寸摆；
- 帧数 > 1 时不缩放（`LegacyHitExplosion.cs:71-72`）；
- 判定文字的隐藏门改为只看单张 `taiko-hit300`（`TaikoLegacySkinTransformer.cs:30`）。

**`legacyNames.ts` 的 `taiko-hit*`** 改为只认裸名：帧序列不再经 `getTextureUrl` 取，而是由 `getAnimationFrameUrls` 逐帧取。

**钩子**：
- 鼓卷、摇铃各加 `flashAlpha`（已乘物件自身 alpha；没有这一层为 null）；
- 爆炸加 `frameIndex` 与 `strongFrameIndex`，读的是精灵上真实贴图在帧表里的位置。

**范围说明**：本票动到了范围外的两个文件，都是 brief 要求的结果：
- `src/modes/osu/osuLegacySkin.ts`：只加了 `export`。brief「Key interfaces」要求复用 osu 已有的帧动画工具，不另造。
- `src/skin/import/legacyNames.ts`：改了 `taiko-hit*` 一组候选。不改它，「判定文字的门只看单张」做不到，因为旧候选会把 `-0` 当单张。

两处都只改 taiko 那一组，不影响 osu。`LegacySkinLayer.test.mts`、`skinTextureBridge.ts/.test.mts` 随之更新。
`TaikoPlayfieldRenderer.swellCentre.test.mts` 里「中心圆四件」改为五件（多了闪层），依据 `ArgonCirclePiece.cs:66-74`、`ArgonSwellCirclePiece.cs:23-31`。

### 先红（`48e/`）

- `red-unit.txt`：两份新单测 `objectKiaiFlash`、`legacyExplosionFrames` 在改动前 9/9 全红：鼓卷 / 摇铃没有闪层读数，爆炸没有帧序号。改写过的 `LegacySkinLayer` 两条（单张只认裸名）没有单独存红记录。
- `red-e2e.txt`：e2e 在改动前的副本上全红（3/3）。副本做法见 `red-e2e-copy-recipe.sh.txt`：48e 动过的 5 个产品文件换回 HEAD，47m 不动。
  - `48e T1`：鼓卷闪层读数缺失；
  - `48e T2`：`帧序号（τ=20.69）` 不对；
  - 18b T5：`单张的帧序号（τ=17.4）` 不对。

### 改后与回归

- `green-unit.txt`：本票新增与改动的 5 份单测 64/64 过。太鼓单测全集 542/542 过（48e 快照上跑）。
- `green-e2e.txt`：工作树构建，43/43 过。范围是 `48e`（2 条）、18b（6 条）、39j（全部，含 47m 的 kiai 用例）、`39d-taiko-legacy-texture-sizes`、18g、18d。
- `check-staged-tree.txt`：暂存区导出后跑 svelte-check、三份 tsc 与单测，9052/9052 过。

### 截图三轮（`48e/shots/`）

脚本 `48e-shot.mjs.txt`。读数与画面都在 `*-log.txt` 里。

**第 1 轮**（1280×720，48e 快照构建）：
- A1（2380，拍间）：鼓卷是 0xeeaa00，摇铃中心黑底，闪层 alpha 0。
- A2（2430，拍 2500 后 10 ms，读数 0.1437）：整条胶囊亮成浅黄，摇铃中心圆变灰亮，tick 箭头仍画在闪层之上（层序对：闪层属于主体，tick 在主体之上）。
- A3（2700，读数 0.0117）：几乎回到 A1。
- A4（3430）：鼓卷已离场，摇铃在命中点上闪（0.1437）。
- B1–B4（只带 `taiko-hit300-0/1/2` 的皮肤）：
  - τ = 8 / 25 / 60 / 150 ms 依次是红 120 px、绿 93.75 px、蓝 75 px、蓝 75 px；
  - 缩放恒 1，alpha 照 120 ms 淡入；
  - 判定文字 GREAT 照常显示；
  - 爆炸在判定圈之下（层序照 `TaikoPlayfield.cs:98-117`）。

**第 2 轮**（1920×1080）、**第 3 轮**（1600×1200，4:3）：工作树构建，48f 的裁切也在场。
- 闪层几何在两种条带高下都铺满胶囊与中心圆；
- 读数与第 1 轮逐位相同（0 / 0.1437 / 0.0117 / 0.1437）；
- 帧序列爆炸宽 = 贴图宽 × 单位：1920 下是 180 / 140.63 / 112.5，1600×1200 下是 200 / 156.25 / 125。

三轮都没有发现要改的地方，所以第 2、3 轮是换视口的复核，不是修复轮。

---

## 48f：物件层裁切

### 核对

brief 正确，票面正文对裁切边的推断（「遮罩在命中点中心以右」）不对，以 brief 为准。依据：
- 官方 `TaikoPlayfield.cs:134-141` 的 `Masked hit objects content` 设 `Masking = true`；
- 它在 `Right area`（`:91-95`，左内边距 `INPUT_DRUM_WIDTH = 180`）里铺满；
- 自身左内边距 76 只挪子物件原点；
- framework `CompositeDrawable.DrawNode.cs:95` `MaskingRect = Source.DrawRectangle`，内边距不缩小裁切。

所以裁切矩形是：x 从 180 单位（本仓 `layout.drumWidth`）到播放场右缘，y 是条带上下缘。

HEAD 的物件层没有遮罩，层序 `drumBody → barLineLayer → objectsLayer → …`，所以鼓卷越过命中点后盖在输入鼓上。
代理规则（`hitShouldBeProxied`、`swellShouldBeProxied`）已对齐官方，不动。

### 改动

- `TaikoPlayfieldRenderer.ts` 的物件层挂一个 `Graphics` 遮罩（挂在物件层自己名下，同鼓面两半的做法）；
- `layoutStatic()` 按 `drumWidth / barTop / barHeight / canvasWidth` 重画遮罩，`resize()` 走同一条路径；
- `dispose()` 先摘遮罩再销毁；
- 代理层、飞出的小音符、判定文字、爆炸、小节线都不在物件层里，不受影响；
- 钩子加 `objectsClip`（遮罩几何经它的世界变换换到画布像素）与 `maskedLayers`（舞台直接子层里挂着遮罩的层名）。

### 先红（`48f/`）

- `red-unit.txt`：`TaikoPlayfieldRenderer.objectsClip.test.mts` 5 条全红，钩子里没有裁切读数。
- `red-e2e.txt`：在 48e 快照（没有裁切）上 2/2 红。T1、T2 都是读数缺失（软断言），并且像素红：输入鼓区域里 251 处是鼓卷色 `238,170,0`。
  - T1 前半段核的是「Great 后的音符在代理层、弹到条带上方照样画出来」，在旧代码上本来就应当通过，它也确实通过了。
  - 第一次跑红时，T1 红在了这前半段：探针按命中点 x 取音符，可命中后的音符会随卷动左移，不停在命中点上。这是测试自己的错。改成取可见性钩子里音符容器的真实位置之后重跑，红只落在像素那一处（本文件记录的就是重跑这一次）。

### 改后与回归

- `green-unit.txt`：`objectsClip` 5/5 过；太鼓与 shared 单测全集 649/649 过。
- `green-e2e-run1-all-taiko.txt`：全部太鼓 spec 一次跑完，63 过、3 红。3 红都是测试侧的问题，逐条：
  1. `48f T1` / `T2`：像素扫描从 x = 2 起，扫进了画布左缘 0–24 px 的 HUD 竖条（盖在整个播放场之上，读数 `(16, 296.3) = 48,166,107`）。扫描改从 x = 30 起。红版副本上的鼓卷色从 x = 2 一直铺满整个鼓区，起点挪到 30 不改变先红的结论。
  2. `39d-taiko-legacy-texture-sizes` :281「taiko 大鼓：taiko-big 贴图存在时……」：横向游程实测 151 px（169–319），期望 160.6 px。
     - 原因：这颗大鼓的旧版贴图直径约 171 单位，在命中点（256 单位）上左缘落在约 170 单位，比裁切左缘（180 单位，1280×720 下 168.75 px）更靠左，被裁掉约 9.6 px。
     - 官方同样会裁：音符没判定，在 `Masked hit objects content` 里。
     - 所以用例改量竖直游程：条带高 200 单位，鼓点上下都在条带内。
- `green-e2e-run2.txt`：改过的两份 spec（`48f-taiko-objects-clip` 与 `39d-taiko-legacy-texture-sizes`）在合并后的工作树上重跑，12/12 过。其余 11 份太鼓 spec 的 54 条在第一次跑时已经全过。两次合起来，全部太鼓 spec 66/66 过。

### 截图三轮（`48f/shots/`）

脚本 `48f-shot.mjs.txt`，第 2、3 轮由 `rounds23-shot.mjs.txt` 一次跑完。`before` 是 48e 快照，`after` 是工作树。

**第 1 轮**（1280×720）：
- `before-A2`：鼓卷从画布左缘起整条盖在输入鼓上；
- `after-A2`：鼓卷在 x = 169 处齐齐截断，输入鼓完整露出来，命中点上的 tick 箭头照常；
- `B1`：旧版皮肤，`taiko-roll-middle` 的平头主体，前后对比相同；
- `A1`：Great 后 150 ms 的音符在条带上方（代理层），前后都画着，被排行榜 HUD 盖住一角（HUD 在上，层序本来如此）。

**第 2 轮**（1920×1080）、**第 3 轮**（1600×1200）：
- 裁切矩形读数是 `(253.125, 303.75)–(1920, 585)` 与 `(281.25, 337.5)–(1600, 650)`，与手算的 180 单位 / 条带上下缘一致；
- 画面同第 1 轮。

三轮都没有要改的地方。

---

## 门禁

- 并入集成分支 `<pruned>` 之后（合并提交 `<pruned>`，合并只带进 `.scratch` 文件，`src/`、`tests/` 与合并前逐字节相同），`npm run check`（pipefail）退出 0，单测 9057/9057。
- 48f 收尾改了两份 spec（`48f-taiko-objects-clip`、`39d-taiko-legacy-texture-sizes`）之后，在最终工作树上又跑了一次 `npm run check`，退出 0，9057/9057。末尾 20 行（取自这一次）见 `c-taiko/check-final-tail20.txt`。
- 交付前再 `git fetch` 核过：远端集成分支仍是 `<pruned>`，无需再并。
- 逐票提交前，都把暂存区导出跑过一遍（`47m/check-staged-tree.txt`、`48e/check-staged-tree.txt`）。因为 48e、48f 的改动在同一个文件里交错，提交时是从 48e 快照取的暂存内容，这一步用来确认每个提交单独也能通过。

## 受影响的 spec 面

本机跑过的：
- 新增：`48e-taiko-kiai-flash-explosion-frames`、`48f-taiko-objects-clip`；
- 改动：`39j-taiko-legacy-playfield`（47m）、`18b-taiko-hit-effects`（48e T5）；
- 全部太鼓 spec（48f 收尾那次）：18b、18c、18d、18e ×2、18f、18g、18h、`22h2-taiko-preempt`、`39d-taiko-legacy-texture-sizes`、39j。

建议 leader 远端回归时带上的：
- 其余跑太鼓局的 spec：`21e-fail-visuals` S9（太鼓失败掉落）、`22h4-hd-alpha`、`22h4-flashlight`、`25e-playback-input-feedback`、`gameplay-four-modes`、`39d-default-skin-unaffected`；
- 48e 动到 osu 模块的那部分：用到 `loadLayerAnimation` 的 osu 旧版皮肤 spec（`39m-osu-legacy-feedback`、`39g-skin-ini-behaviour`）。本票对 `osuLegacySkin.ts` 只加了 `export`，行为不变。

21e S9 读的是 Pixi 状态，不读像素，所以 48f 的裁切不影响它的读数。物件掉出条带时画面上会被裁掉，这与官方一致：`FailAnimationContainer` 原地变换 `DrawableHitObject`，物件本来就在被裁的容器里。

## impeccable

三张票没有改 `.svelte` 或 CSS，只改了 Pixi 渲染与测试，所以 impeccable `detect` 不适用。

## 范围外发现

没有需要另开票的。三张票里与票面不符的两处都已在上文「核对」里写明，按 brief 处理：
- 48e Current behavior 对「只有帧序列的皮肤」的描述不对；
- 48f 票面正文对裁切边的推断不对，brief 已更正。
