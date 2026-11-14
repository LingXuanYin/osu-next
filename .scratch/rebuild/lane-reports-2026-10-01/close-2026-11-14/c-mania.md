# 收尾批次 c-mania：48h → 48i

分支 `impl/c-mania`，基于集成分支 `53260b82`，最后并入集成分支 `3bcd8816`（合并提交 `834441f3`）。证据在同名子目录 `c-mania/<票号>/`；跨票的门禁与回归在 `c-mania/` 顶层。
两张都只改 `src/modes/mania/**` 与 mania spec（外加 `tests/helpers/skin39k.ts` 一个辅助函数）；没有改 `.svelte` / CSS，impeccable 不适用（见文末）。

| 票 | 处置 | 提交 | 先红 |
| --- | --- | --- | --- |
| 48h | 做了 | `0ac44bf4`；e2e 首跑暴露用例的一处错误前提，补交 `ae57a7a7` | 单测 `holdNoteSpan` 3/6、`ManiaRuleset.holdDrop` 4/5、`ManiaPlayfieldRenderer.holdSpan` 4/6 先红；e2e 在 m1 副本（纯函数换回旧的夹住）上 4/4 红 |
| 48i | 做了 | (1)(2) `f7813831`；(a) 细线 `d621e42c`；两次并入集成分支 `759173d2`、`b65bb621` | 单测 `playfieldFit` 6/8、`ManiaPlayfieldRenderer.frame` 3/5（后补裁切 1/7）、`judgementDisplay` 1/25 先红；e2e 在 48h 状态的构建上 4 红。(a)：渲染器帽镜像 2 条先红；e2e 帽条用例在 HEAD 构建上红（15 个设备像素） |

---

## 48h：长条头只在头已命中、开始之后没松过手时停在判定线

### 核对

brief 的说法与代码、官方一致：
- HEAD 两条绘制路径都把头、尾的相对位置取 `max(0, …)`，不看头的判定；
- 官方 `DrawableHoldNote.cs:255-271`：`Time.Current >= StartTime` 之后，只有 `Head.IsHit && !Result.DroppedHoldAfter(StartTime)` 才改 `sizingContainer.Height`（头随之停在判定线、身被截）；否则 `sizingContainer.Height` 保持上一帧的值。开始之前恒为 1；
- `DrawableHoldNoteHead.cs:56-64`：头不自己改可见状态，`:58-60` 注释原话「命中时停在判定线，松手后滚过判定线」；
- `HoldNoteJudgementResult.cs:30-39` 的 `DroppedHoldAfter(t)`：按住状态记录里有 `time ≥ t` 且 `holding == false` 的一条即为真。松手与尾判定落定都会记一条 `false`。

两点 brief 没写、按官方定下的细节：
- 「截短量冻结」实现成冻结**截短比例**（`sizingContainer.Height` 是相对值），不是冻结像素：滚动速度在松手之后变了，剩下的身子仍按官方的比例走。恒速时它等于「松手后头的位移 = 从松手时刻起按滚动速度走过的距离」；
- 「开始之后第一次松手的时刻」也包括尾判定落定那一刻（官方 `CheckForResult` 落定时 `ReportHoldState(false)`）。

### 改动

- 新纯函数 `src/modes/mania/holdNoteSpan.ts`：输入定位器、头尾时刻、现在、头是否命中、第一次松手时刻；输出头、尾的相对位置。两条绘制路径共用；
- `ManiaRuleset` 的长条状态加 `droppedHoldAtMs`：开始之后第一次松手（或尾判定落定）时记下，之后再按住不清；倒带（`seekTo` 走的重算）按输入日志重算；
- 渲染器两条路径都用 `holdNoteSpan` 的结果画头、身、尾；读数 `__owManiaScroll().holds[]` 加 `droppedAtMs` 与 `headHit`（后者在补交里加）。

