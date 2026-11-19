# c-cursorhit：274 游玩期间光标每帧 `elementFromPoint`

分支 `impl/c-cursorhit`，基于集成分支 `6f58cb63`，交付前并入集成分支 `28a9f253`（无冲突）。证据在同名子目录 `c-cursorhit/`。

## 核对

票面说法逐条对当前代码：

- `src/shell/cursorDisplay.ts` 的 `resolveHoveredProvider()` 在登记着提供者时每帧调 `host.elementFromPoint`（原 `:236-237`），属实。远端先红读数：静止指针 2 s 窗口里 117–121 次 / 117–121 帧，即每帧一次。
- 官方 `GlobalCursorDisplay.Update`（`osu.Game/Graphics/Cursor/GlobalCursorDisplay.cs:53-92`，`pinned-b11b274d`）每帧读 `inputManager.HoveredDrawables`，所以官方语义是「每帧看悬停」；浏览器里同一件事是同步布局读取。取舍：悬停**结果**每帧都给（`providing()` 照旧每帧读，回放开关、观看状态翻转立刻生效），悬停**检测**只在下面三类情况重做。没有改变任何可见行为。
- 顺带发现：Catch 的 `cursorProviderContains`（`Gameplay.svelte:2489-2493`）每帧 `getBoundingClientRect`，也是布局读取；`contains` 现在随命中检测一起缓存，这条读取一并只在重算时做。

## 改了什么

- `src/shell/cursorDisplay.ts`：`CursorDisplay` 缓存「指针下元素往上、登记过且悬停区含指针的提供者」链（`hoverChain`）。脏标记 `hoverDirty` 在这些情况置位：指针位置变了（`setPointer`，同位置的移动事件不算）、提供者登记 / 注销、`setShowCursor` 变化、宿主调 `invalidateHover()`。不脏的帧只对缓存链问 `providing()`。新增 `invalidateHover()`、`hasProviders()`、`isProviderNode()`。没有登记提供者时仍然恒不做命中检测（46b）。
- `src/shell/hoverWatch.ts`（新）：浏览器侧「布局变了」信号，由 `MenuCursor.svelte` 每帧 `tick()`、卸载时 `dispose()`：
  - 子树增删；属性变化（`class` / `hidden` / `inert` / `aria-hidden` / `data-*`）；`style` 变化只在 `pointer-events` / `visibility` / `display` / `position` / `z-index` 等命中相关声明变了、或目标本身是提供者（游玩舞台）时才算；
  - 在跑的有限时长过渡 / 动画（`document.getAnimations()`，只动位置、尺寸、可见性相关属性的）：每帧报，跑完那一帧再报一次，落在终态；
  - 窗口 resize、任何滚动；
  - 压噪声：`aria-value*`、SVG 内部图元与 `<svg>` 上 `class` / `style` 以外的属性不报；同一元素同一属性连着 3 帧都在变（血条 `data-health` 之类每帧刷新的 HUD 状态）先压下，停 2 帧后补报一次。
  - 探到的噪声源（游玩稳态 2 s）：HUD 血条 / 进度条每帧写 `style`、Argon 数字字形每帧换 `data-char` / `d`、`aria-valuenow`。不加这几条过滤时，稳态游玩 57 次 / 64 帧，几乎每帧都重算。
- 已知的缝（写在 `hoverWatch.ts` 头注释里）：对现成元素直接 `element.animate()`、既不动 DOM 也不触发过渡 / 动画事件的 Web Animations，开头没有信号，要到下一个信号（指针动一下、任何 DOM 变化）才看见。本仓这样用的地方（`GameplayMenu`、`Results` 的淡出）动的都是不透明度，不改命中目标，所以没有改写 `Element.prototype.animate`。

## 先红 → 改后

用例：

- `tests/274-cursor-hit-test-static-pointer.spec.ts` 两条：
  1. 游玩中指针停在舞台上，2 s 窗口里 `elementFromPoint` 次数 ≤ 20，舞台仍是提供者（菜单光标收起）；
  2. 指针不动，叠层 DOM 挂上 / 摘掉、叠层用 CSS 过渡滑出（3 s 线性，叠层右缘约 1.5 s 划过指针；要求菜单光标在过渡结束前就收起）、真实暂停菜单（Escape 后原地补一个鼠标移动事件，位置没变所以不触发重算），菜单光标照样切换。
- `src/shell/cursorDisplay.test.mts`：改了「叠层盖住」「46b」两条，新增 5 条（静止 100 帧只检测一次；移动一次重算一次、同点重复移动不重算；元素移入 / 移出静止指针（宿主通知）；登记 / 注销 / `providing` 翻转立即生效且不触发命中检测；`contains` 只在重算时问、内层不提供时让位给外层）。
- `src/shell/hoverWatch.test.mts`：`styleChangeAffectsHit` 4 条。

远端（RTX 4090 D，`<remote-runner>`，`--repeat-each=3`，`--trace off`）：

| 提交 | 内容 | 用例 1 静止窗口读数（calls / frames） | 用例 2 |
| --- | --- | --- | --- |
| `77419054`（改前，spec 初版） | 先红 | 121/121 ×3，红 | 红（暂停菜单一步 Escape 后菜单光标被键盘输入隐藏，是 spec 自己的问题，见下） |
| `0daca8c1`（改前，spec 修正） | 先红 | 117/117、120/120、120/120，红 ×3 | 绿 ×3（回归守卫，改前行为本来就对） |
| `870209c9`（改后） | 绿 | 8/121、9/120、8/116，绿 ×3 | 绿 ×3 |

