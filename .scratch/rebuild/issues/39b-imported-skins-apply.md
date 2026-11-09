# 39b：导入的皮肤真正应用到游玩——皮肤合成层、谱面皮肤、mania 版式（追加票）

**Status:** done

**阻塞于**：39、15、28b（`SamplePlayer` 此刻归修复轮）、29/38 修复轮（`SettingsScreen.svelte`）。
**性质**：追加票，接线波（第 4.5 批）。**起因**：[2026-09-13 全仓漏接审计](../audits/2026-09-13-wiring-audit.md) U3 / U14。

## 现状（审计方证据；开工第一步对着提交后的树复核）

- `src/skin/import/` 的 `ComposedSkin` / `LegacySkinLayer` / `beatmapSkinLayer`（39 号票，台账标完成）**生产代码里从未被构造**（`new ComposedSkin|setPlayerSkin|composedSkin` 零命中）。
  所有渲染器（四个 `src/modes/*/skinTextureBridge.ts`、`OsuPlayfieldRenderer.ts:139/175/205/300` 的连击色）与 `SamplePlayer`（`SamplePlayer.ts:134` 的 `deps.skin ?? defaultSkin`）都直接读 `defaultSkin` 单例。
- 设置页导入 `.osk` 只解析，然后弹一条提示**原话**"已解析皮肤「X」——应用到游玩画面需要额外的接线"（`SettingsScreen.svelte:66`）。
- ⇒ 导入皮肤后游玩里的纹理、连击色、打击音全部仍是默认外观；谱面自带素材从不覆盖任何东西；票面要求的"三个开关"（谱面皮肤 / 谱面颜色 / 谱面打击音）界面上不存在。
- U14：`src/skin/ini/legacyManiaSkinDecoder.ts`（15 号票）无人 import——mania 皮肤的 `[Mania]` 段（列宽、列间距、判定线位置、计分位置、逐列颜色）从未读取。
- `tests/` 里 `.osk` 只出现在"导入失败提示"那一条。

## 官方出处（审计方给出，实现方复核）

| 事实 | 出处 |
| --- | --- |
| 全局当前皮肤 `CurrentSkinInfo → CurrentSkin` | `osu.Game/Skinning/SkinManager.cs:54-56`、`:120-122` |
| 谱面皮肤三个开关 `BeatmapSkins` / `BeatmapColours` / `BeatmapHitsounds` 默认 true | `osu.Game/Skinning/BeatmapSkinProvidingContainer.cs:13-19` |
| mania 皮肤配置在解析 `skin.ini` 时一并解码，按键数精确匹配查询 | `osu.Game/Skinning/LegacySkin.cs:72`；`osu.Game.Rulesets.Mania/Skinning/Legacy/ManiaLegacySkinTransformer.cs:30-35` |

## 要建什么

1. **全应用唯一的"当前皮肤"状态**：一个 `ComposedSkin` 实例（默认外观兜底），导入 `.osk` 后设为玩家皮肤层，并持久化（刷新后仍生效——看 39 号票与 `src/storage/` 现有的皮肤存储）。
2. 四个 `skinTextureBridge.ts`、osu 连击色、`SamplePlayer`（28b 接线时用的是 `defaultSkin`——改成当前皮肤）全部改读当前皮肤。
3. **谱面皮肤层**：开始游玩时由归档构建并挂上，三个开关进设置页（归属见派活时的所有权清单），关掉时对应层不参与合成。
4. U14：`.osk` 导入时一并解码 `[Mania]` 段；mania 渲染器按按键数精确匹配查询版式，查不到回落默认。
5. 皮肤切换时正在显示的纹理缓存要失效（去看 39 号票的缓存实现），不许出现"换了皮肤要刷新页面才生效"。

## 验收条件

1. 🔴 **端到端，从真实入口出发**：设置页导入一个自造的最小 `.osk` 夹具（自绘纯色 PNG + 自合成 WAV + 自写 `skin.ini`，**不许用任何真实皮肤**）→ 进游玩 → 断言 hitcircle 纹理 URL / 像素确为夹具那一张、连击色为 `skin.ini` 里的值、打击音触发的是夹具采样（经 28b 的观测钩子）。**接线拔掉时必须红。**
2. 端到端：谱面自带素材覆盖玩家皮肤；关掉"谱面皮肤"开关后回到玩家皮肤。
3. 单测：mania 7K 皮肤的列宽 / 判定线位置按 `[Mania]` 段生效，4K 谱面查不到 7K 配置时回落默认。
4. 刷新页面后导入的皮肤仍生效。
5. 视觉验证循环至少三轮（默认 / 导入皮肤 / 谱面皮肤覆盖三态截图对照）。
6. `npm run check` 退出 0。

## 红线

- 不许凭合理推断写官方行为。
- 不许写"怎么错都是绿"的断言（例如只断言"提示文案变了"）。
- 素材版权：夹具全部自绘自合成，`src/skin/default/` 下不得出现二进制。

## 追加（2026-09-13，28 号票修复轮转交）

- **mania 旧版皮肤的 layered 采样静音**：官方 `ManiaLegacySkinTransformer.cs:205` 对旧版皮肤屏蔽 layered hit sample。这属于「导入皮肤应用到游玩」，28 号票修复轮明确不做、转交本票：导入 `.osk`（旧版）后 mania 游玩时 layered 采样按官方静音，默认皮肤不受影响；补单测与一条云端端到端。

## 关票（2026-10-07 对账补记）

已于 **2026-09-22 关闭**，提交 `60cc41f`（导入的皮肤真正应用到游玩；三处漏覆盖转 39c，欠账 P4 核销）。当时票表未打 ✅，2026-10-07 对账补记。