本票顺带改了三份既有单测，都是测试的前提与官方不符：
- `ManiaPlayfieldRenderer.argon.test.mts`「长条按住」与 `ManiaPlayfieldRenderer.scroll.test.mts`「方向：长条被按住」原先只把 `isHolding` 置真、没有真的命中头，照官方头不该钉住，改成真实按下；
- `ManiaPlayfieldRenderer.failDrop.test.mts` 的长条枢轴期望编码的是旧的夹住（没命中的头停在线上），改成头照常滚动的位置。

### 先红（`48h/`）

- `red-01-pure.txt`：纯函数 6 条，桩函数用旧的夹住行为，3 条红（头漏判、尾越过判定线、开始后松手）；还没到开始时刻、提前命中、松手在未来三条在旧行为下本来就对；
- `red-02-ruleset.txt`：状态 5 条，4 条红（没有 `droppedHoldAtMs` 字段）；
- `red-03-renderer.txt`：渲染器 6 条（内置、旧版 × 漏判 / 按住 / 松手），4 条红；按住两条是回归，旧代码本来就对；
- e2e：`48h-red-m1-e2e.txt`，m1 副本（`holdNoteSpan` 换回旧的「头尾都取 `max(0, …)`」，变异见 `m1-mutation.diff.txt`）上 4 条全红：
  内置外观漏判 `头 y 588.75`（钉在判定线上）、旧版漏判 `603`（同上）；两条「按到一半松手」都在松手后的帧里头仍停在判定线。

### 改后与回归

- 单测：`green-01..03`；mania 单测全集 608/608（`mania-unit-after-fix.txt`）；`npm run check` 退出 0，9108/9108。
- e2e 首跑（`48h-e2e-run1.txt`）3 过 1 红，红的是旧版皮肤「真实键盘按住」：`按住中 t=3010.5 头 y：实际 607.40，期望 603`。
  差的 4.4 px 正好是 10.5 ms 的滚动量：真实按键在头时刻之后约 10 ms 才到达（仍在判定窗内），头还没判时照官方继续滚。产品行为对，是用例把「头时刻之后」当成了「头已命中」。
  补交 `ae57a7a7`：读数加 `headHit`；用例的按住段只取头已命中、没松手的帧，头时刻之后、头还没判的帧另断言照常滚动。
  补交状态（`0ac44bf4` + 读数）的 mania 单测全集 608/608（`mania-unit-followup-48h-state.txt`）。
- e2e 补交后：48h 状态的构建（`ae57a7a7`）上 4/4 过（与 48i 的先红同一次运行，`48i/48i-red-e2e.txt` 第 9–12 条）；并入集成分支后的工作树上 4/4 过（`final-e2e.txt` 第 62–65 条）。

### 截图三轮（`48h/shots/`）

三幕（不按 → 头漏判；按住；按到一半松手）× 内置 / 旧版，每张都记了渲染器读数（`readings.txt`）。
- 第 1 轮，改后 1280×720：漏判那幕头在 y 798.7（判定线 588.75，已经滚出键区），身子照常铺满整列；按住那幕头 588.8 钉在线上；松手那幕头 622.2，已经离开判定线 33 px、身子 45.4 没被截短。
- 第 2 轮，改后 1280×1024（并入 48i 之后，判定线 849）：漏判头 1157（滚出画布）、按住 849、松手 932.4，与 1280×720 同一规律；旧版皮肤三幕同样（漏判 1199.6，按住 868，松手 928.6）。
- 第 3 轮，改前对照（m1 副本）：漏判那幕头停在判定线 588.8（`before-m1-argon-1-miss.png` 里黄色的头卡在键区上沿），松手那幕头和尾都停在 588.8、身子缩到 19.7——正是 brief 描述的旧行为；改后同一幕（`after-argon-1-miss.png`、`after-argon-3-released.png`）头已经离开判定线。

---

## 48i：内容框填满画布，双舞台两等分居中；音符帽细线

### 核对

