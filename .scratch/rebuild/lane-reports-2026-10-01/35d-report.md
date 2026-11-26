# 35d 关票报告：点唱机两条用例的前提假设被 35c 改变

**工作树** `<remote-workdir>`（分支 `rebuild/lanes-2026-10-01`）；**参照树** `$OW_REF_ROOT/osu` @
`pinned-b11b274d`（只读 detached，全程只 `git show`）；**云槽位** `35d` : 42065（真 GPU WebGL，已 cleanup）。
**实现** `opus` 子 agent（因 `sonnet` 别名当时 422）；**leader 独立核验**见各节标注。

---

## 1. 判定：**改测试，不改产品**（官方 parity）

官方对「导入/筛选完成后自动选中并起播」的语义，leader 与实现方**各自独立**核过一遍（结论一致）：

| 环节 | 官方出处 | 内容 |
| --- | --- | --- |
| 筛选完成钩子 | `BeatmapCarousel.cs:477` | `HandleFilterCompleted()` |
| → 单结果自动选 | `:481` / `:522-565` | `attemptSelectSingleFilteredResult()`；doc `:520`：「If we don't have a selection and there's a single beatmap set returned, select it for the user」 |
| → 请求推荐选中 | `:564` | `RequestRecommendedSelection(beatmaps)` |
| → 接线 | `SongSelect.cs:281` | `RequestRecommendedSelection = requestRecommendedSelection` |
| → 取推荐难度 | `:336-340` | `difficultyRecommender?.GetRecommendedBeatmap(...) ?? First()` |
| → 入队选中 | `:577-587` | `queueBeatmapSelection()` |
| → 设全局谱面 | `:462` | `Beatmap.Value = …`（在 `performDebounceSelection` 内；⚠️ **不是 `:465`**——那是 `finally {`） |
| → 变化处理器 | `:737` | `Beatmap.BindValueChanged(updateVariousState, true)` |
| → 起播 | `:747` / `:489-507` | `ensurePlayingSelected()`；首次导入 `lastTrack` 为空 ⇒ `isNewTrack` 真 ⇒ `music.Play(true)` |

⇒ **35c 的 ③⑤ 是 parity**，两条用例注释里「这是这次播放的**第一次选择**（`isNewTrack` 为真）」
是 35c 之前的前提。

**第二次点击（同一集合）为何不重启**：`MusicController.cs:466` `changeBeatmap` → `:500`
`lastWorking.TryTransferTrack(current)`，音频相同时（`WorkingBeatmap.cs:148-154`）把**同一个 `ITrack`**
交给新难度 ⇒ `ensurePlayingSelected` 里 `track.IsRunning` **已为真** ⇒ 整颗门
`if (!track.IsRunning && (… || isNewTrack))` 为假、**连判定都进不去、根本没调用 `Play`**。
我方 `src/shell/jukebox.ts:645-653` 镜像同一条门。

**预览换算也是官方**：`WorkingBeatmap.cs:123-140` `PrepareTrackForPreview`：
`RestartPoint = Metadata.PreviewTime`；越界回落 `0.4f * Length`；
`offsetFromPreviewPoint ??= -MusicController.DELAY_BEFORE_FADE`（`:137`），而
`MusicController.cs:41 DELAY_BEFORE_FADE = 30` ⇒ **偏移恰 −30**。夹具的 `170 = 200 − 30` 是官方换算。

## 2. 改了什么（仅 `tests/shell-toolbar-jukebox.spec.ts`，+42/−16）

1. **`:990` gap4 —— 改断言**。删掉「点选第二行后直接断言 `currentStartMs() > 1400`」（依赖失效前提）；
   保留 `rows.nth(1).click()`（仍跑 `replaceQueueEntry`），改用**会重新开始播放**的入口观测队列元数据：
   打开浮层 → 点 `jukebox-queue-item`（`jukebox.play(id)`，官方 `Play(requestedByUser:true)` 语义，
   无条件重新 `#startTrack` 并重读队列当前条目，`jukebox.ts:537-545`）。用例名加「（35d 改写前提）」。
2. **`:1153` item3 —— 删一条断言**（紧邻点选那条，与 gap4 同义同前提，已不测量任何东西）；
   第二条（浮层点击后）承载 M2 守护，保留不动。点选本身保留。

**守护价值核查**（leader 复核）：gap4 = `selectRow` 的 `replaceQueueEntry` 真的换槽位；
item3 = 退出-恢复后槽位仍是刚打的具体难度。两条独立，未合并、未删除守护面。

