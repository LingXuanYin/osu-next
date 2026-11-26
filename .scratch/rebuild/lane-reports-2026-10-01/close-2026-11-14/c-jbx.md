# c-jbx：222（jukebox:796 单独跑必红）

分支 `impl/c-jbx`，基于 `d45ddb3d`。证据在同名子目录 `c-jbx/`。

## 结论

**不是「依赖前面用例留下的状态」，也不是产品缺陷。** 票面（来自 217）的归因不成立：用例开头的库 / 设置 / 通知队列在单独跑与整份跑时一致（每个用例一个新 page / context，IndexedDB 不共享）。真正的差别是**时间**：

- 用例在 `playfield-stage` 可见后 `waitForTimeout(1000)` 就注入通知，当作「判定中发出」。`playfield-stage` 可见不等于 `playState` 是 `playing`（`tests/helpers/gameplayReady.ts` 头注释）：开始游玩之后还有过渡屏（`PlayerLoader`）与装配，`data-play-state` 在远端要到注入之后 1.3–2.3 s 才变 `playing`（`remote-diag-loader-timeline.txt`：`loading` → `playing` 的间隔 2.3–3.3 s，本机 < 1 s）。
- 加载期通知处理门是开着的（官方 `Player.cs:559`：`OverlayActivationMode` 只有 `playingState == Playing` 才是 `Disabled`，加载期与 break / 暂停 / 通过 / 失败 / 回放都是 `UserTriggered`；`overlayGate.ts` `notificationsProcessingFor` 逐条对应）。注入的通知因此**立即显示并开始 12 s 倒计时**，随后 `playing` 一到处理门关闭，`flushToasts()` 把它收走（官方 `NotificationOverlay.cs:143-144` `FlushAllToasts()`）。暂停后重新开闸，队列里没有这条（它早已执行过），托盘可见但条目不在：`:831` `toContainText` 报 `element(s) not found`。
- 整份跑时前面用例已经热了浏览器进程级缓存（GPU 进程 / 着色器 / 音频服务），装配够快，1 s 恰好落在 `playing` 之后，所以多数绿；单独跑冷启动，1 s 不够。

产品行为与官方一致（加载期通知照常显示、进判定中被收走），错的是用例的前提。**改了用例前置，没改产品。**

## 修改

`tests/shell-toolbar-jukebox.spec.ts`（`<pruned>`）：`:796` 在 `waitForTimeout(1000)` 之前先 `await waitForGameplayPlaying(page)`（与 `:759` 那条用例同法），注释写明依据。判据与断言没动。

## 先红 / 改后

| 条件 | 旧用例（`d45ddb3d`） | 新用例（`<pruned>`） |
| --- | --- | --- |
| 远端 ×5 单独跑 | 5/5 红，同一断言 `:831`（`remote-base5-aea0a1fc.txt`） | 5/5 绿（`remote-fix5-f6e667cf.txt`） |
| 远端整份 ×3（84 条） | —— | 84/84 绿（`remote-fixfull3-f6e667cf.txt`） |
| 本机单独跑（无节流） | 2/2 绿（`local-local-base.txt`，本机装配快，不复现） | —— |
| 本机整份 | —— | 28/28 绿（`local-local-full.txt`） |
| 本机 CDP `Emulation.setCPUThrottlingRate` 4x，×5（让本机也「冷」） | 5/5 红，同一断言（`local-thr-old4.txt`） | 5/5 绿（`local-thr-new4.txt`） |

节流生成脚本 `throttle-gen.mjs.txt`（把 `:796` 抽成 `test.only` 并在 `gotoSongSelect` 后装节流；两份临时 spec 已删，不入库）。

远端诊断（临时 spec，已删）：每秒读 `data-play-state`、`document.hasFocus()`、过渡屏是否在、通知条目文本：焦点 / 可见性都正常，`loading` 期间通知列表里是「导入完成」那一条，`playing` 一到被清空，印证上面的时间线。

## 过程中的弯路（给后来者）

- `<remote-runner>` 起来后对它 `kill -TERM` 要等当前远端调用返回才生效（本次约 15 分钟），别指望立即停。

## 门禁

- `npm run check`：退出 0（`tests 9813 / fail 0`，在 `<pruned>` 上跑；之后只有未入库的临时文件变动）。
- 本段没改 `.svelte` / CSS，impeccable 与截图不适用。

## 受影响面

只改了 `tests/shell-toolbar-jukebox.spec.ts` 里一条用例的前置，无 src、无 helper 改动。受影响的 spec 只有该文件（整份已跑：远端 ×3 / 本机 ×1 全绿）。

## 范围外发现

1. 同一手法（`playfield-stage` 可见后 `waitForTimeout(N)` 当作判定中）在本文件里只此一处；其它 spec 未逐个审。

## 并入集成分支最新（`2a3770ad`）之后（`<pruned>`）

- `npm run check` 退出 0（`ℹ tests 9813 / fail 0`；末尾 20 行见 `c-jbx/check-tail.txt`）。
- 本机整份 jukebox 28 条：26 绿，`:796` 绿；红的 2 条是 `:1125`（第四修复轮 item1，`globalSettled` 15 s 超时，`songSelect43m.ts:307`），本机单独 ×3 复跑仍 2/9 红（第 1、6 次），并入前本机整份 28/28、远端 84/84。远端同一条在集成分支 tip（`2a3770ad`，该提交上行号 `:1119`）×3 = 9/9、并入后（`<pruned>`）×3 = 9/9。判断为本机偶发，与本票改动无关（本票没碰 src 与 helper），见范围外补充 2。

## 范围外补充

2. `tests/shell-toolbar-jukebox.spec.ts:1125`（item1 三个场景）在本机间歇红：`selectDifficulty({ set, version: 'Hard' })` → `globalSettled` 等「全局选中落定」15 s 超时（`tests/helpers/songSelect43m.ts:307`，经 `songSelect43o.ts:66/97`）。远端无复现。没有诊断；本机偶发率约 2/9（`local-1125.txt` 在 `c-jbx/` 里）。