brief 的 (1)(2) 与官方一致：
- `ManiaPlayfieldAdjustmentContainer.cs:35-61`：竖屏（宽高比严格小于 1）且单舞台走 Maximum，否则 Minimum、`TargetDrawSize = (1024, 768)`；
- framework `DrawSizePreservingFillContainer.cs:44-70`：`content.Size = 1 / Scale`，两支内容框都填满画布、没有偏移；
- `ManiaPlayfield.cs:63-80`：一行的 GridContainer；`Stage.cs:70-73`：`Anchor = Origin = Centre`、`AutoSizeAxes = X`。
brief 的四组验收值逐一手算核过（见 `playfieldFit.test.mts`）；改后实测（`48i/shots/readings.txt`）：1280×1024 舞台带 37.5 / 986.5、判定线 849、舞台中心 640；12K 1280×720 两舞台中心 320 / 960，1920×1080 为 480 / 1440。

brief 的「依赖内容框尺寸的消费方跟着内容框走」逐个查过：
- 判定线、舞台带、Cover、HD、失败掉落、闪光灯：都已经从版式（`frameHeight`、舞台带）或画布尺寸取值，自动跟着走；
- **两处没跟着走，本票修了**：
  1. 物件与小节线的遮罩：本仓是一张以内容框中心为中心、宽 1366 的矩形。官方是每个舞台一张、以舞台为中心（`Stage.cs:97-105`）。双舞台分到两半格以后，宽屏上（例如 2400×720，两舞台中心相距 1280 单位）旧矩形会把舞台 0 整个、舞台 1 的右半截裁掉。改成各舞台遮罩的并集（与官方逐像素等效：物件只画在舞台的列里）；
  2. 旧版判定字的锚点：`LegacyManiaJudgementPiece.cs:50-66` 两支分别锚在判定区（`HitPositionPaddedContainer`）的顶或底。本仓原先把四支都化简成只对 768 高成立的式子；内容框比 768 高时（1280×1024 → 819.2）下行、scorePosition 大于半值的那支要跟着底边走。改成按锚点走，内容框高 768 时与改前逐值相同。

### 改动

- `playfieldFit.ts`：Minimum 支返回内容框 = 画布 / 缩放、偏移 0；文件头的「Minimum 保持 1024×768」改掉；
- `ManiaPlayfieldRenderer.ts` 的版式：删 `STAGE_GAP`，第 i 个舞台中心 = (i + 0.5) × 内容框宽 / 舞台数；遮罩按舞台并集；判定字传内容框高与 HitPosition；
- `judgementDisplay.ts` 的 `judgementCentreY`：加可选的 `frameHeight`（缺省 768）与 `hitPosition`（缺省 0）。

### (a) 600×900、DPR 2 的音符帽细线

**复现**：HEAD（`759173d2`）构建，600×900、DPR 2、内置外观，音符放大 4 倍（`48i/shots/before-600x900-dpr2-tap0-x4.png`）：
- 白色帽条右段有一条从左上到右下的淡黄细线，V 形右腿上也有一处缺口；
- 帽条内部有 15~18 个设备像素不是纯白（任一通道 < 252），颜色约是 3 份白加 1 份音符身的颜色。

**原因在本仓的画法**：
- 内置外观的单点由两张精灵叠成：音符身和帽。`syncTapCap` 每帧把身的位置、锚点、枢轴、旋转、缩放照抄给帽，所以两张是同一个四边形，在同一次绘制里先画身、后画帽。
- 画布开着多重采样。两张四边形的三角剖分对角线（左上到右下）完全重合，帽在这条对角线上丢掉约 1/4 的采样点，音符身的颜色从那里透上来。
- 长条头帽与头身也是同一个四边形（`placeArgonHold`），同理。

**怎么定下来的**（`48i/seam-variants.txt`，表里的图在 `48i/shots/`）：
- 做法：一次拿锁连拍，每个变异副本只改一处，指标同上（音符 0 / 音符 1 帽条内部的非白设备像素）。

