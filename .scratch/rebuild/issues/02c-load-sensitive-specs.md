# 02c：门禁里三条负载敏感的用例（测试地基，追加票）

**Status:** done

**阻塞于**：无（只改 `tests/`）。
**性质**：测试稳健性。**起因**：DEBTS **D78**（2026-10-07 另一会话在 `<pruned>` 上的全量基线：三条在争用负载下红、空闲服务器上单独跑两次都绿）。
**优先级**：门禁红会污染每张票的回归判断（同 02b 的理由），排在 43k 之后。

## 三条用例与已知机制

| 用例 | 基线会话看到的机制 |
| --- | --- |
| `tests/05b-main-menu-overlay-gating.spec.ts:904` | `page.mouse.wheel` 不等滚动完成，紧接着就读 `scrollTop` |
| `tests/mods-score-multiplier-e2e.spec.ts:135` | 导入 `dt.osz` 后等的是第一行难度可见，已有的 Nomod 行早就满足；负载下 DT 那一轮实际打在了 Nomod 谱面上（快照：Nomod 有 1,000,000 与 1,230,000 两行成绩，DT 谱面未游玩） |
| `tests/43c-layout-seams.spec.ts:129` | 一条 `console.error`：`Failed to load resource: net::ERR_FILE_NOT_FOUND`，来源未查明 |

## 要做

1. 前两条按机制改成等待真正的前置条件（滚动结束 / 新导入的那一行出现并被选中），不加固定睡眠。
2. 第三条先查明是哪一个资源请求失败（请求 URL、发起方），再决定是产品缺陷（开新票）还是测试环境产物（给证据）。
3. 每条修完在服务器单槽内造负载（与 24f 票面相同的做法：页内忙等注入停顿）串行重复 ≥10 次零红；不改 `playwright.config.ts` 的 `workers: 1`。

## 关票（2026-10-13）

- 第 1 条（05b 滚轮）：本机上是**确定性红**，不是负载敏感（`page.mouse.wheel` 不等滚动落地）。改 `expect.poll`。
- 第 2 条（mods）：机制证实（导入慢时 DT 局打在 nomod 谱面上），改为按文件名等新导入的那一行。
- 第 3 条（43c 的 console 错误）：**产品缺陷**，点唱机在 `<audio>` 取流前撤销 blob URL → DEBTS D88 / [38c](38c-jukebox-blob-revoke.md)。spec 不改、不加放行名单，所以本票的「≥10 次零红」对这一条要等 38c 修好才成立。
- 票外：05b:589 在 Windows 上确定性红 → D89 / [38d](38d-toolbar-rightclick-windows.md)；完美局点击在重负载下漏判定窗 → D90 转永久裁定；`collectPageErrors` 不带来源 URL → D91 / 02d。

