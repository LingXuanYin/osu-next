# 65：收尾批次实现方报的测试仪器问题（5 条）

**Status:** needs-triage

**类别建议**：bug（测试仪器） · **区域**：测试
**来源**：收尾批次段 c-ins1、c-set1、c-osu1（2026-11-14）实现方回报

## 各条

**(a) 32c B 进场动画取样晚于进场结束**（c-set1）
- `tests/32c-settings-drawer.spec.ts:149-159` 用 `expect.poll` 在 600 ms 进场窗口里读 `getAnimations()`；冷启动或负载下第一次取样已晚于进场结束，读到空列表。失败 trace 里打开抽屉之前点主菜单「开始」就用了 1259 ms。整份单跑 25/25，整批里偶发红。
- 实现方建议：点击之前包一层 `Element.prototype.animate`，记下抽屉那次传入的 `duration`（Svelte 5 css 过渡走这个调用，`svelte/src/internal/client/dom/elements/transitions.js:466`）。

**(b) 35c ① 分不出 `handleHideRow` 的重选分支**（c-ins1）
- 把重选改成取最后一个、或隐藏后不重选，① 都是绿的；探针读到的全局选中已经是 m1，`src/screens/SongSelect.svelte:2325` 的分支没走。推断是单集合筛选回落（`:2067-2081`）先动了手，没有实验证实。
- 要守住得给 ① 的夹具加第二个集合；`tests/35c-selection-fallbacks.spec.ts:286-290` 的作者注释写过不要加长夹具。官方依据：重选规则 `SongSelect.cs:618-633`，单集合选中 `BeatmapCarousel.cs:519-565`。

**(c) `dispatchRealtimeInputUntilTimedIn` 的超出量含协议往返**（c-ins1）
- `tests/helpers/gameplayReady.ts:440`；负载下大概率同 47l 那样红。还在用它的：`tests/17d-osu-stacked-press.spec.ts:169`、`:181`，`tests/24b-challenge-mods.spec.ts:277`。可换成 `tests/helpers/osu17b-fixtures.ts` 里的 `pressKeyInPageAt`。

**(d) 28b-2 E10 偶发读数不足**（c-ins1）
- `tests/28b-2-music-duck.spec.ts:538`：本机无负载全文件 5 次里红过 1 次（「读到至少两条读数」，读到 1 条），没查。

**(e) 46a-a11y :393 偶发红**（c-set1）
- 选歌页焦点环用例，c-set1 分支单跑 3 次 1 红，基线副本 2/2；红的那次 trace 是页面主线程卡住、元素其实在。样本小，先看远端全量。
