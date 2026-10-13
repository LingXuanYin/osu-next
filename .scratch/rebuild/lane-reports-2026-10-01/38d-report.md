# 38d 关票报告（2026-10-13）：Windows 上右键关浮层后原生菜单照样弹

> 票面：[`issues/38d-toolbar-rightclick-windows.md`](../issues/38d-toolbar-rightclick-windows.md)（DEBTS **D89**）。
> 实现：haiku 子 agent（09:36–11:00）。审查、验收、报告：leader。证据在 [`38d-evidence/`](38d-evidence/)。

## 改了什么

- `src/shell/Toolbar.svelte`（+48/−6）
  - 组件作用域普通变量 `contextMenuOwed`（刻意不用 `$state`：它不驱动渲染）。
  - 在既有的 `onMount` 里注册两个**窗口级捕获**监听器：`handleOwedContextMenu`（标记在则 `preventDefault()` 并清掉）、`clearOwedContextMenuOnPointerDown`（无条件清掉）；两者与既有的 unsubscribe 一起在 `onMount` 的清理函数里摘掉，没有新增定时器。
  - `handlePointerUp` 的关闭判定位置与条件一字未动，只在既有的 `if` 里加 `if (e.button === 2) contextMenuOwed = true`，且**在 `closeJukebox()` 之前**（后者会在下一个微任务里拆掉浮层的 effect，而吞菜单的监听器必须活过那一刻）。中键不置标记。
  - 重写 `:229-234` 那段「接受瑕疵」的注释：说明已修、怎么修、为什么两头都保住了，指向本票与 D89。
- `tests/05b-main-menu-overlay-gating.spec.ts`（+118/−11）
  - `:589` 转绿（用例体不用改，它本来断言的就是该有的行为）。
  - `:714`→`:715`：`:756-758` 的期望 `false` → `true`，注释写「原值 → 新值 + 理由」；上一行 `not.toBeVisible()` 的职责（防有人把关闭判定挪回 `contextmenu`）原样保留。用例体块注释里那句陈述旧期望的尾句也一并订正。
  - 新增两条：右键关掉浮层后**下一次**手势的右键不被吞；中键关掉浮层后紧接着的右键不被吞。

## 验证

| 检查 | 结果 | 直接 / 间接 |
| --- | --- | --- |
| 整份 spec，之前（未改的树 `<pruned>`） | **1 failed, 30 passed**（`:589` 红在 `:619`，`Expected: true, Received: false`） | 直接 |
| 整份 spec，之后 | **33 passed** | 直接 |
| 拔线 M1（删掉置标记那行） | **2 failed, 31 passed**，正是 `:589` 与改过的 `:715` | 直接 |
| 拔线 M2（只删「下一次 `pointerdown` 清标记」的注册） | **1 failed, 32 passed**，正是新增的「下一次右键不被吞」那条 | 直接 |
| 拔线 M3（实现方自己加的：置标记条件 `=== 2` → `!== 0`，让中键也置） | **1 failed, 32 passed**，正是中键那条 | 直接 |
| leader 抽跑：两条翻转用例各 ×10 | 20/20 绿（[`leader-spot-flipped-x10.txt`](38d-evidence/leader-spot-flipped-x10.txt)） | 直接 |
| leader 抽跑：两条新增用例各 ×5 | 10/10 绿（[`leader-spot-new-x5.txt`](38d-evidence/leader-spot-new-x5.txt)） | 直接 |
| leader 补跑：实现方没跑的其余 8 份 `05b-*.spec.ts` | 33/33 绿（[`leader-reg-remaining-05b.txt`](38d-evidence/leader-reg-remaining-05b.txt)） | 直接 |
| 实现方跑的回归：`05b-main-menu-routing` + `shell-toolbar-jukebox` | 37/37 绿（[`regression.txt`](38d-evidence/regression.txt)） | 直接 |
| `npm run check`（leader 在最终字节上重跑） | exit 0，单测 2113/2113 | 直接 |

## 一处偏离工单，leader 事后认可

工单要求的中键用例只有「中键关闭 → 紧接着真实右键不被吞」。**这条断言单独存在时没有判别力**：下一个手势自己的 `pointerdown` 会清标记，所以置错标记也看不出来。实现方先用 M3 实测到了这一点（`33 passed`，即变异不为红），于是补了一条**没有 `pointerdown` 的裸 `contextmenu`**（键盘菜单键 / Shift+F10 的形状）来直接读标记，M3 才转为红。工单原文只写「右键手势」，这条是我事后认可的偏离，理由：不补它，那条用例等于没测。

## 残留（写进票面，不另开票）

1. **键盘唤起菜单的窄窗口**：标记只被「下一次 `contextmenu`」或「下一次 `pointerdown`」清掉（票面禁止定时器）。所以一个**完全不带指针事件**的 `contextmenu`（键盘菜单键、Shift+F10、程序化 `dispatchEvent`）若紧跟一次真实的右键关浮层之后到达，会被吞掉一次。这是行为改变，但窗口很窄，且本机（Windows）的真实右键手势总会自己消费掉标记，够不到它。两条新增用例里那条裸 `contextmenu` 正好覆盖这个形状的判别力。
2. **组件销毁时摘监听器只有读代码的证据**，没有测试：`onMount` 里注册与摘除的捕获标志一致，但仓库里没有卸载 `Toolbar` 的用例，所以这条路径运行期没走到。
3. Linux/macOS 顺序只能靠合成事件覆盖（`Toolbar.svelte` 只能跑出 Windows 顺序），票面已接受。
4. 标记「先置、再 `closeJukebox()`」这个顺序没有用例钉住（两个操作同步写在同一个事件处理器里，换序结果相同）。
