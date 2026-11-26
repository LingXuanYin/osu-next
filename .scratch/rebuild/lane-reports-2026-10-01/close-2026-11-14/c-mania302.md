# c-mania302：mania 的 Dual Stages 与 1K–10K 照官方进面板

分支 `impl/c-mania302`，基于集成分支 `rebuild/lanes-2026-10-01` 的 `164036d58`。交付期间集成分支前进过五次：`<pruned>`（coordinator 更正 302 票面、301 转 ready-for-agent）、`446c61d3e`（开 323 票面文档）、`476755173`（其间有 307 关票、合并 c-redfix2 等）、`97db8897e`（c-perf270 诊断文档与 tools/local/README.md）、`5dd098724`（305 的主菜单 logo 频谱代码与测试，及 305 关票）。五次都已并入（`<pruned>`、`bdc22c8a2`、`d0faeec53`、`76a12ee0c`、`c92835400`）。最终提交是 `c92835400`，远端门禁与 check 都跑在它上面。之后集成分支又动过，按 leader 的指示不再并入。证据在同名子目录 `c-mania302/`。

## 结论

- 做了：mania 的 Conversion 栏加入 DS 与 1K–10K，次序照官方 `ManiaRuleset.cs:260-283`（只列本仓有的 mod，所以不含 CL）。十个键位两两互斥，DS 不入组。原生谱面不改谱面：列数、物件、判定、星级不变。页脚 Ranked 照官方。
- 远端门禁，最终提交 `c92835400`：绿跑 `c-mania302-green-9-9` 的 9 个 spec 共 70 项全部通过（rc=0）；46a-a11y `c-mania302-a11y-4` 19 项全部通过（rc=0）。
- 红跑 `c-mania302-red-e2e-2`（`6eca1126f`，实现前）：302 spec 6 项中 5 项失败、E3（不选）1 项通过，失败原因都是卡片不存在或次序不符（rc=1，符合红跑预期）。E4 的 Ranked 断言是 `21a87e0a0` 才加的；E4 在 `6eca1126f` 上已因 `mod-chip-ds` 缺失而红，所以没有为它另跑红。
- `npm run check` 在 `c92835400` 上退出 0：svelte-check 0 错误 0 警告；test:unit 9655 项，9654 过，1 跳过，0 失败；test:tools 9/9。
- brief 写错、已按官方（两条；coordinator 已在 `<pruned>` 把票面的 Summary 与验收行改成官方值）：
  - Ranked：brief 写十个键位都为真。官方 1K、2K、3K、10K 为假（`ManiaModKey1.cs:17`、`ManiaModKey2.cs:17`、`ManiaModKey3.cs:17`、`ManiaModKey10.cs:17`）；4K–9K 为真（`ManiaKeyMod.cs:17` 的 `UsesDefaultConfiguration`；键位没有设置项，`Mod.cs:147` 对空集合为真，所以恒真）；DS 为假（没有覆写，取基类 `Mod.cs:117`）。
  - 键位倍率：brief 写选中后原生谱面的倍率不变。官方 `ManiaScoreMultiplierCalculator.cs:52-61` 对 `ManiaModKeyN` 挂 `keyModMultiplier`，没有 `IsForCurrentRuleset` 门控，新成绩为 0.9（`:103`）。选 4K 后页脚是 `0.90x`，DS 是 `1.00x`。票面「零影响」只对谱面成立，对倍率不成立。
- 单测与 e2e 断言都照官方值写：`src/mods/modRanked.test.mts` 逐个守 Ranked；`src/scoring/modScoreMultiplier.test.mts` 键位 0.9、DS 1.0；302 E4 断言 `0.90x` 与 `1.00x`，并在面板开着时抽查页脚 Ranked（DS 与 4K 同开 Unranked，4K 单独 Ranked，1K、10K 单独 Unranked）。
- 更正：先前记的两次 check 通过（`01a169ed0`、`b8ab09b34`）不对，那两次 test:unit 各有 2 条失败，`<pruned>` 修好。`3f81258bb` 上还有一次 check 在 `tools/check-floating-promises.mjs` 进程退出时崩溃（退出码 3），同一步单独重跑 rc=0，此后没有再现。
- 43j 的 mania 块原先断言 DS 与 1K–10K 不在面板里，与本票相反，`<pruned>` 已改（见「受影响的 spec 面」）。该文件归 c-diag289。2026-11-22 核对：c-diag289 的 `impl/c-diag289`（<pruned>）对 43j 没有改动；它的诊断分支 `diag/c-diag289-cur`（<pruned>）对 43j 只改了一处（基线 :1205，Options 用例），与本段的 mania 块不重叠；`diag/c-diag289-old`（<pruned>）也改过 43j，未细看。它们若并入，请先核对 43j 的 mania 块。

