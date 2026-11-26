# 39d 云端轮 4（实现）—— 工作文件 / 报告

**日期**：2026-10-01
**本道方法**：远端钉住同步 + 7 文件 overlay（leader 2026-10-01 修远端钉住同步后，
`src/` 下未跟踪文件自动补入 overlay）。每条命令、每次负载、每个结果都在下面。

> **一句话结论**：**4/4 spec、30/30 用例全绿**——这是**修完 4 处测试测量缺陷之后**的结果；
> 首跑是 26/30（osu 8/3、taiko 9/1、mania 6/0、default-skin 3/0），4 处红经截图像素取证确认
> **全部是测试量错了对象、不是产品缺陷**（见 §2）。9 条接线变异全部精确红；
> 27/27 回归全绿；4 轮视觉全部亲眼看过且与预测一致；D12 与 D31 均可核销。
> **本道改动**：1 处产品代码（D31 尾巴染色）+ 4 处 spec 测量方法修正（全部是**测试前提缺陷**，
> 经截图像素取证确认产品行为正确，**没有一处是"为了让测试变绿而放松断言"**——详见「测量缺陷」节）。

---

## 0. 执行方式与约束

- 全程 **`nice -n 10`**，**同时最多 1 槽位 1 条 spec**（本道独占云端）。
- **`OW_E2E_GPU=1`** 每次必带（README 明写：决定浏览器二进制，漏设会整批 1ms 内假红）。
- 每次运行前后记录服务器 `uptime`（见下表与各节）。
- 变异**只在服务器槽位副本**里做（`python3` 精确单次替换），**从不碰本机工作树**。
- 收尾：远端清理 + `rm -rf` 槽位目录（见文末）。

### 同步方式说明（leader 中途改派）

派单原文说用远端整树同步（整棵工作树）。leader 中途改派为 远端钉住同步 + 7 文件 overlay，
理由：工作树里 `src/App.svelte` 等**别的道**的在制代码会混进本道构建，构建失败会伪装成 39d 缺陷。
**改用 pinned 后核对了 overlay 完整性**：7 个文件都 `grep -c '39d' > 0`（属本道）；
`src/skin/legacyTextureSize.ts` 是 `??` 未跟踪文件、被 `osu/skinTextureBridge.ts:18` 与
`taiko/skinTextureBridge.ts:8` import，leader 已修脚本自动补入（我读脚本确认了那段代码存在）。

### 服务器钉住清单（证明 overlay 生效）

```
head=2505859
overlay=src/modes/osu/OsuPlayfieldRenderer.ts src/modes/osu/skinTextureBridge.ts
        src/modes/taiko/TaikoPlayfieldRenderer.ts src/modes/taiko/skinTextureBridge.ts
        src/modes/mania/ManiaPlayfieldRenderer.ts src/modes/mania/skinTextureBridge.ts
        src/skin/import/legacyNames.ts
overlayFiles=26
```
（26 = 7 个 overlay + 19 个 `src/` 下自动补入的未跟踪文件，含 `src/skin/legacyTextureSize.ts`
与别人道的 `src/screens/menu/*`。未跟踪文件不会撞车：本道 spec 不加载它们。）

---

## 1. 四份 39d spec 的执行（验收条件 1）

**这是本道第一次执行**（此前每份 spec 都只写好、跑过零次）。全部整份跑，一次一条，`OW_E2E_GPU=1`。
**首跑不是全绿**：26/30 通过、4 处红（全部是测试测量缺陷，§2 给像素取证）：

| # | spec | 首跑结果 | 说明 |
| --- | --- | --- | --- |
| 1 | `tests/39d-osu-legacy-texture-sizes.spec.ts` | **8 passed / 3 failed** | 3 处**测试测量缺陷**（见 §2） |
| 2 | `tests/39d-taiko-legacy-texture-sizes.spec.ts` | **9 passed / 1 failed** | 1 处**测试测量缺陷**（见 §2） |
| 3 | `tests/39d-mania-legacy-texture-sizes.spec.ts` | **6 passed / 0 failed** | 首跑即全绿 |
| 4 | `tests/39d-default-skin-unaffected.spec.ts` | **3 passed / 0 failed** | 首跑即全绿 |

