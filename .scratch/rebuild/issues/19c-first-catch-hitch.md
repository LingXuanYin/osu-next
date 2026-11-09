# 19c：catch 接住第一个果实后约 115–120ms 的帧停顿（诊断票）

**Status:** done

**阻塞于**：无（诊断只读产品代码；若定出根因并需修，修法落在哪个文件由 leader 按当时的所有权另行分派）。
**性质**：疑似性能缺陷（玩家可见的首次卡顿），成因未知。**起因**：19b 第 1 轮核实（`.tmp/19b-verify-r1.md` 第 8 节）。DEBTS D18。

## 现象（核实方原始观察）

- v-19b 的自造夹具（8kHz 静音 WAV、3 个物件）：接住第一个果实后约 3020–3045ms 这段，`requestAnimationFrame` 停约 115–120ms，期间不渲染帧；复现 5 次。
- 关掉残影生成的服务器副本（NOTRAIL）里同样停 119ms ⇒ 与 19b 无关。
- 19b 自己 spec 的夹具（synth 正弦音频、2 物件）里**没有**出现。44.1kHz 正弦的对照场景当时卡在 waitForFunction 超时没跑起来，「与音频格式有关」**未验证**。
- 证据：`.tmp/v-19b-r1-shots-r2` 等目录、`.tmp/v-19b-r1-work/`。

## 要回答

1. 可复现的最小条件：音频格式（采样率 / 静音 vs 有声）、物件数、是否首次判定、是否首个打击音、是否 catch 独有（osu / taiko / mania 首次判定是否同样停顿）。每个变量单独 A/B，给次数。
2. 停顿发生在哪：Performance 录制（云 GPU 服务器、`OW_E2E_GPU=1`）里长任务的调用栈——首次打击音解码 / 重采样、首次文字或纹理创建、首次着色器编译、IndexedDB 写入、GC 等，定到函数。
3. 与官方对照：官方同一时刻做的事（首次判定时加载什么），是否也会卡。
4. 结论：真实缺陷（给修法方向与归属文件）/ 测试环境产物（给证据）。

## 验收

- 诊断报告落在 `.tmp/19c-*`，每条结论有可复现的运行记录；若判定为真实缺陷，leader 开修复票或并入所有者道。
- 本机不起浏览器；只在服务器槽位副本里加探针。

## 红线

- 不许把停顿归因于「无头 / 服务器环境」而不给证据（CLAUDE.md：不得把用户可见的问题归因于 GPU / 渲染引擎）。

## 诊断结论（2026-09-27，diag-timing，`.tmp/diag-timing/report.md`）与修复要求

**真实产品缺陷，四模式通用（不是 catch 独有）**：本局第一次判定触发打击音的首次 decodeAudioData，音轨采样率与 AudioContext 原生采样率不一致时叠加重采样，主线程等待约 65–130ms、rAF 停摆（CPU 采样 85–95% 在 idle / program 伪帧）。
换 44.1kHz 音轨或打桩 decodeAudioData 均消除；osu / taiko 同条件 84.7 / 85.1ms。

**修复（本票转为修复票，排在 24e 关票之后）**：
1. 装配阶段预热本局会用到的全部打击音采样（谱面自带 / 皮肤 / 默认，按本局实际会查找的名字集合），游玩开始前等它完成——对齐官方在 load 阶段加载 SkinnableSound 采样。
2. 查 AudioContext 采样率怎么定：若随音轨而定，8kHz 音轨会把打击音也降到 8kHz（另一处缺陷，一并修，给出处）。
3. 端到端：C1 形态（8kHz 音轨、首个判定）下首次判定前后 rAF 间隔 ≤ 按实测给出的上界（写算式），四模式各一条；拔线（去掉预热）整份精确红。回归：全部打击音相关 spec（`gameplay-hitsounds`、`gameplay-hitsound-loops`、`24b`、`24bc`、`24d`）。

## 对账（2026-10-07）

「排在 24e 关票之后」已满足：24e 于 2026-10-01 关闭（`299976c`）。诊断已完成（`2157691`），现为修复票。所有者 2026-10-07 目标：排在 24f 之后。

## 裁定（2026-10-15，leader，审第一阶段报告后）

本节优先于上文与它冲突的写法。第一阶段只读、不改文件，报告是实现方的回复文本，正式报告由 leader 关票时落盘。

