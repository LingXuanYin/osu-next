# 32e：改键第二次写入抛 DataCloneError，覆盖没有落盘（追加票）

**阻塞**：无。只改 `src/settings/KeybindsPanel.svelte`（若根因在设置存储层，再加 `src/settings/store.ts`），不在任何串行链上。验收要开浏览器，排进浏览器通道。
**性质**：缺陷（用户可见：改键在刷新后丢失）。**起因**：DEBTS **D217**（2026-10-18 43m-a 第二段实现方用探针复现，leader 读代码确认机制）。

## 现象

- **复现**：设置页「全局快捷键」，同一会话里连续改两个键（实现方的探针：`selectNext` → F8，再 `toggleModSelection` → F9）。第二次写入时页面报 `DataCloneError: [object Array] could not be cloned`。改键在内存里生效，但没有写进 IndexedDB，刷新后丢失。
  - 探针：`.scratch/rebuild/lane-reports-2026-10-01/43m-evidence/43m-a/scripts/rebind-probe.mjs.txt`。HEAD 构建上复现，与 43m 的改动无关。
- **机制**（leader 读代码，推断，没单独跑）：
  - `src/settings/KeybindsPanel.svelte:42-43`：两份覆盖表是 `$state`，深代理；
  - `:46-47`：订阅回调把写入后的值赋回去，赋进来的普通对象被 `$state` 代理；
  - `:76,79`：下一次写入 `{ ...globalOverrides, [key]: nextSlots }` 把上一次那项的**代理数组**原样带进新对象；
  - `setSetting` 落盘走结构化克隆，代理不可克隆。
  - 同一机制对 `rulesetKeyBindingOverrides`（游玩动作改键）同样成立，要一并核。
- 本仓记忆里的同类教训：Svelte 5 的 `$state` 对裸对象与数组做深代理，交给结构化克隆前要 `$state.snapshot` 或改用 `$state.raw`。

## 要建什么

1. 先写一条在 HEAD 上必红的端到端：设置页连续改两个全局快捷键 → 刷新 → 两个都在；同时断言没有页面错误。游玩动作改键同样一条。
2. 修：在根上修（覆盖表不该是深代理，或写入前取快照），不要在 `setSetting` 里吞异常。
3. grep 全仓 `setSetting(` 的调用点，看有没有别的「把 `$state` 对象写进设置」的同类写法，有就一并修并列出。

## 验收

1. 第 1 条的两条端到端：修前红、修后绿；拔线（副本里恢复原写法）必须红。
2. grep 结果表：每个 `setSetting` 调用点写明传入值是不是代理、为什么。
3. 回归：`tests/32b-settings-reach-game.spec.ts`，以及所有改键相关的 spec（开工时 grep `keybind`、`globalShortcutOverrides`）。
4. `npm run check` 退出 0。
