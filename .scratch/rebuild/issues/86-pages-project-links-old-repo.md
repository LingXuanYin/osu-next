# 86：Pages 构建里，设置页「了解 osu!web」「报告问题」指向旧仓（公众 404）

**Status:** done

**类别**：bug · **区域**：设置 / 发布
**来源**：收尾批次段 c-pages（2026-11-15，80）实现方回报

## 现象

`src/settings/SettingsScreen.svelte:112` `PROJECT_URL = '旧仓地址'`，设置页「了解 osu!web」（`:784`）与「报告问题」（`:795`）都拼这个地址。80 号票走路线 3：源码仓保持私有，只有构建产物发到公开站点仓。Pages 访客点这两个按钮会得到 GitHub 404。

## 证据

- c-pages 报告 `.scratch/rebuild/lane-reports-2026-10-01/close-2026-11-14/c-pages.md`「范围外发现」。

## Comments

### 分诊（2026-11-15，leader）

## Agent Brief

**Category:** bug
**Summary:** Pages 构建（`npm run build:pages`）里不渲染这两个指向旧仓的按钮；普通构建与 dev 不变。

**Current behavior:** 两个按钮在所有构建里都渲染，目标是旧仓。

**Desired behavior:**
- 新增一个只在 Pages 构建打开的开关（纯函数解析 + 常量，只有字面量 `true` 才生效；`.env.pages` 里打开），Pages 构建下这两个按钮不渲染，设置搜索也搜不到它们。
- 普通构建、dev 里这两个按钮照旧。
- 不改 `PROJECT_URL` 的值，不新增指向公开站点仓的链接（公开仓只放构建产物，不收问题）。

**Key interfaces:** `SettingsScreen.svelte` 的两个按钮与设置搜索索引；`.env.pages`；`tools/check-pages-dist.mjs`（可加一条：Pages 产物 JS 里不出现旧仓地址）。

**Acceptance criteria:**
- [ ] 先红：开关解析的单测（用 vite `loadEnv('pages')` 读真实 `.env.pages`）。
- [ ] `npm run build:pages` 的产物里搜不到旧仓地址；普通 `npm run build` 的产物里仍有。
- [ ] Pages 子路径下浏览器验收（`tools/local/pages-shot.mjs`）：设置页里没有这两个按钮，搜「报告」「report」无结果；其余设置项照旧。
- [ ] `npm run check` 退出 0。

**Out of scope:** 设置页其它按钮；普通构建的行为；公开站点仓的内容。

- 2026-11-15 leader 关票：并入集成分支 `e92cb2fd`。src/settings/projectLinks.ts 开关（.env.pages 打开）：Pages 构建里「了解 osu!web」「报告问题」不渲染、设置搜索搜不到；普通构建与 dev 不变。PROJECT_URL 就地写成对 import.meta.env 的比较，压缩器才能把旧仓地址从 Pages 产物里折掉；tools/check-pages-dist.mjs 新增检查，Pages 产物已无该地址。先红 projectLinks.test.mts；Pages 子路径验收 13/13、普通构建对照 11/11。报告同 c-set3.md。
