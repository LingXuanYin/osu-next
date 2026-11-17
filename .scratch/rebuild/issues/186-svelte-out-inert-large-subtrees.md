# 186：Svelte `out:` 给大子树根节点设 inert，退场时整树样式重算

**Status:** done

**类别**：bug（性能 / 观感时序） · **区域**：全站动效
**来源**：139（c-trans，2026-11-18）的范围外发现，见 `close-2026-11-14/c-trans.md`。

## 现象

Svelte 5 的 outro 会给挂了 `out:` / `transition:` 的元素设 `inert`。元素子树大时，这一下是一次整树样式重算：139 在结算页根节点（约 450 元素）量到 9–17 ms，正好落在退场起步那一帧，把淡出推迟。139 已把结算页改掉；候选还有 `src/shell/FirstRunSetup.svelte:216` 根节点、`src/overlays/ModCustomisationPanel.svelte`（或实际路径）内容区，及其他挂在大子树根上的 `out:` / `transition:`（`git grep -n 'out:\|transition:' src`）。

## Agent Brief

**Category:** bug
**Summary:** 列全挂在大子树（> 100 元素）根节点上的 Svelte 退场过渡，逐个在远端 trace 里量退场起步帧的样式重算。超过 4 ms 的，照 139 对 Results.svelte 的做法改（退场挂到空标记元素、淡出在状态切换那次刷新里直接 `animate()`、交互阻断用全屏透明挡板 + `aria-hidden` + 移走焦点），时长与缓动不变。量下来不到 4 ms 的写明读数不改。
**Acceptance criteria:**
- [ ] 报告列出候选、各自元素数与样式重算读数（改前 / 改后）。
- [ ] 每处改动一条先红：沿用 `tests/139-transition-first-frame.spec.ts` 第 4 条的判法（根节点不被设 inert）与「第一个 rAF 里动画不在 pending」。
- [ ] 动效截图三轮、impeccable detect；受影响 spec 远端全绿；`npm run check` 退出 0。

## Comments

- 2026-11-18 leader 关票：并入集成分支 `404a9065`。c-inert 做完，并入 404a9065（树与实现方 check 9774/9774 相同）。只有暂停层 / 失败层超 4 ms（7.3–8.9 ms），照 139 改后 ≤1.7 ms；其余候选读数不到 4 ms 按票面不改（读数见报告）。先红 186 spec ×3；视觉三轮补齐。App.svelte .screen-stage inert → 190。报告 close-2026-11-14/c-inert.md。
