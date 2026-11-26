# c-ssmount 实现报告（276）

分支 `impl/c-ssmount`，起点集成分支 `28a9f253`。证据在同名目录 `c-ssmount/276/`。远端都是 RTX 4090 D。诊断用的临时分支 `tmp/c-ssmount-diag`（不压缩构建 + 诊断 spec）交付时删掉，诊断 spec 副本见 `276/diag-*.spec.ts.txt`。

## 结论

| 票 | 处置 | 先红 | 改后 |
|---|---|---|---|
| 276 主菜单进选歌页，点击任务里的强制布局 | 做了。按「清掉一个、看下一个是谁」找到两个付账的，都挪出了点击任务。改后点击任务里强制布局 0 ms | `96a2e6ca`，远端 ×3 全红：28.4 / 37.6 / 31.9 ms | `6ff11d24`，远端 ×3 全绿：0 / 0 / 0 ms |

- 付账顺序是：① Mods 摘要条的溢出判定（`SongSelect.svelte` 的 `$effect` 当场 `measure()`），21–32 ms；② 去掉 ① 之后是**主菜单按钮的白闪**（`MainMenuButton.svelte` 触发效果里 `animateNow(fillEl, …, { pseudoElement: '::after' })`），6–7 ms 样式 + 20–24 ms 布局。② 在主菜单、不在选歌页，但它是点击任务里付这笔账的，不改它判据过不了（见「核对」）。
- 点击任务（产品脚本那一条）从 45–69 ms 降到 26–31 ms。选歌页第一次的样式与布局挪到了这一帧帧末，账没有消失，只是不再在脚本中途被强制。

## 核对

- brief 的说法成立：`SongSelect.svelte:4191-4206`（分诊时引用 `:4181-4196`，当前代码下移了 10 行）的 `$effect` 里当场调 `measure()`（`getComputedStyle` + `clientWidth` + Range 包围盒）。官方 `osu.Game/Screens/Select/FooterButtonMods.cs:264-275`（票面写的 `Screens/Footer/` 路径在钉住的树里不存在，实际在 `Screens/Select/`）在 `Update()` 里读已经算好的 `DrawWidth`。
- 诊断 1（`c-ssmount-276-diag-1`，`5dcf8093` = 起点 + 不压缩构建 + 页内包住所有读布局 / 读样式的 API 并带调用栈，×3，`276/diag1-5dcf8093-readers.txt`）：点击任务里读布局的只有 15 次，付账的只有 Mods 摘要 `measure()` 的 `clientWidth`，21.1 / 20.9 / 32.3 ms；其余（`CursorDisplay` 读 `innerWidth`、主菜单按钮 `handleClick` 量自己的宽、SongSelect 初始化读窗口尺寸、主菜单按钮白闪读计算样式）都是 0–0.2 ms，排在它后面的只有白闪那一处。
- 诊断 2（`c-ssmount-276-diag-2`，去掉 ① 并缓存白闪令牌之后，`276/diag2-be47cfcc-readers.txt`）：被包住的 API 都不再付账，可 LoAF 仍报 23–37 ms 强制布局。同时跑的先红用例 `c-ssmount-276-green-1`（`b10e21e3`）×3 仍红：27 / 21.7 / 24.3 ms。
- 诊断 3（`c-ssmount-276-diag-3`，Chrome trace 带 `devtools.timeline.stack`，强制的 `UpdateLayoutTree` / `Layout` 自带 JS 栈，`276/diag3-52a98c14-trace-forced.txt`）：付账的是 `animateNow` → `el.animate(…)`，调用方是 `MainMenuButton.svelte` 的触发效果（白闪，`pseudoElement: '::after'`）。`UpdateLayoutTree` 221 个元素 6.3–7.4 ms，紧跟 `Layout` 260 个脏对象 20.1–24.5 ms。
  - 推断（没有读 Blink 源码核实）：对伪元素建动画要先把宿主的样式算到最新才能找到伪元素；选歌页里有尺寸容器（`LeaderboardPanel.svelte:1127`、`DrawableRank.svelte:73`、`SongSelect.svelte:6599` 的 `container-type: size`），样式与布局交错，所以连布局一起算了。同一个任务里别的 `animate()`（不带伪元素）都没出现在强制排版里。
  - 它排在挂载之后，是因为触发计数 `playTriggers += 1` 和 `onPlay()` 换屏落在同一次 Svelte 刷新里，白闪效果在选歌页 DOM 插进去之后才跑。
- 官方的白闪是输入处理里同步置位（`osu.Game/Screens/Menu/MainMenuButton.cs:284-294`），`tests/05f-main-menu-fill-shadow.spec.ts` U10 也钉了「同一个任务里建好、目标是 `::after`」（它的拔线 C：挪进 rAF 必须红）。所以不能把白闪挪到下一帧，只能让它在换屏之前建好。

## 做法

