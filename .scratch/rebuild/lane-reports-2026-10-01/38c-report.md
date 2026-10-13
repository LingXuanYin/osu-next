# 38c 关票报告（2026-10-13）：点唱机在 `<audio>` 取流之前撤销 blob URL

> 票面：[`issues/38c-jukebox-blob-revoke.md`](../issues/38c-jukebox-blob-revoke.md)（DEBTS **D88**）。
> 实现：haiku 子 agent（12:10–14:32）。审查、复核、报告：leader。证据在 [`38c-evidence/`](38c-evidence/)。

## 改了什么

- `src/shell/jukebox.ts`（+23/−1）
  - `JukeboxAudioHost.createElement` 的返回类型补 `removeAttribute(name: 'src')` 与 `load()`。
  - `#teardownElement()`：有元素时依次 `pause()` → `removeAttribute('src')` → `load()`，撤销 URL 仍排在最后。注释写明顺序与 `ERR_FILE_NOT_FOUND` 的成因。
  - `#startTrack` 里「加载期间被取代 → 直接撤销」那条分支：只加注释（此时还没有元素引用这个 URL）。实现方另指出，这道代号检查与上一道之间没有 `await`，当前实现下走不到，属于防御性代码；代码保留。
- `src/shell/jukebox.test.mts`（44 条，+3）：假元素记录 `src` 与调用日志，假宿主记录每次撤销时「仍把该 URL 当 `src` 的元素数」。新增三条：换首时的精确顺序 `pause, removeAttribute:src, load, revoke:<url>` 且撤销时持有数为 0；`stop()` 同样顺序；加载期间被取代的那首不建元素、不撤销。
- `tests/38c-jukebox-next-plays.spec.ts`（新）：从选歌页点行三次、浮层「下一首」一次、再点一行一次，每次断言：浮层标题与「暂停」；最后一个调用过 `play()` 的 blob `<audio>` 是新对象、持有 `src`、未暂停；它的 `currentTime` 在页面时钟 ≥300 ms 间隔内严格增长；更早的元素 `src` 已摘、已暂停。观测靠 `addInitScript` 包 `HTMLMediaElement.prototype.play`，不改产品文件（点唱机的元素不挂 DOM）。
- 未改：`BackgroundLayer.svelte`、`tests/43c-layout-seams.spec.ts`（与 HEAD 逐字节相同）、两份 Playwright 配置。

## 验证

负载一律 `OW_02C_LOAD="cpu:6,jank:400/200/0.5"`，HEAD 版 43c 三条 × `--repeat-each 10` = 30 次，注入沿用 `.tmp/02c-harness/` 的副本方式（入库的 spec 不带注入）。

| 检查 | 结果 | 直接 / 间接 |
| --- | --- | --- |
| 修复前（原始产品）诊断收集 | **30 次里 14 次**出 blob 媒体 `ERR_FILE_NOT_FOUND`（7 次可见为失败，7 次藏在超时里） | 直接 |
| 修复后（工作树）诊断收集 | **0/30**，console 错误 0、失败请求 0；26 过 4 超时 | 直接 |
| 拔线 M1（删释放两步，副本） | **11/30** 重新出现 | 直接 |
| leader 从原始 JSON 重数 | 14 / 0 / 11，与实现方逐数一致，三组负载档位相同（[`leader-recount.txt`](38c-evidence/leader-recount.txt)；原始数据 `diag-*.jsonl`） | 直接 |
| leader 核对「修复后」跑的是哪份字节 | 三组的打包名各不相同；leader 在最终工作树上重新构建，产物 `index-AgOgJOTU.js` 与「修复后」那组一字不差（[`leader-bundle-hash.txt`](38c-evidence/leader-bundle-hash.txt)） | 直接 |
| 单测拔线 M1（删释放两步） | 44 条里 2 条红：两条顺序断言 | 直接 |
| leader 单测变异 LM1（不删，只把撤销挪到释放之前） | 同样 2 条红，`actual` 正是颠倒后的顺序（[`leader-mutation-reorder.txt`](38c-evidence/leader-mutation-reorder.txt)） | 直接 |
| 换首照常响：新 spec，修复后空闲 | 实现方 3 次各 1 过；**leader ×5：5/5 绿**，25 次换首，点击到新元素开播 157–248 ms（[`leader-next-plays-x5.txt`](38c-evidence/leader-next-plays-x5.txt)） | 直接 |
| 换首照常响：负载下 ×3 | 3/3 绿，点击到开播 1.0–3.2 s | 直接 |
| 新 spec 的判别力 | 变异 M-a2（去掉 `await element.play()`、旗标照旧）红在第一次换首的「未暂停」；M1 红在「更早的元素 src 应已摘掉」 | 直接 |
| 回归：`43c-*`、`shell-toolbar-jukebox`、`05b-*`、`43d-*` | **130/130**（含 `05b:589`、`05b-routing:59`、`43d:345`），16.0 分钟（[`regress.txt`](38c-evidence/regress.txt)） | 直接 |
| `npm run check`（leader 在最终字节上重跑） | 退出 0：svelte-check 1089 文件 0 错 0 警，单测 2116/2116 | 直接 |

负载下 43c 自身的可操作性等待会超时（修复前 13–15 次、修复后 4–6 次），本票没动这些等待；诊断收集器不依赖用例走完，所以次数按收集器计。

## 第 4 条：`BackgroundLayer.svelte` 的 `<video>`——走不到，未改

`src/App.svelte:488` 只把 `backgroundBytes` 传给 `<Gameplay>`，没有 `videoBytes`；`Gameplay.svelte:160` 默认 `videoBytes = null`；于是 `BackgroundLayer.svelte:66` 的 `showVideo` 恒为假，`<video>` 分支与它的 URL 撤销从产品入口根本到不了（leader 读码确认）。实现方的探针用两份带 `Video` 事件的谱面在同一负载下循环 8 轮，`gameplay-background-video` 每轮计数都是 0（[`item4-probe-load.txt`](38c-evidence/item4-probe-load.txt)，探针源码存档为 [`item4-bgvideo-probe.spec.ts.txt`](38c-evidence/item4-bgvideo-probe.spec.ts.txt)）。

这暴露的是更大的缺口：**背景视频从未接进游玩**。37 号票标了 ✅，验收框却全是空的，也没有任何 spec 走过 `gameplay-background-video`。登记 **D99**，开 **37b**；D88 的「另一处」并进 37b，接线时按本票同一契约（先让元素放掉 `src`，再撤销）做。

## 残留与新登记

1. **D100 → 38e**（新开）：`#teardownElement()` 不复位 `#playing`，换首的加载窗口里浮层显示「暂停」而没有元素在播（上面实测 157–248 ms，负载下 1–3 s）；且 `pause()` 不递增 `#generation`、`#startTrack` 加载完成后不看 `#userPauseRequested`，所以用户在这个窗口里按的暂停会被随后的 `play()` 覆盖。前半是实测，后半是读码推断（路径 leader 确认可达），38e 第一步用单测证实。
2. 空闲时的原始错误率没有测，只测了负载下的触发率；空闲回归 43c 3/3 无错，一致但不是比率。
3. `<img>` 背景走同一种「清理函数里撤销」写法；8 轮探针没有网络失败，但探针用的是 8 字节假 PNG（解码失败的 `error` 事件来自假图本身）。随 37b 一并看。
