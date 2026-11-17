# c-order：176 同帧被动判定的入账顺序

分支 `impl/c-order`，基于集成分支 2b2160ce，交付前并入 0f07f726。证据在 `c-order/176/`。本段只改 `src/modes/osu/OsuRuleset.ts`、`src/scoring/healthProcessor.ts` 与新单测，不碰 `.svelte` / CSS，无 impeccable 项、无截图项（用户看得见的只有分数 / 连击读数）。

## 结论

不一致，已照官方改。官方一次更新（默认约 4 ms）远短于本仓一帧（16.7 ms），本仓一帧里的被动判定在官方分属先后几次更新；所以批内的正确顺序是「先按判定实际发生的时刻，同一时刻再按官方 drawable 树序」。旧实现按规范时刻排、同一时刻按加入顺序，错在三处（下表）。overlap 组 14 号谱面改后 16 ms 步进最高连击 5、总分 329833，与 1 / 4 / 8 ms 步进一致（改前 16 ms 是 4、325983，`176/probe14-before.txt` / `probe14-after.txt`）。

## 官方同帧顺序（pinned-b11b274d，osu-framework pinned-framework-2026.629.0）

1. 判定在哪里发生：`DrawableHitObject.UpdateAfterChildren` → `UpdateResult(false)` → `CheckForResult` → `ApplyResult` → `OnNewResult`（`DrawableHitObject.cs:662-667,721-746,753-765`），当场入账，没有帧末汇总。所以同一次更新内的先后 = 树的更新顺序。
2. 物件之间：`HitObjectContainer.Compare` 把开始时刻晚的排在前面，相同时 `CompareReverseChildID`（`HitObjectContainer.cs:179-187`）；`CompositeDrawable.UpdateSubTree` 按子项顺序逐个更新、最后 `UpdateAfterChildren`（osu-framework `CompositeDrawable.cs:907-945`）。⇒ 开始时刻晚的物件先判。
3. 滑条内：子项顺序是 SliderInputManager、[body、尾代理、tick 容器、折返容器、尾容器]、头容器（`DrawableSlider.cs:100-121`，注释写明尾放在 tick / 折返之后是为了计分顺序），滑条自己的判定在全部子项之后（`DrawableSlider.cs:293-324`）。⇒ 同一次更新里 tick → 折返 → 尾 → 头 → 滑条。
4. 门：tick / 折返 / 尾都要头先判完（`SliderInputManager.cs:171-172`）；尾还要最后一个 tick / 折返判完（`:153-163`）。头在它们之后更新，所以头被动 miss 的那次更新里它们不判，下一次更新才判。
5. 转盘：结束那次更新里先把剩下的 tick 判 miss，再判转盘自己（`DrawableSpinner.cs:257-272`）。
6. 更新有多密：更新频率默认是刷新率的 4 倍（`GameHost.cs:1338-1352`，默认 `FrameSync.Limit2x`，`FrameworkConfigManager.cs:42`）；回放每一帧都单独停一次（`FrameStabilityContainer.cs:216-247`），追赶时一步至多 1000/60 ms（`:254-278`）。

## 逐情形对照

| 情形 | 官方 | 旧实现 | 处置 |
| --- | --- | --- | --- |
| 不同时刻、条件只看时间（圆圈被动 miss、tick / 折返到点、尾到点 miss、转盘到点） | 按发生时刻 | 按规范时刻，两者相等 | 一致，不改 |
| 尾 hit，上一次求值时没在跟踪（进圈发生在两帧之间） | 进圈那次更新判 | 规范时刻 End−36，可能早于上一帧，排到本帧更早发生的判定前面（14 号谱面就是这个） | 改：记在 evalTime（本仓看到它的时刻）。上一次求值已在跟踪的仍记 End−36 |
| tick / 折返 / 尾被同批里被动 miss 的头卡住 | 头之后的下一次更新 | 按自己的规范时刻，排到头前面 | 改：时刻取头的时刻，`deferredUpdates + 1` 排在头之后 |
| 尾被同批里先判的 tick / 折返卡住 | 同一次更新、紧随其后 | 规范时刻 End−36 可能早于那个 tick | 改：不早于它，树序 rank 保证在后 |
| 同一时刻、不同物件 | 开始时刻晚的先 | 加入顺序（圆圈 / 滑条头 → 滑条 → 转盘，各自升序） | 改：树序 |
| 同一时刻、同一滑条 | tick → 折返 → 尾 → 头 | 加入顺序（头在圆圈循环里最先） | 改：树序 rank |

27-2 引入批的原因保留：掉血仍在判定之间推进到每个判定的时刻（只是这个时刻对上面两类改成了实际发生的时刻，与 1 ms 步进时它被应用的位置一致）；`judgementProcessedTimeMs`（失败时刻、AC 提交回调）不变；taiko / mania 不带树序，行为不变。

## 改动

