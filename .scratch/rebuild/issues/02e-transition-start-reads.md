# 02e：门禁里两条读到过渡起点的用例（测试地基，追加票）

**阻塞于**：无。只动 `tests/05b-main-menu-routing.spec.ts`、`tests/43d-songselect-details.spec.ts`。
**性质**：测试地基。**起因**：DEBTS **D92**、**D93**（2026-10-13 本机首次全量门禁，`audits/2026-10-13-local-gate-baseline.md`）。

## 现状

两条用例在本机都是确定性红（`--repeat-each 3` 各 3/3），10-07 在云端是绿的。机制相同：状态一变就立刻读一个带 CSS 过渡的属性，读到的是过渡起点。本机比云端快，读值落在了过渡开始之前或刚开始的时候。探针数据在 `lane-reports-2026-10-01/gate-2026-10-13/probe-anim.txt`。

- **`05b-main-menu-routing.spec.ts:59`**：`:68` 等到 `data-stage="topLevel"`，`:69-70` 马上读「开始游玩」按钮（`menu-button-play`）的 `boundingBox()`，断言宽度大于 0，结果读到 0。宽度探针（ms → px）：0 → 0、61 → 0、126 → 80、188 → 118，437 ms 起稳定在 140。最初约 60 ms 宽度完全不动，原因还没查。
- **`43d-songselect-details.spec.ts:345`**：`:389-392` 对 CS / AR / OD / HP 逐个读调整条 `::after` 的背景色，断言不透明，结果读到 `rgba(0, 0, 0, 0)`。探针：EZ 面板关闭那一刻透明，58 ms 时 `rgba(44, 150, 129, 0.7)`，245 ms 不透明，宽度 32 → 12.3 px。面板开着时 `data-adjust` 已经是 `down`，但颜色过渡要等面板关了才开始。这是现状，不判定为缺陷。

## 要做

1. 两处都改成等终态：用 `expect.poll` 或 web-first 断言，等到属性达到终态再断言。**断言的语义不变**：同样的属性，同样的判据，不放宽阈值。同一个用例里还有别的同类读值（例如 `:345` 里 HR 分支读渐变、读宽度），一并检查，同样处理。
2. 在两处改动旁边的注释里写清楚为什么要等，指向本票。
   - `routing:59`：查清最初约 60 ms 宽度不动的原因，写出产品侧的 `file:line`（`transition-delay`？展开动画的分段时序？对照官方 `ButtonSystem` 的时序）。**只写明，不改产品。**
   - `43d:345`：写明颜色过渡要等面板关闭才开始，这是现状。给出产品侧 `file:line`。
3. **同类写法排查，只列不修**：在 `tests/` 里找「状态变化后立即读 `boundingBox()` / `getComputedStyle` / 内联样式，而那个属性带过渡」的写法。逐条列出 `file:line`、读的属性、过渡来自哪里。有就交给 leader 登记 DEBTS，本票不修。

## 验收

- 两条用例在本机各 `--repeat-each 10` 全绿（`node tools/local/e2e.mjs 02e <端口> --gpu …`）。
- **拔线**：在变异副本里（`node tools/local/mut-copy.mjs 02e-m1`）让终态永远达不到：按钮宽度停在 0，或调整条背景保持透明。新写法必须红。每条用例各做一次，写清楚改了副本的哪一行。
- 两份 spec 整份跑一遍，其余用例结果不变。
- `npm run check` 退出 0。
