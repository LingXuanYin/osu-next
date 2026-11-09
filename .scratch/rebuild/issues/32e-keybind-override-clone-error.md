# 32e：改键第二次写入抛 DataCloneError，覆盖没有落盘（追加票）

**Status:** done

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

## 验收与关票（2026-10-18，leader）

实现方交付：[`32e-evidence/stage1-report.md`](../lane-reports-2026-10-01/32e-evidence/stage1-report.md)（第一段）、[`stage2-report.md`](../lane-reports-2026-10-01/32e-evidence/stage2-report.md)（第二段）。档位 sonnet xhigh。逐次运行的日志与 JSON 在同一目录。

**结论：接受，关票**（`git log --grep '^32e'`）。D217 核销。

- **根因**：`KeybindsPanel.svelte` 三处状态是 `$state`，深代理。读代码的推断，实现方先用 `svelte/compiler` 编同形模块实跑证实。
  - 两份覆盖表：上一次写入的槽位数组以代理身份留在表里，`{ ...overrides, [key]: slots }` 把它原样带进下一次 `setSetting()`。
  - 冲突弹窗的 `newSlot`：「应用新绑定」把它原样塞进槽位数组。这条路径票面没点到，由实现方查出。
  - `bindPersistence()` 落盘时做结构化克隆，遇到代理就抛错。
- **修法**：三处改 `$state.raw`，它们只整体替换、从不原地修改。`setSetting()` 与 `store.ts` 没加兜底。
  - 另有源码形状守卫 `src/settings/keybindsPanelRawState.test.mts`：三处声明必须是 `$state.raw`，HEAD 上是红的。
- **验收 1，端到端** `tests/32e-keybind-override-persist.spec.ts`，三条：全局快捷键连改两个、游玩动作连改两个、冲突弹窗「应用新绑定」。
  - 每条同时断言三个信号：IndexedDB 里落了盘、刷新后界面还在、全程没有页面错误。
  - head：3 条全红，原文 `Failed to execute 'put' on 'IDBObjectStore': [object Array] could not be cloned.`。
  - fixed：3 条全绿。
  - 拔线（三处换回 `$state`）：3 条全红，原文同 head。
  - 只把冲突弹窗换回 `$state`、覆盖表保持 raw：第 3 条单独红，原文 `#<Object> could not be cloned`。三处改动各自必要。
- **验收 2，`setSetting` 调用点**：leader 逐个看过产品代码里的调用点。除本票这三处外，没有别的地方把 `$state` 对象写进设置。

  | 调用点 | 写入的值 | 是否代理 |
  | --- | --- | --- |
  | `KeybindsPanel.svelte:81,84`（写覆盖）、`:93,98`（清覆盖） | 覆盖表的浅拷贝 | 修后不是：表是 `$state.raw`，槽位数组由 `writeOverride` 新建 |
  | `SettingsScreen.svelte:50-114`，共 10 处 | 音量（number）、开关（boolean）、`hudVisibilityMode`（字符串） | 不是，原始值 |
  | `MainMenu.svelte:604` | `menuTips`（boolean） | 不是 |
  | `Gameplay.svelte:351` | `volumeMaster`（number） | 不是 |
  | `Gameplay.svelte:1295` | 测试钩子 `__owSetKeyBindingOverrides` 的入参 | 不是：值从 `page.evaluate` 结构化克隆进来，是普通对象 |
  | `src/screens/loader/PlayerLoader.svelte:186-187`（16b 在制） | 两个音量（number） | 不是 |

- **验收 3，回归**：都在 fixed 副本上跑，副本从 HEAD `1548cc7` 建出。
  - 9 个文件 124/124，0 flaky：`32b-settings-reach-game` 16、`43m-songselect-keyboard-traversal` 34、`gameplay-real-input` 8、`shell-toolbar-jukebox` 30、`43m-c-global-selection` 22、`24b-challenge-mods` 5、`24bc-muted-hitsound-orphan-up` 3、`24c-blocked-press-held-state` 2、`24e-slider-head-key-rule` 4。
  - grep `keybind` 还命中 `tests/helpers/hitch19cDrive.ts`，只在注释里，没跑。
- **验收 4**：`npm run check` 退出 0，3581 条单测。
- **leader 复核**：副本从 HEAD `<pruned>` 建出，fixed 只叠 `KeybindsPanel.svelte`。
  - fixed：32e 3/3、32b 16/16。
  - head：32e 3/3 红，原文与实现方一致。
  - 读数在 `32e-evidence/leader-recheck/`。
- **leader 补改**：`tests/gameplay-real-input.spec.ts:8-11` 的头注释还写着「`bindPersistence()` 全仓没有任何地方调用」，已过时：`src/main.ts:14` 从 2026-09-13 起就在挂载前接上了。改成指向 `main.ts` 与本票的 spec。
- **交给 43m-b**：`tests/43m-songselect-keyboard-traversal.spec.ts:800-802` 的 TR17 规避写着「每条用例只改一个键」，原因就是本缺陷，现在可以解开。43m-b 的 brief 第二段第 4 条已写明：解开后在 fixed 上要绿，在把这三处换回 `$state` 的副本上要红。
