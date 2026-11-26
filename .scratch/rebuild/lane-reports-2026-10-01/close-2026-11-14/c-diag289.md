# c-diag289（289）：OPTIONS-DANGER 偶发红，`selectDifficulty` 等全局选中落定超时

分支 `impl/c-diag289`。结论：**红属于 C 类（点击没落在目标行上）**。
`selectDifficulty` 点集合面板后，轮播还在滚动居中，目标行同时在纵向移动、横向位移约 220 px，helper 就在这时点了它。Playwright 按行还在动时的位置算好落点，派发时行已经挪开。

证据的分量：主要证据是远端逐次的落点读数（红那一次 click 的目标就是收藏钮，见「原因」）和 9 份历史失败现场。×10 / ×20 的通过数对照只作旁证：293 之前不等行停稳红 1/10，等了红 0/20，次数太少，统计上不显著。

改的是 helper，`SongSelect.svelte` 没动：
- `selectDifficulty` 点之前等目标行停稳，修的是原因（点击时行还在动）。在当前代码上它是预防性的：293 已经移除了行内吞点击的收藏钮，漂移的落点仍落在同一行里、照常选中；
- `clickUnlessSelected` 点完确认这一行已是轮播选中，否则指名红；
- `globalSettled` 超时时把探针写进错误消息。

## 核对 brief 的说法

- 「帧率封顶解释不了 15 s」成立：`songSelectGlobalSelection.ts:81-83` 与官方 `SongSelect.cs:444-445` 一致（c-e8 逐行核过）。
- A 类、B 类都排除。红那一次的转储（`c-diag289/remote-old-r0-02-settled-RED.json`）读到：
  - `data-global-pending=false`，全局键 = `43j-pair-osu`（点集合面板得到的推荐难度），commits = 2；
  - 轮播选中也是 `43j-pair-osu`，点唱机当前曲目键也是 `43j-pair-osu`；
  - mania 行的收藏是「取消收藏」，逐帧 dt 最大 16.8 ms。
  - 结论：没有待决，没有被别的写入口改走，也没有长帧，只是点击没有选中 mania 行。

## 原因（远端读数）

`c-diag289/remote-click-landings.txt` 逐次列出了点 mania 行那一下的情况：click 的视口坐标、click 时行的左上角、点之前读到的行位置、click 的目标元素。

- **293 之前，不等行停稳**（`<pruned>`，×10，1 红）：
  - 点之前行在 (1182, 612–647)，click 在 200–420 ms 之后才落下，这期间行一直在动：有的停在 (1181, 614)，有的经过 (964, 435)。
  - 6 次落点算在行经过 (964, 435) 或停住的位置上，照样落在文字区。
- **当前基线，不等行停稳**（`<pruned>`，×10，全绿）：同样的漂移，r3 落点按 (964, 435) 算、派发时行在 (1184, 435)，落在同一行的难度名上，照常选中。
- **293 之前 + 等行停稳**（`<pruned>`，×20，全绿）：20 次都等到行停在 (1182, 602) 才点，落点全是 (1446, 631)，全部落在文字区。

Playwright 落点检查放行行内子元素的原因：它先用 `retarget(node, "button-link")` 把目标归到最近的 `[role=button]`，也就是整行（`playwright-core` 1.61.1 `setupHitTargetInterceptor`）。落点在行里任何子元素上都算命中。

历史上的 9 份失败现场（6 个门禁标签，都不含 293，`merge-base --is-ancestor` 逐个核过）全是同一个状态：楔形 = `43j-std`，mania 行被收藏（`c-diag289/history-snapshots.txt`）。

## 改动

- `<pruned>`、`<pruned>`（审查小改）`tests/helpers/songSelect43o.ts` `rowStill`：
  - `selectDifficulty` 在 `clickUnlessSelected` 之前等目标行停稳，判据是屏幕矩形（x、y、宽、高）连续 `ROW_STILL_FRAMES` = 8 帧不变；
  - 上限 `ROW_STILL_LIMIT_MS` = 5000 ms，用另一个 `setTimeout` 计，rAF 不来也照样到点；
  - 超时消息带版本名、起点矩形与最后的矩形；
  - 不是固定等待，也没改任何超时。
- `9e086ff4a`、`<pruned>` `clickUnlessSelected`：
  - 读行状态的那次往返里顺带装上记录器（document 捕获阶段，下一次可信 click 的目标）；
  - 点完用 `expect.poll` 确认这一行（按 `data-diff-key`）已带 `active`（轮播选中随点击同步变）；
  - 失败时才 catch 住，读落点与轮播选中，报「点击没有选中这一行（键）：click 落在 <元素>…；此刻轮播选中 = […]」。通过的路径只有那一次轮询，不多往返，不挤 43d 连点的 150 ms 防抖余量；
  - `{ settle: false }` 也走这一步。
