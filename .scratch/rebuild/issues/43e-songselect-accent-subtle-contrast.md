# 43e：选歌页把浅色文字令牌当背景用 → 选中行 / 激活标签文字不可读（追加票）

**Status:** done

**阻塞**：**43b**（同一文件 `src/screens/SongSelect.svelte`；43b 只改注释，关票后释放）。**43c 排在本票之后**（同一文件）。
**性质**：可读性缺陷（用户可见），不是 parity 收敛。**起因**：DEBTS **D63**（2026-10-05 43b 测量轮看图发现）。

## 现象（leader 已复核计算与截图）

- `--accent-subtle` = `hsl(var(--accent-h) 45% 88%)`（`src/app.css:87`，`--accent-h: 268`）是**不透明的浅紫**，
  在 `MenuTipDisplay.svelte:92`、`JukeboxPopover.svelte:218/264` 里当**文字色**用。
- 选歌页两处把它当**背景**用，而文字是近白的 `--text-primary`（`--gray-50` = `hsl(245 24% 96%)`）：
  1. `.ss-row.active`（`SongSelect.svelte:2059-2061`）：`background: var(--accent-subtle, rgba(140, 120, 255, 0.16))`。
     WCAG 对比度：标题 **1.29:1**、副行（`--text-muted` = `--gray-400`）**2.32:1**（AA 正文要求 4.5:1）。
     同一声明的**回退值**是 16% 淡染（叠在暗底上约 14.3:1）⇒ 作者意图是淡染，令牌被误用。
  2. `.ss-tab.is-active`（`:2330-2334`）：`linear-gradient(165deg, var(--accent-subtle, #6b6099), var(--accent, #8c78ff))`
     ——回退值 `#6b6099` 是深紫，令牌却解析成浅紫 ⇒ 渐变的起点一端同样压住白字。
- 证据：`<shared-evidence>`
  （首行「43b Visual Artist — …」与右栏「详情」标签几乎看不清）。自 `3b7d9e0`（2026-09-10）起即如此。

## 要建什么

1. 两处背景改成**符合作者意图**的取值（选中行 = 暗底上的淡染；激活标签 = 深→主色渐变），
   优先用已有令牌或其回退值，不新增全局令牌；若必须新增，写明理由。**不改** `--accent-subtle` 本身
   （它在别处当文字色，用法是对的）。
2. 全仓再扫一遍：除这两处外，没有别的地方把 `--accent-subtle` / `--hud-accent-subtle` 当背景压在浅色文字下
   （2026-10-05 leader 扫过：只有这两处；实现方复核一次）。

## 验收条件

1. 对比度（按 computed style 算，写出算式）：选中行标题、副行，激活标签文字，均 **≥ 4.5:1**。
2. 视觉循环 ≥3 轮（改 → 截图 → 用能读图的模型亲眼看 PNG → 再改），预测先落盘，PNG 入
   `<shared-evidence>`；至少 1920×1080 与 1280×720 两档，含选中行与「详情」/「排行榜」两种激活态。
3. 拔线对照：槽位副本里恢复原背景 ⇒ 对比度断言红。
4. 回归：同 43c 第 5 条清单（`tests/05b-*.spec.ts`、35b、35c、library-management、shell-toolbar-jukebox）；`npm run check` 退出 0。

## 红线

- 只改这两处背景（与必要的注释）；不顺手动列宽、列序、筛选栏（那是 43c）或详情内容（43d）。
- DEBTS / README / 票面由 leader 落，实现方只给可粘贴文本。

## 关票记录（2026-10-05，leader）

- 改动：`.ss-row.active` → `color-mix(in srgb, var(--accent) 16%, transparent)`；`.ss-tab.is-active` → `linear-gradient(165deg, var(--accent-strong), var(--accent))`。原回退渐变 `#6b6099→#8c78ff` 文字下最差 ≈3.55，**同样不达标**，故「要建什么」1 的「优先用回退值」对标签不可行，改用同族已有令牌（不新增全局令牌）。
- 验收 1 ✅（口径：文字自身 Range 矩形覆盖的渐变最差点——WCAG 读法；`--accent-h` 在产品里固定 268（`src/app.css:86`），余量是确定值不是噪声）；2 ✅（3 轮，r2 / r3 无渲染改动、如实记录）；3 ✅；4 ✅。
- 未处理、不在本票范围：设计稿的选中态是描边 + 外发光（`design/screen-song-select.html:845-848`），归 43c / 43d 的重排。
- 偏离：实现方以 opus 运行（sonnet / haiku 别名返回 422）。DEBTS：承接方 = 43e 的只有 D63，已核销；角色式承接行 D33 / D35 / D37 / D38 所述文件本票未触及。**✅ 关闭。**
