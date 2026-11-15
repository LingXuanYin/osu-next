# 收尾批次段 c-shell 报告

分支 `impl/c-shell`（基于集成分支 `rebuild/lanes-2026-10-01` tip `882b37bb`，交付时 tip 未动，无需合并）。证据在 `c-shell/68-evidence/`。

## 68：工具栏右键关点唱机浮层后，「欠一次 contextmenu」标记在 Linux 顺序下悬置

**处置：做了。**

### 核对

对着当前代码与官方源码核了票面与 brief 的说法，成立：

- `src/shell/Toolbar.svelte`：`contextMenuOwed`（组件作用域）；`onMount` 里 `handleOwedContextMenu`（窗口捕获，有标记就 `preventDefault` 并清）与 `clearOwedContextMenuOnPointerDown`（窗口捕获，无条件清）；浮层 effect 里 `handlePointerUp` 在 `button !== 0 && downOutside && upOutside` 时关浮层，`button === 2` 一律置标记；`handleContextMenuCapture` 只吞浮层外的 contextmenu。
- Linux 顺序 `pointerdown → contextmenu → pointerup`：contextmenu 到来时浮层还开着，被 `handleContextMenuCapture` 吞掉；抬起时仍置标记，没有配对的 contextmenu 消费它，悬到下一次 pointerdown；其间无 pointerdown 的 contextmenu（键盘菜单键、Shift+F10）被 `handleOwedContextMenu` 吞掉。
- 官方：framework `ContextMenuContainer.cs:68-91` 右键在 `OnMouseDown` 开菜单，没有「松开再吞一次」的逻辑，标记是本仓为浏览器原生菜单加的补偿；`OsuFocusedOverlayContainer.cs:76-91` 按下抬起都在外才 Hide。关浮层判定不动。
- 47p 的参照：`src/screens/songSelectScrollInput.ts:240-274` 的 `swallowedInGesture`。

### 做法

只改 `Toolbar.svelte` 浮层 effect 内三处，加 `swallowedInGesture`：

1. `handlePointerDown` 里清零；
2. `handleContextMenuCapture` 吞浮层外的 contextmenu 时置位；
3. `handlePointerUp` 里 `button === 2 && !swallowedInGesture` 才置 `contextMenuOwed`。

Windows 顺序（抬起时还没来过 contextmenu）照旧欠一次；中键不欠、下一次 pointerdown 无条件清、浮层内的 contextmenu 不吞、关浮层判定都没动。通知托盘、选歌页绝对滚动没改，也没抽共用实现。同步更新了 `Toolbar.svelte` 两处与 `05b` 一处过时注释（原写「Linux 顺序下标记悬着靠 pointerdown 兜底」）。

### 先红 → 改后

提交：`<pruned>`（只改测试，先红）→ `be6b3b14`（产品修改）。

| 用例（`tests/05b-main-menu-overlay-gating.spec.ts`） | 改前（<pruned>，远端 Linux） | 改后（be6b3b14） |
| --- | --- | --- |
| 新增 `68：浮层外的右键按 Linux 顺序（down→contextmenu→up）关掉浮层之后——随后一次没有 pointerdown 的 contextmenu…`：每个事件各占一次 `page.evaluate`，断言浮层已关、手势内那次 contextmenu 被吞、随后裸 contextmenu `defaultPrevented === false` | 红，`Expected: false / Received: true`（标记悬着），其余 34 条绿 | 绿 |
| 既有 Windows 顺序用例（down(外)→up(外)→contextmenu(外)）末尾补一步：再来一次裸 contextmenu，断言 `false`（恰好吞一次） | 绿 | 绿 |

### 验收读数

- **远端 Linux，整份 05b**：改前 <pruned> → 34 passed、1 failed（只有新用例）；改后 be6b3b14 → **35 passed**（真实右键走 Linux 顺序）。日志 `68-evidence/remote-red-d1f5f9c8-05b.txt`、`remote-green-8e828f89-05b.txt`。
- **本机 `--gpu`，整份 05b**（`node tools/local/e2e.mjs c-shell 42861 --gpu tests/05b-main-menu-overlay-gating.spec.ts`，D3D11 硬件）：
  - 第一次：34 passed、1 failed，红的是 `E3(b)`（`:569`），不是本票用例，也不是本票改动造成的，见下「范围外发现」；
  - E3(b) 单条本机 ×3：3 passed；远端在 base `882b37bb` 上 E3(b) ×6：6 passed；
  - 同一构建（`be6b3b14`）上本机整份重跑：**35 passed（4.6m）**，`68-evidence/local-gpu-rerun-8e828f89-05b.txt`。
