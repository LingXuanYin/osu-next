# 05c：游玩内 kiai 喷泉与 `StarFountains` 设置（追加票）

**阻塞于**：05b（可复用的喷泉粒子组件、"谱面 → kiai 区间"模块）、38（设置页）。
**性质**：追加票。决策地图 kiai 那一题的裁定原话是"菜单侧的 kiai 表现（`MenuSideFlashes` / `KiaiMenuFountains`）与
**游玩内的 `KiaiGameplayFountains`** 都受 `StarFountains` 门控、官方默认 true，**一并照官方做**"——
**但 spec 里没有任何一条故事覆盖游玩内喷泉**，也没有票。2026-09-13 leader 核实 05b 的官方事实时发现：
`OsuSetting.StarFountains` 全树**只有**游玩内喷泉读取，主菜单那两样根本不受它门控。
所以 spec 故事 393 / 479 想要的"能关掉的星幕喷泉"开关，官方形状里**只存在于游玩内**——本票就是它的归宿。

## leader 已核实的官方事实（`$OW_REF_ROOT/osu` @ `pinned-b11b274d`）

| 事实 | 出处 |
| --- | --- |
| 设置 `OsuSetting.StarFountains` 默认 true，出现在设置页 **Gameplay → General** | `OsuConfigManager.cs:147`；`Overlays/Settings/Sections/Gameplay/GeneralSettings.cs:41` |
| 挂在 `Player` 的树里 | `osu.Game/Screens/Play/Player.cs:454` |
| 设置为 false 时 `Update()` 直接 return | `osu.Game/Screens/Play/KiaiGameplayFountains.cs` |
| 触发：进入 kiai 且距效果点 < 500 ms 时发射一次；左 `Shoot(1)`、右 `Shoot(-1)`（固定向内，不随机） | 同上 |
| 位置 `X = ±75`（菜单是 ±250）；`ShootDuration = 400`、`perSecond: 180`；x 速度在 `[450, 600)` 内随机 | 同上 `GameplayStarFountainSpewer` |

## 要建什么

1. 在 `src/settings/schema.ts` **新增 `StarFountains`（默认 true）**，出现在设置页 Gameplay 分区（只许新增，不许改动既有条目）。
2. 游玩屏挂上游玩内喷泉：复用 05b 交付的喷泉组件，换上表那组参数；信号源是**当前游玩谱面**的 kiai 区间，走同一个推算模块。
3. 触发只看谱面时钟：暂停时不发射；**seek 进 kiai 中间（距效果点 ≥ 500 ms）不发射**（这条会被 27 号票的观战 seek 碰到）。

## 验收条件

1. 进入 kiai 且距效果点 < 500 ms 时发射恰好一次，左右方向恒为向内；区间外不发射。
2. `StarFountains` 关闭后不发射；刷新页面仍关闭（端到端）。
3. seek 跳进 kiai 中段不发射（单测，用可注入时钟）。
4. 视觉验证循环至少三轮（kiai 触发瞬间的游玩画面截图对照）。
5. `npm run check` 退出 0。

## 三条红线

- **不许把"合理推断"的官方行为写进注释当依据、再用测试把它锁死。**
- **不许写"怎么错都是绿"的断言。**
- **素材版权**：粒子自绘；`StarFountain` 的贴图名与 `StarFountainSounds` 的音效名属于 `ppy.osu.Game.Resources`，**永不可抄**。