证据：`c-cursorhit/c-cursorhit-red-1.txt`、`c-cursorhit-red-2.txt`、`c-cursorhit-green-1.txt`。

用例 2 能抓到「没接信号」：本机把 `MenuCursor.svelte` 里的 `hoverWatch.tick()` 注释掉（动画 / 过渡途中的信号），用例 2 在过渡中途一步红，菜单光标 4055 ms 才收起（要求 < 2900 ms，等 `transitionend` 的结果）；还原后绿。

spec 的一处修正：暂停菜单一步，按 Escape 是键盘输入，游玩屏幕里「最近一次输入不是鼠标」时菜单光标隐藏（`Player.HideMenuCursorOnNonMouseInput`，`cursorDisplay.ts:67`），所以首版在改前改后都红、与本票无关。改成 Escape 后在原地补一个鼠标移动事件（位置没变）。

本机：`node tools/local/e2e.mjs c-cursorhit 42760 --gpu --trace off tests/274-cursor-hit-test-static-pointer.spec.ts` 2 passed，静止窗口 calls 7–8 / frames 64–65（本机帧率低，64 帧约 2 s）。

## 之后追加的一处改动（`991ef6c6`）

首轮远端受影响面回归（见下）里选歌页的 3 条用例红了，隔离重跑都绿（见「远端回归」），归为负载抖动；但那一轮暴露了一个设计上的浪费：`hoverWatch` 的 `MutationObserver`（`attributeOldValue` + `subtree`）在选歌页这类**没有登记任何提供者**的屏幕上也一直开着，浏览器要为每一次属性变化（选歌页滚动时一帧上千条）攒记录，而那些屏幕命中检测恒不做。
改成：`CursorDisplay.onProvidersPresence` 在提供者数 0 ↔ 非 0 切换时通知，`hoverWatch` 只在有提供者时挂观察者与事件监听（游玩、恢复门），没有时摘掉。单测加 1 条；此后的远端读数（`green-2`、`core-2`）都是这一版。

## 回归

`npm run check` 退出 0（末次并入集成分支 `1ec163b0` 之后重跑，9938 条单测全过），末尾 20 行在 `c-cursorhit/check-tail.txt`。

本机：`node tools/local/e2e.mjs c-cursorhit 42760 --gpu --trace off tests/274-cursor-hit-test-static-pointer.spec.ts`，`991ef6c6` 上 2 passed（静止窗口 calls 8 / frames 65）。

远端受影响面：`git grep -l -i cursor tests/` 的 49 条 + 146、257、272、274，共 50 个文件（`list-affected`）。

## impeccable

改过的 `.svelte` 只有 `src/shell/MenuCursor.svelte`（多了 import、`startHoverWatch`、`tick()`、`dispose()`，没有标记与样式改动）：`impeccable detect --json` 输出 `[]`（`c-cursorhit/impeccable-MenuCursor.json`）。用户看得见的行为没有改动，没做截图三轮。

## 远端回归

1. 受影响面 50 个文件，`870209c9`（hoverWatch 首版，观察者常开）：5 块，464 passed、3 failed、8 skipped（块 4 里 3 条红，其余块全绿）。`c-cursorhit-affected-1.txt`、`c-cursorhit-affected-1-chunk4-fails.txt`。
   - 3 条红：`43j-songselect-mods-panel:1364`（选歌页 `globalSettled` 等 15 s 超时）、`44b-ui-sounds-songselect:830`、`44d-ui-sounds-play:636`（悬停音样本数 0）。块 4 在同一个浏览器里连跑 217 条、耗时 38.5 min、远端槽位同时被别的段占满，三条都是依赖悬停 / 时序的用例。
   - 隔离对照（`--repeat-each=3`，同一远端、负载低）：改后 `870209c9` 9/9 绿（`c-cursorhit-flaky-mine.txt`），改前基线 `6f58cb63` 9/9 绿（`c-cursorhit-flaky-base.txt`）。两个版本隔离都绿，所以这 3 条没有归到本票；但「块 4 整块在基线上是否也红」没有跑（要 40 分钟的槽位），这一点没有直接证明。
2. `991ef6c6`（按提供者在场挂 / 摘观察者）：
   - `274` spec ×3：6 passed，静止窗口 calls 9/121、8/121、8/121（`c-cursorhit-green-2.txt`、`c-cursorhit-green-2-detail.txt`）；
   - 核心面：`17c`、`17e`、`128`、`146`、`237`、`238`、`257`、`272`、`48r`，加上面 3 条红过的用例，共 12 项，44 passed、1 skipped、0 failed（`c-cursorhit-core-2.txt`）。

读数对照：静止窗口 2 s 内 `elementFromPoint` 次数，改前 117–121 次（每帧），改后 8–9 次（HUD 数字 / 血条状态的子树与属性变化带来的零星重算）。本机与远端两边的静止窗口 calls 量级一致（本机 7–8，帧率低、frames 64–65）。

## 范围外发现

- Catch 的 `cursorProviderContains`（`src/screens/Gameplay.svelte:2489-2493`）每帧取 `getBoundingClientRect`，本票已随命中缓存一并只在重算时做；但舞台矩形读取在别处（`Gameplay.svelte` 帧循环）是否还有同类每帧布局读取，没有逐处查。
- Web Animations 的缝（对现成元素直接 `element.animate()`、不动 DOM，开头没有信号），见上文；当前代码里没有会动命中区域的用法，若以后有，需要在 `hoverWatch.ts` 补信号（或在那处调 `cursorDisplay.invalidateHover()`）。
