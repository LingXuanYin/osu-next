# c-watch47u：227（47u:118 在集成分支上红）

**状态**：交付。分支 `impl/c-watch47u`。`npm run check` 退出 0。远端先红、改后、受影响面都已跑（RTX 4090 D）。

## 引入提交与原因

二分（远端 47u:118，每点 ×2，`7aedff42..2a3770ad` 的第一父链 280 个提交，清单与逐点日志在 `c-watch47u/`）：

| 点 | 提交 | 结果 |
| --- | --- | --- |
| 279 | 76942f99（47u 关票那次） | 绿（基线对照成立） |
| 210 / 140 / 70 | 33809f2c / ec4607f3 / 78e47b12 | 绿 |
| 35 / 30 / 29 | d8ad1bff / <pruned> / 7502c1ef | 绿 |
| **27** | **3b2521fb（c-reveal 并入，204）** | **红** |
| 26 / 22 / 17 / 0 | 506523ce / 38d98ac7 / 013f9283 / 2a3770ad | 红 |

`7502c1ef..3b2521fb` 只改了 `src/App.svelte`（一行注释）与 `src/screens/SongSelect.svelte`，引入者就是 204 在 SongSelect 里加的 `dormantSize`。

原因（诊断 spec 读 DOM，`c-watch47u/diag-dg-red.txt` 与 `diag-dg-grn.txt`，同一用例、只差 3b2521fb 与 7502c1ef）：
- 204 在选歌页挂起（游玩期间，129 起选歌页一直在屏幕栈里）淡出走完时，把根节点的宽高冻成当时的计算值（`style:width / height`，1280×720）。
- 选歌页与游玩屏同在 `.screen-fit` 的单格网格里。显式宽高算进网格轨道的内容贡献，格子于是不会比 1280 窄。
- 47u:118 把窗口缩到 1024×768 后：HUD 根是 `0,0,1280×768`（7502c1ef 上是 `1024×768`），回放面板与齿轮落到窗口右缘之外，指针移到右缘（1020）够不到齿轮（左缘 1245），`data-expanded` 永远是 false。
- 这不是测试期望过时：游玩期间缩小窗口，HUD、回放面板、过渡屏都会被撑得比窗口宽。产品回归。

## 修复

`src/screens/SongSelect.svelte`：窗口尺寸（已有的 `viewportW / viewportH` 绑定）变化且选歌页处于 dormant 时，先放开冻住的宽高，`tick()` 之后按新的格子重新冻住。工具栏滑动造成的舞台尺寸变化不是窗口尺寸变化，不走这条路，204 要冻住的正是那种情况。

注意范围：工单范围写的是「只动观看局控制条那一处」，引入提交实际在 SongSelect（c-reshow / c-post 的文件）。改动只有一个 effect，17 行，单独成提交，leader 不同意可以只丢这一个提交。`WatchControls.svelte` 没动（它的展开逻辑没错）。

## 先红 / 改后

- 先红：`tests/47u-replay-overlay-layout.spec.ts:118` 加了「HUD 宽高 = 窗口宽高」的断言（提交 <pruned>，只改测试）。远端 ×2 红，消息是 `1024x768 HUD 宽 = 窗口宽 Expected: 1024`（`c-watch47u-red227-1.log`），比原来的「展开不了」更早、更直接。
- 改后：<pruned>，47u 整份 ×3 远端 9 passed（`c-watch47u-fix47.log`）。
- 受影响面（远端 <pruned> 一次，38 passed、1 skipped）：129、177、204（skipped 是它原有的 `test.fixme`）、151、131、16b-s4、183、213。`c-watch47u-aff-1.log`。
- impeccable `detect --json src/screens/SongSelect.svelte`：`[]`。只改了脚本，没有模板 / 样式 / 文案改动，所以没有截图轮（无可见改动；唯一可见现象是窗口缩小后 HUD 恢复铺满窗口，已由 47u 的盒子断言覆盖）。
- check 末 20 行：`c-watch47u/check-tail.txt`。

## 范围外

- 204 的冻结宽高在窗口**放大**时同样要重冻；本修复一并覆盖（同一个 effect）。
- 冻住期间如果将来有别的东西改 `.screen-fit` 之外的尺寸来源，还会有同类过期；目前只有窗口尺寸一个来源。