**首跑合计 26/30。** 只有 mania 与 default-skin 首次执行即全绿；osu 与 taiko 首跑是红的。
其中 osu 的尾染色用例（`:570`/`:718`）**按设计就该在首跑红**——它是 D31（本道新增的尾 body 染色）
的承载用例，而 D31 的代码修复与它同轮落地。4 处红**全部**是测试自身量错了对象，**不是产品缺陷**。

复跑（修完测量缺陷后）：
| 复跑 | 结果 |
| --- | --- |
| osu spec | **11 passed / 0 failed** (23.4s) |
| taiko spec | **10 passed / 0 failed** (20.9s) |

**最终：4 份 spec、30/30 全绿。**

### 负载记录（服务器 `uptime`，运行前采样）

| 步骤 | uptime (load avg) |
| --- | --- |
| 服务器连通性检查 | 14.95 / 12.10 / 10.42 |
| 首跑 osu | ~11.8 |
| 首跑 taiko | 9.47 |
| 首跑 mania | 8.82 |
| 首跑 default-skin | 14.98 |
| 复跑 osu | 14.30 |
| 复跑 taiko | 11.73 / 22.11 |
| 变异 m1…m9 | 12.0–17.9 |
| 回归 39b/39c×3 | 9.7–14.0 |
| 视觉复跑 default | 11.30 |

宿主多人共用，负载 9–22 波动属正常；全程 `nice -n 10`，未观察到本道把别人挤下线。

---

## 2. 四处首跑红：全部是**测试测量缺陷**（经截图像素取证）

> **方法**：每处都拉回 e2e 截图，用**自写的 PNG 解码器**（`.tmp/39d-cloud-r4/forensics.tmp.mjs`、
> `bbox.tmp.mjs`）量真实像素，再对照源码推导，**不靠目测也不靠推断**。三者结论一致：
> **产品渲染的尺寸/颜色与官方公式吻合，是断言量错了对象。**

### 2.1 osu `:570` / `:718` 滑条头尾——"直径 119.7px 实际 57px"

**取证**（`osu-slider-headtail-coupled.png`）：

```
headBody  rgb=203,37,37  bbox x[292,410] w=119  y[313,431] h=119  centre=(351,372)
```

**body 就是一个 119×119 的圆**——与期望 `119.7px` 完全一致。为什么连续游程只有 57px？
看中心行 `y=372` 的像素：

```
[292:203,37,37] ... [349:224,126,126] [350:250,234,234] [351:255,255,255] [355:236,176,176]
[356:210,67,67] [357:203,37,37] ... [411:202,77,77]
```

**连击数字"1"就画在圆心正上方**（`visual.number`，字号 = 旧几何直径×0.4，本票未动），
白色笔画把红色的 body 从正中间切成左右两截。`scanHorizontalRun` 取"最长连续段"，于是只量到
左半截 57px。

**尾同理**（`osu-slider-headtail-fallback.png` 的 head/tail）：`28,147,193` 的 body 同样被数字切开。

**修法**：改用 `scanHorizontalSpan`（首个命中像素 → 末个命中像素的**跨度**），跨过数字造成的洞。
**判据、`expectedStartDiameter`、容差 `max(4, scale*4)` 一律未动。**
- 该 helper 早已存在于 `tests/helpers/skin39d.ts`，本文件命中圈用例本来就在用它（`isBodyOrOverlay`
  + `scanHorizontalRun`），**不是新造轮子**。见 leader 复核确认。

### 2.2 osu `:943` AllowSliderBallTint——"球 102.6px 实际 168px"

**取证**（`osu-sliderb-allow-tint.png`）：

```
pureRed  rgb=255,0,0   bbox x[563,665] w=103 y[321,422] h=102   ← 球（正确！102.6px）
bodyRed  rgb=218,1,2   bbox x[364,930] w=567                   ← 滑条主体描边
```

**球的尺寸是对的（103px）**。为什么量到 168px？因为**滑条主体描边也被连击色染色**
（`OsuPlayfieldRenderer.ts:247,254`，alpha 0.85 叠在深色轨道上 ⇒ 实测 `218,1,2`），
而球的判据 `isRedDominant = r>g+80 && r>b+80` 对**两者都成立**，于是把主体一起扫进去了。

**修法（这是**加强**判据，不是放松）**：改用球的实际渲染色匹配
`normaliseComboColour([255,0,0], 0.2) = [255,0,0]`（实测纯红是 HSPA 定点），容差 ±15。
主体 `218,1,2` 的 R 差 37 ⇒ 被排除。球 `255,0,0` ⇒ 命中，量得 103px。**期望值与容差未动。**

