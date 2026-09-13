# 28: 打击音与采样解析

**What to build:** 音符发声。按官方的实际形状做五件，外加官方跨四模式的断连音。

**采样解析顺序**：谱面自带文件 → 皮肤 → **什么都不放**。解析不到就静默无操作，这是官方行为不是偷工。
**miss 永不发声。**采样音量下限 5%——控制点写 0 也仍按 5% 播放。

⚠️ **归档有一条从未接上的线**：谱面自带采样（`.osz` 里的自定义打击音、命中采样的文件名、
自定义索引 ≥ 1）在实际运行的应用里**永远解析不到**，全部静默回落到皮肤——因为设置谱面文件的那个
调用在应用里根本没有调用点。**本票要真正接上这条线。**

每个 ruleset 必须在加载谱面时告知采样播放器当前谱面，漏掉不会报错，只会静默退化成固定音色。

**Blocked by:** 16, 14

**Status:** ready-for-agent

- [ ] 四模式打击音正常，音色随控制点的采样组切换
- [ ] **谱面自带的自定义打击音能被解析并播放**（用一个带自定义音效的夹具验证）
- [ ] miss 不发声；控制点音量为 0 时仍按 5% 播放
- [ ] 断连音在四个模式都触发
- [ ] 解析不到采样时静默无操作，不抛错、不阻塞玩法

## 追加：候选名列表由调用方组装（leader，2026-09-08，14 号票提出）

14 号票的 `getSampleUrl` 接受的是**候选名列表**，按优先级依次尝试。这意味着模式专属的名字变体
（如 taiko 的 `taiko-` 前缀，见 [39 号票](39-skin-import.md)）**由调用方放进候选列表**，
而不是由皮肤实现内部去猜。

本票建 `SamplePlayer` 时按这个契约来：解析顺序仍是**谱面自带文件 → 皮肤 → 什么都不放**，
而「皮肤」那一档要传一个候选列表（例如 taiko 传 `['taiko-drum-hitnormal', 'drum-hitnormal']`），
让默认外观与导入皮肤各自命中自己那一套，**皮肤实现不需要知道当前是哪个模式**。

---

## 追加（2026-09-13，leader 核实）：本票交付的模块从未接进游玩

准备第 5 批时，26 号票的核实方指出"seek 期间抑制打击音"无从验证——leader 随即核对：

- `src/audio/SamplePlayer.ts` 的 `setBeatmap` / `resetAttempt` / `onJudgement` / `playHitSamples` / `playWhiff` / `playComboBreak`
  **在 `src/audio/` 之外没有任何调用点**；`src/screens/Gameplay.svelte` 只调了 `setSuppressed`。
- ⇒ 游戏里**一次打击音都不会响**，`setBeatmap` 也从未被调用——正是本票票面警告过的"归档那条从未接上的线"，又一次没接上。
  模块单测全绿、票被勾了完成，这是 leader 的漏检：**接线的正确性无法靠模块自己的单测证明**。

补接由 **28b**（与 26b 修复轮串行）承担：按官方发声时机逐模式接线（osu `DrawableHitObject.PlaySamples`、taiko `DrumSampleTriggerSource`、
mania `GameplaySampleTriggerSource`、catch 接住发声、四模式断连音），加载时带归档调用 `setBeatmap`，并补上从真实输入出发的端到端
`tests/gameplay-hitsounds.spec.ts`。本票上面的五条验收在 28b 通过核实与门禁之前**不算完成**。
