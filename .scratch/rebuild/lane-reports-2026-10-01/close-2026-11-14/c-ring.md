# c-ring（205）实现报告：准确率圈播放期间不再每帧重画页面

分支 `impl/c-ring`（基于集成分支 `6fc47508`，交付前并入 `d3db3717`）。证据在 `c-ring/205/`。

## 核对

票面说「`AccuracyCircle.svelte:204` 的 `svg.ring` 每帧更新 `d`，把圈单独成层后根层照样每帧重画」。当前代码属实（`<svg class="ring">` 里三类 `<path>` 的 `d` 随 `timeline.fill` / `gradeProgress` 逐帧重算）。官方依据：`AccuracyCircle.cs:156` 的 `CircularProgress`、`:269` 的 `ProgressTo(targetAccuracy, 3000, OutPow10)`，进度只影响圈自己；时长与缓动本仓在 `resultsAccuracyTimeline.ts` 里早已一致，没有动。

**为什么 197 的「圈单独成层」没用**：197 只给圈的容器加了 `will-change: transform`，层里面还是 SVG，`d` 一改，该层要重画并重新光栅，所以只是把重画挪进了圈自己的层；而主线程每帧仍有一次 Paint。同时 SVG 的重画会让整个文档（`#document`）每帧也记一次 Paint。

CDP `LayerTree` + trace 归因（本机 DPR 1，`c-ring/205/trace-attribution-before.txt`）：
- 旧画法：窗口内 `svg.ring` 主线程 Paint 78 次，圈所在层 `div.accuracy-circle` 82 个光栅任务；
- `noring`（把 svg 隐藏）：`#document` Paint 83 → 26，圈层的光栅消失，所以圈就是每帧重画页面的那一个。

## 改法

圈（背景环、准确率环、分级环）改画在一张 `<canvas class="ring" will-change: transform>` 上，路径串、填充规则、颜色（`--gray-800` × 0.5、`--hud-accent` → `--hud-accent-subtle` 的自上而下渐变、各分级色）与原 SVG 逐项一致；进度、分级进度、尺寸与颜色都没变时不重画。canvas 自成合成层，改位图只更新这一层的纹理。
- 画布分辨率 = 布局边长 × 设备像素比，ResizeObserver 取布局尺寸，另听 `(resolution: Ndppx)` 变化。**不用 `device-pixel-content-box`**：圈在带 `scale()` 动画的祖先里，它在 DPR 2 下报 CSS 像素数（实测 204 而不是 409），圈发糊（第 1 轮截图发现，第 2 轮修）。
- 分级环段的起止没有 DOM 节点可读了，改写在圈根节点的 `data-grade-segments`；`tests/46g-results-look.spec.ts` 读它（原来读 `path.ring-grade`）。`results-accuracy-background` / `results-accuracy-fill` 两个 testid 随 path 一起没有了，仓内没有别处引用（`git grep` 核过）。

## 先红 / 改后

用例 `tests/205-accuracy-ring-repaint.spec.ts`（3 条）：
1. **窗口计数**：结算页时钟用 `window.__owResultsClock`（46g 的口子）推到 900 ms，页内 rAF 每帧 +1000/60 ms 共 60 帧（圈填 0.52 → 0.62）；窗口内拿掉工具栏（里面时钟按真实时间走）与结算页背景层（自己的合成层），分数 / 统计项淡入钉成终值；trace 数窗口内主线程 `Paint` 与 `RasterTask`。断言 Paint ≤ 25、光栅 ≤ 50（阈值先放 6 / 12，远端实测新画法 Paint 4–8、光栅 15–31 后放到新旧读数中间；旧画法 Paint ≥ 119、光栅 ≥ 74，先红结论不变）。
2. **终态像素 DPR 1 / DPR 2**：填充段亮而有色、未填充段是暗灰底、分界处的内外 0.006 圈各落在对应一侧（旧画法也绿，用来保证改画法后圈的样子没变，不是先红用例）。