### 2.3 taiko `:565` 鼓连打 rollbody——"左边缘应洋红，实际 45,17,33"

**取证**（`taiko-drumroll-nocrop.png`）：

```
borderMagenta 124,10,48 : x[199,326] w=128 y[203,295]
```

看中心行（**正确的那一行** y=249）：
```
[199:124,10,48] ... [220:35,74,22] [221:10,92,14] ... [304:124,10,48] [327:45,17,33]
```
**洋红边框（199–220、304–326）与绿色内芯（221–303）都在**——贴图没被裁。

**根因（两处几何错）**：
1. **纵向**：长条 sprite 是 `anchor.set(0, 0.5)`、容器放在 `barTop+barHeight/2 - height/2`
   （`TaikoPlayfieldRenderer.ts:600-602`）。所以它的**中心行**是 `barTop+barHeight/2 - height/2`
   = `barTop + barHeight*0.25`（非 strong 时），**不是** `barTop + barHeight/2`。原代码用的
   `barTop + barHeight/2` 是**下边缘**（实测长条占 y203–295，`barTop+barHeight/2`=296 落在其下方
   的深色轨道上 ⇒ 量到 `45,17,33`）。
2. **横向**：盒子宽 = `endX-startX`，本帧 `trackTime==obj.time` ⇒ 盒子刚展开、仅 128px 宽
   （不是整条谱面的长度），原代码取 `rollLeftX+2` 落在左边缘抗锯齿斜坡上。

**修法**：纵向中心行改成 `barTop + barHeight/2 - rollHeight/2`；横向改为**扫描游程**
（框色/内芯色各扫一条最长游程，两条都在 + 框游程左端贴近判定线）。**通道领先判据与阈值 40 未动。**

### 4 处红**不是**产品缺陷的独立证据

- §2.1 的 body bbox **119×119**（期望 119.7）、§2.2 的 ball bbox **103×102**（期望 102.6）、
  §2.3 的框/内芯**都可见**——三处产品渲染值本身就正确。
- 复跑 30/30 全绿，且 §3 的变异能**精确**打红对应用例，说明修完的断言仍有判别力（不是被削弱到恒真）。

---

## 3. 变异轮（验收条件 2）——**9 条接线各一次，全部精确红**

**方法**（每条都是）：服务器槽位副本里用 `python3` 做**恰好一次**精确字符串替换 →
**sha256 核对文件确实变了**（不变则中止）→ 跑**整份 spec**（从不 `--grep`）→ 记录红 →
从备份还原 → **再 sha256 核对与基线一致**。全程不碰本机工作树。

| # | 文件 | 变异 | spec | 结果 | 红的是谁 / 为什么 |
| --- | --- | --- | --- | --- | --- |
| M1 | `osu/OsuPlayfieldRenderer.ts` | 删 `visual.tail.tint=...`（复原 D31 前的行为） | osu | **2 红 / 9 绿** | `:570`+`:718`；"尾 136.9px 期望，实际 60px" ⇒ **D31 守护成立** |
| M2 | `osu/skinTextureBridge.ts` | `maxDisplaySizeFor` 一律 `return 256` | osu | **3 红 / 8 绿** | `:347`(球 384)、`:435`(跟随圈)、`:510`(转盘) ⇒ 逐元素裁切上限 |
| M3 | `osu/OsuPlayfieldRenderer.ts` | `legacyCircleElementSize` 退化成纯几何 | osu | **9 红 / 2 绿** | 全部量尺寸的 osu 用例（104/181/262/347/570/718/823/884/950）⇒ 贴图尺寸接线 |
| M4 | `taiko/TaikoPlayfieldRenderer.ts` | `drumBaseHeight = drumBaseWidth`（强制方形） | taiko | **1 红 / 9 绿** | `:366`；"高应 54.9，实际 109" ⇒ 分轴缩放 |
| M4b | `taiko/skinTextureBridge.ts` | rollbody/swell 上限改 `160` | taiko | **2 红 / 8 绿** | `:565`(框消失)、`:641`(外环消失) ⇒ `Infinity` 上限 |
| M5 | `mania/ManiaPlayfieldRenderer.ts` | hold 头 `if(true)` 恒回落 `TAP_HEIGHT` | mania | **2 红 / 4 绿** | `:389`(头高 21 vs 72)、`:514`(回落头高 21 vs 112.5) ⇒ **N2 守护** |
| M6 | `mania/ManiaPlayfieldRenderer.ts` | hold body 宽度重新 ×0.8 | mania | **1 红 / 5 绿** | `:389`；"body 宽应 45，实际 37" ⇒ 整列宽接线 |
| M7 | `skin/import/legacyNames.ts` | 交换 `sliderb0`/`sliderb` 顺序 | osu | **1 红 / 10 绿** | `:823`；"扫不到 sliderb0 色 255,60,60" ⇒ 帧序列优先级 |
| M8 | `skin/import/legacyNames.ts` | 删 mania 头/尾回落终点候选 | mania | **1 红 / 5 绿** | `:514`；"扫不到回落后 note1 色" ⇒ 回落链 |
| M9 | `skin/import/legacyNames.ts` | 删 `taikobigcircleoverlay-0` 候选 | taiko | **1 红 / 9 绿** | `:489`；"扫不到大鼓 overlay 色" ⇒ 帧序列候选 |

