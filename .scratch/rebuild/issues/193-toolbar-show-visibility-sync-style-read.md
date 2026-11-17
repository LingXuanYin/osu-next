# 193：工具栏出现时先写可继承的 visibility、紧接着同步读样式，付掉整树重算

**Status:** done

**类别**：bug（性能） · **区域**：工具栏 / overlayMotion
**来源**：183（c-tests3，2026-11-18）定位 169:94 偶发时的发现，见 `close-2026-11-14/c-tests3.md`。

## 现象

`tests/169-toolbar-always-mounted.spec.ts:94`（D 冷，出现窗口内强制样式重算 < 8 ms）本机 ×10 红 3 次（33.5 / 8.7 / 18.3 ms），通过时 2–5 ms。机制（读代码与调用栈，未经产品改动验证）：`src/shell/Toolbar.svelte:134-137` 先写 `visibility`（可继承，整棵子树要重算），紧接着 `src/shell/overlayMotion.ts:87` `animateProp` 同步 `getComputedStyle` 读取，当场付掉这次重算，再叠上同一次 flush 里主菜单阶段切换留下的脏样式；读数随 CPU 与脏样式量浮动。

## Agent Brief

**Category:** bug
**Summary:** 让工具栏出现的起轨不在写入可继承属性后同步读样式：`animateProp` 起步改为不读 computed style（起点取已知模型值），或把 `visibility` 写入与起轨拆到读取段之后（170 / 182 的读写顺序）。收起态语义（169：不可见、不可聚焦、不吃指针、对辅助技术隐藏）不变。
**Acceptance criteria:**
- [ ] 先红：169:94 本机 `--repeat-each=10` 改前有红；改后本机与远端各 ×20 全绿，阈值 8 ms 不放宽。
- [ ] 169、170、182、131 远端全绿；工具栏出现截图三轮、impeccable；`npm run check` 退出 0。

## Comments

- 2026-11-18 leader 关票：并入集成分支 `24a4fe06`。c-layout 做完，并入 24a4fe06。animateProp 起点不再同步读计算样式（优先内联值，在跑轨道用 trackValueAt 模型）；169 基线 9/40 红 → 8 ms 阈值全绿；截图三轮。首次显示合成器起步晚约 3 帧 → 199。