- `PassiveJudgementBatch.add(atMs, apply, order?)`：新增可选 `PassiveTreeOrder`（`deferredUpdates`、`ownerStartMs` 晚的先、`ownerOrder` 大的先、`rank`），时刻相同才比。
- `OsuRuleset`：`applyAndTrack` 接受调用方给的位置（缺省仍是规范时刻）；`judgeCircle` 给被动 miss 填树序并记下本批滑条头；`advanceSlider` 经 `nestedPassiveSlot` 算嵌套物件的时刻与树序；转盘结束的 tick / 转盘带树序。
- 已知近似：开始时刻相同的两个物件，官方按 ChildID 反序（后加入容器的先），这里按谱面顺序大的先，推断两者一致（同开始时刻、同 preempt 时按谱面顺序变为存活），未逐行核 `LifetimeEntryManager`。

## 先红

`src/modes/osu/OsuRuleset.passiveOrder.test.mts`，seam：`ReplayPlayer.advanceTo` + `getScoreState().combo`。改前 3/3 红（`176/red.txt`）：
1. 情形 1（14 号谱面同形）：A 的 tick 1500 miss、B 的尾在光标插值 1500.8 进圈时 hit，同在 16 ms 帧 1504。期望帧末 combo 1 且与 1 ms 步进总分相同；改前 0。
2. 情形 2：A（开始 1000）与 B（开始 1500）的 tick 都精确在 2000，A miss、B hit。期望 B 先、combo 0（16 ms 与 1 ms 都是）；改前 1。
3. 情形 3：OD 0、tick 1125 被 1200 后被动 miss 的头卡住、tick hit。期望头先、combo 1（16 ms、1 ms）；改前 0。

## 改后与回归

- 单测 3/3 绿；`src/modes`、`src/scoring`、`src/replay` 全部 2994/2994（含 27-2 的 `replayFailGate.test.mts` 掉血 / 失败时刻 / 前跳与逐帧用例，原样通过）。
- 12 组计分夹具：沿用 172 的 `measure67`，`176/fixture-after.txt` 与 `c-interp/172/fixture-after.txt` 逐字节相同。
- 随机谱面步长对拍（`176/stepfuzz.tmp.mts.txt`，166/167/172 的生成器、种子 3，autoplay，16 ms 对 1 ms，比总分、最高连击、判定计数、终局 HP）：

  | 组 | 张数 | 改前不同 | 改后不同 |
  | --- | --- | --- | --- |
  | overlap | 300 | 16 | 15 |
  | near | 300 | 0 | 0 |
  | seq | 150 | 0 | 0 |

  改前多出的那一张就是 14 号；剩下 15 张判定计数本身不同（跟踪只在帧时刻采样，见范围外第 3 条），没有只差顺序的了。另有 32、45、57、77 号 16 ms 与 1 ms 一起变了分数（同一时刻树序 / 头卡住 tick 的情形，两种步长都受影响），16 / 1 ms 之间仍一致。
- `npm run check` 退出 0：并入前 9732/9732（`176/check-tail20.txt`），并入 0f07f726 后 9740/9740（`176/check-tail20-merged.txt`）。
- 远端回归（提交 ceca11a9，即并入前的 176 提交；并入只带来别段的渲染 / 纹理改动，不碰本段文件）：22 个 spec 106/106 绿（`176/remote-reg-1.txt`，标签 c-order-176-reg-1）。本机没有跑浏览器。

## 受影响面

所有 osu! 被动判定的入账顺序：现场游玩、看回放、autoplay / Cinema、`resimulateReplay`、seek 后重推。只在「同一帧里有多个被动判定、且其中有门卡住或进圈晚于其他判定、或时刻完全相同」时改变连击 / 分数 / HP；判定结果（hit / miss）不变。e2e 面沿用 172 的回放 / 判定清单加 48o、gameplay-osu-tracer（22 个 spec，清单 `176/remote-list.txt`）。

## 范围外发现

1. 被头卡住的 tick 的 hit / miss 取哪一刻的跟踪：官方在放行那次更新读当前 `Tracking`（`SliderInputManager.cs:174-177`），本仓读 tick 自己时刻的跟踪（`OsuRuleset.ts:1750` `evalTime = Math.min(n.time, trackTimeMs)`）。头被动 miss 晚于 tick 时两者读的时刻不同，结果可能不同。
2. 转盘 bonus / 普通 tick 在 advance 里转满一圈时立即入账，不进批（`OsuRuleset.ts:2111` → `applyAndTrack` 无被动阈值），所以排在本帧所有被动判定之前；官方在 `DrawableSpinner.UpdateAfterChildren` → `updateBonusScore`（`DrawableSpinner.cs:318-361`）按树序当场入账。bonus 不影响连击，总分可加；只影响 HP 夹到 1 时的先后。
3. 帧步长仍影响判定结果：尾的宽限窗 (End−36, End] 与 tick 的跟踪只在帧时刻采样，官方每次更新（约 4 ms）都采样。overlap 组 16 ms 与 1 ms 仍有 15/300 张判定计数不同（`176/stepfuzz-after-overlap.txt` 的 DIFF 行，172 报告里的 map 99 是一例）。
4. taiko / mania 的批不带树序，同一时刻按加入顺序；没有对照官方核。
