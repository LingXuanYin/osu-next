# c-flk：241（33b:318、36c:368 偶发红）

分支 `impl/c-flk`，基于集成分支 `b77b7e0a`，并入集成分支 `cd54e3fe` 后交付。只改 `tests/33b-i18n.spec.ts`、`tests/36c-gameplay-framebuffer.spec.ts`，`src/` 没动。
证据在 `c-flk/33b-evidence.txt`、`c-flk/36c-evidence.txt`；原始日志在 `<gate-dir>/c-flk-*`。

## 结论

两条都是**测试读数的问题，产品没有缺陷**。33b 读得太早，36c 数的是机器渲出的帧数而不是产品的性质。

| 条目 | 频率（远端，基线 `b77b7e0a`） | 归因 | 处置 |
| --- | --- | --- | --- |
| 33b:318 | 孤立 ×10 基线 10 passed；全量里 2/4 次红（负载下）；探针读数点落在退场里的占 4/10；紧接着读整页的旧读法 ×20 红 2 次 | 读数时机：换语言后面板键整排换，旧面板退场 200 ms 内仍在 DOM、仍是旧语言 | 读之前等 `[data-panel-expiring]` 归零，整页 CJK 判据不变 |
| 36c:368 | 孤立 ×10 基线 **10/10 红**（每次 4 档，全量里只在新浏览器第一遍红） | 判据读到了机器：起播后头 450 ms 有两个长帧，核半径 > 0 的 400 ms 里只渲得出 4 帧 | 换成与帧率无关的两条判据 |

## 33b:318

核对 brief 的两种假设：残留是哪些元素、是慢一拍还是没跟着变。

- 失败现场的 24 行是 1 个分组标题 + 1 个集合面板 + 2 个难度面板（标题、aria-label、title）的旧语言文字，同一份页面快照（`error-context.md`）里这些面板都是英文，说明是**消失前的旧面板**，不是没更新的新面板。
- 机制（读代码 + 探针）：`songSelectCarousel.ts:62-67` 面板键 `g:<分组标题>` / `s:<分组标题>␟<集合>` / `d:<分组标题>␟…` 带着分组标题文字；`lastPlayed` 分组下标题随语言变（`从未游玩` ↔ `Never`），整排面板换键。旧面板走 `panelOut`（`SongSelect.svelte:1015-1065`，200 ms，`|global`），退场期间给它打 `data-panel-expiring` 并保持在 DOM 里，文字还是旧语言，`getClientRects()` 非空，helper 读得到。
- 探针（commit `9d76cb2f`，×10）：`switchLanguage` 返回那一刻 4/10 次有 4 个退场面板（3 个带 CJK），最久 119 ms 才退完。紧接着 `expectNoCjkResidual` 的旧读法 ×20 红 2 次（同一个 24 行形态），先等退场再读的新读法 ×20 全绿。
- 改：`expect(page.locator('[data-panel-expiring]')).toHaveCount(0)` 放在 `Never` 断言之后、`expectNoCjkResidual` 之前。读的还是整页可见文字，没有排除任何元素，判据没放宽。
- 改后远端 ×10：10 passed（commit `437a35e4`）；并入集成分支后的最终提交 ×10 见文末。
- 本票没有产品缺陷：旧面板退场期间显示旧语言 200 ms 是 `panelOut` 的既定行为（连点切集时也是这样）。

先红：本票是测试仪器票，红的证据是上面 ×20 的旧读法红 2 次与探针 4/10 读数；没有为 33b 另造 src 缺陷（读数时机问题的「缺陷」就是旧读法本身）。

## 36c:368

核对 brief 的两种假设：渲染帧率不够，还是过渡被跳帧 / 提前到位。

- **过渡没有被跳也没有提前到位**：每个样本的活 σ（`getState(nowMs())`，`GameplayScene.ts:350`）按 800 ms OutQuint 走，反推起点的最大偏离 0.5–0.8 ms（远端 ×10 的 `phase-transition-clock` annotation）。
- 渲染帧稀：起播后头 450 ms 里页面有两个长帧，远端 ×6 探针读数一致：
  - 起播后 +16 ms 起一帧 133–150 ms：`FrameRequestCallback` 里 124–141 ms 的脚本（其中强制样式 / 布局 29–35 ms），函数是 `Gameplay.svelte` 的游戏循环 `tick`（压缩后的 `_e`，char 1871585，位置前后是 `P(ae,'playing'),…,let _e=()=>{if(!tt){if(nt&&pt&&mt&&at&&…`）；
  - 紧接着 +186 ms 起一帧 225–264 ms，LoAF 没有任何 ≥ 5 ms 的脚本归因（渲染开始前就耗了 214–252 ms，不是脚本）；
  - 核半径 > 0 的那 400 ms（σ' ≥ 0.47，`blurKernelSize`）里于是只有 4 个渲出来的帧，旧判据要 ≥ 6 档。本机（RTX 4060，rAF 约 32 Hz）同形态：123 ms 与 119 ms 两个长帧，还剩 9 档，所以本机能过、远端 10/10 红。
