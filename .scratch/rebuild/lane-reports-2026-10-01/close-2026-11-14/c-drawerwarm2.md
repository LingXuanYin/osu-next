# c-drawerwarm2：280 抽屉预编副本的焦点环与所在屏

分支 `impl/c-drawerwarm2`。证据在同名子目录。已并入集成分支（含 `9ee6b9e0`）。

## 第一版与 leader 退回（2026-11-19）

第一版（`5846e881`…`13b9c78a`）靠「登记放行 190 守卫、副本真持有搜索框焦点两帧」预编焦点环。leader 退回这一处：持有焦点的两帧里玩家在主菜单上按的键会被看不见的搜索框吞掉，是用户察觉得到的输入丢失。
改法重来：预编不靠真实焦点。第一版里为它写的东西（登记、放行、`isDrawerWarmFocus`、第一版的第三条先红的修法）整个删掉，下面是现行做法。第一版回归里查出的「副本收尾 blur 收走真实焦点」那个缺陷，在新做法下场景已不存在（副本不再持有焦点），其回归用例保留。

## 核对（对当前代码与官方源码）

- 票面说法成立：`App.svelte` 的 190 守卫在抽屉收起期间遇到抽屉里的 `focusin` 就立刻 `blur()`，230 的 `prewarmDrawerFocus` 与 253 副本的 `search.focus()` 都被吞，焦点环样式从没算过、画过。官方依据 `SettingsPanel.cs:190-191`。
- 搜索框没有自带焦点样式，吃的是 `app.css` 的全站 `:focus-visible` 环（`outline: 2px solid var(--focus-ring); outline-offset: 2px`）。
- 副本不看屏：`prewarmDrawerRaster` 由「分区挂齐」那一次调用起，之后与屏幕无关。

## 做法

- **焦点环**：`app.css` 里把规则的选择器写成 `:focus-visible, .warm-focus-ring`（同一条规则，改环的样式两边不漂移）。副本给搜索框套 `.warm-focus-ring` 两帧再摘（撤副本时 undo 里摘）；230 的同步预热套类、读一次 `outline-style`、摘掉。全程不碰 `document.activeElement`，190 守卫恢复原样（没有任何为预编开的口子）。Skia 程序取决于画出来的东西，与伪类无关，所以画出来是同一个程序。
- **所在屏**：`prewarmDrawerRaster` 加 `signal`。`App.svelte` 的新 effect 只在 `screen.name` 为 `menu` / `select` 时启动副本，cleanup 立刻 `abort()` 并 `cancelDrawerGhost`（行内样式、`data-leaving`、环类全部还原），回来时重新排上，做完一整套的不再做。主菜单进选歌页 `rasterScreen` 不变，不打断副本。
- 取舍（已写进 `drawerAnimator.ts` 注释）：230 原先「聚焦再失焦」顺带想摊掉的「文本输入客户端首次初始化」（冷启动点击里 `focus()` 18.3 ms，暖 2.2 ms）需要真聚焦，现在不在预编里付。`tests/230` 冷 / 暖判据（冷 ≤ 暖较大者 × 1.5 + 40 ms）在这版远端回归里通过；我没有逐项核对读数离阈值多远，这一项的差额是否要在冷启动里单独量，请 leader 定。

## 先红 / 改后（远端 RTX 4090 D，×3）

用例：`tests/280-drawer-prewarm-focus-and-screen.spec.ts` 四条。

| 用例 | 判据 | 改前（`64c8f3ea`，只有 spec） | 改后（`f3df6949`） |
|---|---|---|---|
| 焦点环预编 | 副本期间搜索框带环类、计算样式 solid / 2px / 偏移 2px / 颜色 `--focus-ring`；样式表里有同时含 `:focus-visible` 与 `.warm-focus-ring` 的 outline 规则；环类加摘 ≥ 2 次（230 一次、副本一次）；抽屉里没有 `focusin`、逐帧 `activeElement` 不在抽屉里 | 3/3 红（`副本运行期间搜索框带环类的帧`） | 绿 |
| 预编期间主菜单收键 | 副本环阶段里往当前焦点元素（没有就 body）派发一个键，Initial 态的主菜单 `data-stage` 变 `topLevel` | 3/3 红（真持有焦点，键落进搜索框，主菜单不展开） | 绿 |
| 所在屏 | 选好谱面、副本开始后立刻开局：过渡屏 / 游玩屏上抽屉无副本痕迹，在场每一帧无副本；暂停退出回选歌页后副本续上走完 | 绿（本版没动这块，第一版已验过红） | 绿 |
| 环阶段里打开设置 | 副本环阶段点工具栏「设置」：1 秒后抽屉开着、搜索框持有真实焦点、副本与环类已撤、Esc 关得掉 | 绿（保留作回归） | 绿 |

改前 6 failed / 6 passed，改后 12 passed。所在屏那条的先红在第一版里验过（改前 3/3 红在「游玩过渡屏上抽屉没有预编副本的痕迹」，`red-remote-x3.txt`）。

## 回归与检查

- 远端（`f3df6949`）：190、230、253、278、123、206、05f、260 各一遍 56 passed（`reg4-remote.txt`）。
- `npm run check` 退出 0，9941 条单测全过（`check-tail.txt`）；`impeccable detect --json src/App.svelte src/app.css` 为 `[]`。
- 本机没有跑 e2e（本票没有可见界面改动，环类只在副本里 `opacity: 0.001` 的抽屉上出现，没有截图轮次）。

## 第一版回归里的两条旁注（仍有效）

- 123 的 B、I 各在远端偶发红一次（设置已开，Esc 关不掉）：就是第一版里副本收尾 blur 收走真实焦点，新做法下不存在。基线 123 ×3 为 39 passed，新版回归里 123 通过。
- 123 的 K 偶发红在 `gotoSongSelect` 点 `menu-button-play`（主菜单空闲后自动收起，还没碰设置），判负载。

## 旁支

- `tests/123-settings-drawer.spec.ts` 的 B、I、K 依赖 `gotoSongSelect` 之后设置抽屉的时序，负载下偶发红；本票没改它们。
