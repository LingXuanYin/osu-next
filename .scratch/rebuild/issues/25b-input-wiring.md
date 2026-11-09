# 25b：四模式真实输入接线（追加票）

**Status:** done

**阻塞于**：25（回放）、32（改键）、17–20（四个 ruleset）——全部已完成。
**性质**：追加票，与 08b/12b 同类。不是新功能，是**把已经建好但从没接上的东西接上**。

## 为什么必须有这张票

25 号票的对抗性核实顺手暴露出三条：**四个模式里有三个的真实输入根本没接**。
单元测试全绿、20 条端到端全绿、四模式端到端也全绿——因为它们要么直接驱动
`ruleset.applyInput()`，要么只断言"画面起来了、物件总数对"。**没有任何一条测试
真的按了一下键盘。**

| 模式 | 现状 | 后果 |
| --- | --- | --- |
| osu! | `InputCapture` 只产出按下，从不产出 `'move'`/`'up'` | **滑条跟随与转盘旋转在现场一次都不工作**。`OsuRuleset.applyInput` 支持 `kind`，`OsuPlayfieldRenderer.toModelInput` 的第 4 参数也早就留好了，只是没人喂 |
| catch | `attachCatchInput`（`src/modes/catch/input.ts`）从未被调用 | **接盘完全不动**。`Gameplay.svelte` 无条件走 `attachInputCapture`，而 `CatchPlayfieldRenderer.toModelInput` 返回的是 `pressed:false` 哨兵 |
| mania | 没有任何键盘监听 | **只能用鼠标点列，且只有 press 没有 release**，长条尾判永远靠"自动松手"兜底 |
| taiko | 自己挂了 D/F/J/K | 能玩，但时间戳没有 `InputCapture` 那份墙钟排队延迟回推（自认至多一帧抖动），且键位写死、不走 32 号票的改键 |

32 号票已经交付了改键所需的全部逻辑（`src/settings/keybinds.ts` /
`inputEvents.ts` / `store.ts` / `keyCounterStore.ts`），并在报告里把
`src/engine/InputCapture.ts` 点名为"最大的接线缺口"。**这张票就是那个缺口。**

## 范围

### 要建什么

1. **`InputCapture` 产出完整的输入生命周期**：`kind: 'down' | 'move' | 'up'`。
   - `pointermove` → `'move'`；`pointerup`/`keyup` → `'up'`；其余不变。
   - **`'up'` 只在持有集合清空时发一次**：`CursorTrack` 只有一条按下区间栈、不区分具体按键
     （`OsuRuleset` 头注释写明"本仓不区分具体按键"），握着 Z 再点一下 X 然后松开 X，
     不能把区间闭掉。持有集合同时覆盖鼠标键与键盘键。
   - `pointerup`/`keyup` 挂 **`window`**，不是 `target`：在画布外松手也必须闭合区间，
     否则 `isDownAt()` 永远为真、转盘会在没按住的时候继续累计旋转。
   - `window` 的 `blur` 要清空持有集合并补发一次 `'up'`（切窗口时手是松的）。

2. **键位走 32 号票的改键，不再硬编码**。`InputCapture` 现在写死 `new Set(['z','x'])`，
   taiko 渲染器写死 D/F/J/K，catch 的 `input.ts` 写死 Z/X/←/→/Shift——三处各写一份。
   改成统一读 `resolveRulesetBindings(scope, overrides)` + `matchActions(...)`，
   物理键用 `physicalKeyFromKeyboardEvent(e)` / `physicalKeyFromMouseButton(e.button)`
   （**用 `e.code` 不用 `e.key`**，32 号票的 `noBareStringKeys.test.mts` 会盯住这条）。
   覆盖值从 `getSetting(SETTINGS_SCHEMA.…)` 读，并用 `subscribeSetting` 跟随变化。

3. **mania 的键盘输入**（新文件，例如 `src/modes/mania/input.ts`）：按列 press/release，
   键位取 `maniaSingleStageDefaults(columns)`（32 号票已按官方
   `VariantMappingGenerator`/`SingleStageVariantGenerator` 逐字复刻，含 10K 向中央扩张分支）。
   双舞台（`ManiaStageSplit.stageCount === 2`）时列号是全局的，注意别只映射第一舞台。

