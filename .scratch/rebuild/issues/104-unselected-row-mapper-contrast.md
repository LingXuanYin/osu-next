# 104：未选中难度面板的谱师名，压在三角纹交叉处时可能 < 4.5:1

**Status:** needs-triage

**类别建议**：bug · **区域**：选歌页难度面板
**来源**：收尾批次段 c-ss5（102，2026-11-16）实现方回报

## 现象

- 位置：`src/screens/SongSelect.svelte:7375-7380`（35c60f2b 上的行号）。谱师名用的颜色是 `--text-secondary`。
- 102 的合成模型（`src/screens/songSelectRowContrast.test.mts`）：未选中面板上，三角纹两条描边环交叉时星级色叠到约 0.44；交叉落在谱师名正下方、掩膜按 1 算，最坏只有 2.98:1。
- c-ss4 的对照结论相反：把三角纹冻在一个相位、隐藏三层加色层，126 格最低 4.91。
- 两份证据对不上，可能因为冻住的相位恰好没有交叉落在字下面。

官方依据：pinned-b11b274d `PanelBeatmap.cs:160`，谱师名颜色取 `colourProvider.Content2`；`:277`，三角纹是星级色 0.25 → 0 的竖直渐变。

## 同批相关

- `tests/73-songselect-layers-contrast.spec.ts:26` 的文件头说：隐藏三层加色层的对照里，仍有谱师名格子 < 4.5。c-ss4 报告则说这个对照 126 格全部 ≥ 4.91。两处说法互相矛盾，分诊时以重量的结果为准，并把错的那一处改正。

## 分诊时要定

- 用 73 的量法量未选中的行，把三角纹交叉落到文字下方的相位也覆盖到（扫相位，或用确定性种子摆到最坏位置）。
- 确实低于 4.5 时，考虑谱师名改用 Content2 一类更亮的字色（照官方）。

### leader 追加（2026-11-16，c-sweep 报回）

- 三角纹的种子取自面板键的哈希（`src/screens/SongSelect.svelte:859`），面板键里含导入时生成的 UUID（`src/storage/kvStore.ts:107-109`）。所以只要先导入夹具再截图，三角纹图案每次都不一样。c-ss4 冻住的「单个相位」实际上也是随机的一次。重量时要么扫多次导入取最坏，要么像 c-sweep 那样把 `crypto.randomUUID` 定住，再摆到最坏位置。

## 证据

- c-ss5 报告 `.scratch/rebuild/lane-reports-2026-10-01/close-2026-11-14/c-ss5.md`「范围外发现」1、2。
- c-ss4 报告 `.scratch/rebuild/lane-reports-2026-10-01/close-2026-11-14/c-ss4.md`。
