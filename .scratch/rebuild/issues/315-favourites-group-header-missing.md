# 315：`244-group-panel-key-language-stable.spec.ts:108` 的 favourites 两例间歇红（分组头「收藏」不出现）

**Status:** done

**类别**：bug · **区域**：选歌页分组（Favourites）
**来源**：leader 2026-11-20 在集成分支 `<pruned>` 上的全量远端回归（364 份 spec），失败用例远端复跑 ×3 定性。证据：`<repo>/<gate-dir>/FG-500edc68-*.json`、`RR-500edc68-1.json`。

## Agent Brief

**Category:** bug
**Summary:** 「244 分组方式 favourites（top / deep）：zh → en」在 `<pruned>` 上复跑 ×3 时 6 次里红 4 次，报 `getByTestId('group-header').first().getByTestId('group-header-title')` 找不到、期望「收藏」。其他分组方式全绿。

1. 先判断是产品问题（切到 Favourites 分组后分组头有时不渲染，例如收藏库读取与分组计算的时序）还是用例的前置不稳（收藏还没写进库就切分组）。293 把 Favourites 分组改成了官方形态（数据源是本地收藏库），从那里查起。
2. 产品问题就在原因上修；用例前置问题就让用例等待它真正依赖的状态，不加固定等待。

**Acceptance criteria:**
- [ ] 报告写明原因与证据。
- [ ] `244-group-panel-key-language-stable.spec.ts` 远端 ×5 全绿。
- [ ] 改过的其他 spec 远端各跑一遍，全部通过；`npm run check` 全绿。

## Comments

- 2026-11-20 leader 关票：并入集成分支 `8ce0209de`。报告 close-2026-11-14/c-fav315.md。用例前置不稳（空选补位落点不定，分组头被虚拟化卸载），spec 内修复；远端 ×5 全绿；产品未改。空选补位不选首项另开 317。