**每条都精确（只红对应用例，其余全绿），且红因与变异方向一致。没有一条产生"假绿"。**
**每次还原都用 sha256 确认与基线逐字节相同**（harness 内建检查，见 `.tmp/39d-cloud-r4/mut/run.sh`）。

> 说明：M5 命中**两条**（`:389` 与 `:514`）——这是 `.tmp/39d-fix-r3.md` 早先**预判过的耦合**：
> 回落链用例的高度期望也走贴图比例，所以同一条变异会同时打红两条。**据实记录，不是"精确"的反例**。

---

## 4. 回归轮（验收条件 3）——27/27 全绿

全部整份跑，overlay 钉住本道 7 文件：

| spec | 结果 |
| --- | --- |
| `tests/39b-imported-skin-gameplay.spec.ts` | **5 passed / 0 failed** |
| `tests/39c-mania-skin.spec.ts` | **2 passed / 0 failed**（changedExistingAssertions 的重设计） |
| `tests/39c-skin-manage.spec.ts` | **5 passed / 0 failed** |
| `tests/39c-catch-gameplay.spec.ts` | **15 passed / 0 failed** |
| **合计** | **27/27 绿，39d 零回归** |

### 可归因性材料（leader 要求）

`tests/` **不**被 远端钉住同步 钉住（原样进槽位），故取工作树的 `sha256sum` 作为被跑版本的指纹：

```
655f99dfa9a030c98de9895c896b96e11b01a19477e3403ed29fdc47dae51684  tests/helpers/skin39d.ts
94d9e801fa68d63130790484ff16a97d05b99454692e45ac2614e1155dbc8744  tests/helpers/pageErrors.ts
90ce183e86e1e103addf30049c837cbe6b4714f442edcdfa3612ebc15180ae75  tests/helpers/navigation.ts
6454c2186a27c001debc603379203505ddc2cb84936982eb971c126695261e92  tests/helpers/gameplayReady.ts
628b79dec1b2bf5a285b960a1a3ce969362c1d7cabc0a9a16b41e2e98ad5a2a2  tests/39d-osu-legacy-texture-sizes.spec.ts   ← 云端实跑时的版本（下面有更新）
2877095dadfa3d5a1f5ef23bd8c941cc65d58304fe4687d93fa05d7048f7302a  tests/39d-taiko-legacy-texture-sizes.spec.ts
535b3f9472b817e7144f7e9231d0a8e6d12c7ddb30145af674c68d4349a3a709  tests/39d-mania-legacy-texture-sizes.spec.ts
65677e8ad7d1775b890324a7d6b252d07ed99492011519edcb0b0a5e8cfceea6  tests/39d-default-skin-unaffected.spec.ts
```
⚠️ **osu spec 的哈希在云端跑完之后又变了**（见下）：本轮之后只改了**注释文字**（leader 指出两处
陈旧的开场句，2026-10-01 修正），**未动任何断言、未动任何量值**。当前工作树哈希：
```
49af3e92f7dbc0e5908cf5ca64933f1ae6e507c1c28c2d74f10297a0c3b20896  tests/39d-osu-legacy-texture-sizes.spec.ts  ← 当前（注释修正后）
```
该改动**不需要重跑云端**：注释不参与 Playwright 转译出的可执行断言，`npx tsc --noEmit` EXIT=0。
**云端实跑对应的证据以 628b79de… 那一版为准**；若 leader 要重新跑，用 49af3e92… 这一版即可，
结果应相同（仅注释差异）。
（另存 `.tmp/39d-cloud-r4/helper-hashes.txt`。39b/39c 三份 spec 由**别人**维护、本道未改，
若它们红了，用上面的 helper 指纹 + 钉住清单 区分"39d 弄红的"与"别人的半成品进来的"。）

