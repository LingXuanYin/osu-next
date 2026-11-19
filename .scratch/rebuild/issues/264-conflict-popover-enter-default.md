# 264：改键冲突弹层的默认焦点与 Enter 行为照官方

**Status:** done

**类别**：bug（交互 parity） · **区域**：设置 / 改键冲突弹层
**来源**：253（c-settings3，2026-11-19）的已知偏差，见 `close-2026-11-14/c-settings3.md`。

## 现象

253 新做的 `src/settings/KeyBindingConflictPopover.svelte` 把初始焦点放在「保留原绑定」上，理由是防止键盘误触。官方在冲突弹层里按 Enter 默认应用新绑定（见 `KeyBindingConflictPopover.cs`）。

## leader 裁定（2026-11-19）

照官方。按所有者「尽可能对齐官方」，这一项不保留偏离。

## Agent Brief

**Category:** bug
**Summary:** 先核对官方 `KeyBindingConflictPopover.cs` 里默认动作和按键处理的 `file:line`，再照它改初始焦点、Enter 与 Esc 的行为，并写进报告。

先红：冲突弹层出现后按 Enter，结果与官方一致。
**Acceptance criteria:**
- [ ] 先红改前红、改后绿（远端 ×3）。
- [ ] 253、123、206 远端全绿；`npm run check` 退出 0。

## Comments

- 2026-11-19 leader 关票：并入集成分支 `084a2c03`。报告 close-2026-11-14/c-conflict.md；先红改前 9/12 红、改后 ×3 绿；回归 131 + 35 passed。Tab 到按钮后 Enter 按该按钮，官方没有这一状态，leader 认可保留。
