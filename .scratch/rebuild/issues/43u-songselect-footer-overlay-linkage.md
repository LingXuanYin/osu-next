# 43u：页脚浮层与页脚的官方联动，以及两个浮层的进出动效

**阻塞**：**43r**（同一文件 `src/screens/SongSelect.svelte`，选歌页串行链的末尾）。
**性质**：观感 parity（结构与动效）。**起因**：2026-10-15 leader 审 43j 第二阶段，DEBTS **D172**、**D173**、**D174**（现象与官方出处都写在这三行，本票不重复）。

## 要建什么

1. **页脚与浮层的联动（D172）**，照官方 `ScreenFooter.RegisterActiveOverlayContainer` / `clearActiveOverlayContainer`（`osu.Game/Screens/Footer/ScreenFooter.cs:244-329`）：
   - Mods 浮层打开时，排在 Mods 按钮之后的 Random、Options 按钮下沉隐藏；浮层的页脚内容在 60 ms 后接上（`:282`）。关闭时按钮回到原位（`:301-314`）。
   - 页脚画在浮层之上（`OsuGame.cs:1127`），浮层底边让出页脚高度（`ShearedOverlayContainer.cs:98`）。这样 Mods 按钮上方的摘要条和 Unranked 徽标在浮层打开时一直可见。
   - 浮层的页脚内容照官方 `ModSelectFooterContent`。本站已有的部分，即 43j 的 Ranked / Unranked 盒和摘要条上的分数倍率，开工时要决定是挪进页脚行还是留在原处，写进规则表。
   - 官方还有一个「全不选」按钮（`ModSelectFooterContent.cs:166-169`）；本站现在右键页脚 Mods 按钮也能取消全部。开工时决定是否补这个按钮，并写明理由。
   - Options 弹层不是 `ShearedOverlayContainer`，而是 `OsuPopover`，不走这条联动，保持弹层形态。
2. **进出动效（D173）**：
   - Mods 浮层：各列错开飞入（`ModSelectOverlay.cs:479-537`）、飞出（`:539-577`）。本站的浮层是 43d 定下的固定位置面板，没有官方那种分列。动效照官方的时序与缓动套到本站的卡片网格上，具体怎么套写进规则表。
   - Options 弹层：打开时缩放回 1 + 淡入（`OsuPopover.cs:59-62`），收起时缩到 0.7 + 淡出（`:68-71`）。
   - Options 动作按钮：悬停高光淡入淡出，按下缩到 0.9（4000 ms OutQuint），松开以 OutElastic 弹回（`OsuButton.cs:148-176`）。
3. **Options「隐藏」与「清空成绩」的出现条件（D174）**：
   - leader 先裁定：照官方不列出，还是保留 43d 的禁用写法。裁定连同依据写进本票。
   - 改了的话，`tests/43d-songselect-details.spec.ts:501-553` 照「原值 → 新值 + 理由」改。
4. 动作集合、热键、mod 选择逻辑、logo 淡出（43j）都不变。

## 验收条件

1. 规则表逐行带 `file:line`。每处与官方结构不同的地方（分列、页脚内容的落点），都写出理由。
2. 端到端：
   - 浮层打开时 Random、Options 不可见、不可点，关闭后复原，时序照官方。
   - 浮层打开时，摘要条与徽标的可见区域不被浮层盖住：用元素几何断言，不用截图。
   - 进出动效断言计算样式的过渡参数，并在过渡中间取样。
   - 每条新用例至少被一个拔线变异打红。变异只在 `mut-copy` 副本里做。
3. 视觉循环至少 3 轮，视口 1024×768、1920×1080、2560×1080。预测先落盘。动效在过渡中间截图，leader 亲眼看 PNG。
4. 回归：
   - 43j 第三阶段终稿用过的回归清单；
   - `tests/43j-*.spec.ts`；
   - `tests/43s-songselect-return-jukebox.spec.ts`。
   - 基线用改动前的副本跑同一批，逐文件对照通过数。
5. `npm run check` 退出 0。关票时核销 D172、D173、D174，以及 D182、D183（2026-10-16 追加，见文末「范围追加」）。

## 范围追加（2026-10-16，leader 审 43l 第一阶段时，DEBTS D182、D183）

- **D182：Backspace 清空已选的 mod。**
  - 官方的 `GlobalAction.DeselectAllMods`（`GlobalActionContainer.cs:216`）要同时满足两个条件：Mods 搜索框没有焦点，定制区是收起的。满足时触发页脚的「全部取消」（`ModSelectOverlay.cs:601-610`）。
  - 本站 `src/settings/keybinds.ts:343` 只登记了这个动作，没有接线。
- **D183：Mods 搜索框改成官方的语义。**
  - 搜索框常显（`ModSelectOverlay.cs:189-193`）。`ModSelectTextSearchStartsActive` 只决定打开时聚不聚焦；43l 已经按这个设置做了打开时聚焦，见 43l 票面「裁定（审第一阶段报告后）」第 6 条。
  - 有搜索词时，第一个匹配项被预选并加描边（`:262-280`，`ModPanel.cs:62-75`）。
  - Enter：有搜索词时切换预选的 mod 并全选搜索词；没有搜索词时关闭浮层（`:612-631`）。
  - 本站的「隐藏搜索 / 搜索 mod」按钮是归档时期留下的，官方没有。拿掉它时，改 43d `:282-285` 依赖它的那段，按「原值 → 新值 + 理由」写。
- 验收照本票原有的条件：每一项都要有端到端用例和拔线变异。
