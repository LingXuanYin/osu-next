# 19b 第 1 轮独立对抗核实（opus，v-19b-r1*；核实方分 4 段发来，leader 2026-09-26 落盘）

证据：`.tmp/v-19b-r1-work/`（日志、脚本、`mut-*.log`、`mut-*-playwright.log`）、`.tmp/v-19b-r1-shots-r1` / `-r2` / `-r5`（predictions.txt、PNG、JSON）。
槽位 v-19b-r1a / r1a-mA / r1a-mB / r1b / r1c 已 cleanup + 点名 rm -rf；本机 src / tests 未改。

## 1. 官方在接盘静止时会不会生成残影？会。

- `CatcherArea.cs:108-117`（UpdateAfterChildren）：afterimage 的触发条件是 `!lastHyperDashState && HyperDashing` 这一个跳变沿；dashing / hyperdashing 两种残影的条件只有 `Dashing || HyperDashing`，再加上距上一条 ≥16ms。**整段没有任何「是否在移动」的判断。**
- `Catcher.cs:285-310` 与 `:359-365`：hyperdash 只在两种情况下结束：接盘越过目标被吸附，或下一个非 TinyDroplet 物件判定时重算。玩家不动，hyperdash 就一直持续。
- ⇒「静止 + hyperdash 时残影在同一 X 以加法混合叠到饱和」是忠实官方的行为，**不是 19b 的实现缺陷**。实现方的负例范围（只测完全不按键、只走不冲刺）是对的。票面「不移动时不出现」与官方冲突（leader 已订正票面）。
- 层序：CatcherArea 子节点顺序是 catcherContainer、CatcherTrails（`CatcherArea.cs:55-58`），残影画在接盘之上。

## 2. 39c 的 :988 第 4 节与 :2246 样本 2：用例采样前提在官方语义下不成立，19b 实现没错

实测（HEAD 版 spec，git archive HEAD 取，md5 已核）：HEAD spec + HEAD src 15/15 ×2；HEAD spec + 19b overlay 13 过 2 红 ×3，红的始终是这两条。
- :988 第 4 节 catcherPixel=[255,255,4]：G 顶满 255，B=4 是接盘自身渐变的残余。
- :2246 样本 2 [255,255,201]，elapsed=18.4ms，按用例自己的 chainChannelAt 预测 B=201.0，实测 B=201，零误差。
- 残影与 afterimage 颜色 = HyperDash 色（橙 255,140,0），只抬高非零通道（R、G），B 完全不受影响，渐变曲线本身完好。
- 「挪到残影生成之前的首帧采样」不存在：afterimage 是跳变沿触发，与 HyperDashing 变 true 同一帧生成，FadeOut(1200) 起点 α=1、位置同 X、尺寸≈接盘（D 场景 dump：seek 到 3100，`__owCatchTrails` 恰好 afterimage + hyperdashing 两条，spawnTimeMs 都 = 3100）。
- 建议修法（都不放松断言，归 39c 测试轮）：(a) :2246 只断言 HyperDash 色为 0 的通道，或把夹具 HyperDash 换成各通道只取 0 / 255 的颜色；(b) :988 的判别通道换成「皮肤色为 0、默认红为 255」的 R 通道（HyperDash 取 R=0 的颜色，断言 R<30）。
- 注意：样本 1（5050）现在是绿的，只因暂停后 seek 不渲染中间帧、约 5005 的 afterimage 没生成；连续播放语义下它在 5050 仍活着（α≈0.96）。修法要按「hyperdash 期间以及之后 1200ms 内，接盘像素的非零通道都不干净」来设计。

## 3. 常数与行为（逐行对照 pinned-b11b274d + 渲染器实测）

