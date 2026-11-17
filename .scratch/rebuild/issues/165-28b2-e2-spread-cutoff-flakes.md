# 165：28b-2 的 E2 spread 与 cutoffRelation 在远端高负载下偶发红

**Status:** ready-for-agent

**类别**：bug（测试偶发） · **区域**：测试 / 音乐压低
**来源**：c-auto（153/156/154，2026-11-17）的旁支，见 `close-2026-11-14/c-auto.md`。

## 现象

`tests/28b-2-music-duck.spec.ts` 远端高负载时偶发红：E2 spread 0.061（`c-auto/156/remote-green4-1.txt`），另有一次 `cutoffRelation 764 > 435`。156 新加的起点锚定在同一批里是绿的。

## Agent Brief

**Category:** bug
**Summary:** 两条断言的界是写死的，没有跟着本次运行实测的读数间隔走；按 `tools/local/README.md`「不固定 vsync 源」的原则，从实测间隔推出界。不放宽对真实退化的判别力：人为把渐回时长改成 1.5 倍，仍然要红。
**Acceptance criteria:**
- [ ] 远端在 16 个忙等进程的负载下跑 ×20，全绿；人造缺陷仍红。
- [ ] 只改测试；`npm run check` 退出 0。
