# 111：`applyImportedSkin` 在生产代码里没有调用点，测试套件注释仍写「会写 IndexedDB」

**Status:** needs-triage

**类别建议**：enhancement（代码清理） · **区域**：皮肤
**来源**：收尾批次段 c-sweep（50k，2026-11-16）实现方回报

## 现象

- `src/skin/currentSkin.ts:809` 导出了 `applyImportedSkin`，但生产代码里没有任何调用点，只剩测试在用。这不是 50k 引入的，之前就是这样。50k 只删掉了它没用到的字节参数。
- 同一文件 `:210`、`:629`、`:714` 的注释里，还写着「设置页显式 `applyImportedSkin` / `clearImportedSkin`」。
- `src/modes/mania/maniaRendererTestKit.mts:6-7`、`src/modes/taiko/taikoRendererTestKit.mts:8-10` 的注释说 apply / clear 会写 IndexedDB，两个 kit 里还留着让 IndexedDB 一调就失败的桩（taiko `:104` 一带）。39l 之后这两个函数只改内存（`currentSkin.ts:240-245`），这些桩可能已经没用。

## 分诊时要定

- 查清设置页现在套用 / 清除导入皮肤走的是哪条接口。
- `applyImportedSkin` 确实没有生产用途的话：测试改走生产接口，或保留它、把注释写明「仅测试用」。
- 核实两个 kit 里的 IndexedDB 桩是否还有用，没用就和注释一起删掉。

## 证据

- c-sweep 报告 `.scratch/rebuild/lane-reports-2026-10-01/close-2026-11-14/c-sweep.md`「旁支」。
