# 35d：点唱机两条用例的前提假设被 35c 改变（追加票）

**Status:** done

**阻塞**：**无**（35c 已关，`SongSelect.svelte` 所有权已释放；43 也已关，未占用该文件）。
**性质**：**测试前提失效**——很可能是「测试过时」而非「产品缺陷」，**本票的核实方负责判**（见下）。
**起因**：43 号票实现方跑既有 spec 时发现 `tests/shell-toolbar-jukebox.spec.ts` 两条红，
leader 做单变量判别实验后归因到 35c（`f2fd3e3`），登记 `.scratch/DEBTS.md` **D59**。

## 现象与已有的硬证据（leader 亲跑，2026-10-05）

两条红：`tests/shell-toolbar-jukebox.spec.ts:990`（第三修复轮 gap4）与 `:1153`（第四修复轮 item3）。
均为 `expect(startMs).toBeGreaterThan(1400)` 收到 **170**（`toPass` 重试 5s 不动，**不是 flaky**）。

| # | 字节 | 命令 | 结果 |
| --- | --- | --- | --- |
| A | HEAD `<pruned>`（远端同步把整个 `src/` 钉到 HEAD，overlay 空） | `<remote-runner> 43 42064 <两 spec>`，`OW_E2E_GPU=1` | **2 failed**，`Received: 170` |
| B | 同 A，**唯一**变量 = 槽位副本里 `SongSelect.svelte` 的 `runEmptySelectionFallback` 首行改成 `return` | 远端同步 → 槽位内打补丁 → 直调 `<remote-runner>` | **2 passed (16.3s)** |

日志：`.tmp/43-baseline/head-baseline-leader.log`（A）、`.tmp/43-baseline/neutralize-35c-leader.log`（B），
归因全文 `.tmp/43-baseline/VERDICT.md`。

## 机制（行级，已验证）

35c 把 `reacquireSelectionAfterImport` 里的 `if (!previous) return` 改成 `runEmptySelectionFallback()`
（`f2fd3e3^` 第 1008 行 → 现在 `SongSelect.svelte:1191`），于是**导入完成即自动选中代表难度并起播**
（`runEmptySelectionFallback` → `selectRowAndReveal` → `selectRow:512` → `replaceQueueEntry` + `ensurePlaying`）。
测试随后点第二个（非代表）难度时同一集合 ⇒ `jukebox.ensurePlaying` 的官方语义
（`src/shell/jukebox.ts:620-622` 引 `SongSelect.ensurePlayingSelected()`：
`if (!track.IsRunning && (music.UserPauseRequested != true || isNewTrack)) music.Play(isNewTrack)`）
下 `isNewTrack` 为假且已在播 ⇒ **不重启** ⇒ `currentStartMs()` 停在代表难度的
`previewStartMs(200) = 200 + (-30) = 170`（`src/screens/songSelectPreview.ts:20 PREVIEW_START_OFFSET_MS = -30`）。

两条用例的注释里都写着「这是这次播放的**第一次选择**（`isNewTrack` 为真）」——那是 **35c 之前的前提**。

## 要回答 / 要做

1. **判定改测试还是改产品**（本票核心，**不许先假定产品有 bug**）：
   官方 `SongSelect.attemptSelectSingleFilteredResult()`（`BeatmapCarousel.cs:519-565`）→
   `ensurePlayingSelected()` 本身就**是**「导入/筛选完成后自动选中并起播」的语义
   ⇒ 35c 很可能是 **parity**，错的是**测试的过时前提**。
   若核实方结论是「改测试」：把两条用例改成不依赖「第一次选择」这个前提
   （例如断言**队列槽位里的元数据**本身，而不是靠 `currentStartMs()` 反映的**播放起点**；
   或先手动取消自动选中再点），并在用例名/注释里写清「35c 改变了前提」。
   若结论是「改产品」：给出官方出处证明 35c 的自动起播是错的——**这条更难，需要更强的证据**。
2. **两条用例的守护价值不能被删掉**：它们原本守护的是「点开非代表难度后，
   `selectRow` 里的 `replaceQueueEntry(trackForRow(row))` 真的换了队列槽位」
   （对应核实用变异 B/M2）。改测试时必须保留一个**能因该变异而红**的断言
   （拔线：注释掉 `replaceQueueEntry` 那一行 ⇒ 必须红）。
3. 回归面：`tests/shell-toolbar-jukebox.spec.ts` 整份（43 号票那次是 28 passed / 2 failed）、
   `tests/35b-selection-after-replacement.spec.ts`、`tests/35c-selection-fallbacks.spec.ts`、
   `tests/library-management.spec.ts`；`npm run check` 0 红。
