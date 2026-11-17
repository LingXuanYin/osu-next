# 156：28b-2 音乐渐回判据不锚定起点

**Status:** done

**类别**：bug（测试判据） · **区域**：测试 / 音乐压低
**来源**：94 / 96（c-tests，2026-11-17）实现方报告的旁支，见 `close-2026-11-14/c-tests.md`。

## 现象

`tests/helpers/musicDuck28b.ts` 的 `analyzeArrivalRamp` 只检查各读数反推出的起点彼此一致，不检查起点等于触发时刻。整条 OutQuint 平移 0.15 s 后，在读数密的情况下新旧判据都放行。证据：`c-tests/prove28b.txt`、`prove28b2.mjs.txt`。

## Agent Brief

**Category:** bug
**Summary:** 给渐回判据加起点锚定：反推的起点与触发时刻（事件时间戳）之差在一个由读数间隔推出的界内。变异（平移 0.15 s）必须红。
**Acceptance criteria:**
- [ ] 平移 0.15 s 的变异先红；改后本机 ×10、远端 ×10 全绿。
- [ ] 只改测试与 helper；`npm run check` 退出 0。

## Comments

- 2026-11-17 leader 关票：并入集成分支 `d33b1e68`。c-auto：musicDuck28b 新增 startLeadSec 起点锚定，晚侧界取停在 0 那段的间隔 + 20 ms；人造缺陷（压低释放延后 150 ms）远端 9/10 红；正确实现本机 20/20、远端 19/20（那一败是已有的 E2 spread）。E2 spread 与 cutoffRelation 的负载偶发开成 165。