## 3. 云证据（`OW_E2E_GPU=1`，远端同步 纯 HEAD 空 overlay，直调 `<remote-runner>`）

| 轮 | spec | 结果 | EXIT | `browserType.launch` |
| --- | --- | --- | --- | --- |
| 未变异 | 整份 30 条 | **30 passed (3.9m)** | 0 | **0** |
| 拔线变异 r1 | 同上 | **4 failed / 26 passed (4.4m)** | 1 | **0** |
| 拔线变异 r2（复现） | 同上 | **4 failed / 26 passed (4.4m)** | 1 | **0** |
| 回归面（35b + 35c + library-management） | 14 条 | **14 passed (2.0m)** | 0 | **0** |

拔线 = 槽位副本里注释掉 `selectRow` 的 `jukebox.replaceQueueEntry(trackForRow(row))`
（`sed` 后 `grep` 确认落地、跑前 `sha256` 留档；**本机源码未改**）。
目标两条**精确红**：gap4 `:1043`、item3 `:1228`，均 `Expected: > 1400 / Received: 170`。

**leader 独立核验**：读数逐条对上；两轮跑的都是**新 spec**（新增行的新用例名出现、旧名 0 次）——
这一条是实现方没写、但「30 passed 是否测在新字节上」的关键。

## 4. ⚠️ 两条主动披露

### 4.1 拔线轮另红两条 item1（**取决于自动选中随机抽中的是哪一支集合**，非 35d 引入）

> **2026-10-05 订正（35d 实现方，本报告原文此处误写成「时序相关」，已按下述单变量实验改写）**：
> 初版把成因写成「真实但**时序相关**的耦合」，佐证是「仪器轮 item1 ×3 vs 纯变异轮 item1 ×2」。
> advisor 复核指出定性不准，实现方随即做了**判别性单变量实验**（见本节末尾）⇒ **「时序相关」是错的**，
> 正确表述是「**取决于自动选中随机抽中的是哪一支集合**」。原文的那条佐证恰恰是抽签的两档结果。

整份变异轮除目标两条外，`item1` 的两个 scenario 也红（active 行退回 Normal）。`--grep item1` **单跑 3 passed**。
逐层探针（仪器轮，槽位副本，已删）把机制**逐帧打印出来**：

```
SELECTROW b40b1d4e/diff-hard.osu
SYNC idx=0 cur=b40b1d4e/diff-normal.osu sel=b40b1d4e/diff-hard.osu
SYNC idx=0 cur=b40b1d4e/diff-normal.osu sel=b40b1d4e/diff-normal.osu   ← selected 被冲回代表难度
```

⇒ 变异把队列槽位留在 `diff-normal`，`syncSelectedFromJukebox`（`SongSelect.svelte:422-428` 那段订阅，
`:425` 是 `cur == sel` 短路）见 `cur ≠ sel` 就把 `selected` 冲回代表难度，item1 的「不能被冲回代表难度」断言跟着红。
**这是变异暴露的真实耦合**：产品未变异时 `replaceQueueEntry` 保证 `cur == sel`，该反馈环不闭合。
未变异整份 30 绿 ⇒ **不是产品缺陷**，**非 35d 引入**（本票只动测试）。

**判别性单变量实验（2026-10-05，槽位 `35d`:42065，`OW_E2E_GPU=1`，同一拔线字节）**——
把那一次 `syncSelectedFromJukebox` 的**触发源**钉死：`item1` 夹具是**两个集合**（目标集合两难度 + 陪衬集合单难度）
⇒ `pickSingleSetResult` 见到 ≥2 集合就 `return null`（`songSelectReacquire.ts`），落到
`pickRandomFromNoSelection` → `pickRandomSetThenFirstDifficulty(..., randomSource)`，而 `randomSource()` 默认
**`Math.random()`、这份 spec 一处随机桩都没打**（提交版 `grep -niE 'random' tests/shell-toolbar-jukebox.spec.ts` **0 命中**）。
用 `__ow35cRandom`（`SongSelect.svelte:526-529` 本就支持的注入点）把这一抽签钉死，**唯一变量**：

| 钉住的抽签 | 自动选中 | 随后的点击 | `ensurePlaying` | 读数 |
| --- | --- | --- | --- | --- |
| `random≈0.1` → 抽中**目标集合** | 目标集合（代表难度） | **同集合** | 早退、**不 `#emit()`** | **GREEN（停在 Hard）** |
| `random≈0.9` → 抽中**陪衬集合** | 陪衬集合 | **跨集合** | 走 new-track 分支 → `#selectAndStart` → **`#emit()`** | **RED（冲回 Normal）** |