对得上：16ms 间隔（CatcherArea.cs:113）；只有 Dashing||HyperDashing 才生成；afterimage 跳变沿；LastDashTrailTime 只扫 dashing / hyperdashing（CatcherTrailDisplay.cs:136-147）；dashing / hyperdashing FadeTo(0.4).FadeOut(800,OutQuint)（CatcherTrail.cs:55）；afterimage MoveToOffset(0,-10,1200,In) + 线性 FadeOut(1200)（:59, :61）；三种都 Additive（:23）；颜色（dashing 不染色，hyperdashing 用皮肤 HyperDash 否则红，afterimage 用皮肤 HyperDashAfterImage 否则回落 hyperdashing 色，CatcherTrailDisplay.cs:89-90）；朝向与动画状态生成时冻结（CatcherArea.cs:173、CatcherTrail.cs:34-37）；帧冻结在第 0 帧（:28）；RemoveRewoundEntry；倒放时 lastHyperDashState 置 true（CatcherArea.cs:100-106）。缓动下标 13=OutQuint、2=In 已与 framework DefaultEasingFunction 核对。
渲染器实测：dashing α 与 0.4*(1-e/800)^5 偏差 0.004–0.015（e=16..200ms 共 11 条，线性淡出预测 0.39–0.30 被排除）；hyperdashing 0.260/0.290/0.320/0.360 vs 预测 0.260/0.290/0.323/0.361，纯红；朝向镜像正确。

★ **常数缺陷（低严重度）**：afterimage 缩放终点应为 0.95×1.2=1.14，不是 1.2。`CatcherTrail.cs:60` `ScaleTo(Scale*0.95f).ScaleTo(Scale*1.2f,1200,In)`：C# 先求值接收者（第一个零时长 ScaleTo 在 AddTransform 里 EndTime<=Time.Current 立即应用，Transformable.cs:414-415），再求第二个实参，此时 Scale 已是 0.95 倍（TransformSequenceExtensions.cs:123-125 / :353 newScale 即时求值）。**leader 读源码复核成立。**
要修：CatchPlayfieldRenderer.ts 的 HYPER_DASH_AFTERIMAGE_SCALE_END，与 CatchTrail.test.mts:121-126（单测变异 U3 改成 0.95*1.2 后该单测变红 ⇒ 它锁的是错值）。
顺带：回落矩形路径的 afterimage 只在 X 方向乘缩放、高度固定 12，官方整体缩放（自绘路径小偏差）。
注释行号普遍偏 1-3 行（CatcherArea.cs:115→113、CatcherTrail.cs:54→55、:24→23、CatcherTrailDisplay.cs:87→90、:103-108→100-106），文档缺陷。

## 4. 实现方说法的证伪

- 「纯 HEAD 上 4 条也失败，属已知页面加载竞态」：**证伪**。HEAD 版 spec + HEAD src 2 次 15/15；实现方跑的是 39c 7g 半成品工作树版 spec（行号 954/977/1060 vs HEAD 905/957/988）。
- 「新 spec 3 轮零红」：证据时间不对（r2a/b/c 20:46-20:53，CatchPlayfieldRenderer.ts 末次修改 21:08:39）。核实方在最终树（md5 cc786e99）补跑 12/12 绿，不阻塞，记录在案。
- round3「每个残影左右两色清晰可见」：实为 38px 宽残影按 25px 间距重叠的红蓝紫交错带；「贴图路径在跑」结论成立，描述失真。
- 「CatchTrail.test.mts 14 条」：实为 13 条。
- 视觉：round1 自认没先写预测；round2 / round3 predictions 早于 PNG，合规。**合规 2 轮，不是 3 轮。**

## 5. 云端拔线变异（整份 3 条，OW_E2E_GPU=1）

