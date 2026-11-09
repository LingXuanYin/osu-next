# 39c：皮肤没覆盖到的三处——mania `[Mania]` 段、catch、以及皮肤管理入口（追加票）

**Status:** done

**阻塞于**：39b ✅（2026-09-22 关闭）。
**性质**：追加票，接线波（第 4.5 批）的收尾。
**起因**：39b 关票时由 opus 独立核实指出、leader 裁定拆出。三条都**不是 39b 的回归**，
是 39b 之后仍然没被皮肤覆盖到的地方。全部已登记在 `.scratch/DEBTS.md`（D6 / D7 / D8）。

---

## 一、mania 的 `[Mania]` 段仍然零调用方（39b 验收第 3 条未兑现）

**现状（2026-09-22 leader 实测）**：`grep -rn resolveManiaSkinConfig src/ tests/` 除
`src/modes/mania/maniaSkinConfig.ts` 自身与其单测外**零命中**。解码、精确匹配查询、单测都在，
但生产代码从不调用——**这正是 U14 要修的那个「模块完整但从没被调用」的毛病本身**，
39b 把它原样复现了一遍。

### leader 裁定：所谓「与 07/20 号票裁定字面冲突」不成立

39b 实现方两轮都以「破例会违反既有裁定」为由拒绝接线。**这个理由不成立，别再复述它。**
`src/modes/mania/columns.ts:94-101` 那条裁定的原文是：

> 20 号票**没有裁定必须逐列复刻**官方 `COLUMN_WIDTH`/`SPECIAL_COLUMN_WIDTH` 的具体像素，
> `design/screen-gameplay-hud-mania.html` 头注释显式把 playfield 列布局排除在 07 号票范围外，
> 本仓库**选择**等宽均匀分布……列宽比例是我们自己选的。

它说的是**没有皮肤时我们自己的默认版式怎么定**，通篇没有一句「即便皮肤显式声明了
`ColumnWidth` 也不许读」。默认值是我们选的，与「皮肤给了值要不要用」是两个问题。

### 但实现方的第二个理由是实打实的，本票必须先解决它

> 「要为 39b 破例需要一个**无官方出处的比例缩放方案**，违反红线。」

官方 mania 旧版皮肤的 `ColumnWidth` 是**旧版像素单位**，不是我们这套按画布宽度等分的比例。
直接把数字填进 `columnScreenX` 是错的。

- [ ] **先去参照树把缩放基准找出来**，不要自己造：旧版皮肤是按固定参考高度授权的，
      查 `LegacyManiaSkinConfiguration`（`DEFAULT_COLUMN_SIZE`、是否有参考高度常量）与
      `ManiaLegacySkinTransformer` / mania stage 的缩放路径。**找得到 → 照它实现；
      确实找不到官方基准 → 本条转永久裁定「不读皮肤列宽」并在 `columns.ts` 与
      `maniaSkinConfig.ts` 写清依据，同时把 `resolveManiaSkinConfig` 的零调用方状态
      一并解决（要么用上，要么删掉，不许留着当摆设）。** 两条出口都可接受，
      **唯独不可接受的是再留一个零调用方的模块。**
- [ ] 判定线位置（`HitPosition`）同理。
- [ ] 7K 皮肤配置在 7K 谱面生效、4K 谱面查不到时回落默认——②档单测 + 副本变异证红。
- [ ] 若走「照官方实现」这条路：需要一条云端端到端，用自造 `.osk`（声明非默认 `ColumnWidth`）
      断言真实像素列宽变了，拔线证红。

---

## 二、catch 模式对导入皮肤零响应

**现状（2026-09-22 leader 实测）**：`src/modes/` 下只有 `osu` / `mania` / `taiko` 三个
`skinTextureBridge.ts`，**catch 没有**。`src/modes/catch/CatchPlayfieldRenderer.ts:73`
的 `comboColourTint` 是硬编码四色表，注释写着「本渲染器不读皮肤」。
⇒ 玩家导入 `.osk` 后，catch 的贴图与连击色**一概不生效**。

39b 票面写的「四个 `skinTextureBridge.ts`」**这句转述本身就是错的**，仓库里只有三个；
19 号票头注释（`:4-11`）里确实有「本渲染器不读皮肤」的既有裁定，所以这不是回归。
但 39b 的整个前提是「导入的皮肤真正应用到游玩」，四模式里漏掉一个不能算完。

- [ ] 回参照树确认 catch 皮肤面到底覆盖哪些元素（果实贴图、接盘、连击色），定出范围。
- [ ] 给 catch 建 `skinTextureBridge.ts`（照 osu/mania/taiko 三个的现成形状），
      `comboColourTint` 改读当前皮肤，查不到回落现有四色表。
- [ ] 云端端到端：导入自造 `.osk` 后 catch 的连击色/贴图确实变了，**拔线证红**。
- [ ] 若回参照树后认为官方 catch 就是不吃某部分皮肤，**照官方来并写清出处**——
      但要把 19 号票那条「不读皮肤」的裁定改写成有出处的版本，不能继续只写一句断言。

---

## 三、导入的皮肤没有任何管理入口

**现状**：`src/skin/currentSkin.ts:59` 的 `getImportedSkinName` 与 `:86` 的
`clearImportedSkin` **生产代码零调用方**。后果是玩家可见的两个缺口：

- 刷新页面后设置页**看不出当前在用哪份皮肤**（`importedSkinLabel` 只是组件局部 state，
  刷新即丢，而皮肤本身是持久化的、仍然生效）。
- **导入过的皮肤没有任何界面入口可以撤掉**——想回到默认外观只能清 IndexedDB。

- [ ] 设置页显示当前皮肤名（从 `getImportedSkinName` 读，刷新后仍正确）。
- [ ] 提供「恢复默认外观」入口，调 `clearImportedSkin`，**点完当场生效不需刷新**
      （39b 已做的纹理缓存失效路径要一起走通）。
- [ ] 端到端：导入 → 刷新 → 名字仍在 → 点恢复默认 → 纹理当场变回默认。拔线证红。

---

## 红线（与 39b 相同）

- 不许凭合理推断写官方行为；每个常量/行为都要能指出参照树行号。
- 不许写「怎么错都是绿」的断言。**断纹理/颜色要断真实像素或可验证的资源身份，
  不要断 class / testid / 提示文案**——36b 与 39b 都在这上面栽过。
- 夹具全部自绘自合成，不许用真实皮肤；`src/skin/default/` 下不得出现二进制。

## 已知的、本票**不必**处理的

- `restoreCurrentSkin` 的竞态：生产侧没守卫，晚到的 `notifySkinChanged` 清空 `resolved`
  会让 `skinTextureBridge.ts:71-75` 的 `getSkinTextureSync` 抛错（核实方评估概率低、
  未观察到）。**如果本票动了皮肤切换路径就顺手加守卫**，否则单独记账即可。
