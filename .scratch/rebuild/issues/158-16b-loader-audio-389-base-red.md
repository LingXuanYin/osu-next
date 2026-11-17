# 158：16b-loader-audio:389（Esc 后加载页先卸载，手动时钟）在集成分支上 2/6 红

**Status:** ready-for-agent

**类别**：bug（测试或产品，待查） · **区域**：过渡屏 / 音频退场滤镜
**来源**：c-loader（88/144，2026-11-17）的基线读数，见 `close-2026-11-14/c-loader.md`。

## 现象

`tests/16b-loader-audio.spec.ts:389`「进场中按 Esc，加载页在音频退场走完之前卸载：之后仍由收尾间隔把两个滤镜摘掉」在 `12705094` 上远端 `--repeat-each=6` 2 红 4 绿（`<gate-dir>/c-loader-16b-base-1*`）。c-loader 改后的回归里也红过一次。151 刚改过过渡屏单位与页脚（`--loader-u` 随工具栏逐帧变），c-loader 加了窄视口滚动层，二者都在这条用例改动的邻近。

## Agent Brief

**Category:** bug
**Summary:** 先复现取证：远端 ×20 读失败消息与 `unmount-late` annotation，判明是「没测到要测的相位」（重来三次仍晚）、「收尾间隔真的没摘掉滤镜」（产品缺陷），还是断言读法问题。二分到引入提交（候选：151 `9a4520b0`、124、140 的加载页改动）。产品缺陷就在本票修，测试问题就改测试。
**Acceptance criteria:**
- [ ] 判读与二分写进报告，附远端读数。
- [ ] 修后远端 ×20 全绿；拔线 `d389a-interval-never-finishes` 仍红。
- [ ] `npm run check` 退出 0；16b 全份远端全绿。