## 提交

| 提交 | 内容 |
| --- | --- |
| `6eca1126f` | 先红：单测 `catalogue`、`panelOrder`、`modRanked` 的 302 用例，以及新 e2e spec `tests/302-mania-key-mods.spec.ts` |
| `01a169ed0` | 绿：`src/mods/catalogue.ts`（DS、1K–10K、互斥组、Ranked、头注释）、`src/mods/panelOrder.ts`（mania Conversion 次序）、`.scratch/rebuild/issues/22-mods-core.md` 第 33 行括注 |
| `b8ab09b34` | 预设与换模式的往返单测（`src/mods/modPresets.test.mts`、`src/mods/activeMods.test.mts`） |
| `<pruned>` | oracle 行随官方补齐（`src/difficulty/fixtures/oracle/difficulty.json`）；mod 目录核对 34 → 45（`src/scores/scoreMaxCombo.test.mts`） |
| `<pruned>` | 成绩 acronym 往返单测（`src/scores/scoreContextMenu.test.mts`） |
| `<pruned>` | 49a 的 mania Conversion 期望随 302 更新（`tests/49a-mod-panel-column-order.spec.ts`） |
| `3f81258bb` | `src/mods/panelOrder.test.mts` 头注释去掉「本仓没有的 DS」 |
| `<pruned>` | 43j 的 mania 块从「不在面板里」改为「只在 mania 面板里」（`tests/43j-songselect-mods-panel.spec.ts`） |
| `<pruned>`、`<pruned>` | 报告与证据（只改 `.scratch/`） |
| `<pruned>` | 远端结果与报告（只改 `.scratch/`） |
| `<pruned>` | 并入集成分支 `<pruned>`（只带 301、302 票面文档，代码无冲突） |
| `bdc22c8a2` | 并入集成分支 `446c61d3e`（只带 323 票面文档，代码无冲突） |
| `21a87e0a0` | 302 E4 加页脚 Ranked 断言（DS 与 4K 同开 Unranked；4K 单独 Ranked；1K、10K 单独 Unranked）；过时的「票面」注释改成只引官方出处 |
| `e92855062` → `d0faeec53` | 并入集成分支 `476755173`（合并 c-redfix2 等，含 CLAUDE.md、PRODUCT.md、SongSelect.svelte、i18n 与若干测试；无文本冲突）。第一版合并提交 `e92855062` 的消息误写成 `<pruned>`，已 `amend` 改正为 `d0faeec53`，树与父提交不变 |
| `76a12ee0c` | 并入集成分支 `97db8897e`（c-perf270 的诊断文档与 `tools/local/README.md`，不改代码） |
| `c92835400` | 并入集成分支 `5dd098724`（305 的主菜单 logo 频谱代码与测试，及 305 关票）。最终提交：远端门禁与 check 都跑在它上面 |
| `ff97c6847` | 注释订正（只改注释，代码与测试不变）：`src/difficulty/mania/calculator.ts` 第 9 行补 DS、1K–10K 的范围说明（星级与物件不变只在原生 mania 谱成立；osu! 谱转 mania 的行不进验收）；`src/mods/catalogue.ts` 面板数目改为三十五，删去 classicHotkey 注释里「目前恒非 null」的过时说法。远端门禁未重跑，沿用 `c92835400` 的结果；`npm run check` 在本提交上 exit 0（test:unit 9655 项，9654 过、1 跳过、0 失败；test:tools 9/9） |
| 本报告提交 | 远端结果、证据与报告更新（只改 `.scratch/`；代码树与 `ff97c6847` 相同） |

## 与 Brief 的核对

