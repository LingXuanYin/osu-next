# c-e8（287）：43m-c E8 从 273 起红

分支 `impl/c-e8`。结论：**产品与官方一致，是 E8 的前提不成立；只改判据，产品代码没动。**

## 核对

- `songSelectGlobalSelection.ts:81-83` 的截断 `min(1000/fps, elapsed)` 与官方 `SongSelect.cs:444-445` 逐行一致；`:441` 间隔 ×2、`:427-431` 入队清零、`:449` `>=` 也一致（对着 `$OW_REF_ROOT/osu/osu.Game/Screens/Select/SongSelect.cs:425-470` 读过）。
- 二分与 283 一致：`aebe8661`（273）起红。

## 逐帧读数（远端 slot 4，rev 26f2d92f 的探针：每帧记 rAF 时刻、dt、帧率计读数、keyHeld、累计前后值）

`probe-1-run0-frames.txt`（相对第一次 keydown，ms）：

```
Q @10  入队
F @37  dt=27 fps=60 kh=true 0->16.7
F @154 dt=66.6 fps=53 ...        50->69      （66 ms 帧只记 19）
F @387 dt=183.3 fps=53 ...       104.6->123.4（183 ms 帧只记 19）
F @421 fps=16 ...                123.4->156.7
F @521 dt=16.7 fps=16            240.1->256.8   ← 520 ms 时累计只有 257，keyHeld 间隔是 300
Q @533 第二次 keydown：入队，累计清零
之后每 ~33 ms 一次 keydown，每次 Q 清零，累计最大 93 ms，commitsRel=[]
```

5 次运行全部相同：按下后约 200 ms 处有一个 183–200 ms 的长帧，那一帧被截成 ~19 ms；300 ms 的累计要到墙钟约 510–540 ms 才够，而测试固定在 ~520–530 ms 按第二下，入队清零，此后 33 ms 一次按键，防抖永远到不了点（按住 ~900 ms 没有提交，与票面现象一致）。

长帧来源（LoAF，`probe-3-loaf-rel.txt`，rev 8eb652d9，3 次）：@182–213 处 164 / 209 / 265 ms，`DIV.onscroll`（轮播滚动）触发，脚本合计约 20 ms，时间全在渲染段（`styleAndLayoutStart` 几乎等于帧末，说明样式与布局不是大头，大头在其后的绘制 / 合成提交）。这是产品里选歌页滚动的真实长帧，不是测试往返造成的；它在 273 之前同样存在，只是当时帧率计在防抖循环里才喂、头几帧读 0，不截断，整段 183 ms 计入，382–439 ms 提交。

## 处置

`tests/43m-c-global-selection.spec.ts` E8：第一次 `keyboard.down` 之后的固定 `waitForTimeout(500)` 改为 `waitForFunction` 等 `data-global-commits` 大于 `commitsBefore`（3 s 超时，raf 轮询）。依据：官方每帧封顶 `1000/fps`，300 ms 不是墙钟量；「按住期间至少提交一次」是「有提交了」，不是「墙钟 500 ms 内」。其余断言（窗口前提、按住期间提交数恰为 1、高亮行单调）不动。

## 验收

- E8 远端 ×10：`x10-summary.txt`（rev <pruned>）10 passed。
- 人为缺陷（回声比较对象换成轮播选中，rev 53f2188e，临时分支不并入）：×3 全红，红在「按住期间还有待决」（`mutation-echo-compare-carousel.txt`），新判据仍抓得到真问题。
- 273 单测：`unit-273.txt`，40/40。
- `npm run check`：退出 0，`check-tail.txt`。
- 远端回归（43m-c、43m 键盘遍历、148、252 四份）：`regression-summary.txt`，rev <pruned>，82 passed。并入集成分支最新（<pruned>）后在远端重投两次都在 GPU 探测处失败。

## 范围外

- 选歌页 ← 滚动后约 200 ms 处的 160–265 ms 渲染长帧（远端 4090 上），本票不改；属 c-perfdiag / c-perf2 的布局与合成层范围，证据在 `probe-3-loaf-rel.txt`。