- `9e086ff4a` `tests/helpers/songSelect43m.ts` `globalSettled`：超时时抛「全局选中 15 s 内没有落定：data-global-pending=…，data-global-diff-key=…，期望=…，轮播选中=[…]」，原错误挂在 `cause` 上。A、B、C 三类从消息里就分得开。
- 「等行停稳」只加在 `selectDifficulty` 里，没加在 `clickUnlessSelected` 里。43d 连点三个难度要求点击之间不等（每下点击多等 8 帧，就超过 150 ms 的防抖窗口了）。

## 验收

远端读数来自 RTX 4090 D，工作机读数来自 `tools/local/e2e.mjs --gpu`（RTX 4060，D3D11 硬件渲染），汇总在 `c-diag289/remote-summary.txt`。

1. **基线 ×10 与转储**：当前基线 10/10 绿；293 之前 ×10 红 1 次，转储归 C 类（见上）。
2. **把原因弄回去、指名断言变红**：
   - 「等行停稳」的对照：293 之前不等，×10 红 1；加上等，×20 全绿（`c-diag289-r4-old-still-x20`）。
3. **OPTIONS-DANGER ×10 与回归**：
   - OPTIONS-DANGER ×10：`<pruned>` 10/10 绿，`<pruned>` 10/10 绿；
   - 远端回归（43j、43m-c、43m 键盘遍历、43o 集合面板、43d、43h、284、43g，`<pruned>`）：148 passed（`c-diag289-r2-reg`）；
   - 43m-c E8 远端 ×5：5/5 绿（`c-diag289-r2-e8-x5`）。之前本机软件渲染下 E8 红过一次，按帧时序不作数，远端读数为准。
4. **工作机（D3D11 硬件渲染）功能回归**：
   - shell-toolbar-jukebox、43i、43p、43e、152、library-management、local-scores、35b、43f（`<pruned>`）：104 passed、1 failed。红的是 152 P cold「30 s 内过渡屏没有装配完成」，出在 `clickUnlessSelected` 已经通过之后的开局测量里；
   - `selectDifficulty` 的全部调用方（26 份）加 152（`<pruned>`）：271 passed、1 skipped，152 这一轮通过（`c-diag289/local-regression.txt`）。
5. 并入集成分支最新（`5dd098724`，含 c-viz305 的 logo 频谱改动）之后，在 `<pruned>` 上远端跑了两轮 ×10：
   - `c-diag289-r5-final-x10` 9 passed、1 failed。红的不是选中：`selectDifficulty` 已经通过，Options 弹层已打开，`optionColors` 里的一次 `page.evaluate` 卡了约 15 s，整条用例超过 30 s 预算（其余 19 次都在 14–16 s）。远端没留 trace，原因没查到。
   - `c-diag289-r6-final-x10` 10/10 绿。
   - 同一时段集成分支 `5dd098724` ×10（`c-diag289-r6-integ-x10`）10/10 绿。
6. 审查小改之后（`<pruned>`，最终 HEAD）的远端补跑：
   - 回归（43j、43m-c、43m 键盘遍历、43o 集合面板、43d、43h、284、43g）：148 passed（`c-diag289-r7-reg`）；
   - 43d 连点（`tests/43d-songselect-details.spec.ts:553`）×5：5/5 绿（`c-diag289-r7-43d-rapid-x5`）；
   - OPTIONS-DANGER ×10：10/10 绿（`c-diag289-r7-fix-x10`）；
7. `npm run check`：退出 0。

## 受影响面

- `selectDifficulty` 的调用方（26 份 spec，`git grep -l selectDifficulty -- "tests/*.spec.ts"`）：每次点行之前多等目标行停稳。
- `clickUnlessSelected` 的调用方（30 余份）：点完多一步「这一行是轮播选中」。`{ settle: false }` 只有 43d 连点那一条。
- `globalSettled` 的调用方：只有失败消息变了。

## 临时分支（不并入）

- `diag/c-diag289-cur`（`<pruned>`）、`diag/c-diag289-old`（`<pruned>`）：诊断补丁。`tests/helpers/diag289.ts` 加两个 helper、spec、`SongSelect.svelte` 上的钩子，每次 `globalSettled` 都把探针、期望键、active 行、点唱机键、收藏状态、点击前后的矩形、最近 400 帧的 dt 写进 `OW_ARTIFACT_DIR/c-diag289/`；
- `diag/c-diag289-mut`（`<pruned>`）：人为缺陷；`diag/c-diag289-mut2`（`<pruned>`）：同一缺陷，放在审查小改之后的 HEAD 上；
- `diag/c-diag289-old-still`（`<pruned>`）：293 之前 + 等行停稳。

## 远端门禁的标签

第一轮投出的门禁因远端传输故障没跑成，已撤回；结果都来自 `r2`–`r7` 标签。
