# 242：43g「立即居中」判据分不开两条路径；43g:425 衰减率读数偶发红

**Status:** done

**类别**：bug（测试判别力 / 偶发） · **区域**：选歌页谱面列表滚动 / tests/43g
**来源**：240（c-43g，2026-11-19）旁支，见 `close-2026-11-14/c-43g.md`。

## 现象

1. 去掉 `SongSelect.svelte:1327` 的整条立即居中，43g:424/425 仍然全绿。原因是 `offsetScrollPosition`（`SongSelect.svelte:1112-1118`，对应官方 `Carousel.cs:899-902`）在键盘焦点项的 Y 变化时会把滚动平移，写出的位置和立即居中一样（590），所以这条用例分不清是哪条路径在起作用。
2. 43g:425 的衰减率 k 读数偶发红：本机 `--gpu` 三次里红两次（0.00871、0.00837，公差 0.001），远端 `<pruned>` 红一次（0.01094，公差 0.0009）。公差按帧时间戳抖动 25% 设定，而读数取的是滚动事件的时间戳。

## Agent Brief

**Category:** bug
**Summary:**
1. 给「立即居中」补一个能判别的起点：选中行不在居中线上，且 `userScrolling` 为假。要求去掉 `:1327` 的立即居中时这条用例红，去掉 `offsetScrollPosition` 时不红，反过来另一条路径同理。
2. k 的读法改成按渲染帧时间计算（trace 帧时间，或 rAF 时间戳），不用滚动事件时间戳；公差的依据写明，不放宽。

两项都只改 `tests/43g-songselect-carousel-scroll.spec.ts`，不改产品。
**Acceptance criteria:**
- [ ] 变异读数写进报告：去 `:1327` 立即居中红、去 `offsetScrollPosition` 不红（远端各 ×3）。
- [ ] 43g 整份远端 ×5 全绿，本机 `--gpu` ×3 全绿；`npm run check` 退出 0。

## Comments

- 2026-11-19 leader 关票：并入集成分支 `dba4b1e6`。c-43gk 做完，并入 dba4b1e6。43g 新增两个起点分别对立即居中与 offsetScrollPosition 有判别力（变异各 3/3 红）；:425 改按帧时间读，公差收紧到 0.00022。43g 远端 ×5 绿。报告 close-2026-11-14/c-43gk.md。