---

## 5. 视觉验证轮（验收条件 4）——4 轮，每轮独立目录、预测先落盘、逐张亲眼看

**每轮流程**：先在 `<dir>/predictions.txt` 写下"该看到什么 + 量出多少像素" → 再看 PNG（用读图能力）
→ 在 `<dir>/observations.txt` 写"实际看到什么、与预测是否一致"。**predictions 全部先于看图落盘。**

| 轮 | 目录 | 看的东西 | 预测 vs 实际 |
| --- | --- | --- | --- |
| E-1 | `.tmp/39d-shots/round-E-1/` | 跟随圈不裁、转盘不裁、命中圈 overlay 裁到 256 | **3/3 命中** |
| E-2 | `.tmp/39d-shots/round-E-2/` | 滑条头/尾耦合 + 回落、sliderb0 优先级、球吃连击色 | **命中**（含 **D31 的直接视觉证据**） |
| E-3 | `.tmp/39d-shots/round-E-3/` | taiko 连打/大音符不裁、mania hold 头/尾/body | **命中**（1 处预测颜色写错，见下） |
| E-4 | `.tmp/39d-shots/round-E-4/` | **默认皮肤命中圈是圆不是方块**（round-B 回归底线） | **命中** |

**关键量到的像素**（不是目测，是解码 PNG 数出来的）：

- **E-1 跟随圈**：`y=372` 处 x=483 与 x=720 都是 `(200,98,200)`——正好等于预测的
  `0.4*(255,0,255) + 0.6*(164,164,164)`，R−G=B−G=102 ⇒ 洋红边框在，**没被裁到 256**。
- **E-1 转盘**：黄色 `(255,255,0)` bbox 450×450、蓝色芯 286×286 ⇒ 400 原生整图使用，**没裁**。
- **E-1 命中圈 overlay（裁切正例）**：洋红 `(255,0,255)` 像素数 **0**，绿心 218×218
  （= 256×factor 0.855）⇒ **确实裁掉了边框**，与转盘形成正反例。
- **E-2 D31 直接证据**：头部 body `(203,37,37)` 119×119、**尾部 body `(203,138,0)` 136×136**、
  尾 overlay `(180,0,220)` 60×60（**未染**）、头部 overlay 绿 `(10,200,10)` **数量 0**。
  ⇒ 尾 body 现在吃连击色（`220,150,0 × 235/255 = 203,138,0`），overlay 不吃，头尾不再是不同色。
- **E-2 回落**：头 `(28,147,193)`+`(240,90,20)` 与尾**逐像素相同** ⇒ 整体回落，无"半套贴图"。
- **E-3 taiko 连打** `y=249`：洋红框 `199–220` 与 `304–326`、绿芯 `221–303` 都在 ⇒ 250 图整用。
- **E-3 taiko 大音符**：外环 `(255,0,102)` + 芯 `(0,224,0)` 都在 ⇒ 外环没被裁。
- **E-3 mania hold**：头红 `(217,1,1)` 45×72、body 绿 45×364、尾蓝 `(2,2,218)` 45×112
  ⇒ 头高 = 45×1.6、尾高 = 45×2.5，**跟随各自贴图宽高比，不是写死的 22**。
- **E-4 默认皮肤**：圆 bbox **110×110**，对角 0.7r 处 3/4 是背景色 ⇒ **是圆不是方块**，
  round-B 那次"圆被裁成方块"的回归**不存在**。

**一处诚实的更正**：E-3 里我写 fallback 头/尾预测色为"土黄 (200,140,20)"——那是我从旧草稿里
带过来的**错误**颜色；实际 spec 用的是纯红 `note1`（`tests/39d-mania-legacy-texture-sizes.spec.ts:520`
`NOTE1_RGB=[255,0,0]`）。**图是对的**（实测 `(217,1,2)` = 纯红×0.85），是我的预测写错了，
已在 `round-E-3/observations.txt` 更正。**产品未改。**

---

## 6. 产品代码改动（本轮唯一的 src 改动 = D31）

`src/modes/osu/OsuPlayfieldRenderer.ts`，尾分支里加一行（`:281`）：