- 起播后头 450 ms 的长帧是冷启动首帧（新浏览器第一次跑游玩的脚本 + 首次提交），`--repeat-each` 每轮新浏览器，所以 ×10 每次都命中；全量回归里只在新浏览器第一遍红（`full-81553b12-rerun-1.log` 的 ×3 里 repeat0 红、另两遍过）。这个长帧本身是不是产品要修的：见返回里的旁支，本票不动。
- 旧判据「≥ 6 个不同 σ 档」测的是这 400 ms 里机器渲了几帧（`02g` 票裁定「测试本来就应该与帧率无关」），换成直接量产品的两条性质：
  1. **时钟**：每个样本的活 σ 反推的起点 `t − 800·(1 − (σ/15)^(1/5))` 彼此一致（±10 ms，实测 ≤ 0.8 ms），过渡样本至少 4 个；
  2. **每帧重画**：相邻两个过渡样本，后一个 σ ≥ 1（核半径必 > 0）时重画计数必须涨。
  `distinctRedraw === distinctSigma` 那条保留。另加 `phase-transition-frames` / `phase-transition-clock` 两条 annotation（失败时能直接读到每次重画的时间线与最大 rAF 间隔）。
- 改后远端 ×10：10 passed（commit `18adefae`，tolerance 当时 25 ms；之后收紧到 10 ms，最终提交 ×10 见文末）。

拔线（在 `src/` 里造真实缺陷，新判据必须红；每条远端 ×3，都在副本分支上，不入集成分支）：

| 缺陷 | commit | 结果 |
| --- | --- | --- |
| `Gameplay.svelte:520` 过渡时长 800 → 200 ms（提前到位） | `8eb2b9cb` | 3/3 红（过渡样本 2 个 < 4） |
| 同处 800 → 1 ms（一步跳完） | `5710977d` | 3/3 红（过渡样本 0 个） |
| `Backdrop.ts` `update` σ 变了也只隔一次才重画（跳帧） | `9df64b71` | 3/3 红（2 次红在「相邻样本重画计数不涨」，1 次红在 distinctRedraw 那条） |
| 同处 800 → 1600 ms（拖长） | `c065c7b8` | 3/3 红（反推起点偏离 −355…−433 ms） |

## 门禁

- `npm run check`：退出 0，9836 tests / 0 fail（并入 `cd54e3fe` 后）。末尾 20 行：`c-flk/check-tail.txt`。
- 没有改 `.svelte` / CSS，没有用户看得见的改动：不需要 impeccable 与截图三轮。
- 本机与远端最终读数：见下。

## 最终读数（并入 `cd54e3fe` 后的提交 `95e9e683`）

- 远端 ×10：`33b-i18n.spec.ts:318` 10 passed（`c-flk-final33`）；`36c-gameplay-framebuffer.spec.ts:368` 10 passed（`c-flk-final36`，过渡样本 6–10 个，时钟最大偏离 0.3–0.7 ms）。
- 本机 `node tools/local/e2e.mjs c-flk 42810 --gpu --trace off tests/33b-i18n.spec.ts tests/36c-gameplay-framebuffer.spec.ts`：29 passed（7.6 min）。
- 受影响的 spec：只有这两份；`src/` 没动，别的 spec 不受影响。`tests/helpers/noCjkResidual33.ts` 没改。

## 旁支

- 起播后头 450 ms 的两个长帧（远端 133–150 ms + 225–264 ms，本机约 120 ms 两个）：第一个是游戏循环 `tick` 首帧的脚本（124–141 ms，其中强制样式 / 布局 29–35 ms），第二个 LoAF 里没有脚本归因。它们让开局的背景模糊过渡在远端只渲出 4 个模糊帧，真人在慢机器上会看到这一段模糊「卡一下再到位」。证据：`c-flk/36c-evidence.txt` 的 LT 行。这与「加载→起播」的首帧工作有关，和模糊代码无关；要不要预热（`ticker` 之前先走一遍首帧的脚本 / 提交）由 leader 定。
- 33b 的 B2 在 `lastPlayed` 分组下换语言会让整排面板换键重来一遍（旧面板退场 200 ms、新面板 `panelIn`），不是只换文字。本仓的面板键里带分组标题文字，是本次读数时机问题的根（官方分组项的键怎么取没有核对）（`songSelectCarousel.ts:62-67`）。产品上换语言时整列表闪一下属于次要观感，是否改键（用分组的稳定 id 而不是标题）由 leader 定。
