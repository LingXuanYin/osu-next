# 19c 报告：开局第一次判定时打击音才解码（改为起播前预热），连击为 0 时 miss 不响断连音（D176）

**状态**：✅ 2026-10-16 关闭，核销 D18、D176。实现用 sonnet xhigh，分两段：
- 第一阶段只读设计，起点 `5cee306`；
- 第二阶段实现与验证，起点 `4c3f16e`。

**证据**：[`19c-evidence/`](19c-evidence/)。一次性脚本与临时 spec 都以 `.txt` 后缀存了副本。leader 的复跑放在 `leader/`。
**裁定**：票面「裁定（2026-10-15，leader，审第一阶段报告后）」，本报告不重述。

## 结论

- **直接验证了契约：本局会用到的打击音，在起播前已解码完，起播后不再有任何解码。**
  - HEAD：首个打击音在第一次判定之后 1–2 ms 才发起 `decodeAudioData`，矩阵 4 格各 10/10。
  - 修后：同样两格（A、D）各 0/10。
  - 新 spec 的契约断言：HEAD 上 50/50 红，修后 50/50 绿。
- **症状：PARTIAL，本机复现不了。**
  - 原诊断（2026-09-27，云 GPU 服务器）测到 65–130 ms 的 rAF 停顿。本机 `--gpu`（D3D11）下，catch 四格加跨模式一共 65 次运行，没有一次 ≥ 65 ms。
  - 停顿没复现，就没法在本机做机制归因，诊断里 C1/C2 的变量混淆也没有解开。
  - 原诊断的 C4 表明，在服务器上打桩 `decodeAudioData` 可以消除停顿；这次修法去掉的正是第一次判定时的那次解码。这条推理是间接证据。
  - 那台服务器 2026-10-12 已经停用，无法回原环境复测。

## 测量

环境：HEAD 构建，`--gpu`，D3D11，RTX 4060 Laptop，rAF 约 31 ms，AudioContext 采样率 44100。

catch 模式，单个果实在 3000 ms，每格 N=10，交错跑。W 是判定窗口内最大的 rAF 间隔。下表是 leader 从 `matrix-head-catch-ABCD-N10.log.txt` 的原始记录重算的，与实现方的表一致。

| 格 | 音轨 | W（ms）min / 中位 / max | ≥ 65 ms | 起播后解码 |
| --- | --- | --- | --- | --- |
| A | 8 kHz 静音 | 31.5 / 31.6 / 31.8 | 0/10 | 10/10 |
| B | 44.1 kHz 正弦 | 31.5 / 31.7 / 31.9 | 0/10 | 10/10 |
| C | 8 kHz 正弦 | 31.6 / 31.7 / 32.0 | 0/10 | 10/10 |
| D | 44.1 kHz 静音 | 38.3 / 40.6 / 45.4 | 0/10 | 10/10 |

- 跨模式：osu、taiko、mania 各跑 A 格 5 次，W 最大 32.2 ms，起播后解码 5/5。
- 三个果实：第 1、2、3 次判定的 W 都在 31.5–32 ms。
- SwiftShader（不加 `--gpu`）：W 最大 27 ms。
- 探针对照：只开 rAF 采样器时，A 格 5 次里有一次 57 ms，与完整探针的量级一致。说明探针本身没有造出现象。
- 修后（`matrix-fix-catch-AD-N10`）：A、D 两格起播后解码都是 0/10。A 格有一次 W 51.9 ms，与上面对照里的 57 ms 同一量级，按噪声看待。D 格中位 44.3 ms，修前修后量级相同，见文末「观察到但没追的」。
- 采样率：AudioContext 的采样率不随音轨变（`AudioManager.ts:177`）。票面「8kHz 音轨会把打击音降到 8kHz」的前提不成立。

## 修法

- **`src/audio/runSamples.ts`**（新）：`enumerateRunSamples(hitObjects, mode)` 列出本局会被 `#resolve` 查找的全部采样输入。派生规则全部复用既有函数：osu 的滑条 tick、滑行音、转盘三件，catch 的 droplet 与香蕉，taiko 四种鼓面。`src/modes/**` 只把其中三个函数加了 `export`。
- **`src/audio/SamplePlayer.ts`**：
  - 新增 `warmRunSamples`：走与播放同一个 `#resolve`，按缓存键去重，并且把断连音一起预热。某个采样解码失败时，先把其余采样解完，再 reject，`Error.cause` 点名失败的是哪些。
  - `playComboBreak` 改走 `#cachedDecode`。原来每次断连都会重新解码一遍。
  - `#decodeBytes` 补上 `onError`。
  - mania 分层采样静音的判断抽成 `#isSilencedLayered`，三处调用共用。