| 副本 | 只改了 | 非白设备像素 |
| --- | --- | --- |
| 对照（HEAD） | — | 17 / 18；重拍 15 / 15、16 / 17 |
| v1 | Argon 纹理不生成 mipmap | 18 / 14 |
| v2 | 画布关多重采样 | 0 / 0（`diag-v2-no-msaa-tap0-x4.png`） |
| v3 | 每批只放一张纹理（身与帽分到两次绘制） | 0 / 0（`diag-v3-one-texture-per-batch-tap0-x4.png`） |
| v4 | 帽相对身平移 (0.13, 0.07) px | 5 / 15 |
| 图集版 | 音符件烘进一张图集（身与帽同批只占一个纹理槽，仍在同一次绘制里） | e2e 仍红，与 HEAD 逐点相同的 15 个 |
| g1 | 帽换成不透明的 uv 渐变图 | 整条对角线上读到的颜色都不是帽在该点的纹素，偏移几个纹素单位（`diag-g1-uv-gradient-cap-tap0-x4.png`） |
| g3 | 音符身换成渐变、帽全透明 | 0 偏离（身自己画得对） |
| c6h | HEAD + 帽水平镜像 | 3 / 2，全在帽条最下一行的圆角抗锯齿上，不在对角线上（`diag-c6h-mirrored-cap-tap0-x4.png`） |
| c6a | 图集版 + 帽水平镜像 | 3 / 2，同上 |

- 结论：只有关掉多重采样，或身和帽不在同一次绘制里叠同一个四边形时，线才消失。mipmap、亚像素错位、纹理槽都不是原因。
- 远端 4090（Linux，ANGLE OpenGL ES）不复现，所以这条以本机 `--gpu` 为准：
  - HEAD 加上这条用例的临时提交 `4b97b580`：×3 都过；
  - 镜像版 `ce7b6d73`：×3 都过；
  - 摘要见 `48i/remote-seam-head.txt`、`48i/remote-seam-mirror.txt`。

**改法**：
- 帽图左右对称，所以把帽水平镜像：画面不变，两张四边形的对角线由重合变成交叉。
- `syncTapCap` 照抄身的变换，只把 x 缩放与枢轴 x 取反。失败掉落时枢轴跟着镜像，帽与身仍重合。
- `placeArgonHold` 把头帽的 x 缩放取负。
- 读数 `__owManiaScroll()` 加 `taps[].cap` 与 `holds[].headCap`：帽的 x 缩放是否与身反号，以及帽占的矩形。

**不采用的修法**：
- 全局关多重采样：其余物件的边缘会变锯齿；
- 每批只放一张纹理：整个画面的绘制次数都会变多；
- 图集：试过，e2e 仍红。

提交 `d621e42c`。

### 先红（`48i/`）

- `red-01-fit.txt`：`playfieldFit` 8 条，6 条红（Minimum 的四组值、宽高比恰为 1、竖屏双舞台）；
- `red-02-layout.txt`：`ManiaPlayfieldRenderer.frame` 当时 5 条，3 条双舞台红。单舞台两条在纯函数已经改过之后跑，1280×1024 那条随纯函数一起通过（它在旧版式下的红由下面的 e2e 先红给出），1920×1080 那条是回归、改前改后本来就相同；
- `red-03-judgement.txt`：内容框 819.2 的那条红；
- `red-04-clip.txt`：宽屏双舞台遮罩那条红（左缘 559.6875，期望 −40.3125）；
- e2e：`48i-red-e2e.txt`，48h 状态的构建（48i 之前）上跑 48i、39k、48h 三份 spec，16 条 4 红 12 过。红的正是 48i 要改的：
  - `48i-mania-frame-fill` 1280×1024：`舞台带上缘：实际 69.5，期望 37.5`；
  - 12K 1280×720：`舞台 0 中心 x：实际 437.5，期望 320`；12K 1920×1080：`实际 656.25，期望 480`；
  - `39k` 改写后的 D412：`判定线 y=703.125，应为 778.125`（1000×900，内容框高 921.6 时判定线跟着底边走）。
  1920×1080 的回归条与 48h 四条在改前本来就过。