- **impeccable detect --json src/shell/Toolbar.svelte**：`[]`（零发现）。改动是事件监听逻辑与注释，没有版式、样式、文案变化，不走截图三轮。
- **`npm run check`**：退出 0，单测 9317 / 9317（末 20 行见 `68-evidence/check-tail20.txt`）。

### 受影响的 spec 面

改动只在 `Toolbar.svelte` 浮层 effect 里的 contextmenu 判据。仓里用右键、中键、contextmenu 与点唱机浮层打开状态同时相关的，只有 `tests/05b-main-menu-overlay-gating.spec.ts`（`git grep` 过 `shell-toolbar-jukebox` / `38g` / `38c` / `44e` / `43s` / `38f`，没有 `button: 'right'`、`'middle'` 或 `contextmenu`）。其余用到点唱机的 spec 只走左键与键盘，不经过本次改动的分支。

## 范围外发现

1. **`tests/05b-main-menu-overlay-gating.spec.ts:573-577`（E3(b)）：49x 之后遗留的计时相关偶发红。** 用例用 `gotoSongSelect` + 工具栏首页回主菜单，再 `menu-logo.click()` 想「展开」。49x 之后从选歌页回来的主菜单直接是 TopLevel（官方 `MainMenu.LogoArriving(resuming)`，`MainMenu.cs:289-291`），TopLevel 上点 logo 是「开始游玩」（`src/screens/menu/MainMenu.svelte:202-211`，官方 `ButtonSystem.cs:390-404`），会把页面带到选歌页。本机整份跑时红过一次，error-context 里页面停在选歌页，`getByTestId('main-menu')` 找不到；远端 base ×6、本机 ×3 都绿，取决于点击时落在交接前还是后。同文件的 O2 / E3(a) 等已被 49x 改成 `gotoMainMenuInitial`，只有这条漏了。建议修法：`:573-575` 换成 `await gotoMainMenuInitial(page)`，后面 `menu-logo.click()` 再展开到 topLevel。不在 68 范围内，没改。

## 交付前同步

集成分支在我做完之后前进到 `3fc89b98`（并入 71：回放设置面板组底色，改 `design/_tokens.css`、`src/app.css`、`WatchControls.svelte`、`LoaderSettingsGroup.svelte`、`16e` spec，与 `Toolbar.svelte`、05b spec 无重叠）。已并进 `impl/c-shell`（合并提交 `6e8728f3`），合并后：

- `npm run check` 退出 0，9317 / 9317（`68-evidence/check-tail20.txt` 已换成合并后的末 20 行）。
- 远端 Linux 整份 05b 在合并提交上 **35 passed**（`68-evidence/remote-final-908b15e2-05b.txt`）。
- 本机 `--gpu` 整份 05b：合并前（构建 `be6b3b14`）已 35 passed（4.6m）；合并后那次重跑前面排着 6 个会话，没有等，合并带进来的改动不碰工具栏与点唱机，本机读数以合并前那次为准。

## 附带：05b E3(b) 改走 gotoMainMenuInitial（leader 指令，不开票）

范围外发现里的 E3(b)（`tests/05b-main-menu-overlay-gating.spec.ts:569`）是 49x 并入后漏改的用例，按 leader 指令算进本段修掉，只动这一条用例。

- **原因**：49x 之后从选歌页点工具栏首页回来的主菜单直接是 TopLevel（官方 `MainMenu.cs:289-291`），再点 logo 是「开始游玩」（`ButtonSystem.cs:390-404`）、会进选歌页；点击落在交接前后时偶发红。
- **改法**：开头 `gotoSongSelect` + 点首页 + 等主菜单，换成 `gotoMainMenuInitial(page)`（冷启动到 Initial），后面的点 logo 展开、点唱机、Esc 断言原样不动，同文件其余用例就是这种写法。提交 `<pruned>`。
- **远端 Linux**（`bash <remote-runner-dir>/<remote-runner> <pruned> …`）：
  - 整份 05b：**35 passed**（标签 `c-shell-e3b-1`，`68-evidence/remote-e3b-fix-9087c92c-05b-full.txt`）；
  - E3(b) 单条 `--repeat-each=6`：**6 passed**（标签 `c-shell-e3b-2`，`68-evidence/remote-e3b-fix-9087c92c-e3b-x6.txt`）。
  - 参数只作用于所在的块，整份与 ×6 不能放同一块，所以分两次投、标签是 `-1` 与 `-2`。
- 本机不再跑（leader 指令）；`tsc -p tsconfig.tests.json` 通过。
- 改前读数：本机整份里红过一次（页面停在选歌页）；远端 base ×6、本机 ×3 都绿，是计时相关的偶发红，没有稳定的先红，这一条不是行为改动，只是让起点与 49x 的语义一致。