- `src/screens/SongSelect.svelte`（Mods 摘要溢出判定）：去掉 effect 里当场的 `measure()`，只等 `ResizeObserver` 开始观察后的初次通知（本帧排版之后、绘制之前），第一帧画出来的就是量过的结果。`activeMods` 变了 effect 重跑、观察器是新建的，同样会有一次初次通知，所以换 mod 之后的判定时机不变（仍在绘制之前）。与 261 对 `Marquee` 的改法相同。
- `src/screens/menu/MainMenu.svelte`：`handleActivatePlay` / `handleActivateSettings` 里，触发计数 +1 之后当场 `flushSync()`（`flashButton()`），白闪在 `onPlay()` / `onSettings()` 换屏之前、页面还干净时建好。白闪仍在点击的同一个任务里起播，时长、缓动、关键帧不变。所有调用方（按钮点击、键盘合成的 click、logo 激活、字母热键）都是事件处理，不在 effect 里。
- 中间试过把白闪的 `--duration-click-flash` / `--ease-out-expo` 挂载时缓存（`b10e21e3`），读数证明它不是付账的（付账的是 `animate()` 本身），在 `6ff11d24` 撤回，`MainMenuButton.svelte` 与起点相同。

## 先红与改后（`tests/268-start-frame-forced-layout.spec.ts` 第二条用例）

- 判据（brief）：从主菜单点「开始游戏」，挂选歌页的那个点击任务（LoAF 脚本条目）里 `forcedStyleAndLayoutDuration` ≤ 2 ms。
- 防空过：LoAF 只报 ≥ 50 ms 的帧，任务变短之后整帧可能不报、判据就空过。用例在 window 捕获阶段给这一下点击另占 60 ms 主线程（纯忙等，不读不写 DOM），并断言这 60 ms 被 LoAF 报了出来。产品脚本本身 < 5 ms 时 LoAF 不报它、记为 0，漏网上界 5 ms。原有的「rAF 之外不量 `song-select-logo`」判据不变。
- 改前 `96a2e6ca` ×3（`276/red-1-annotations.txt`）：全红，强制布局 28.4 / 37.6 / 31.9 ms，产品脚本 59 / 69 / 62 ms。
- 只改 ① 的 `b10e21e3` ×3（`276/green-1-annotations.txt`）：仍全红，27 / 21.7 / 24.3 ms（账转给了白闪）。
- 改后 `6ff11d24` ×3（`276/green-2-annotations.txt`）：全绿，强制布局 0 / 0 / 0 ms，产品脚本 31 / 26 / 27 ms。
- trace 复核（`c-ssmount-276-diag-4`，`8d4e3fc2` = `6ff11d24` + 诊断，`276/diag4-8d4e3fc2-trace-forced.txt`）：点击任务里只剩 `handleClick` 量自己宽度时的 3 个元素样式重算，0.4–0.9 ms。

## 截图三轮

不走：两处改动玩家看不出差别。Mods 计数层仍在第一帧绘制之前定好（尺寸观察器的初次通知在绘制之前）；白闪的起播时刻、曲线不变，仍在点击的同一个任务里起播。守住这两点的是 49h（溢出计数层）与 05f U10（白闪同任务起播），都在回归清单里。

## impeccable

`detect --json`：`src/screens/SongSelect.svelte` `[]`，`src/screens/menu/MainMenu.svelte` `[]`（中间版本的 `MainMenuButton.svelte` 也是 `[]`，终版未改它）。

## 回归

- 远端 `c-ssmount-276-reg-1`（`6ff11d24`，44 项清单 `276/reg-1-list.txt`）：**581 passed，红 1**（`276/reg-1-2777e471-summary.txt`）。
- 红的是 `43d-songselect-details.spec.ts:519`（「全部删除」按住确认之后对话框没关，`holdConfirm`，`276/reg-1-43d-519-failure.txt`），与 42-confirm-dialog 的按住时长同一类。单独 ×5 成对：改后 `6ff11d24` 5/5 绿，起点 `28a9f253` 5/5 绿（`276/43d-519-x5-*.txt`），是批次里的偶发，不是本票带来的。

- 并入集成分支 `0f2fcc52`（带进 274 c-cursorhit 等，与本票文件无重叠）之后，`388c0fb6` 上 268 / 49h / 05f / 117 ×3：111 passed（`276/final-1-316d2c18-summary.txt`）；判据读数 0 / 0 / 0 ms，产品脚本 30 / 31 / 30 ms。

## 门禁

- `npm run check`：`6ff11d24` rc 0，9918/9918 + 9/9（`276/check-tail-2777e471.txt`）；并入后 `388c0fb6` rc 0，9938/9938 + 9/9（`276/check-tail-316d2c18.txt`）。

## 受影响的 spec 面

- Mods 摘要溢出计数层：49h、43j、43u、120、22m、49a、44b、43i。
- 主菜单按钮的白闪与触发（`MainMenu.svelte` 的 `handleActivate*`）：05f、117、05e、05b-main-menu-*、05d、44a、202；以及所有经主菜单「开始游戏」进选歌页的 spec（`tests/helpers/navigation.ts` 的 `gotoSongSelect` 走这条路，面很广）。
- 268 整份、223、254、252、148、05b-marquee、43 系。

## 旁支

- 对伪元素建 Web Animation 会强制宿主样式（带尺寸容器时连布局）：本仓还有别处在可能脏的时刻对 `::after` / `::before` 调 `animate({ pseudoElement })`，例如 `PanelLayers.svelte`（261 已把首挂那次挪进 rAF）。值得一次性 `git grep "pseudoElement"` 过一遍，看哪些落在挂载 / 换屏的任务里。
