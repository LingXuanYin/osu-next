第二段完成。

## 方法与偏离（先说这个）

`impeccable detect --cdp` 在本机二进制（skill 4.6.0 / engine 0.1.15）里**不存在**：`--cdp` 与 `9333` 都被当成文件路径，每次都是 `exit 1` + `Warning: cannot access 9333`。第一次跑（22:50Z，`run1.log`，原始输出留在 `.tmp/46-b/detect-cdp-failed/`）就是这个结果，虽然每一屏都成功导航、截图也全部落盘。

所以按 brief 的退路走：`live-server --background --port=42254` 起服务 → 每屏 `page.addScriptTag({url:'/detect.js'})` 注入（只注入浏览器页面，**没有** `live-inject`，项目入口文件没动）→ 调同一引擎的 `window.impeccableDetectAsync()`（含像素对比度，不画覆盖层）。这样拿到的结构与 `detect --json` 相同，只是发现结果按元素分组，我在汇总时按元素展开计数。

- 浏览器：headless + `--gpu`（D3D11），`--remote-debugging-port=9333` 只绑 127.0.0.1（`netstat` 实测 `TCP 127.0.0.1:9333 … LISTENING`），`/json/version → 200`。
- 构建：`.tmp/46-b-dist`（第一次从 `.tmp/46-base/copy` 构建；第二次 `--no-build` 复用）。
- 副本只读：没有改动。

## 每屏每视口的命中数（共 73 条）

| 屏 | 1280×720 | 1920×1080 |
| --- | --- | --- |
| menu-initial | 2 | 2 |
| menu-expanded | 3 | 3 |
| songselect | 11 | 6 |
| settings | 10 | 6 |
| songselect-mods | 10 | 4 |
| loader-osu | 3 | 3 |
| gameplay-osu | 0 | 0 |
| pause-osu | 1 | 1 |
| results-osu | 3 | 3 |
| gameplay-taiko | 0 | 0 |
| pause-taiko | 1 | 1 |

规则分布：`ai-color-palette` 24、`dark-glow` 14、`undersized-ui-text` 14、`low-contrast` 13、`overused-font` 8。

两个视口差在 `songselect` / `settings` / `songselect-mods`：10–11 条里有一半是 1280 下才越线的字号/对比度（`--ss-u` 缩放，见下）；标志性元素（logo、播放按钮、暂停红字）两档一致。

## 逐条核实（按元素去重后）

真阳性：

- **`dark-glow`：`.menu-logo` 的紫色零偏移外发光**（`src/screens/menu/MenuLogo.svelte:176-179`，颜色来自 `--accent-h` 默认 268）。这条是**我们自己的**外发光，注释自己写明了：官方没有对应 box-shadow，最近的是贴图自带阴影（官方 `osu.Game/Screens/Menu/OsuLogo.cs:39-42`，`:191`/`:200` 是 `ff66ab→cc5289` 的竖向渐变）。我方色值 268° 紫是原创取色（SPEC §0 要求不复制官方蓝系），所以这不算照搬；但规则描述恰好针对「零偏移彩光」，这是真的。同一发光在 `Toolbar.svelte:519`（点唱机按钮，`--beat-pulse` 驱动，`#9a5ae2`）也命中一次。
- **`ai-color-palette`：`MainMenuButton` 播放按钮的竖向紫渐变**（`src/screens/menu/MainMenuButton.svelte:96`）。官方 `osu.Game/Screens/Menu/MainMenuButton.cs:104-126` 只有 `EdgeEffectType.Shadow`（黑色，opacity 0.2，Radius 8）+ 白 hover 层，没有渐变；`MainMenuButton.cs:173` 的底色是 `accentColour`。算真阳性（值照着我们的强调色，不照官方）。
- **`ai-color-palette`：选歌页展开集合的整块横向染色**（`src/screens/SongSelect.svelte:4914-4916`，`--accent` 25% → transparent）。官方 `PanelBeatmapSet` 没有这种整块强调色叠底。真阳性。
- **`low-contrast`：暂停菜单「退出」3.8:1**（`#e4445e` on `#26252c`，`src/screens/PauseMenu.svelte:72-75`，颜色 `--danger` = `hsl(350 75% 58%)`，`src/app.css:106`）。对照官方：`GameplayMenuOverlay.cs:150` 的 Quit 用 `new Color4(170,27,39)` = `#aa1b27`，在黑底上约 2.5:1，比我方更差；也就是说官方同样不满足 4.5:1。所以这是**照官方取向的同类偏离**（官方也没过线），不是我们新引入的。仍按检测器报为 warning 记下。
- **`low-contrast`：设置键位页正在用的 tab 3.8:1**（`#f3f2f7` on `#9a5ae2`，`src/settings/KeybindsPanel.svelte:310-313`，`background: var(--accent)`）。这里没有官方的等值对照可直接取（官方 KeyBindings 的 tab 不是这个形状），按真阳性处理。
- **`low-contrast`：结算页评级字母 1.5:1**（`#2e3038` on `#0e0e11`，`src/screens/Results.svelte:339-345` `.rank` + `:165` 的 `style:color` 读 `rankDisplay.cssVar`）。`#2e3038` 就是 `src/app.css:451` 记的「F 级我方色」。字重 800、4rem 的大字阈值是 3:1，1.5 确实不过。
- **`low-contrast`：Miss 行的标签 4.1:1**（`#dd0e87` on `#0e0e11`，`src/screens/Results.svelte:426-429` `.breakdown-label` 0.8rem / `:188` 读 `judgementColourVar`；色值出处 `src/app.css:483`）。小字需 4.5:1。
- **`undersized-ui-text`：10.66px 的功能文字（只有 1280×720 命中）**。命中的是搜索状态行 `#ss-search-status`（`src/screens/SongSelect.svelte:4224` `--ss-filter-status-height = var(--ss-u) * 12`）。`--ss-u` 随视口缩放，1280 下 12 单位 ≈ 10.7px，1920 下 ≈ 16px，所以 1920 档没有命中，这是几何造成的。官方侧：`ShearedFilterTextBox.cs:13` 状态行字号就是那 12 单位、`ShearedSearchTextBox.cs:54` 高 42——**照官方的做法被报出来**，官方数值在 1080p 下成立，1280 下低于 11px 是缩放策略的代价。
- **`low-contrast`：Mods 面板搜索框占位文字 3.9:1**（`#757575` on `#17171c`）。`src/screens/SongSelect.svelte:3249-3256` 的 `<input class="ss-mod-search" placeholder="搜索 mod 名称 / 缩写…">` 没有显式 `color`，`::placeholder` 只改字号（`:5885-5887`），颜色落到浏览器默认灰。真阳性，可修。

