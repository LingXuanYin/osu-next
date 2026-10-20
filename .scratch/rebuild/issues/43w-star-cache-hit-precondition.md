# 43w：43i 的缓存命中用例先等无 mod 结果进缓存，再切 mod（追加票）

**阻塞**：无。**文件**：只改 `tests/43i-songselect-mod-star-rating.spec.ts` 的第二条用例「切回刚算过的 mod 集合命中缓存」（`:297`）。
不碰 `src/`。`SongSelect.svelte` 里有 46a 的在制改动；`songSelectStarRating.ts` 不需要改。
**性质**：测试基建 / 证据可信度。**起因**：DEBTS **D260**（机制、两次失败的出处、官方的计数口径都写在那一行）。
**执行**：haiku max，一段，要用浏览器，排进 leader 的串行通道。

## 要做什么

1. **先复现。** 只在 `.tmp/43w-*` 和一份临时诊断 spec（`tests/43w-diag.tmp.spec.ts`，被 `.gitignore` 第 34 行忽略，收尾时删掉）里改，不动工作树里的正式 spec。
   - 把导入后第一次（无 mod）计算拖慢，例如慢 3 s。做法：用页面已有的 `__ow43iCalculateStarRating` 钩子包一层，里面调 `__ow43iRealCalculate`。`SongSelect.svelte:1142-1167` 的 `calculate` 每次调用时都读这个钩子。
   - 在 HEAD 上，原用例要红在 `:330`，读数是 hits +1。同时读 `startedCount`，证明关 HR 时无 mod 重算了一次。
2. **修。** 在 `:313` 第一次切 HR 之前，等「选中难度的无 mod 键已经在缓存里」成立。
   - 可以用 `cacheSize`（本用例只导入一个难度，楔形和行共用一个跟随方），也可以用 `onEvent` 带 key 的 `resolved` 事件。选哪个，写明理由。
   - 不准加固定等待，不准放宽 `+2`。
3. 把 `:317` 的注释改成说明这一步等的是什么。

## 验收

- **拖慢版**：原用例在 HEAD 上红（hits +1），改后的用例绿。两边各 ×3，每次的读数都列出来。
- **不拖慢**：改后的整份 43i spec ×5 全绿。
- `npm run check` 退出 0。`git diff --stat` 只有这一份 spec。
