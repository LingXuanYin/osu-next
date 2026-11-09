# 23b：局内速率贯通（追加票，收 23 号票的尾）

**Status:** done

**阻塞于**：23（变速 mod，前两条验收已完成）、25（回放）、25b（输入接线）。
**性质**：追加票。23 号票的实现方自己报 `done:false`，核实方另外点出验收第 3 条
"每个事件记录发生时的时钟速率，UR 逐事件换算正确"报告里**完全没提**。这张票收那个尾。

## 现状

- `src/mods/timeRamp.ts`（Wind Up / Wind Down）与 `src/mods/adaptiveSpeedRate.ts`
  （Adaptive Speed）**已经交付且逐值对过官方**（43 条单测绿，官方黄金向量逐条命中），
  但**没有任何调用方**——两个模块目前是死代码。
- `Gameplay.svelte` 只在开局调一次 `clock.play(start, clockRateForMods(effectiveMods))`，
  局内速率恒定。`AudioClock.setRate()` 支持播放中途重锚（09 号票已交付并测过），没人调。
- **四个 ruleset 里 `gameplayRate` 全部硬编码 `1`**（osu 7 处、taiko 5 处、mania 4 处、
  catch 2 处）。`HitEvent.gameplayRate` 的注释写着"判定发生瞬间的真实时钟速率
  （Wind Up/Down/Adaptive Speed 下逐事件不同，恒定速率 mod 下等于该速率）"——
  **它现在恒为 1，连 DT 都不对**。⇒ 开 DT 打一局，结算页的 UR 是错的。

## 范围

1. **逐事件 `gameplayRate`**。先去参照树确认官方是从哪取的
   （`osu.Game/Rulesets/Scoring/ScoreProcessor.cs` 里 `HitEvent` 的构造，
   以及 `IGameplayClock.GetTrueGameplayRate()`），再决定接法。
   `ModeRuleset` 需要一个"当前速率"的入口（`setGameplayRate(rate)` 之类），
   由 `Gameplay.svelte` 每帧同步；四个 ruleset 在**产生判定结果**的地方用它替换硬编码的 1。
   ⚠️ `descriptors` 里那份 `gameplayRate`（用于最大值基线）**要不要跟着变，去官方源码查证后再定**，
   不要凭感觉二选一。
2. **Wind Up / Wind Down 驱动时钟**：主循环里每帧按 `applyTimeRampRate(...)` 调
   `clock.setRate(...)`。`computeTimeRampBounds` 需要的首物件开始 / 末物件结束时间
   从已加载的 `Beatmap` 自己算（`beatmap` 本来就在 `Gameplay.svelte` 作用域里，
   **不要为此新开 `ModeRuleset` 接口**）——滑条/转盘/长条要用结束时间不是开始时间。
3. **Adaptive Speed**：需要逐次判定的反馈（`pushHitResult` / `getRelativeRateChange`）。
   23 号票报告说这缺一个接口点。**先看第 1 条做完之后还缺不缺**——如果 ruleset 已经因为
   `gameplayRate` 而有了"判定发生时同步通知"的通路，就复用它，别再开第二条。
4. **三簇速率 mod 互斥**：DT/HT/NC/DC 与 WU/WD 与 AS 三选一，`rateModDefs.ts` 已经给出
   `EXPANDED_RATE_EXCLUSION_GROUP`，接进 mod 面板的互斥组。
5. **挑战类 mod 的两处小接线**（24 号票报告里的 A/B 节，已写得很具体）：
   - `SongSelect.svelte`：`challengeModsForRuleset` / `challengeExclusionGroupsForRuleset`
     并进 mod 面板，**两个** `toggleCoreMod` 调用点都要换成 `toggleModWithGroups`
     （第二个在 `handleClassicGroupCycle` 里，漏掉的话经典热键循环会静默忽略互斥）。
   - `Gameplay.svelte`：Accuracy Challenge 的失败判定接进主循环的 fail 检查。

## 验收条件

1. 开 DT 打一局，`hitEvents` 里每条的 `gameplayRate` 是 1.5 而不是 1；结算页 UR
   与"按 1.0 算"的结果**不同**（这条要真的断言数值差异，不是断言"存在"）。
2. Wind Up 打一局，局内时钟速率**随时间单调上升**，且在 `FINAL_RATE_PROGRESS=0.75`
   处到达终值；同一局里前后两次判定记录到的 `gameplayRate` 不同。
3. Adaptive Speed 连续 miss 会把速率往下压（`rate_change_on_miss=0.95`），
   连续命中会往上推，且始终夹在 `min/max_allowable_rate` 之内。
4. 三簇速率 mod 在面板上互斥：选了 DT 再点 WU，DT 自动取消。
5. AC 的最低准确率跌破阈值会真的判失败，进 2.5 秒失败演出。
6. `npm run check` 退出 0，既有 978 条单测一条都不许因为改签名而被删或放宽。

## 三条红线

与 25b 同。尤其是**官方常量一律去 `$OW_REF_ROOT/osu` @ `pinned-b11b274d` 只读核对**
（`git show pinned-b11b274d:<path>`，不许 checkout/switch/reset/stash），
**不许把推断写成注释再用测试锁死**，**不许在本机跑 playwright / preview / dev**。