误报 / 已解释：

- **`ai-color-palette`：选歌页每一条难度行（`.ss-row`）的横向渐变**——`src/screens/SongSelect.svelte:5018-5019`，注释与值都指向官方 `osu.Game/Screens/Select/PanelBeatmap.cs:274`：`ColourInfo.GradientHorizontal(diffColour.Opacity(0.25f), diffColour.Opacity(0f))`。**照官方的做法**，色相是星级色不是紫色。误报。
- **`overused-font`：Inter 占正文 76–95%**——`src/app.css:148-152` 明写 Inter 是本项目唯一确定选用的字族，官方 `osu.Game/Graphics/OsuFont.cs:79`（`public static FontUsage Inter => GetFont(Typeface.Inter, …)`）是同名字族。检测器把「唯一基础字族」当成了偷懒。误报。
- **`undersized-ui-text`：`.menu-logo-face` 8.83px 的「osu!」**——logo 里的文字是图形的一部分（官方 logo 是贴图，`OsuLogo.cs:39-42`），不是功能文字。误报。
- **过渡屏那几条**（loader-osu 的 3 条 = 主菜单 logo + logo 文字）——过渡屏背景透明，背后是主菜单，检测器读到的是透过来的 DOM。不是过渡屏自身的问题。
- **`high-contrast` 占位文字 4.2:1**（`ss-filter-control--search::placeholder`，advisory）——同 Mods 搜索框一类，官方 `ShearedFilterTextBox` 的占位字号是「文字区高的一半」（`src/screens/SongSelect.svelte:4223`），颜色没在官方侧给出可对照的 hex。记 advisory。
- **`gameplay-osu` / `gameplay-taiko` 两档都是 0 命中**——游玩屏的可见内容几乎全在 Pixi canvas 里，DOM 只有 HUD 几个读数。**画布里的内容不在 DOM 检查范围**，这 0 不能读成「游玩屏干净」。

## 静态扫描（补充）

`git ls-files '*.svelte'` = **29 个文件**，逐个 `detect --json`：**命中文件 0，命中合计 0**，全部 `exit 0`。与 leader 2026-10-19 的探测结论一致（`.svelte` 走正则模式，零命中不能当基线）。原始输出 `.tmp/46-b/detect/static-svelte.json`。

## 跳过 / 失败

- `--cdp`：不可用（本机引擎无此参数），改用 `detect.js` 注入，原因如上。
- 无头下像素对比度读数：`low-contrast` 在 headless 下确实产出了读数（上表 13 条），没有退到有头。
- `results-osu`：走通了。两档的 play-state 序列都是 `playing → failing`（演示谱面全 Miss 掉血失败），结算页出现后扫的。
- 没扫的屏：无。11 屏 × 2 视口全部完成，`.tmp/46-b-shots/20261018-225023/` 44 张 PNG 是每屏扫描前的原始现场。

## 收尾

- `.impeccable/live/server.json` 那一份是我起 live-server（`live-server --background --port=42254`，22:53:46Z）产生的，PID 24660。已用 `impeccable live-server stop --keep-inject` 停掉，42254 不再监听；**没有**跑不带 `--keep-inject` 的 stop，也没有跑 `live-inject`，项目入口文件未改。`.impeccable/live/` 目录按交代保留，里面现在是空的 `annotations/`、`sessions/`，`server.json` 已随 stop 移除；`git status` 里它是未跟踪目录。
- 9333、42253、42254 均无监听；`Get-CimInstance` 按 `9333|42253|42254|scan-render` 过滤只剩本会话自己的 bash/powershell，Playwright 的浏览器与 preview 都已退出。
- 我建的只剩 `.tmp/46-b/`（脚本 + detect JSON）、`.tmp/46-b-dist`（82M）、`.tmp/46-b-shots`（10M）、`.tmp/46-b/tmp`；按名核对过，没有动 `.tmp` 本身或别人的目录。

浏览器已交还