**4 次独立运行，判读字段 4/4 一致**（首次 sweep + 3 次重复：`0.1 ⇒ GREEN`、`0.9 ⇒ RED`）。
⚠️ **不是「逐位相同」**——leader 复核：三次 repeat 的两两 sha256 不同，把 GUID 与耗时归一化后
`LOG0/LOG1` 的事件序列仍逐次有差（`FALLBACK` 与 `SYNC` 的交错顺序、以及 `EFF` 元素在序列中的位置）。
**稳定的是判读字段与机制形状，不是字节**；初版写成「逐位相同」是夸大，已订正。
仪器日志给出机制直证：
抽中陪衬那一档里 `SYNC idx=0 cur=…/diff-normal sel=…/diff-hard` 就是那个 revert；
抽中目标那一档里是 `SYNC idx=1 cur=…/diff-hard sel=…/diff-hard`（`cur == sel`，短路返回）。

⇒ **红不红是抽签结果决定的，不是插桩扰动时序决定的**。原文那条「item1 ×3 vs ×2」的佐证**撤销**
（n 太小：每个 scenario 每轮只抽一次；第三次不是"被扰动出来"，是那轮第三个 scenario 也抽到了陪衬）。
**产品未变异时 `replaceQueueEntry` 保证 `cur == sel`、该反馈环不闭合，故只在人为拔线且抽中陪衬集合时才红。**
**要确定性复现**：用 `__ow35cRandom` 钉到抽陪衬集合（`random≈0.9`），不要去找一个并不存在的时间窗。

⚠️ **顺带一条给后来者的教训**：这批 `item1` 用例**从未打过随机桩**，`randomSource()` 默认 `Math.random()`
（`SongSelect.svelte:526-528`）⇒ 在同一夹具下"红/绿不定"的**根因是抽签，不是抖动**。
本仓已有「值恰好为整/零即结构问题，不是噪声」的教训（`a01-exactly-zero-is-geometry-not-noise`）——
这是**同一类**：先问"这是噪声还是抽签"，再决定去调阈值还是去钉桩；把抽签误当抖动，会让人去找一个
并不存在的时间窗（或者更糟：去放宽一个本来正确的断言）。

**为何不另开票**：它只在**人为拔线**时出现，产品代码里不成立；未变异整份 30 绿。
登记在此报告，不占票号（DEBTS 规则 4 只收「有落点的欠账」，本条无承接票、也非产品缺陷），
证据同目录 `35d-cloud/`（含 `mutation-instr-full.txt` 与两档钉桩的 `sweep*.txt`）。

### 4.2 单一集合前提已写进注释

`attemptSelectSingleFilteredResult` 见到第二个不同集合就 `return`（`BeatmapCarousel.cs:543-544`）——
本用例夹具是单个 `.osz`（= 单集合）所以必触发；**日后若换多集合夹具，这里的前提又会反过来失效**。
已写进用例注释（实现方主动加，leader 认可）。

## 5. 验收条件对照

| # | 条件（票面） | 状态 |
| --- | --- | --- |
| 1 | 判定 + 官方 `file:line` | ✅ §1（9 处引用，leader 逐条核过；**修正一处漂移** `:465` → `:462`） |
| 2 | 改完保留「能因拔掉 `replaceQueueEntry` 而红」的断言 | ✅ §3（拔线轮目标两条精确红） |
| 3 | 回归面 + `npm run check` 0 红 | ✅ §3（14 passed）+ `npm run check` **EXIT=0 / 2075 pass** |
| 4 | 逐条说明改了哪条断言、为什么 | ✅ §2 |

## 6. leader 关票时的判断

1. **照实现方的判定收**（改测试）。我另做了一遍官方核验，结论一致 ⇒ 独立复现，不是采信转述。
2. **修了它引的一处行号漂移**（`SongSelect.cs:465` → `:462`）——这条会随提交永久落进代码注释，
   而本仓正是被 stale 行号反复咬过（43 票面自己就有一处）。
3. **item1 那两条红不另开票**：理由见 §4.1（只在人为拔线时出现）。
   实现方事后（2026-10-05）把成因从「时序相关」**订正为「取决于自动选中随机抽中的是哪一支集合」**，
   并补了 `__ow35cRandom` 钉两档的判别实验（见 §4.1 顶部订正块）；**该订正不改变本项判断**
   ——无论成因是抽签还是时序，它都只在人为拔线时出现，产品代码里不成立。
4. **D59 核销**，35d 从工作前沿移除；**43b 现在可以开工**（两者都动 `SongSelect.svelte`，
   35d 只动 `tests/`，串行约束已解除）。
