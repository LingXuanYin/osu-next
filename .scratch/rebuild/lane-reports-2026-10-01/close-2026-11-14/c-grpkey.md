# c-grpkey：244 分组面板的键与语言无关

分支 `impl/c-grpkey`，基于集成分支 `0b5fa826`。证据在同名子目录 `c-grpkey/`。

## 核对

票面说法与代码相符：`songSelectFilter.ts` 的 `groupRows` 把 `t(...)` 出来的标题文字直接当 `SongSelectGroup.key`，`songSelectCarousel.ts` 的 `groupItemKeyOf` / `setItemKeyOf` / 难度项键都用它拼，`SongSelect.svelte` 的 `expansion.groupKey`、`ScrollFocus`、随机候选的 `group` 也用它。换语言后 `groups` 重算，`lastPlayed` / `favourites` / `source`（无来源）/ 字母分组的「其他符号」四类桶的键随语言变，整排项键换掉（先红现场：切语言期间 16–18 个面板节点进入 `data-panel-expiring`）。

官方对照：`GroupDefinition(int Order, LocalisableString Title)` 是 record、标题是 `LocalisableString`，换语言就地换字，身份不动。

## 改动

- `SongSelectGroup` 加 `title`（显示文字，随语言），`key` 改成与语言无关的身份：
  - `lastPlayed` / `dateAdded`：`date:<官方 order>`（`date:0` 今天…`date:151` 5 个月以前）；`lastPlayed` 的「从未游玩」为 `date:never`；
  - `favourites`：`fav:yes` / `fav:no`；
  - `source`：`src:<来源名>`，无来源为 `src:none`（来源名恰好叫「Unsourced」也不会撞）；
  - 字母分组：`0-9`、`A`..`Z` 本身（不随语言），「其他符号」为 `other`；
  - bpm / difficulty / length：区间名不随语言，沿用原值（标题 = 身份）。
- `GroupItem` 加 `title`；`SongSelect.svelte` 标题行画 `item.title`，`data-group-key` 仍是身份。
- 同一 `order` 的桶仍按标题字符串排（原行为不变：同序号的桶标题都不随语言）。

## 先红 / 改后

- 单测 `src/screens/songSelectGroupKey.test.mts`（15 条）：改前 10 条红（`244-unit-red.txt`），改后全绿（`244-unit-green.txt`）。
- 端到端 `tests/244-group-panel-key-language-stable.spec.ts`：三种分组 × top / deep 两种站位 = 6 条，×3。判据：标记元素仍是同一个、MutationObserver 记录全程无面板节点被摘除且无 `data-panel-expiring`、选中难度 / 展开 / scrollTop 不变。
  - 先红（旧实现 + 新 spec，远端 c-grpkey-red244-2，`0db34807`）：18 failed，全因「没有任何面板进入退场」（Received 16 或 18）。
  - 改后（`20182d0b`，c-grpkey-green244-2）：18 passed。
  - 第一版 spec 的 deep 站位在 header 被虚拟化卸载后读它，红绿两边都报「element(s) not found」，红不是因为缺陷；已改成 deep 不读 header，用重跑的红绿为准（`c-grpkey-red244-1` / `green244-1` 弃用）。
- 既有测试：把「读标题文字」的断言从 `.key` 换成 `.title`（i18n33b、songSelectFilter、LastPlayed、Order），favourites / lastPlayed 的身份断言换成新 id；`songSelectTraversal.test.mts` 夹具补 `title`。

## 回归与检查

- 远端回归（`253b5fb6`，c-grpkey-reg244-1，14 个 spec：33b、43g、43m 两份、43o、137、129、43y、43f、120、43n、43c、43l、34d）：210 passed、1 failed（`regression-remote.txt`）。唯一红是 `43m-c-global-selection:546`（E11a，「全局选中 = 轮播选中」）。该用例不开分组（groupKey 恒为 null，本改动不经过），在 14 份 spec 的重负载块里出现一次；同一用例 ×6 复跑：基线 `0b5fa826` 6 passed、改后 `20182d0b` 6 passed（`e11a-rerun.txt`）。判为负载下的偶发，不归本票。
- 并入集成分支 `07713b7f` 后 `npm run check` 退出 0（单测 9851/9851 全绿，末尾 20 行在 `check-tail.txt`）。
- impeccable `detect --json src/screens/SongSelect.svelte`：`[]`（零发现）。本票不改版式 / 样式：标题行渲染的文字与改前同一份，所以没有截图三轮。

## 受影响面

用到分组 / 分组标题 / `groupRows` 的 spec：33b、43c、43f、43g、43l、43m（键盘遍历、全局选择）、43n、43o、43y、120、129、137、34d。

## 旁支

- `tests/33b-i18n.spec.ts:332-334` 为「换语言整排换键、旧面板 200 ms 退场」加的 `data-panel-expiring` 等待是这个缺陷的症状绕行；现在原因已修，那条等待可以拿掉（本票未动，该文件不在范围内）。