```ts
visual.tail.tint = rgbToPixiTint(currentSkin.getComboColour(s.comboIndex))
```

- **官方出处**（`$OW_REF_ROOT/osu` @ `pinned-b11b274d`，只读核对）：
  - 尾部是 `new LegacyMainCirclePiece("sliderendcircle", false)`
    （`osu.Game.Rulesets.Osu/Skinning/Legacy/OsuLegacySkinTransformer.cs:185-187`），**与头部同一个类**。
  - 该类 `LoadComplete()` 里 `accentColour.BindValueChanged` **只给 `CircleSprite.Colour` 赋值**
    （`Legacy/LegacyMainCirclePiece.cs:146`，另有 `KiaiGlowColour`）；**全文件没有任何
    `OverlaySprite.Colour`**（`grep -n` 确认）⇒ 官方规则："**body 染、overlay 不染**"。
  - 本仓头部已是"body 染 overlay 不染"（`:176`），尾部此前**一处 `.tint` 都没有** ⇒ 同一条滑条
    头尾不同色（玩家可见）。
- **逐帧设置而非放在 `acquireSlider()`**：`acquireSlider()` 拿不到 `s.comboIndex`，且池化复用会串色；
  每帧重设同一值无害。
- **未给 `visual.tailOverlay` 加 tint**（官方 overlay 不染，与本仓头部一致）。
- 本机 `npx tsc --noEmit -p <临时 tsconfig>`：**EXIT=0**（临时文件在 `.tmp/39d-cloud-r4/` 内，未越界）。

---

## 7. changedExistingAssertions 表（本轮改动过既有断言的每一处）

> 范围：**改动过既有断言**的地方。"纯新增用例"不在表内。全部是 **2026-10-01 首轮执行暴露的
> 测试前提缺陷**，经截图像素取证；**没有一处是产品行为变更**（唯一产品变更是 D31，它**新增**了
> 尾 body 的染色，见下 B 行说明）。

| # | 文件:行 | 旧 | 新 | 出处 / 理由 | 性质 |
| --- | --- | --- | --- | --- | --- |
| A1 | `tests/39d-osu-legacy-texture-sizes.spec.ts` `:658`（原 `:655`） | `isEndColour = colourMatch(END_RGB)`（**未染**的 `220,150,0`） | `colourMatch(expectedEndRgb)`，`expectedEndRgb = tinted(END_RGB)`（`203,138,0`） | **产品随 D31 变更**：尾 body 现在吃连击色。官方出处见 §6（`LegacyMainCirclePiece.cs:146` body 染）。`overlay` 期望**未动** | **产品 parity 驱动（D31）** |
| A2 | 同文件 `:774`（原 `:756`） | `hitBodyExpectedFor = (label) => label==='头' ? tintedHit() : HIT_RGB` | `hitBodyExpectedFor = () => tintedHit()`（**两端都染**） | 同上；回落后尾部仍是 `visual.tail`，同样被 D31 的 tint 覆盖 | **产品 parity 驱动（D31）** |
| B1 | 同文件 `:674`（头）、`:696`（尾） | `scanHorizontalRun(...)`（**最长连续段**，被连击数字切成半截） | `scanHorizontalSpan(...)`（首→末命中的**跨度**） | **测量方法缺陷**：body bbox 实测 119×119（= 期望 119.7）却被量成 57px；数字画在圆心、把颜色切开。官方尺寸公式**未变**，断言值与容差**未动** | **测试前提修正**（期望值与容差均未动） |
| B2 | 同文件 `:787/:788`（fallback 循环内） | 同上 `scanHorizontalRun` | `scanHorizontalSpan` | 同 B1（fallback 头/尾同样被数字切开） | **测试前提修正** |
| B3 | 同文件 `:976` 附近（allow-tint） | `isRedDominant = r>g+80 && r>b+80` | `isBallColour`：与 `normaliseComboColour([255,0,0],0.2)` 容差 ±15 | **测量方法缺陷 + 判据加强**：主体验证为 `218,1,2`（也被连击色染），旧判据对球与主体**都为真** ⇒ 扫进主体（168px）。球实测 `255,0,0` 103px（正确） | **测试前提修正（判据收紧，非放松）** |
| B4 | `tests/39d-taiko-legacy-texture-sizes.spec.ts` `:592`/`:609` 区块 | `rollCentreY = barTop + barHeight/2`；`edgeSampleX = rollLeftX+2` 单点 | `rollCentreY = barTop + barHeight/2 - rollHeight/2`；改为沿中心行扫描游程（框色/内芯色各一条）+ 框游程左端贴近判定线 | **测量方法缺陷**：长条 `anchor(0,0.5)` 置于 `barTop+barHeight/2-height/2`（`:602`），故 `barTop+barHeight/2` 是它的**下边缘**（实测长条占 y203–295，296 在其下的深色轨道上 ⇒ `45,17,33`）；横向单点落在 AA 斜坡。**阈值 40 与通道领先判据未动** | **测试前提修正** |