4. 若最终判定是「改产品」，另需在 35c 的 `songSelectReacquire.ts` 头注释与该 `$effect` 处补写出处。

## 红线

- **不许把「看起来与本票无关」当结论**：43 号票的教训是「看起来无关」必须变成一次**单变量实验**
  （本票 A/B 就是范例：同槽位、同端口、只改一个函数的一行）。
- **不许在没做单变量实验的情况下引用别人的基线**：43 号票实现方那次自认的基线**两处独立失效**
  （`OW_E2E_GPU=0` ⇒ 浏览器没起来；`<remote-runner>:28` 内部二次 sync 把回退盖掉），过程错、结论碰巧对。
- 云槽位、本机浏览器禁令照 `CLAUDE.md`。

## 关票注记（2026-10-05，leader）

**✅ 关闭（提交 `<pruned>`）。判定：改测试，不改产品。**

- **官方语义（leader 与实现方各自独立核过一遍，结论一致）**：`BeatmapCarousel.cs:477-481`
  `HandleFilterCompleted` → `:564` `RequestRecommendedSelection`（doc `:520` 原话「If we don't have
  a selection and there's a single beatmap set returned, select it for the user」）→
  `SongSelect.cs:281` → `:336-340` → `:577-587` → `:462` `Beatmap.Value` →
  `:737` `BindValueChanged(updateVariousState, true)` → `:747` `ensurePlayingSelected()`（`:489-507`）
  ⇒ **35c 的 ③⑤ 是 parity**，两条用例注释里「这是这次播放的第一次选择（`isNewTrack` 为真）」是 35c 之前的前提。
  同集第二次点击不重启的原因：`MusicController.cs:500` `TryTransferTrack` +
  `WorkingBeatmap.cs:148-154` 把同一个 `ITrack` 交给新难度 ⇒ `track.IsRunning` 已为真 ⇒
  **整颗门为假、连判定都进不去、根本没调用 `Play`**。
- **改法**：gap4 改用会重新起播的入口（浮层点队列项 → `jukebox.play(id)`）观测队列元数据；
  item3 删掉与 gap4 同义同前提的那条断言、保留 M2 守护。
- **守护价值经拔线变异验证**（云上 `OW_E2E_GPU=1`，远端同步纯 HEAD 空 overlay，直调 `<remote-runner>`）：
  未变异整份 **30 passed**；拔线（注释掉 `replaceQueueEntry`）**4 failed / 26 passed**，
  目标两条精确红于 `Received: 170`；回归面（35b/35c/library-management）**14 passed**；
  `npm run check` **EXIT=0 / 2075 pass**。
- ⚠️ **两条主动披露**（详见 `lane-reports-2026-10-01/35d-report.md` §4）：
  ① 拔线轮另红两条 item1（单跑 3 passed）——仪器轮逐帧追到是「变异把队列槽位留在 diff-normal ⇒
  `syncSelectedFromJukebox` 把 `selected` 冲回代表难度」的真实耦合，**非本票引入**
  （未变异整份 30 绿）。⚠️ **2026-10-05 订正**：成因**不是"时序相关"**（初版误写），而是
  「**取决于自动选中随机抽中的是哪一支集合**」——`item1` 夹具两个集合 ⇒ `pickSingleSetResult` 返回 null
  ⇒ 落 `pickRandomFromNoSelection`，`randomSource()` 默认 `Math.random()` 且提交版 spec **无随机桩**
  ⇒ 抽中**陪衬集合**时随后的点击是**跨集合** ⇒ `ensurePlaying` 走 new-track 分支 ⇒ `#selectAndStart`
  ⇒ **`#emit()`** ⇒ 订阅读到变异留下的陈旧槽位 ⇒ 冲回；抽中**目标集合**则同集合早退、不 emit、不红。
  用 `__ow35cRandom` 钉两档实测（`random≈0.1 ⇒ GREEN`、`≈0.9 ⇒ RED`，**4 次运行判读一致**）⇒ 与快慢无关。
  （⚠️ 初版写「逐位相同」是夸大：字节逐次不同，稳定的是判读字段与机制形状——leader 复核订正。）
  只登记、不另开票（仅人为拔线时出现，非产品缺陷）；
  ② 单一集合前提（`BeatmapCarousel.cs:543-544` 见到第二个不同集合就 `return`）已写进用例注释，
  **日后换多集合夹具时该前提会再次失效**。
- leader 独立核验：读数逐条对上（含「两轮跑的都是新 spec」这一条——新用例名出现、旧名 0 次）；
  并**修正了引用的一处行号漂移**（`SongSelect.cs:465` → `:462`）。
