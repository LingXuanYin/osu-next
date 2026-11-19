# 266：过渡屏元数据块淡入走主线程，早段卡顿时与两侧卡片错位（复查 N1 残余）

**Status:** done

**类别**：bug（观感 parity） · **区域**：过渡屏（PlayerLoader）
**来源**：247（c-loader，2026-11-19）旁支，见 `close-2026-11-14/c-loader.md`「旁支」一节，证据在 `c-loader/247/`。

## 现象

模块复查 N1：247 修完后，元数据块先于两侧卡片出现的情况，从 6 次里 3 次降到 1 次，没有归零。原因是元数据淡入由主线程推，两侧卡片走合成器，过渡屏早段只要停 100 ms 以上，就会错位一次。

## Agent Brief

**Category:** bug
**Summary:** 照 `src/screens/loader/loaderSideTracks.ts` 的做法，把元数据淡入挪到合成器上，曲线和时长不变。先红：在过渡屏早段人为让主线程停 150 ms，元数据块与卡片的相对时序仍与官方一致。
**Acceptance criteria:**
- [ ] 先红改前红、改后绿（远端 ×5）。
- [ ] 16b 系、247、141、36c 远端全绿；`npm run check` 退出 0。

## Comments

- 2026-11-19 leader 关票：并入集成分支 `b9f7986b`。报告 close-2026-11-14/c-loader2.md；先红改前 ×5 红、改后 ×5 绿，截图三轮。
