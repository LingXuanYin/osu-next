# c-conflict：264 改键冲突弹层的默认焦点与 Enter 行为照官方

分支 `impl/c-conflict`（基于集成分支 <pruned>）。

## 核对（官方 `pinned-b11b274d` / osu-framework `pinned-framework-2026.629.0`）

- `osu.Game/Overlays/Settings/Sections/Input/KeyBindingConflictPopover.cs:156-165`：`OnPressed`，`e.Action == GlobalAction.Select && !e.Repeat` ⇒ `applyNew()`，返回 true。
- `GlobalActionContainer.cs:92-94`：`Select` 绑 Space、Enter、KeypadEnter。
- 初始焦点：`Popover.cs`（framework）`RequestsFocus` / `AcceptsFocus` = 可见即真，弹层自己持焦点；`HoverableRoundedButton` 不持键盘焦点。所以官方里「焦点落在哪颗按钮上」这个状态不存在，Enter 永远是应用新绑定。
- Esc：`Popover.OnKeyDown`（Key.Escape ⇒ `HidePopover()`）与 `OsuPopover.cs:73-88` 的 `GlobalAction.Back`；收起 = `BindingConflictResolved` = 保留原绑定（`:128-135` 的 PopOut）。
- 与票面说法一致，无不符。

## 改动

- `src/settings/KeyBindingConflictPopover.svelte`：弹出时焦点落在弹层根（`tabindex=-1`，原来是「保留原绑定」按钮）；焦点在弹层根上时 Enter / 小键盘 Enter / Space ⇒ `onApply()`，`e.repeat` 的忽略；Esc 保持 `onKeep()`；Shift+Tab 从弹层根出发也回到最后一颗按钮（原先只处理从第一颗出发）；头注的「已知偏离」改成新规则。
- `src/settings/KeybindsPanel.svelte`：焦点管理注释跟着改。
- 偏离官方的一处（网页里才有的状态）：用户 Tab 把焦点移到某颗按钮之后，Enter / Space 走浏览器原生按钮激活（按的是哪颗就是哪颗），不强制应用新绑定。官方没有这个状态，不算偏离官方行为；强行改成「按钮上也应用新绑定」会让键盘用户 Tab 到「保留原绑定」再按 Enter 得到相反结果（WCAG 3.2.2 一类的意外）。需要改成强制的话是一行。
- 视觉：无改动（弹层根 `:focus-visible` 本来 `outline: none`；唯一的可见差别是进场后「保留原绑定」不再带焦点环）。没有走截图三轮，理由写在这里。

## 测试

- `tests/253-settings-recheck.spec.ts`（E-N3 组新增 4 条）：弹出后直接 Enter 应用且初始焦点在弹层；小键盘 Enter / Space 应用；重复键不应用 + Esc 保留且不关子面板。
- `tests/46a-a11y.spec.ts`：改键冲突对话框用例的初始焦点断言改为弹层本身，Tab 序列补一步。

先红 / 改后 / 回归读数见下方「证据」。

## 证据（子目录 `c-conflict/`）

- 先红（远端，提交 d68bb47c，仅测试，`--repeat-each=3`）：12 条里 9 红 3 绿。红的是 Enter / 小键盘 Enter / Space 三条（`toBeFocused` 与键位断言）；绿的 3 条是「重复键不应用 + Esc 保留」，改前改后都绿，作回归护栏。`remote-red.txt`、`remote-red-chunk.txt`。
- 改后（远端，提交 f22911ee，×3）：12/12 绿。`remote-green.txt`。
- 回归（远端，f22911ee）：253 全文件、123、206、46a、32c、32e、32f、33c、44e、50d，131 passed。`remote-reg.txt`。
- impeccable detect：两个 `.svelte` 零发现，`impeccable-264.json`。
- check：退出 0，末 20 行在 `check-tail.txt`。
- 本机没跑 e2e（浏览器锁排队长，远端结果作验收依据）。