4. **taiko 换成同一套键位来源与同一份时间戳修正**，把它头注释里自陈的两条差距收口。

5. **`ModeRenderer.toModelInput` 的契约**：加第 4 个 `kind` 参数，**返回值允许 `null`**
   （= 这个模式忽略这一类输入）。`Gameplay.svelte` 见 `null` 就 return。
   - osu!：原样带上 `kind`（已实现，不用改）。
   - taiko / mania：非 `'down'` 返回 `null`（点击通道仍是降级后备）。
   - catch：**恒返回 `null`**。它那个 `pressed:false` 哨兵在 `attachCatchInput` 接上之后
     **从安全网变成了 bug**——一次 `pointerdown` 会同时发出"dash 按下"（真管线）与
     "dash 松开"（哨兵），两者赛跑。

6. **模式专属输入的构造点放 `src/modes/registry.ts`**，不放 `Gameplay.svelte`。
   游玩屏"不 import 任何具体模式"是全站不变量（`ModeRenderer.ts` 头注释）。
   建议形状：`attachModeSpecificInput(mode, target, clock, ruleset): { detach(): void } | null`。

7. **暂停时必须先松手再关闸**。`replay/patch.ts` 的 `shouldAccept` 闸门现在会把**松开**
   一起丢掉：暂停时手里按着 catch 的 `moveLeft` → keyup 被丢 → 恢复后接盘一直往左滑；
   mania 长条同理。**在闸门关上之前**（`playState` 还是 `'playing'` 时）把所有持有中的动作
   补发一次松开，或者让闸门放行松开类动作。两条路都行，**选一条并把理由写进注释**。

8. **键数统计接上**：32 号票的 `KeyCounterStore` 与 `KeyCounter.svelte` 已经做好，
   现在没有任何输入源喂它。

### 明确不在范围内

- 改键 UI 的入口（`SettingsScreen` 怎么进）——留给 38 号票（工具栏）。
- 回放里存物理键。32 号票的 `replayKeybindRegression.test.mts` 已经锁死了
  "回放序列化文本里不出现任何键位标识符"，**别破坏它**：回放存的是动作不是按键，
  改键之后旧回放仍要能正确播放。
- 逐事件 `gameplayRate`（23b 号票）。

## 验收条件

1. **四个模式各有一条真按键盘的端到端**（Playwright `page.keyboard.press/down/up`），
   断言键入之后判定数/连击**真的变了**——不是"没报错"。⚠️ 本条是这张票存在的全部理由：
   现有 22 条端到端一次键盘都没按过，所以三个模式的输入断了这么久没人发现。
2. **osu! 转盘能靠真实指针输入转起来**：用 `page.mouse.move` 绕中心画圈，
   转盘的累计旋转量为正、bonus tick 有判出。
3. **osu! 滑条跟随靠真实指针工作**：按住沿滑条移动能拿到 tick，中途划走会掉 tick。
4. **改键生效**：把某个动作改绑到另一个物理键，新键能打、旧键不能打。
5. 松手边界：画布外松开鼠标后，`isDownAt()` 不再为真（转盘停止累计）。
6. 暂停时手里按着方向键，恢复后接盘不会自己滑走。
7. `npm run check` 退出 0；**不许放宽或删除 32 号票既有的任何一条断言**。

## 三条红线（重建线上已经踩过，见 CLAUDE.md）

- **不许把"合理推断"的官方行为写进注释当依据、再用测试把它锁死。** 键位默认值、
  变体生成算法一律去 `$OW_REF_ROOT/osu` @ `pinned-b11b274d` 逐字核对
  （`git show pinned-b11b274d:<path>`，**只读，不许 checkout/switch/reset/stash**）。
- **不许写"怎么错都是绿"的断言。** `toHaveCount(0)`、"有 canvas 就算过"这类在本仓
  已经放过去两个真 bug。每条断言都要能指出"实现错了它会怎么红"。
- **不许在本机跑 playwright / preview / dev**（端口冲突）。写好用例交给 leader 跑。