- (a) 细线：
  - `red-05-cap-mirror.txt`：渲染器两条（单点帽 Down / Up、长条头帽）红，`flipX` 为 false（帽与身同一个四边形）；
  - `red-06-seam-e2e-head.txt`：HEAD 构建上 `48i-mania-frame-fill.spec.ts:177` 红，帽条内部 15 个设备像素不是白（单点 0：8 个，单点 1：7 个，都在对角线上）。

### 改后与回归

- 单测：`green-01..04`；mania 单测全集 619/619（`mania-unit-after-clip.txt`）；`npm run check` 退出 0，9119/9119（`check-tail20.txt`）。
- (a) 细线：`green-05-cap-mirror.txt` 26/26；mania 单测全集 624/624（`mania-unit-after-cap-mirror.txt`）。
  失败掉落时帽与身仍重合：精灵锚点 x 是 0.5，掉落把枢轴 x 设成 0。对任意旋转和缩放，镜像后帽上的一点都落在身上它的左右镜像点处。`21e-fail-visuals` 在远端回归里跑（见下）。
- 三份既有单测按旧版式写死了双舞台的位置，照官方改了期望：
  - `ManiaPlayfieldRenderer.argon.test.mts` D397 那条的竖屏双舞台判定线；
  - `ManiaPlayfieldRenderer.legacyPieces.test.mts` 两条双舞台（舞台边、hint、前景、键图、打击光）：注释里「两个舞台之间的间距 60 是渲染器自己的版式常量」换成官方两等分格的手算。
- 既有 e2e 的改动：
  - `tests/39k-mania-legacy-stage.spec.ts` 的 D412 用例原先用 1000×900 窗口量「舞台上方的留白里没有长条身」。照官方这段留白不存在了（内容框填满画布），用例改成断言：舞台铺满画布高、音符裁切 = 画布上下缘、判定线跟着内容框底边（(921.6 − 124.8) × 0.9765625）、长条身一直画到画布顶；
  - `tests/helpers/skin39k.ts` 的 `stageShot`：内容框贴画布左上角（`oy = 0`），加 `frameHeight`。x 仍按 1024 宽的居中框写（单舞台在内容框里水平居中，两种写法给出同一个像素）；16:9 下与改前逐值相同。
- e2e（本机 `--gpu`）：
  - (1)(2) 之后，并入 `5880645f` 的工作树：48i 当时 5 条、39k、48h 都过（`final-e2e.txt`）；
  - (a) 之后，并入 `aa3cf019` 的工作树 `b65bb621`：48i 6/6（含帽条像素用例 `:177`，HEAD 上红 15 个点，现在 0 个）、48h 4/4、20j 6/6（`48i-e2e-final.txt`）。同一次运行里另加的范围外对照 `39d-default-skin-unaffected.spec.ts:250` 红，见范围外发现。

### 截图三轮（`48i/shots/`）

视口覆盖 brief 要的 1280×1024、1920×1080、600×900（DPR 2）、双舞台 1280×720，外加 12K 1920×1080、2400×720、900×1000 与旧版皮肤 1280×1024 / 1000×900。每一轮都记了渲染器读数（`readings.txt`），帽条像素计数在 `seam-count.txt`。

- **第 1 轮，改前**（48h 状态的构建 `ae57a7a7`，`before-*`）：
  - 1280×1024 舞台带 69.5 / 954.5，上下各留 32 px 黑边；
  - 12K 1280×720 两舞台中心 437.5 / 842.5，挤在中间、相隔 60 单位；2400×720 同样挤在中间（`before-r2-argon-12k-2400x720.png`）；
  - 600×900 DPR 2 的音符放大图：白帽条右段与 V 形右腿上有一条淡黄对角线（音符 0 / 1 各 15 / 17 个设备像素）。