| Brief 说法（原票面，<pruned> 前的措辞；<pruned> 已按官方更正） | 核对结果 |
| --- | --- |
| 栏内次序等于 `ManiaRuleset.cs:260-283` 展平（只含本仓有的 mod） | 成立。官方次序 RandomMod、DualStages、Mirror、DifficultyAdjust、Classic、Invert、ConstantSpeed、HoldOff、MultiMod(Key1…Key10)。本仓没有 Classic（CL），不进表；本仓次序 RD、DS、MR、DA、IN、CS、HO、1K…10K。远端 E1 通过。 |
| 十个键位两两互斥；DS 不入组 | 成立。`ManiaKeyMod.cs:30-42` 的 `IncompatibleMods` 只列其它九个键位；`ManiaModDualStages.cs` 没有 `IncompatibleMods`。远端 E2 通过。 |
| 十个键位 Ranked 为真，DS 为假 | **brief 写错、已按官方。** 1K、2K、3K、10K 为假（`ManiaModKey1/2/3/10.cs:17`）；4K–9K 为真（`ManiaKeyMod.cs:17`，键位没有设置项，恒真）；DS 为假（`Mod.cs:117`）。本仓按官方实现，`src/mods/modRanked.test.mts` 逐个守；E4 在页脚抽查 DS、4K、1K、10K（远端通过）。 |
| 原生 7K 选 4K 加 DS：列数、物件、判定、星级、倍率与不选逐项相同 | **倍率 brief 写错、已按官方**：选 4K 后页脚 `0.90x`，DS 为 `1.00x`（见结论）。其余：E3 远端通过（七列、七个单点的时刻与判定逐项相同）；星级不因选中而变，E4 远端通过。 |
| 预设、已选 mod 持久化、成绩记录的 acronym 往返不丢 | 成立。预设与换模式：`b8ab09b34` 的单测。成绩：`<pruned>` 的单测；成绩存缩写原样（`src/scores/scoreStore.ts:75`），复制时按面板过滤（`copyableMods`，`src/scores/scoreContextMenu.ts:59-61`）。已选 mod 经暂停退出后保留：E5 远端通过。 |
| 先写用例、实现前红；栏卡片变多，看溢出与滚动，截图三轮；impeccable | 先红：`6eca1126f`，见下节，远端红跑 5 失 1 过。截图三轮，见下节。impeccable：本段没有改 `.svelte` 与 CSS，`detect` 没有目标，未跑。 |
| 回归（49a、22k、22c、22m、22j、43j、22i、mods-score-multiplier-e2e） | 远端 9 个 spec 共 70 项全部通过（`c92835400`），见「受影响的 spec 面」。 |

## 先红用例（`6eca1126f`）

- 单测：`6eca1126f` 上跑 `catalogue`、`modRanked`、`panelOrder` 三个文件，68 项中 9 项失败（`c-mania302/c-mania302-red-unit.txt`）：
  - `catalogue.test.mts`：核心集恰好 35 个；`coreModsForRuleset`；`EXCLUSION_GROUPS` 六簇；DS 与 1K–10K 的类型、名字、热键；只在 mania 出现；十键互斥且 DS 不入组；键位与 DS 的 Ranked。
  - `panelOrder.test.mts`：mania Conversion 次序；面板是各栏的并集。
  - `modRanked.test.mts` 的 302 用例第一版没有红：新 acronym 不在面板里，逐个断言落到「未知 => false」。补了直接的 `isModRanked` 断言后才红。
- e2e：`tests/302-mania-key-mods.spec.ts` 在 `6eca1126f` 上远端跑了一次（标签 `c-mania302-red-e2e-2`，rc=1，5 失败、1 通过，`c-mania302/c-mania302-red-e2e.txt`）：
  - E1 失败：`expect(order).toEqual(CONVERSION_ORDER)`（spec :138），期望 17 项，实际 6 项（RD、MR、DA、IN、CS、HO），日志的 Received 数组可见。
  - E2、E3（选 4K 与 DS）、E4、E5 失败：超时 120 秒，等待 `mod-chip-4k`、`mod-chip-ds`、`mod-chip-10k`，卡片不存在。
  - E3（不选）通过：基线，不选任何键位 mod，在 `6eca1126f` 上通过，属预期。
  - 失败原因都是卡片缺失或次序不符，没有导入、语法或环境错误。
  - E4 的 Ranked 断言在 `21a87e0a0` 才加，不在这次红跑里；E4 在红跑里因 `mod-chip-ds` 缺失已红，所以没有为新断言另跑红。

## 受影响的 spec 面