| | Paint（窗口 62 帧） | 光栅任务 |
| --- | --- | --- |
| 旧画法，本机 DPR 1 | 159 | 74 |
| 旧画法，远端 `d3e1d683` ×3（3 条全红） | 121 / 121 / 119 | 81 / 82 / 74 |
| 新画法，本机 DPR 1 | 2 | 0 |
| 新画法，远端 `3c301238` ×3（9 passed） | 4 / 2 / 4 | 16 / 27 / 15 |

远端新画法剩的光栅任务（15–22）按层归因（`D2RASTER`，`trace-attribution-after.log` 是本机、远端读数在 `c-ring-205-diag4`）是底栏文字层、评级徽章层、结算页根层各自零星几次，与圈无关，所以光栅阈值放在新旧读数之间。远端 diag 里 canvas 本身只记了 1 次 Paint。

## 截图三轮（本机 `--gpu`，`tests/205-visual.spec.ts` 的副本在证据目录，不入 tests/）
固定时钟下 10 个时刻（100 ms … 终态）× DPR 1 / 2 的圈元件图，旧画法与新画法逐像素比（`shotdiff-*.txt`）。
- 第 1 轮：DPR 2 下圈整体发糊（canvas 只有 204 px 位图），`shotdiff-device-pixel-box.txt`；
- 第 2 轮：改成布局尺寸 × DPR 后边缘锐利，6 倍放大并排图 `crop-old-vs-new-dpr2-t1000.png`；剩余差异只在边缘像素（canvas 位图按整数设备像素对齐、SVG 按小数位置绘制，约半个设备像素的位移；DPR 2 平均差 2.4 / 255，不超过 4300 个边缘像素）；
- 第 3 轮：看终态与 300 ms 的整图（`old-*` / `new-*`），端帽、分级环缺口、渐变、颜色一致。
- 官方观感判断：圈的边缘 / 端帽 / 颜色不变这一条，人眼无法分辨；半个设备像素的位移只有你的眼睛能最终确认。

## impeccable
`detect --json src/screens/results/AccuracyCircle.svelte` → `[]`（`impeccable.json`）。

## 门禁
- 先红：远端 `d3e1d683`（旧画法 + 终版前一版用例）计数用例 ×3 全红（`c-ring-205-red3`；旧画法读数不受后来放宽阈值影响：Paint ≥ 119 > 25，光栅 ≥ 74 > 50）。改后远端 `3c301238` ×3、共 9 条（含两档 DPR 像素用例）全绿（`c-ring-205-green5`）。
- `npm run check`：退出 0，9803 / 9803（`c-ring/205/check-tail.txt`，并入 `d3db3717` 之后）。
- 远端（`d0bed0b6`，含并入）：46g / 22g / 44d / 46a / 46c / 43n / 121 / 139 / 154 共 81 passed（`c-ring-205-green3b`）；46e / 46h / 22h4-silver / 46j / 129 / 177 共 32 passed、2 skipped（`c-ring-205-green3c`）。
- 本机 `42-confirm-dialog` 等已知环境红未碰。

## 受影响的 spec 面
读圈内部的：46g（已改读 `data-grade-segments`）、22g / 44d / 46c（只读 `data-elapsed`）、46a、43n（读圈内字母像素）。全部在上面的远端回归里。

## 范围外发现
1. 结算页背景层 `div.bg-parallax`（1412×822）在稳态窗口里光栅任务数很多（本机 108–144 个 / 62 帧，`noring` 变体里也有），而主线程 Paint 只有 1 次；多半是大层的分块数而不是每帧重画，没有拆。`Results.svelte` 背景（`.rs-background`）属 c-post / c-reveal 的范围。
2. 远端稳态窗口里底栏 `bb-label` / `bb-face`、评级徽章层各有零星光栅，不是逐帧，量级可忽略。