- **`src/screens/Gameplay.svelte`**：新增 `warmRunHitSamples()`，永不 reject，失败时 `console.warn` 后照常起播。它在 `armRulesetForRun()` 之后发起，和 24f 的节拍器预热一起由 `await Promise.all` 等完。这是 `clock.play()` 之前最后一个让出点，首次装配和重开两处都改了。
- **`src/audio/sampleResolution.ts`（D176）**：`shouldPlayComboBreak` 增加条件「此前连击 > 0」。官方 `ComboEffects.cs:41` 用的是 `BindValueChanged`，而 `Bindable.cs:99` 在新值等于旧值时直接返回，不会触发回调。

## 预热耗时（裁定第 3 条：最坏超过 500 ms 才需要回 leader）

| 采样集合 | 预热跨度 |
| --- | --- |
| 默认集合 | 最大 21 ms |
| 谱面自带 60 个采样，`.osz` 264 KB，N=5 | 54–67 ms |
| 201 次解码：含 1 s 立体声 48 kHz 的 wav、mp3、ogg，解码输入约 19 MB，N=5 | 98–125 ms；从点「开始」到起播 935–984 ms |

最坏 125 ms，所以不设等待上限。

## 用例与红绿（`tests/19c-first-judgement-hitch.spec.ts`，10 条）

- 覆盖：四个模式、bank 加附加音、谱面自带 wav、慢解码（解码拖慢 400 ms）、解码失败，以及两条断连音用例（第一个判定就 miss；先命中一次再 miss）。
- HEAD N=5：50/50 红。修后 N=5：50/50 绿（`newspec-head-N5`、`newspec-fix-N5`）。
- 红绿的证据来自契约断言：起播前已解码完，起播后没有任何解码。症状断言在修后全绿；在 HEAD 上它排在契约断言之后，契约先失败了，所以没跑到，不当作区分证据。

## 变异（每组一个 `mut-copy` 副本）

| 变异 | 内容 | 打红 |
| --- | --- | --- |
| m1 | 不预热 | 9/10 |
| m2 | 预热，但起播前不等它 | 慢解码 |
| m3 | 枚举时只取 hitnormal | 2/10 |
| m4 | 预热失败时不 catch | 解码失败 |
| m5 | 预热只查皮肤 | 自带 wav |
| m6 | 预热结果不进缓存 | 8/10 |
| m7 | 预热漏了断连音 | 6/10 |
| m8 | 去掉 `oldCombo > 0` | 第一个判定就 miss |
| m9 | 断连音永远不响 | 先命中再 miss |
| u1–u5（单测） | 枚举器漏掉滑条 tick、taiko 鼓面、catch droplet；`playComboBreak` 退回不走缓存；预热不按缓存键去重 | 各自对应的单测 |

- 10 条用例，每条都被至少一组变异打红过。
- 覆盖缺口：重开路径上的预热接线没有专门的变异。重开时采样早已在缓存里，拔掉这处接线也观察不到区别。这一点只靠读码，以及 `gameplay-pause-fail` 里的重开用例作旁证。

## 改了的既有断言（原值 → 新值 + 理由）

- `src/audio/sampleResolution.test.mts`：补上 0 → 0（各种开关组合都试）和 1 → 0 两种边界。0 → 0 在旧实现下会响，按 D176 改为不响。
- `src/audio/SamplePlayer.test.mts`：两条旧的断连音测试，判据从「数解码次数」改成「数起播的 source」。断连音走缓存之后，解码只发生一次，再数解码次数就成了空真的断言。

## 回归

- 10 份文件，基线（HEAD 构建）与终稿各 56/56，逐文件一致：24b 5、24bc 3、24d 13、24f 8、four-modes 4、hitsound-loops 3、hitsounds 3、pause-fail 5、rate-wiring 4、real-input 8。
- `npm run check`：退出 0，单测 2504/2504。

## 观察到但没追的

- D 格（44.1 kHz 静音音轨）的 W 稳定比其余三格高，修前中位 40.6 ms，修后 44.3 ms。它和打击音的解码无关：修后起播之后已经没有解码，这个差距照样在。原因没有查，也不归因。真实的音乐不是数字静音，所以没有登记。

## leader 复核

- 回源头核过以下官方代码与本仓代码：
  - `Playfield.preloadSamples`（`Playfield.cs:308-319`）；
  - `ComboEffects.cs:41,59`；
  - `ScoreProcessor.cs:87,251-252`；
  - 框架 `Bindable.cs:99`；
  - `PlayerLoader.cs:734`；
  - 本仓 `AudioManager.ts:177`。
- 用原始记录独立重算了矩阵：HEAD 四格、修后两格、跨模式三格，与实现方的数字一致。
- diff 全读：预热、缓存、失败路径、等待点、D176。
- 在终稿上新构建复跑：本票 spec 和 6 份相邻 spec，结果见 `leader/README.md`。`npm run check` 退出 0。
