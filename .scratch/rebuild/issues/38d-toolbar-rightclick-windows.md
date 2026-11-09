# 38d：Windows 上右键点外面关掉点唱机浮层后，浏览器原生右键菜单照样弹出来（追加票）

**Status:** done

**阻塞**：无。只碰 `src/shell/Toolbar.svelte` 与 `tests/05b-main-menu-overlay-gating.spec.ts`。
**状态**：✅ 2026-10-13 关票（[关票报告](../lane-reports-2026-10-01/38d-report.md)）。
**性质**：产品缺陷（Windows 专属）。本机门禁里确定性红。
**起因**：DEBTS **D89**（2026-10-12 02c 实现方在本机发现）。

## 现象与机制（02c 实现方的证据，leader 已读过日志）

- `tests/05b-main-menu-overlay-gating.spec.ts:589`「修复轮 8 item 4(a)」在本机**确定性红**：HEAD 3/3 红，02c 改完后的树 5/5 红，和负载无关。它用 Playwright 真实右键点浮层外的 logo，断言浮层关闭**且**原生右键菜单被吞（`contextmenu` 的 `defaultPrevented === true`）。
- Windows 上 Chromium 的真实事件顺序（`.tmp/02c-logs/diag-ctxmenu.txt`）：
  `pointerdown`（55.4 ms，浮层在）→ `mousedown` → `pointerup`（56.0 ms，**浮层已移出 DOM**）→ `mouseup` → `auxclick` → `contextmenu`（56.5 ms，`defaultPrevented=false`）。
  `contextmenu` 排在 `pointerup` 之后。
- `src/shell/Toolbar.svelte`：
  - 关闭判定在 `handlePointerUp`（`:206-240`，判定在 `:235-239`）：非左键、按下与抬起都在外面时 `closeJukebox()`。
  - 吞菜单的 `handleContextMenuCapture`（`:242-246`）挂在浮层打开时才存在的 effect 里（`:271-282`）。
  - 所以在 Windows 顺序下，`pointerup` 先关浮层并拆掉监听，随后的 `contextmenu` 没人拦。
- 这件事**有记录、是被接受过的**：`Toolbar.svelte:229-234` 的注释写明「若某个平台把 `contextmenu` 排在 `pointerup` 之后（官方 Windows 语义大致如此）……原生右键菜单可能来不及被吞掉，但这只是次要的观感瑕疵……核实第 7 轮裁定选后者」。同一文件的合成顺序用例 `:714` 还把这个瑕疵**断言成了现状**（`:756-758`：`ctxMenuPrevented` 期望 `false`）。
- 两条用例互相矛盾：Linux 上 `:589` 的真实顺序是 down → contextmenu → up，两条都绿；Windows 上 `:589` 必红。整套用例是在 Linux 上写的。

## 为什么现在推翻第 7 轮的裁定

当时的取舍是「关闭判定只看真实的按下 / 抬起位置」与「吞掉原生菜单」二选一：把关闭判定挪进 `contextmenu`，会在 Linux 顺序下误关「外按、内抬」（`:668` 那条用例守着它）。

这两件事其实不冲突：

- 关闭判定原样留在 `pointerdown` / `pointerup`，一点不动；
- 另外加一个**一次性**抑制：`pointerup` 里因为**右键**（`button === 2`）关掉浮层时，记下「这次手势欠一个 `contextmenu` 要吞」。这个抑制不能挂在浮层的 effect 里（浮层一关，effect 就拆了），要在 effect 之外单独注册。下一个 `contextmenu` 到来时 `preventDefault()` 并清掉标记；下一次 `pointerdown` 也清掉，保证它不会漏到下一个手势。

两头都保住了。玩家体验上，官方 osu! 是桌面程序，右键点浮层外只会关掉浮层，不会再弹出任何系统菜单，所以吞掉更接近官方。而 osu! 玩家大多在 Windows 上。

## 要建什么

1. 按上面的设计改 `Toolbar.svelte`。改写 `:229-234` 那段注释：说明瑕疵已经修掉、怎么修的、为什么不影响关闭判定，指向本票。
2. 只在**右键**关闭时欠一个 `contextmenu`：中键没有 `contextmenu`，不能留标记；左键走的是 `click` 路径，不涉及。
3. 不许用定时器兜底清标记，清除时机只认「吞掉一次」和「下一次 `pointerdown`」。如果确实需要别的清除点（比如 `pointercancel`），写明理由。
4. 用例：
   - `:589`（真实右键）在本机必须变绿。
   - `:714`（合成 Windows 顺序、外按外抬）：`:756-758` 的断言从 `false` 改成 `true`。它前面那条「`contextmenu` 之前浮层就应已关闭」保留不动，它真正的职责（防止有人把关闭判定挪回 `contextmenu`）不受影响。改断言要在注释里写「原值 → 新值 + 理由」，指向本票。
   - `:668`（Linux 顺序、外按内抬，不该关）、`:762`（Windows 顺序、外按内抬，不该关，浮层内的原生菜单不被吞）都必须保持绿。
   - 新增：右键关掉浮层之后，**下一次**右键（新手势、浮层已关）的 `contextmenu` 不被吞（`defaultPrevented === false`）。证明标记不会漏到下一个手势。
   - 新增：中键关闭后，紧接着的一次右键手势不被误吞。
5. 本机只能产生 Windows 顺序，Linux 顺序只能靠合成事件覆盖（`:668`、`:714`、`:762` 这三条就是合成的）。不要为了「两种顺序都真跑」去找 Linux 环境。

## 验收

- 拔线（在 `tools/local/mut-copy.mjs` 建的副本里改）：去掉一次性抑制 → `:589` 与改过的 `:714` 必须红；把清除点从「下一次 `pointerdown`」删掉 → 新增的「下一次右键不被吞」那条必须红。
- `tests/05b-main-menu-overlay-gating.spec.ts` 整份在本机全绿（02c 之后它只剩 `:589` 这一条红）。
- 回归：`tests/shell-toolbar-jukebox.spec.ts`、`tests/05b-*.spec.ts`。`npm run check` 退出 0。

## 关票（2026-10-13，leader）

验收逐条满足，数字与证据见 [`38d-report.md`](../lane-reports-2026-10-01/38d-report.md)：整份 spec 30 过 1 红 → 33 过；M1 精确红 `:589` 与 `:715`，M2 精确红「下一次右键不被吞」；`05b-*` 全部 10 份与 `shell-toolbar-jukebox` 全绿；`npm run check` 0。

- **偏离（leader 认可）**：中键那条用例单靠「紧接着真实右键不被吞」测不出中键有没有置错标记（下一个手势的 `pointerdown` 会先清掉它，实现方用变异 M3 实测到 33 过）。实现方补了一次不带 `pointerdown` 的裸 `contextmenu` 来直接读标记，M3 随之转红。
- **残留（不另开票）**：不带任何指针事件的 `contextmenu`（键盘菜单键、Shift+F10）若紧跟一次真实右键关浮层到达，会被吞一次；本票禁止定时器，这是代价，窗口很窄。组件销毁时摘监听器只有读代码的证据。
