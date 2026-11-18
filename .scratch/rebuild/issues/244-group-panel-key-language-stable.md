# 244：分组面板的键带着分组标题文字，换语言时整列表换键重建

**Status:** done

**类别**：bug（观感 parity / 性能） · **区域**：选歌页分组
**来源**：241（c-flk，2026-11-19）旁支，见 `close-2026-11-14/c-flk.md` 与 `c-flk/36c-evidence.txt`。

## 现象

`src/screens/songSelectCarousel.ts` 的 `setItemKeyOf` / `groupItemKeyOf` 用 `groupKey` 拼键，而 `groupKey` 里含本地化的分组标题文字（例如 `lastPlayed` 分组）。换语言后所有分组项和集合项的键都变了：整排旧面板退场 200 ms，新面板淡入，等于列表重来一遍，滚动和展开状态也有风险。

官方 `GroupDefinition(int Order, LocalisableString Title)` 是 record，标题是 `LocalisableString`，换语言不改变身份，只就地换文字。

## Agent Brief

**Category:** bug
**Summary:** 分组身份改用与语言无关的稳定 id（排序 / 分组方式 + 分组序号或语言无关的枚举值），显示文字单独走 i18n。先红：分组模式下换语言，分组面板和集合面板的 DOM 节点不重建（同一元素仍在、没有 `data-panel-expiring`），选中项、滚动位置不变。
**Acceptance criteria:**
- [ ] 先红用例改前红、改后绿（远端 ×3）。
- [ ] 33b、43 系选歌页 spec（43g、43m、43o、137）、129 远端全绿；`npm run check` 退出 0。

## Comments

- 2026-11-19 leader 关票：并入集成分支 `05f7f36f`。c-grpkey 做完，并入 05f7f36f（与实现方 check 9851/9851 同树）。分组身份改为与语言无关的 key，换语言就地换标题文字、不再整列表重建；先红远端 18/18 → 绿。33b 里等 data-panel-expiring 清零的等待现已多余但无害，244 的 spec 守住此缺陷，保留不动。报告 close-2026-11-14/c-grpkey.md。
