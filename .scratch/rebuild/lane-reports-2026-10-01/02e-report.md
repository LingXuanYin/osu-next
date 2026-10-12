# 02e 关票报告（2026-10-13）

实现方：haiku 子 agent，effort max（档位按所有者 2026-10-13 的裁定）。leader 审了 diff，核对了注释里引用的产品与官方行号，并在同一环境抽跑。

环境：本机 D3D11 + RTX 4060（`node tools/local/e2e.mjs <槽位> <端口> --gpu`），`workers: 1`。

证据文本在 [`02e-evidence/`](02e-evidence/)：
- 实现方的返回原文：`impl-report.txt`；
- leader 抽跑：`leader-spot-x3.txt`；
- 其余是实现方终稿那一轮的日志。

## 改了什么

两处都是先用 `expect.poll` 等到终态，再执行原来的断言，原断言一字未改。

| 用例 | 等什么 | 终态出处 |
| --- | --- | --- |
| `05b-main-menu-routing.spec.ts:59` | 「开始游玩」按钮宽度到 140 | `MainMenuButton.svelte:65-67`；官方 `ButtonSystem.cs:38` 的 `BUTTON_WIDTH = 140f` |
| `43d-songselect-details.spec.ts:345`（EZ 分支） | 调整条 `::after` 背景色的 alpha 到 1 | `SongSelect.svelte:2899` 的 `var(--success)`；过渡在 `:2864` |

- 等待条件是精确的终值，比原断言（宽度 > 0、颜色不透明）更严。按钮宽度从此也被钉在 140：官方值就是 140，以后谁改了宽度，这条会带着出处红，属于预期。
- HR 分支只读 `background-image`。它不在 `:2864` 的过渡列表里，不用等，只加了注释。
- **票面写错了一处**：票面说 HR 分支「读渐变、读宽度」。用例只读渐变，读宽度的是 leader 的探针。

## 开头约 60 ms 宽度为 0（票面第 2 条）

- 产品侧没有延迟：
  - `data-stage` 在点击后 +0.4 ms 就变了；
  - 宽度过渡（`MainMenuButton.svelte:61-63`）没有 `transition-delay`，文件里唯一的延迟在标签的不透明度上（`:114`）。
- 过渡实际从点击后的第二帧开始（约 +55–57 ms，由 `getAnimations()` 反推；本机帧间隔约 31 ms）。第一个宽度大于 0 的采样在 +87 ms（`probe-routing.txt`，3 次）。为什么从第二帧才开始，浏览器侧的机制没有查清。
- **顺带发现一处观感 parity 差距**：
  - 官方离开 Initial 时，把按钮区的状态切换推迟 150 ms：`ButtonSystem.cs:441`，`BeginDelayedSequence(lastState == ButtonSystemState.Initial ? 150 : 0)`。
  - 产品没有这段延迟。
  - leader 已在参照树 `pinned-b11b274d` 上核过 `:38`、`:441` 与 `MainMenuButton.cs:349-350`。
  - 登记为 D97，交 05d（范围追加第 4 条）。

## 43d：颜色过渡要等面板关了才开始

依据是 leader 的探针（`gate-2026-10-13/probe-anim.txt`）：
- 面板开着时，`data-adjust` 已经是 `down`，但颜色仍透明，宽度也还是上一步的值；
- 关掉面板后才开始过渡。

实现方没有在面板开着时另行采样，机制也没有查清。按票面，这是现状，不判定为缺陷。

## 同类排查（票面第 3 条）

- 严格意义上的同类，只有本票这两处。
- 另有两处靠固定余量等过渡，当前是绿的，登记为 D96，交新票 [02f](../issues/02f-fixed-margin-transition-reads.md)：
  - `05b-main-menu-overlay-gating` 的压暗用例（`:490`）：`waitForTimeout(600)` 去等 500 ms 的淡入（`App.svelte:523`）；
  - `36b-storyboard-gameplay`（`:463`）：音轨时间 ≥ 1200 ms 之后，读 800 ms 的 `filter` 过渡（`src/storyboard/StoryboardView.svelte:246`）。
- 实现方还列了 `05b-main-menu-overlay-gating:679-690` 和 `:773-782`：浮层入场动画期间读 `jukebox-shuffle` 的位置。leader 判定**不是竞态**：
  - 取位置和派发事件在同一次同步 `evaluate` 里，中间动画推进不了；
  - 事件直接派发到元素上，坐标只是附带的字段。
- 其余命中，实现方逐条排除（理由见 `impl-report.txt` 第 3 节）。这些都是读代码判断的，没有逐条单跑。

## 验证

| 项 | 谁跑的 | 结果 |
| --- | --- | --- |
| 两条用例各 `--repeat-each 10`（终稿） | 实现方 | 10/10、10/10 |
| 变异 m1：副本里 `MainMenuButton.svelte:66` 的宽度改成 0 | 实现方 | 红：`Expected: 140, Received: 0` |
| 变异 m2：副本里 `SongSelect.svelte:2899` 的背景改成透明 | 实现方 | 红：`Expected: 1, Received: 0` |
| 两份 spec 整份 | 实现方 | 7 过；19 过 |
| `npm run check` | 实现方 | 退出 0，单测 2110/2110 |
| 两条用例各 `--repeat-each 3`（leader 自己构建） | leader | 6/6 |
| 改之前的写法 | leader（门禁当天） | 各 3/3 红（`gate-2026-10-13/rerun-new-reds.txt`） |

- leader 没有复跑变异，判据有两个：
  - diff 本身：等待条件是精确终值，达不到就会超时；
  - 实现方日志的原文（`final-m1.txt`、`final-m2.txt`），leader 读过。
- 没验证的有两条，都不影响本票的结论：
  - 浏览器为什么从第二帧才开始过渡；
  - 43d 面板开着时，颜色过渡为什么不走。