实现方 4 个独立复跑一致：M1 间隔 16→1000 只红 t1；M2 trailDurationMs=Infinity 只红 t1；M3 afterimage if(false) 红 t2、t3；M4 afterimage 颜色回落 HyperDash 只红 t3（第一次 42134 端口被外部占用，重试后通过）。
核实方另加：
- **M5 生成时 direction 恒为 1：3 条全绿** ⇒ 朝向无端到端守护。
- **M6 trailAlpha OutQuint→线性：3 条全绿**；单测 U1 13/13 绿、U2（afterimage In→线性）13/13 绿 ⇒ 缓动两层都没守护。
- **M7 dashing / hyperdashing α 恒 0（完全看不见）：3 条全绿** ⇒ 最大缺口，非 afterimage 渲染路径没有任何像素断言（t2 的像素断言被接盘自身红色满足）。
- M8 blendMode add→normal：只红 t3（正面证据）。
- M9 间隔 16→33：全绿，60Hz 帧量化固有限制，只能靠单测锁。
补法：窄贴图（16x32 左红右蓝）冲刺约 200ms 后 Esc 暂停，逐条按 α=0.4*(1-e/800)^5 断言像素（本机实测精度 ≤0.015），一条断言锁住 dashing 渲染、初值 0.4、OutQuint、朝向镜像，M5/M6/M7 都应精确红；单测给 trailAlpha、afterImageOffsetY、afterImageScaleMultiplier 各补一个中点值。

## 6. 视觉

实现方 round2（白色回落矩形叠成向左变暗的带）、round3（贴图路径）亲眼看过，合规。
核实方自拍（先写 predictions 再截图，时间已核）：r1 A/B 冲刺逐条量 α、确认镜像；D 场景复现 39c 失败机理（夹具 fruit1 在 x=256 淡出果实盖住接盘中心，像素受污染，以第 2 节 JSON 为准）。r2 hyperdash 移动只拍到起点 2 条残影。r3/r4 诊断：接住第一个果实后约 3020-3045 rAF 停约 115-120ms，关掉残影生成的副本同样停 119ms，与 19b 无关。r5 预热果实让停顿发生在 hyperdash 之前后重拍：纯白窄贴图下路径上每约 44 画布 px 一条红色残影，起点有 afterimage，接盘前方无残影，与预测一致；回落矩形版是一条向左变暗的长红带（自绘接盘宽 182px 的缘故）。

## 7. 关票判定：不能关

验收 1 部分成立（M5/M6/M7 缺口）；验收 2 视觉合规 2 轮不足 3 轮；验收 3 HEAD 版 39c 2 条红（用例前提问题，需 leader 协调 39c）；每处接线有守护不成立；常数出处不成立（1.14、行号）；新 spec ≥4×≥3 零红成立（12/12）；npm run check 0 红成立（1921/1921）；无新生产缺陷不成立（1.14 常数、渲染路径无像素守护）。
给修复方：(1) SCALE_END=0.95*1.2 并改 CatchTrail.test.mts:121-126；(2) 暂停帧逐条量 α 像素用例（窄贴图左右异色，左右各一次），M5/M6/M7 精确红；(3) 缓动中点单测让 U1/U2 红；(4) 行号改正；(5) 补 1 轮合规视觉；(6) 39c 两条用例由 leader 协调 39c 道。

## 8. 范围外观察（都不是 19b 引入的）

- **接住第一个果实后约 115-120ms 的 rAF 停顿**：复现 5 次，NOTRAIL 副本也复现；19b spec 自己的夹具（synth 正弦音频、2 物件）没出现；核实方夹具是 8kHz 静音 WAV、3 物件。成因未隔离（44.1k 正弦对照场景 waitForFunction 超时没跑起来）。可能是真实的首次判定卡顿。
- playfield 画布透明（36b 决定），加法残影叠在 DOM 背景上实际等于 alpha 合成；叠在画布内元素上加法成立。既有架构。
- 层序：官方 `CatchPlayfield.cs:66-84` HitObjectContainer 走 proxy 排在 CatcherArea 之前 ⇒ 接盘与残影恒在果实之上；本仓接盘在果实之下（39c 既有问题），残影层级取决于首次创建先后、会浮动。**leader 读源码复核成立。**
- 42134 端口 22:28 被外部占用过一次。

JSON：canClose=false；productionDefects = afterimage 缩放终点 1.14、回落矩形 afterimage 只在 X 缩放。