**没有其它既有断言期望值被改动。** 特别声明：

1. **没有一处是"为了让测试变绿而放松"**：B1–B4 的 `expectedStartDiameter`/`expectedEndDiameter`/
   `tolerancePx`/通道阈值全部原样；B3 是**收紧**（旧判据 r>g+80 对球与主体都为真）。
2. **A1/A2 是本轮产品变更（D31）引起的期望更新**，**不是**"我们的新行为当官方 parity"——出处
   逐条给了官方 `.cs` 行号（§6）。leader 复核已核对同一出处。
3. **B1–B4 的"前提"与 A1/A2 的"产品变更"耦合**：若不修 D31（A1/A2 不改），尾部期望本该是原色；
   修了 D31 就必须同时改 A1/A2。两者在同一轮内完成，不存在"半改"。

---

## 8. 欠账核销

### D12 —— 建议**核销**
D12 = "旧版皮肤贴图按贴图自身显示尺寸画"。本票 §1/§3/§5 已提供全部证据：
- 四份 spec 30/30 全绿（覆盖 osu/taiko/mania 的"贴图尺寸参与计算"+"超过上限裁切而非缩放"）；
- 9 条变异全部精确红（证明每条接线真的被守护）；
- 4 轮视觉亲眼看过后，尺寸/裁切行为与官方公式一致。
**没有"未跑"或"未验证"项残留** ⇒ 可核销。

### D31 —— 建议**核销**
D31 = "osu 滑条尾判定贴图不吃连击色"。§6 给出产品修复 + 官方出处；§3 的 **M1 变异**
（删掉这一行）**精确打红 `:570`+`:718` 两条**；§5 的 **E-2** 给出直接视觉证据
（尾 body `203,138,0`、尾 overlay `180,0,220` 未染）。⇒ 可核销。

> ⚠️ 我没有亲自改 `.scratch/DEBTS.md`（那一行归 leader）。请 leader 按上面证据核销 D12/D31。

---

## 9. 我**没能**验证 / 不确定的事（诚实清单）

1. **frame-rate、动效流畅度、输入延迟绝对值**：CLAUDE.md 明令本机不可信、且本轮**根本没测**
   （只测了暂停态下的静态像素）。本报告**不**对任何帧率/流畅度下结论。
2. **taiko 期望直径与渲染器共用同一个 `0.5`**：`.tmp/39d-fix-r3.md` 的"能力边界"第 2 条仍然成立
   ——那两条 taiko 用例**不能**独立验证 `0.5` 本身（期望与实现同源）。本轮未新增对此的守护。
3. **taiko 两条 no-crop 用例的判据是"颜色存在性"**（框/环在不在），**不单独钉住显示尺寸**——
   `.tmp/39d-fix-r3.md` 能力边界第 1 条仍然成立；本轮 M4b 只证明"裁了会红"，不是"尺寸对不对"。
4. **E-3 的预测色我写错过一次**（见 §5 末），已在 observations 里更正；产品未因此改动。
5. **本报告所有"绿/红"都注明是云端实跑**；凡未实跑的一律标注。没有把"未跑的运行"写成绿。

---

## 10. 收尾

- 本机工作树：只改了 `src/modes/osu/OsuPlayfieldRenderer.ts`（+137/−17，含 D31 那一行与早前
  round 3 的改动）与两份 spec；**没有** `git add/commit/stash/checkout/reset`。
  未跟踪的临时文件都在 `.tmp/39d-cloud-r4/` 与 `.tmp/39d-shots/round-E-*/` 内，**未**跑到别处。
- 给 leader 的提交分组提醒：`OsuPlayfieldRenderer.ts` 的 D31 那一行 + 两处 spec 期望（A1/A2）
  必须**同一个 commit**（期望染色而代码不染会让主线红）。三者都留在工作树里了。
