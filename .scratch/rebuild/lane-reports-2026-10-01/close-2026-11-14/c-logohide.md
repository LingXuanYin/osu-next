# c-logohide：228（共享 logo 隐藏用 `visibility: hidden`，露面那一帧整组重光栅）

基于 `f8ac9b3a`，分支 `impl/c-logohide`。**结论：核对不成立，产品代码未改。** 试做的版本（隐藏改 `inert`）在远端 ×40 成对测量里与改前读数完全相同（204 结算页 3/40 红对 3/40 红），所以没有并入。试做提交留在本仓分支 `tmp-c-logohide-fix`（`<pruned>` 先红 spec + 抽出光栅归因件、`<pruned>` 改成 `inert`、`<pruned>` spec 加 Paint 读数）。

## 一、核对：票面的说法与读数

票面说法：`SharedLogo.svelte:404` 的 `visibility: hidden` 让隐藏期间浏览器丢掉 logo 的合成分块，露面那一帧球、三角纹、频谱环整组重光栅，可能就是 204 剩下 1/20 红的来源。

读法（`228-reveal-probe.spec.ts.txt`，是当时的 spec，辅助件 `logoRaster.ts.txt` 是从 223 抽出来的）：DPR 2、1280×720，结算页 → Esc 回选歌页，暖档（第二遍）；频谱环、三角纹、节拍缩放冻住（同 223）；页内 rAF 读 `__owLogoFrame().alpha`，第一次 > 0.0005（= 产品的 `shown` 阈值）打 `ow-228-reveal` 标记；trace 里取标记前 20 ms 到后 150 ms 内 logo 子树（蒙版层除外）的 `RasterTask` 与 `Paint`。读法只看画面上的 alpha，不看隐藏用了什么手段，所以改前改后能用同一条用例比。

同一条用例、同一时段、远端（`probe-old-visibility-hidden.txt`、`probe-new-inert.txt`，各 ×3）：

| 版本 | 露面窗口里 logo 光栅任务 | 光栅耗时 | logo 子树 Paint |
| --- | --- | --- | --- |
| 改前（`visibility: hidden`，`a17038a7`） | 4 个（频谱环、ripple 圆盘、冲击环、球各 1） | 0.1 ms | 27（24 个三角形 + 球 + 环 + ripple） |
| 改后（`inert`，`<pruned>`/`<pruned>`） | 4 个（同上） | 0.1–0.2 ms | 27（同上） |

- **改前就没有「整组重光栅」**：4 个光栅任务共 0.1 ms，不是 24 个三角形的整组光栅。先红用例（`<pruned>` 上的 228 spec，×5 全绿）在改前也是绿的，没法先红。Paint 27 个（24 个三角形都重画）在改前改后都一样，说明这次重画不是 `visibility` 引起的（改成 `inert` 后样式里没有任何随隐藏变的渲染属性，Paint 数不变）。
- 223 报告 §五里「`@200–260ms` 那一项整组光栅」我这次的读法没有再现；那条是按帧数（`rasterFrames`）读的、窗口从动作起 1 s，没按露面时刻对齐，对不上是读法差异还是机器差异，我这里无法分开。
- 买不到收益：204 结算页用例远端 ×40（同一时段并行，`pair-204-summary.txt`）：

| 提交 | 说明 | 红 | 暖档 80 轮里有超 2 帧间隔的 | 最大间隔 ms（前 5） |
| --- | --- | --- | --- | --- |
| `f8ac9b3a` | 改前 | 3/40 | 7 | 66.6 66.6 66.7 133.4 150 |
| `<pruned>` | 隐藏改 `inert` | 3/40 | 7 | 66.7 66.7 83.3 83.4 100 |
| `2a42ca38` | 改前 + 204 setup 藏掉共享 logo | 0/40 | 1 | 33.3 33.4 33.4 33.4 66.7 |

藏掉 logo 确实有效（0/40、1/80），所以共享 logo 仍是 204 偶发红的来源；但不是隐藏这一条规则带来的，改隐藏手段读数不动。结算页露面那一段 logo 的长帧来源还没找到，不能再按「隐藏丢分块」去修。

## 二、试做的版本（不并入）

`SharedLogo.svelte`：`.shared-logo` 上 `inert={!shown && !focusWithin}`，`focusin`/`focusout` 维护 `focusWithin`，删掉 `visibility: hidden` 规则；49w 的「持有焦点时不隐藏」保持。
- 远端受影响面全绿：49w、05e、05d×2、155、223、43j-logo-fade-additive、05b-r11×2、05b-main-menu-overlay-gating，69 个用例（`<pruned>`，一批，13.5 min）。
- 本机 `npm run check` 退出 0；`impeccable detect --json` 对 `SharedLogo.svelte` 输出 `[]`（`impeccable.json`）。
- 本机截图（DPR 2，`shots/`，亲眼看过）：主菜单 logo 持焦点、露面后 200 ms、选歌页 logo 与改前一致，无可见差别；结算页上 logo `inert`、露面后 `inert` 摘掉（页内读数 `results: inert=true ... is-hidden`、`select-back: inert=false`）。
- 没有收益，且 `inert` 比 `visibility` 多一层行为面（无障碍树、命中），所以按「说法不成立不硬改」不并入。

## 三、给 leader 的

1. 228 不成立，建议关票（理由：读数同改前；204 的 logo 来源要另找）。
2. 若要继续追 204 剩下的 3/40：露面前后 logo 子树「24 个 `i.shape` + 球 + 环」27 个 Paint 是改前改后都有的，原因没查（候选：`shown` 翻转时 `.shared-logo` 的 class 变化触发子树样式重算；球 `opacity` 从 0 起跳；三角纹动画恢复）。要定因，在露面那一帧前后抓 `UpdateLayoutTree` 与 Paint invalidation 原因（`disabled-by-default-devtools.timeline.invalidationTracking`，139 的 trace 做法），而不是看光栅。
3. 抽出的光栅归因件（`logoRaster.ts.txt`）与 spec 留在证据目录，没入 `tests/`（用例不能先红）。

## 四、其它

- check：`npm run check` 退出 0（试做版本上；产品代码已回到 `f8ac9b3a`，与它无差别，末尾读数见 `check-tail.txt`）。
- 本机排队：`e2e.mjs` 截图跑过一次，浏览器锁排了约 25 分钟。