- **第 2 轮，(1)(2) 改后**（`759173d2` 工作树构建，`round2-*`）：
  - 1280×1024 舞台带 37.5 / 986.5，铺满画布高，判定线 849；
  - 12K 两舞台中心落在 1/4、3/4 处（1280×720 是 320 / 960）；2400×720 两个舞台都整个画出来，遮罩没有裁掉舞台 0；
  - 旧版皮肤 1280×1024 的 MISS 判定字在 y 664（跟着内容框底边走），1000×900 的长条身一直画到画布顶；
  - 放大图上的细线还在（17 / 16）：这一轮只修了版式。
- **第 3 轮，(a) 改后**（`b65bb621`，`final-*`）：
  - 600×900 DPR 2 两个音符的帽条与 V 形都是干净的白（0 / 0）；
  - 12K 1280×720 与 1280×1024 的放大图上，帽的位置、圆角、V 形与改前看不出差别（帽图左右对称，镜像不改画面）；
  - 各视口的版式读数与第 2 轮相同。

---

## 门禁

- 48h 提交时 `npm run check`（pipefail）退出 0，9108/9108（`48h/check-tail20.txt`）；48i 提交前退出 0，9119/9119（`48i/check-tail20.txt`）。
- 并入集成分支 `5880645f`（合并提交 `759173d2`，无冲突；带进来的 `src/modes/shared/barLines.ts` 容差改动 mania 小节线也用）之后再跑：退出 0，9132/9132（`check-merged-tail20.txt`）。
- (a) 细线提交 `d621e42c` 之后，再并入集成分支最新的 `aa3cf019`（合并提交 `b65bb621`，无冲突；带进来的是 osu! 光标 / 判定光效、成绩、界面音效、设置，没有碰 `src/modes/mania`）：退出 0，9229/9229（`check-final-tail20.txt`）。
- 交付前又并入集成分支 `3bcd8816`（合并提交 `834441f3`，无冲突；带进来的只有选歌页 49g/h/k/l，没有碰 mania，也没有碰 mania 用到的共用模块）：
  - `npm run check` 退出 0，9230/9230（`check-e898037f-tail20.txt`）；
  - 远端 4090 跑本段 spec（48h、48i、39k、20j）23/23（`remote-seg-e898037f.txt`）。
- 本地 e2e 都在合并之后的工作树上跑，见下节。
- 远端结果与本机不一致的只有帽条细线：远端 4090 在 HEAD 上就不复现，以本机 `--gpu` 为准（见 48i (a)）。

## 受影响的 spec 面

- 新增：`tests/48h-mania-hold-head.spec.ts`、`tests/48i-mania-frame-fill.spec.ts`（含 600×900 DPR 2 的帽条像素用例）。
- 改动：`tests/39k-mania-legacy-stage.spec.ts`（D412 那条改写）、`tests/helpers/skin39k.ts`（只有 39k 与 48h 两份 spec 用它）。
- 直接受影响（mania 的版式、滚动、长条、内置外观绘制）：
  - 本机 `--gpu`，并入集成分支后的工作树：20b-mania-scroll-settings、20c、20h、20j、22h4-mania-cover、39c、39d、39h、39k、48h、48i，69 条 68 过（`final-e2e.txt`），唯一的红是 20j:166，见范围外发现；
  - 远端 4090（`759173d2`）：20b-mania-pooling、20d、20f、20i、22d、22h4-mania-exclusion、21e-fail-visuals、22h4-flashlight、25e-playback-input-feedback 52/52（`remote-reg1-after.txt`），39b、20j、48h、48i、39k 27/27（`remote-reg2-after.txt`）；
  - 本机 `--gpu`，(a) 之后的 `b65bb621`：48i、48h、20j 16/16（`48i/48i-e2e-final.txt`）；
  - 远端 4090，`b65bb621`：
    - reg1 同上 9 份 52/52（`remote-reg1-final.txt`）；
    - 39b、20j、48h、48i、39k、20h、20c、20b-mania-scroll-settings、22h4-mania-cover 57/57（`remote-reg3-final.txt`）；
    - 39c-mania-skin、39d-mania-legacy-texture-sizes、39d-default-skin-unaffected、39h 22 条 21 过（`remote-reg4-final.txt`）。唯一的红是 39d 的 taiko 用例，集成分支上本来就红，见范围外发现。
