# 门禁修复 43v :226：根因与修法

现象：`tests/43v-panel-context-menu.spec.ts:226` 的「垂直居中」断言在远端 GPU 门禁上间歇红，差 1.8–3.8 px（容差 1）。
远端 ×5 二分：`e3c99376` 5/5 过，`f064d762`（44 段 B 并入）3/5 红。

## 结论

产品没有变，改的是用例。用例在列表还在动的时候分两次读行盒和小牌盒；两次读数之间只要隔一帧，行已经挪了，两个盒子就错开。

## 依据

1. **小牌相对行的偏移每一帧都一样。** `probe-tip-per-frame.txt`：从点开 Ash 起逐帧（rAF）记 Ash-N 行的 y、x、transform，
   与小牌中心减行中心的差（`badgeOff`），三次运行每帧都是 −0.51 px，包括行在移动的那些帧。
   所以无论哪一帧，小牌都是垂直居中的；只有跨帧读两个盒子才会读出 1 px 以上的差。
2. **点开之后的运动是官方行为，段 B 没有改它。** 点开收起的 Ash 会选中推荐难度，列表随之居中滚动
   （`Carousel.cs:969` `ScrollToSelection()`），面板位置每帧向目标阻尼（`Carousel.cs:996-997`，半衰期 50 ms）。
   本仓同样实现：`SongSelect.svelte` 的触发 1 → `flushScrollToSelection` 与 `stepDamping`。
   `probe-A-vs-B.txt`：在 `e3c99376`（段 B 之前）与 `f064d762`（段 B 并入）上各跑 ×8，运动时长都是 685–750 ms，
   终点相同（点开路径停在 y = 399.94，刷新后已展开的路径停在 314.94），小牌偏移都是 −0.51。
   没有多出的揭示滚动、面板位移或布局。
3. **段 B 之前就有这个竞态。** `probe-A-vs-B.txt` 里 A 的第 6 次：读盒时距运动开始 189 ms，行在 y≈214–274，终点是 399.94；
   那一次两次读数落在同一帧里（读窗 37 ms，rAF 采样显示中间没有新帧），差值仍是 −0.51，所以没有红。
   用例只是靠「读窗里刚好没有新帧」才过的。
4. **本机复现。** 本机不加干预 ×10 全过（`local-226-before-x10.txt`）：本机的 8 个 `expect` 往返就要 0.6–1.9 s，读盒时运动早已结束。
   CPU 节流（`Emulation.setCPUThrottlingRate` ×4）也不红：节流同样拖慢了用例自己的读数，读盒更晚。
   改用「只放慢页面的动画时钟」：rAF 时间戳、`performance.now()`、`document.timeline.currentTime` 在进到选歌页后同乘 0.25，
   效果是读盒时行还在动、读窗里隔着帧，也就是远端的样子。用例体逐字照抄 :226（`g43v-red.spec.ts.txt`），
   结果 ×5 红 3（`repro-before-x5.txt`：「垂直居中」2.77 / 1.45 / 1.40 px，断言与症状同远端）。

## 段 B 在远端为什么让它从 0/5 变成 3/5

本机量不出这一项：A、B 本机不加干预都是 0 红；本机的 CDP 往返比远端慢得多，读盒落在运动之后。
可以确定的是，段 B 没有改几何和运动（依据 1、2），只可能改了**时序**：在点开 Ash 到读盒的这段时间里，段 B 新加了主线程上的工作。
`probe-tip-sounds.txt` 记的是这段时间里界面音效日志（`window.__owUiSounds()`）的触发，时刻相对行开始运动（ms，工作树构建，含段 B）：
点开 Ash 的那一下是 −55…−36 ms 的 `carousel-panel:set`（悬停）、`cursor-tap`、`carousel-activate:set`（E3 激活音）；
运动途中面板从静止的指针下滑过，Chromium 补发 `pointerenter`，又响 `carousel-panel:beatmap` / `carousel-panel:set` 悬停音（−1、+59、+285 ms）。
除了 `cursor-tap`，这些都是段 B 新加的入口（`activate()` 的 `sounds.activation`；行与集合面板上的 `use:hoverSounds`）。刷新后每个样本第一次用到时，
在主线程上合成 PCM（`uiSamples.ts:182-188`）并建 `AudioBuffer`（`uiSounds.ts` 的 `#buffer`），正好落在运动的这 0.7 s 里。
远端 CPU 更慢，这些工作让用例读两个盒子的往返更可能跨过一帧（远端帧间隔约 21 ms）。这是推断：本机量不出各处的耗时差，不下「就是这一处」的结论。
它们都是官方也有的音效（出处见段 B 的规则表），不该为一条用例去掉；用例本身不该依赖读窗里没有新帧。

## 修法（只改用例）

读四个盒子之前先 `await quiet(page)`（`tests/helpers/songSelect43v.ts`：滚动位置与每个面板位置连续 20 帧不变），
即本 spec 每次点击之前已经在用的「等列表静止」。`settle`（43m）只看 scrollTop，看不到面板阻尼，不够用。

- 复现副本加同一行（`G43V_FIX=1`）：×10 全过（`repro-after-x10.txt`；同一副本改前 ×5 红 3）。
- 真实用例改后：:226 ×10 全过（`local-226-after-x10.txt`）；全文件 13 条全过（`43v-full-after.txt`，同一次运行另含 3 条探针，合计 16 passed）。
- `npm run check`：9018 / 9018，exit 0（`check.txt`）。
- 产品代码没动，所以没有跑 `tests/44b-*.spec.ts`，也不需要 impeccable。

## 复现

```
# 构建两个提交的副本（git archive 到 .tmp/g43v-a-mut、.tmp/g43v-b-mut），按副本构建跑探针：
node tools/local/e2e.mjs g43v-a <端口> --from .tmp/g43v-a-mut --gpu tests/g43v-probe.tmp.spec.ts --repeat-each=8
# 慢时钟复现（工作树构建）：
node tools/local/e2e.mjs g43v <端口> --gpu tests/g43v-red.tmp.spec.ts --repeat-each=5            # 改前
G43V_FIX=1 node tools/local/e2e.mjs g43v <端口> --no-build --gpu tests/g43v-red.tmp.spec.ts --repeat-each=10
```

两个一次性 spec 已从 `tests/` 删除，原文存为 `g43v-probe.spec.ts.txt`、`g43v-red.spec.ts.txt`；用时去掉 `.txt` 放回 `tests/`，文件名加 `.tmp`。
`probe-tip-per-frame.txt` 出自探针的第一版（逐帧打印行的 y / x / scroll / 小牌偏移 / transform），之后的版本改为每次一行摘要。