- 新增 `tests/302-mania-key-mods.spec.ts`（6 项）：E1 次序；E2 互斥、DS 与键位同开；E3 原生 7K 谱的不选与选 4K 加 DS；E4 页脚倍率（DS `1.00x`，4K `0.90x`）、星级不变，以及页脚 Ranked（DS 与 4K 同开 Unranked；4K 单独 Ranked；1K、10K 单独 Unranked）；E5 选 10K 与 DS，开局、暂停退出后仍选中。远端全部通过（`c92835400`）。
- 改期望：
  - `tests/49a-mod-panel-column-order.spec.ts` 的 mania Conversion 栏（`<pruned>`）：原期望 RD MR DA IN CS HO，302 之后面板多出 DS 与 1K–10K。远端通过。
  - `tests/43j-songselect-mods-panel.spec.ts` 的第 11 行说明与 mania 块（`<pruned>`）：原块断言 mania 没有这 11 张卡，改为断言 mania 有（各 1 张）、osu 没有；「搜索 Dual、keys」的空结果检查挪到 osu 谱面上做（mania 上这两个词能搜到 DS 与键位）。注释里的早退引用改为 `ManiaKeyMod.cs:24-25`、`ManiaModDualStages.cs:30-31`（原引 `:27`，那一行只是赋值）。远端 24 项通过。
- e2e 层的官方值核对：43j 的 `RANKED_MANIA` 表只含原有的 mod（HR、FI、CO 等），不含键位与 DS，没有与官方相反的断言；302 E4 现在也抽查键位与 DS 的页脚 Ranked；`tests/mods-score-multiplier-e2e.spec.ts` 只查 DT（1.23），与键位无关。
- 回归 9 个 spec 的远端结果（最终提交，`c-mania302/c-mania302-green-9.txt`）：302 6、49a 6、22k 9、22c 1、22m 6、22j 6、43j 24、22i 11、mods-score-multiplier-e2e 1，合计 70 项，0 失败、0 跳过。
- 46a-a11y（最终提交，单独一条清单，`c-mania302/c-mania302-a11y.txt`）：19 项全部通过。它断言每张面板芯片都带 `aria-pressed`，新增的 DS 与 1K–10K 卡片也在其内；它也覆盖主菜单 logo 的读屏名，并入的 305 改动之后仍通过。
- 全仓 grep 的结果（`tests/` 里出现 `mod-chip-ds`、`mod-chip-<n>k`、`data-type="Conversion"`、Conversion 次序，或面板 chip 计数）：除上面 10 个 spec 之外，`49c-preset-select-parity`（只查 `.active` 计数，不受影响）、`43u-songselect-footer-overlay-linkage`（只在 osu 谱面上操作）、`20i-mania-spinner-lines`（命中的只是注释）。这三个没有加进远端清单，也没有跑，理由如上。
- 单测：`catalogue`、`panelOrder`、`modRanked`、`scoreMaxCombo`（34 → 45）、`scoreContextMenu`、`activeMods`、`modPresets`；oracle 测试 851/851（含新的 DS 与键位行）。
- 数据：`src/difficulty/fixtures/oracle/difficulty.json` 新增 55 行，其中原生 mania 谱（四份）各 11 行、osu→mania 转谱 11 行（验收按 Q4 排除）；原有行逐字节不变，`jobCount` 859 → 914。`tools/ref/diffcalc-oracle/run.mjs` 在 `pinned-b11b274d` 上重跑，校准 `CALIBRATION: ALL PASS`。

## 截图（三轮，`c-mania302/shots/`）

- r1 `r1-default-1280x720.png`：1280×720，默认无选中。栏次序 RD、DS、MR、DA、IN、CS、HO、1K…10K，溢出在卡片网格内滚动（读数 `scrollHeight` 830、`clientHeight` 466）。页脚 `Ranked 1.00x`。未见裁切或重叠。
- r2 `r2-selected-ds-4k-1280x720.png`：选 DS 与 4K。两张高亮，页脚 `DS 4K 0.90x`，星级不变。
- r3 `r3-narrow-360x640-10k.png`：360×640 窄屏，脚本只把 10K 滚进视野；4K 与 DS 的选中状态从 r2 带过来。此宽度下面板是全屏弹层，读不到 `ss-mod-chips-scroll`（读数 null）。10K 完整可见，未见裁切。
- 三张都用 Read 看过。读数在 `shots/readings.json`。截图里的鼠标光标是自动化留下的，不是界面。

## 其它