- 读数钩子 `__owManiaScroll()`：`holds[]` 多了 `headHit`、`headCap`，`taps[]` 多了 `cap`，都是加字段，不影响已有读者。

## impeccable

两张票没有改 `.svelte` 或 CSS，只改了 Pixi 渲染、纯函数与测试，impeccable `detect` 不适用。

## 范围外发现

- **mania 判定后的淡出不是官方的**：`src/modes/mania/ManiaPlayfieldRenderer.ts:83-84` 的 `FADE_OUT_MS = 200`（本仓注释写的是「纯观感缓冲」），音符与长条判定后都线性淡出 200 ms（`:1922`、`:1935`、`:1961`、`:1965`、`:2038`、`:2231`）。
  官方 `DrawableManiaHitObject.cs:73-85`（pinned-b11b274d）：Miss 用 `FadeOut(150, Easing.In)`，Hit 用 `FadeOut()`，即当即消失。catch 的同一问题已由 19f 照官方改掉（`DrawableCatchHitObject.cs:74-86`），mania 没有对应的票。48h 的 brief 把「整条淡出的时机」明写在范围外，所以本段没动。
- **20j:166 的像素断言会被小节线扫到（用例自身的偶发红）**：`tests/20j-mania-argon.spec.ts:168` 的前提「唯一的物件在 9000：键区在整个用例里没有音符经过」没算小节线。
  这条是实时游玩，小节线照常从判定线往下扫过键区（内置外观的小节线层遮罩是整个舞台内容框 [30, 738]，键区在 [621.2, 738]）；`baseB` 与 `down` 两张截图之间若正好有一条小节线进入第 3 列键区，`:192` 的「第 3 列键区不应变化」就红（本机两次：差 33、24）。
  失败现场的 trace 帧里能看到那条线在键区里。复跑：本机这一条单独 ×5（`759173d2` 构建与后来的工作树构建各一组）全过；本机整份 20j 在集成分支构建（`5880645f`，不含本段）与工作树构建上都是 6/6；远端 `5880645f` 与 `759173d2` 各 ×5 全过。只在接在长串 spec 之后跑时撞上，与本段改动无关。
  修法建议：截图前把谱面时刻暂停在两条小节线之间，或者比较区域避开小节线所在的行。复跑记录在 `20j-flake/`。
- **39d 默认皮肤 taiko 玩法带哈希在集成分支上本来就红**：`tests/39d-default-skin-unaffected.spec.ts:267` 拿整条玩法带的哈希比 `:243` 的基线（39j 改动前截的）。
  - 远端 4090：集成分支 `aa3cf019`（不含本段）与 `b65bb621` 各 ×2，全红，读数相同：`t=1500` 实际 `0xac9e4961`，基线 `0x48ab1b3f`（`39d-taiko-hash/`）；
  - 共用门禁日志里这条从 2026-11-11 起一直是红（`S15-1.log` rev `aab0ce8f`；`F2-5`、`F512-5`、`FF2-5` 也是）；
  - 本机 `--gpu`，`b65bb621`：`t=1500` 与基线相同，`t=2450` 不同（实际 `0x97bb81a2`，基线 `0xaa173bd1`；`48i/48i-e2e-final.txt`）。
  本段只改 `src/modes/mania`，两次合并带进来的改动也没有碰 taiko，所以这条与本段无关。哈希不同可能是 taiko 内置外观真的变了，也可能是基线本身不稳；要分清，在本机拿 `aa3cf019` 单跑这一条，再按截图看 `t=2450` 两个音符那一帧。
