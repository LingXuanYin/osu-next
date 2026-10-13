# 02f 关票报告（2026-10-13）：两处靠固定余量等过渡的读值

> 票面：[`issues/02f-fixed-margin-transition-reads.md`](../issues/02f-fixed-margin-transition-reads.md)（DEBTS **D96**，由 02e 的同类排查转来）。
> 纯测试票，`src/` 零改动。实现：haiku 子 agent。审查、补验、报告：leader。证据在 [`02f-evidence/`](02f-evidence/)。

## 改了什么

| 测试 | 改法 |
| --- | --- |
| `05b-main-menu-overlay-gating.spec.ts:477`（压暗） | 删掉 `waitForTimeout(600)`，改为 `expect.poll` 计算出来的 `opacity` 到终态 `1`；下面原有的 `expect(opacity).toBeGreaterThan(0.9)` 一字未动 |
| `36b-storyboard-gameplay.spec.ts:408`（故事板） | 在既有的 `dimSample` 采样之前，`expect.poll` `.storyboard-view` 的 `filter` 到 `brightness(1 - DEFAULT_DIM_LEVEL)`；像素采样与它的断言一字未动 |

两处的终态都不是拍脑袋写的，是从产品代码推出来的：

- 压暗层：`.screen-dim` 的规则里**没有** `opacity`（`src/App.svelte:584-590`，只有 `background`），静息就是 `1`；Svelte 的 `fade` 以元素当前 computed `opacity` 为终点（`node_modules/svelte/src/transition/index.js:63` `const o = +getComputedStyle(node).opacity`），所以淡入终点是 `1`。
- 故事板：`dimOpacity` 在 `Gameplay.svelte:1325`（`backgroundPhase` 切 `'playing'`，与 `:1321` 的 `clock.play()` 同一段同步代码）变值，playing 相取 `DEFAULT_DIM_LEVEL = 0.7`，经 `StoryboardView.svelte:66` 的 `dimBrightness = 1 - clamp01(dimOpacity)` 得 `0.3`。

**过渡时长核实（leader）**：实现方说「全仓没有别的 `--fade-duration` 声明」。这一句我细查过——`src/screens/background/BackgroundLayer.svelte:128` 确实**行内设**了这个变量，但它设在 `BackgroundLayer` 自己的根元素上，而 `StoryboardView`（`Gameplay.svelte:1505` 起的 `div.storyboard-layer-wrap`）是它的**兄弟**，不是后代，继承不到。所以 `StoryboardView.svelte:246` 的 `var(--fade-duration, 800ms)` 走的确实是 800ms 回退，而 `BACKGROUND_FADE_DURATION_MS` 正好也是 800。结论不受影响。

## 为什么 36b 选了 poll 而不是「原来的等待就够了」

原等待是「谱面时钟 `trackTimeMs >= 1200`」。本用例的时钟从 `getRecommendedStartTimeMs()`（`OsuRuleset.ts:700`，AR9 → preempt 600 → 起点 −300）开始、rate 1，所以 ≥1200 相当于起播后 ≥1500ms 墙钟，比 800ms 过渡宽约 700ms——**是余量，不是保证**：过渡的起点是 `dimOpacity` 变值那一刻到浏览器首次 style flush 之间的间隔，机器一慢就会把这个余量吃掉。而且这一处的读值喂给的是**像素断言**，读到中间值会以「像素不对」的形状失败，比超时更难判读。故取 poll。原等待保留，注释里写成旁证并带上那笔算式。

## 验证

| 检查 | 结果 | 直接 / 间接 |
| --- | --- | --- |
| 两条目标用例各 ×10（leader 自己跑） | **20/20 绿**（[`leader-spot-x10.txt`](02f-evidence/leader-spot-x10.txt)） | 直接 |
| 变异（leader 自己做）：`.screen-dim` 加 `opacity: 0` | 红在**新的那条 poll** 上：`压暗层淡入结束后 opacity 应该到终态 1` / `Expected: 1, Received: 0`（[`leader-mutation-m1.txt`](02f-evidence/leader-mutation-m1.txt)） | 直接 |
| 变异（leader 自己做）：`dimBrightness` 钉成 `1`（dim 永不生效） | 红在**新的那条 poll** 上：`Expected: 0.30000000000000004, Received: 1`（[`leader-mutation-m2.txt`](02f-evidence/leader-mutation-m2.txt)） | 直接 |
| 实现方自己的两条变异（同形，另用副本） | 同样红在各自的新等待上（[`m1-05b-red.txt`](02f-evidence/m1-05b-red.txt)、[`m2-36b-red.txt`](02f-evidence/m2-36b-red.txt)） | 直接 |
| 整份 `05b-main-menu-overlay-gating.spec.ts` | **33 passed**（其余 32 条结果不变） | 直接 |
| 整份 `36b-storyboard-gameplay.spec.ts` | **7 passed** | 直接 |
| `npm run check` | exit 0，单测 2113/2113 | 直接 |

`src/` 零改动已核：`git status -- tests src` 只有那两个 spec 文件。

## 残留

1. 「过渡首次 style flush 的墙钟时长」没有直接测量——这正是取 poll 而不是取余量的理由，probe 没有做。
2. 05b 那条 poll 的谓词取的是精确终态 `1`，比下面保留的断言 `> 0.9` 更严；若将来产品把压暗层的静息 `opacity` 改成别的值，这条会先红（那是想要的通知），改法是一行。
3. 36b 的 poll 消息里会出现浮点尾巴（`brightness(0.30000000000000004)`）；谓词本身用 `toBeCloseTo(…, 5)`，只是显示。