- `src/scoring/modScoreMultiplier.ts` 已按官方给键位 0.9、DS 1.0（`:257`、`:266`、`:298`、`:304-306`）。本段没有改它。
- `.scratch/rebuild/issues/22-mods-core.md` 第 33 行末尾加了一段括注（例外说明），Status 仍为 `done`。主仓库同一文件曾被我误改一行，已用精确替换还原，主仓库该文件无差异。
- `SongSelect.svelte` 本段未改（并入的集成分支改动里有它，见「提交」）。
- check-tracker 只读 `.scratch/rebuild/issues/*.md` 的 Status 行，报告提交不影响它。

## 范围外发现（未改，请 leader 定）

1. `src/mods/catalogue.ts:51`（base 为 `:44`）：「面板渲染这二十一个」计数过时，核心集现为 35 个。这是一段历史注释，本票没有重写它。
2. 官方 mania Conversion 还有 `ManiaModClassic`（CL，`ManiaRuleset.cs:267`），本仓没有这个 mod，所以没有进面板。票面「只含本仓有的 mod」已覆盖这一点。

## 远端门禁（已修复；结果如下）

- 阻塞原因：工作机系统自带的 Windows OpenSSH 9.5 有上传故障（单条连接超过 102400 字节就卡住，标准输入收不到 EOF，远端命令结束后客户端不退出）。修法见 leader 的 `<leader-scratch>/remote-fix-1122.md`：22:35 `<remote-runner> put` 分块上传；23:15 `<remote-runner>` 改用 OpenSSH 10.5，`<remote-runner>` 的清单先落文件。
- 结果（按时间）：
  - 红 `c-mania302-red-e2e-2`：`6eca1126f`，23:08 起跑，chunk rc=1（5 失败、1 通过），8.6 分钟，队列 退出码 1（符合红跑预期）。
  - 绿 `c-mania302-green-9-5`：`<pruned>`，23:08 起跑，rc=0（70 通过），15.0 分钟。历史。
  - 绿 `c-mania302-green-9-6`：`21a87e0a0`，23:54 起跑，rc=0（70 通过），14.8 分钟。历史。
  - 46a `c-mania302-a11y-1`：`21a87e0a0`，00:10 起跑，rc=0（19 通过），3.3 分钟。历史。
  - 绿 `c-mania302-green-9-7`：`e92855062`（树同 `d0faeec53`），2026-11-23 00:19 起跑，rc=0（70 通过），14.2 分钟。历史。
  - 46a `c-mania302-a11y-2`：`e92855062`，00:34 起跑，rc=0（19 通过），3.3 分钟。历史。
  - 绿 `c-mania302-green-9-8`：`76a12ee0c`，00:43 起跑，rc=0（70 通过），14.5 分钟。历史。
  - 46a `c-mania302-a11y-3`：`76a12ee0c`，00:58 起跑，rc=0（19 通过），3.3 分钟。历史。
  - 绿 `c-mania302-green-9-9`：`c92835400`，01:07 起跑，rc=0（70 通过），14.8 分钟，队列 退出码 0。最终的绿跑。
  - 46a `c-mania302-a11y-4`：`c92835400`，01:22 起跑，rc=0（19 通过），3.3 分钟，队列 退出码 0。最终的 46a。
- 绿跑与 46a 串行投（同一提交，先绿后 46a），避免两个门禁同时对远端同一提交的检出相互踩踏。
- 旧标签 `c-mania302-red-e2e-1`、`c-mania302-green-9-1`、`-3`、`-4` 没有结果，已取消。阻塞记录保留为历史：`c-mania302/c-mania302-gate-blocked.txt`。

## 证据

- `c-mania302/c-mania302-red-unit.txt`：`6eca1126f` 的三个单测文件，68 项中 9 项失败（红）。
- `c-mania302/c-mania302-red-e2e.txt`：`6eca1126f` 的 302 spec 远端红跑，6 项中 5 项失败、1 项通过，逐条原因。
- `c-mania302/c-mania302-green-9.txt`：最终提交 `c92835400` 的 9 个 spec 远端绿跑（`c-mania302-green-9-9`），70 项全过，每个 spec 的通过数；并记了更早的几次绿跑。
- `c-mania302/c-mania302-a11y.txt`：最终提交的 46a-a11y 远端结果（`c-mania302-a11y-4`），19 项全过；并记了历史结果。
- `c-mania302/c-mania302-check.txt`：最终提交 `c92835400` 上 `npm run check` 的汇总，exit 0。
- `c-mania302/c-mania302-gate-blocked.txt`：远端门禁阻塞记录（历史，已修复）。
- `c-mania302/shots/`：三轮截图与 `readings.json`。
