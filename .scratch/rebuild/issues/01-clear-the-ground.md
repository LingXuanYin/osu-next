# 01: 清场：删除归档实现，立起可构建的空壳

**What to build:** 把工作树从「归档实现」状态变成「可以从零重建」的状态：删掉 `src/` 与 `tests/` 下的归档实现，
留下一个能构建、能跑测试、能在浏览器里打开的最小 Svelte + Vite 应用外壳。

**为什么先做这件事**：归档代码留在树里，每个后续 agent 都会误以为那是要保留的设计，而 spec 明确
「这是重建，不是修复」、「允许从归档搬运，但每次搬运都必须是显式决定」。删掉之后，搬运只能通过
从 tag 显式取用发生，约束就从纪律变成了机制。

参照 [spec](../spec.md)。官方参照树 `$OW_REF_ROOT/osu` 已 detached 在 `b11b274d`，**必须只读**（并发时任何 `git checkout`/`switch`/`reset`/`stash` 都会把树从其他 agent 脚下抽走；用 `git show pinned-b11b274d:<path>`）。归档实现在 tag `archive/2026-09-06/restart-baseline`（= `bd291d0`），要搬运时用 `git show <tag>:<path>` 取——**每次搬运都必须是显式决定**。

**Blocked by:** None (can start immediately)

**Status:** done

- [ ] `npm run build` 成功产出 `dist/`
- [ ] `npm run check` 通过（含 `check-style-blocks`）
- [ ] `npx playwright test` 通过：至少一条烟雾测试打开页面、断言外壳可见、且**收集到的 console error / pageerror 为空**
- [ ] 归档可通过 `git show archive/2026-09-06/restart-baseline:<path>` 完整取回（在 PR 描述里验证一条路径即可）
- [ ] Playwright 配置保持 `workers: 1` 与 `--host 0.0.0.0`（前者因 timing 敏感用例会在多进程抢 CPU 时假失败，后者因默认只绑 `::1` 会挤掉局域网验收实例）
