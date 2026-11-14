# c-ins3 段报告（47i → 47n → 53）

分支 `impl/c-ins3`，基于集成分支 `9bfaa0bb`。证据目录 `.scratch/rebuild/lane-reports-2026-10-01/close-2026-11-14/c-ins3/`。

## 47i：测试注释 / 悬停模型 / 规则表停在旧状态

### 核对（brief 的说法与当前代码）

- 43i 钩子：`tests/43i-songselect-mod-star-rating.spec.ts:390` 的注释说钩子在 `SongSelect.svelte`。实际读取点 `src/shell/beatmapDifficultyCache.ts:43`（`calculateStarRatingForDisplay`，每次调用时读 `globalThis.__ow43iCalculateStarRating`）。成立。
- 悬停模型：`SongSelect.svelte` 里已没有 `.ss-row:hover` 规则；悬停是 `src/screens/PanelLayers.svelte` 的 `.pl-hover`：`mix-blend-mode: plus-lighter`（共用规则）、`background: hsl(210 95% 62% / 0.1)`、`:global(.ss-row:hover) > .pl-hover { opacity: 1 }`。成立。
  - 补充核对：难度面板行的底现在是不透明的（43q，`.ss-row` 的 `background: var(--ss-diff-gradient), var(--ss-row-base)`；`.ss-row.active` 把 16% 淡染排在背景简写最上层），悬停层是行的子元素、加色盖在这整个底之上。所以顺序是「渐变 ← 选中淡染 ← 悬停加色」，旧模型是「渐变 ← 悬停 ← 选中淡染」，顺序也反了。
- C24：`43p-evidence/official-rules.md:84` 只写「不做 … 无承接方（N8）」，`:130` N8 行已写另开 43r，43r 票面 Status 为 done。成立。

### 改动

- `src/screens/songSelectRowContrast.test.mts`
  - 删掉 `--surface-hover` 白色叠层模型。悬停层的混合模式、颜色、alpha、悬停时的不透明度都从 `PanelLayers.svelte` 的 `<style>` 里读（`ruleDeclaration()`：选择器列表里含目标选择器、且声明了该属性的规则，必须恰好一条，否则红）。
  - 合成：`plusLighter()` 在 sRGB 编码值上逐通道 `min(1, 底 + 悬停色 × alpha)`（底不透明，预乘公式里 αb = 1）。
  - 混合模式不再是 plus-lighter，在模块加载时红，提醒来改合成函数。
  - 状态由 3 个增为 4 个：idle / hover / active / active+hover（旧模型里「悬停」只在选中时出现；现在悬停盖在任何行上，单独悬停是真实状态）。门槛 4.5:1 不变。
  - 头注释重写，并写明没有建模的层：选中层 `.pl-selection`、键盘光标层 `.ss-row::after`、激活闪光 `.pl-flash`、三角纹 `.ss-row-tri`。
  - `parseHsl` 拆成 `parseHslAlpha`（带 alpha）与不透明专用的 `parseHsl`；`parseCssColour` 的 hsl 分支现在带上 alpha（原先把 alpha 丢成 1）。
- `tests/43i-songselect-mod-star-rating.spec.ts:390` 注释改指向 `src/shell/beatmapDifficultyCache.ts` 的 `calculateStarRatingForDisplay`。
- `43p-evidence/official-rules.md` C24 行末追加一句，指向 N8 / 43r（已完成），原结论没动。
- `src/designTokenUsage.test.mts:369` 一处注释（范围外一行）：它说 `--surface-hover`「`songSelectRowContrast.test.mts` 读它」，改后不再成立，同步改了这句话。

### 结果：真实模型下没有星级、状态跌破 4.5:1

`node --test` 读数（星级 0–10 步进 0.1 + 12，最浓处 t = 0）：

| 状态 | 标题 `--text-primary` 最低 | 副行 `--text-secondary` 最低 |
| --- | --- | --- |
| idle | 10.413 @ 6.7★ | 7.144 @ 6.7★ |
| hover | 8.284 @ 4.2★ | 5.683 @ 4.2★ |
| active | 9.096 @ 0.1★ | 6.240 @ 0.1★ |
| active+hover | 7.248 @ 4.2★ | 4.972 @ 4.2★ |

最紧的是 active+hover 的副行 4.972:1，余量 0.47。

### 人为缺陷（证明新判据读产品源码、且仍能抓真问题）

临时改 `PanelLayers.svelte`，跑完 `git checkout` 还原（脚本 `.tmp/c-ins3-sh/mut47i.sh`，输出 `c-ins3/47i/mut-*.txt`，`baseline.txt` 是未变异读数）：

| 变异 | 结果 |
| --- | --- |
| M1 悬停 alpha 0.1 → 0.2 | 读到新值：hover 副行 4.461、active+hover 副行 3.914，两条红 |
| M2 悬停色换成 45% 白 | hover / active+hover 的标题与副行共 4 条红（最低 1.279:1） |
| M3 共用规则 plus-lighter → normal | 模块加载时红，消息点名要改 `plusLighter()` |
| M4 悬停 opacity 1 → 0.5 | 数值随之变（hover 副行 6.411、active+hover 副行 5.599），不红（仍 ≥ 4.5） |

### 范围外发现

- `--surface-hover` 现在没有任何消费者：令牌还声明在 `src/app.css:1162` 与 `design/_tokens.css`（两份由 `designTokensSync` 锁一致），`app.css:1155` 的注释还写「消费点是 `SongSelect.svelte` 的 6 处 `var(--surface-hover)`」。这是产品 CSS，按 brief 不动；建议开一张清理票（删令牌与两份声明，或改注释）。
- `tests/43e-songselect-active-contrast.spec.ts:162`、`:178` 的注释还写 `.ss-row:hover`、「选中态的背景盖过悬停层」；而且它的仪器只读 computed style，看不见 `.pl-hover`，所以那条「选中 + 悬停」的浏览器读数没有包含悬停加色（全状态扫描现在由本单测负责）。
- 选中层 `.pl-selection`（面板右侧 80%，星级色 0 → 0.5 的加色渐变，`PanelLayers.svelte` 的 `.pl-selection` / `.pl-pulse` 规则；官方 `Panel.cs:277-284`）与键盘光标层 `.ss-row::after` 也盖在文字之上，本单测没有建模；它们是否让对比度跌破 4.5:1 没有人量过。brief 要求「确认缺了就另开 needs-triage 票」：缺了（模型里没有这两层），建议 leader 开票。
  - 粗估（一次性脚本，输出 `c-ins3/47i/scratch-selection-layer.txt`，不入库）：把选中层当成星级色、alpha = a 的加色叠上去，active 行副行最低 4.678（a = 0.1）/ 3.525（a = 0.2）/ 1.649（a = 0.5，渐变右端）；active+hover 副行 3.743（a = 0.1）/ 2.851（a = 0.2）。标题在 a = 0.2 时 active 5.139、active+hover 4.156。渐变是 0（面板宽 20% 处）→ 0.5（右端）线性，盒子不透明度 0.4–1，所以文字落在面板 40% 附近时 a 约 0.05–0.125：贴着门槛，不能不量就放过。这是上界粗估（没算盒子不透明度与文字的真实位置），要看真实像素（43m TR21b 量键盘层的做法）。