1. **认可第一阶段的设计。** 包括四部分：
   - 规则表；
   - 机制测量方案：A/B 矩阵四格加补充格；`decodeAudioData`、`start()`、建节点、longtask、rAF 五路探针；归因规则事前写死；
   - 修法设计：复用 24f 的预热写法；枚举 `#resolve` 的输入，不另写一套查找；用 `Promise.all` 并进起播前最后一个 `await`；
   - 本机复现不了时的预案：症状写 PARTIAL，契约断言照常。

   leader 回源头核过三处：
   - 官方是 `Playfield.preloadSamples`（`osu.Game/Rulesets/UI/Playfield.cs:308-319`，注释「prepare sample pools ahead of time so we're not initialising at runtime」）。上文「对齐官方在 load 阶段加载 SkinnableSound 采样」改读为这一处。
   - 本机上下文采样率是 44100：`24f-evidence/phase2-frame-gaps-cold.jsonl.txt` 的 18 条记录都是这个值。
   - `playComboBreak` 不走缓存（`src/audio/SamplePlayer.ts:871-877`），每次断连都重新解码。

   上文「8kHz 音轨会把打击音也降到 8kHz」不成立，不是第二个缺陷：
   - `src/audio/AudioManager.ts:177` 建 `AudioContext` 时不传 `sampleRate`；
   - 规范规定 `decodeAudioData` 把结果重采样到上下文采样率。

   诊断里 C1 对 C2 同时改了采样率和内容，所以「音轨采样率是关键变量」还没有证明，由第二阶段的矩阵回答。
2. **放行 `src/modes/**` 三处只改可见性的 `export`**：
   - `TaikoRuleset.ts` 的 `deriveTaikoDrumSample`；
   - `catch/convert.ts` 的 `toDropletSamples` 与 `bananaSamples`。

   理由：枚举器直接导入它们，同一段逻辑只留一个出处，不复制。这三个函数只改可见性，不改逻辑。
3. **预热等待先不设上限，先实测。**
   - 两种情况都要测出预热耗时并写进报告：默认采样集合；大量谱面自带采样。
   - 最坏情况超过 500 ms 时，先回来找 leader，不要自己设上限。500 ms 取自官方推送 Player 之前的固定延迟（`osu.Game/Screens/Play/PlayerLoader.cs:734`）。
4. **`playComboBreak` 改走 `#cachedDecode`，并入本票。** 预热和断连共用同一份解码。
5. **并入本票（DEBTS D176）：连击为 0 时 miss，官方不响断连音。**
   - 官方：
     - `ComboEffects.cs:41` 用 `BindValueChanged` 监听连击；
     - miss 时 `ScoreProcessor.cs:251-252` 把 `Combo.Value` 设为 0；
     - 连击本来就是 0 时值没有变化，`Bindable.cs:99` 直接返回，回调不触发，不响。
   - 本站：`shouldPlayComboBreak`（`src/audio/sampleResolution.ts:161-163`）在 0 → 0 时，只要「总是播放首次断连」开着（默认开）就返回真。所以本局第一个判定是 miss 就会响一声断连音。
   - 改法：断连要求此前连击 > 0，即连击真的变了。
   - 单测：补 0 → 0 这一格（照「原值 → 新值 + 理由」）。
   - 端到端：
     - 第一个判定 miss 时没有断连音的 `start()`；
     - 先命中一次再 miss，恰好响一次。
     - 两条都要被拔线变异打红。
   - 第一阶段报告的用例 9（「首个判定是 miss：断连音在起播前解码好」）随之改为「先命中再 miss」形态。
6. **不登记的两件：**
   - 「统一音轨采样率」：这是诊断时提过的备选修法，不是欠账。上下文采样率不随音轨（第 1 条），本票按测出的机制选修法。
   - `PreviewPlayer.play` 没有生产调用方：`jukebox.ts:22-26` 写明了保留那次防御性 `stop()` 的理由。它不在游玩路径上，与本票无关。
7. **故事板采样登记为 D177，交给 37c。**
   - 现状：故事板采样在触发时才解码（`src/storyboard/audio.ts:115`）。
   - 官方：故事板采样随故事板一起建成 drawable，并在加载时取样（`StoryboardSample.cs:36`、`DrawableStoryboardSample.cs:13`）。
   - 处理：交给 37c，复用本票的预热写法，排在本票之后。
8. **第二阶段排在 43j 第三阶段之后，由 leader 放行。** 放行之前不改任何受跟踪文件，原因是 43j 的终稿回归要从工作树构建。

## 关票（2026-10-16）

[报告](../lane-reports-2026-10-01/19c-report.md)、[证据](../lane-reports-2026-10-01/19c-evidence/)。D18、D176 核销。

- 修复要求 1（装配阶段预热、起播前等完）：已做。`warmRunSamples` 与 `enumerateRunSamples` 走同一个 `#resolve`；「起播前已解码、起播后无解码」在 HEAD 上 50/50 红，修后 50/50 绿。
- 修复要求 2（AudioContext 采样率怎么定）：不随音轨，见 `AudioManager.ts:177`，不是第二个缺陷。
- 修复要求 3（四模式端到端、去掉预热必须红）：四个模式都有用例，m1 打红 9/10。症状上界只在修后断言；在 HEAD 上症状本机复现不了，记为 **PARTIAL**。
- 裁定第 3–5 条：预热最坏 125 ms，没有设上限；断连音走缓存；D176 已修。
- leader 在终稿上新构建复跑 46/46，`npm run check` 退出 0。
