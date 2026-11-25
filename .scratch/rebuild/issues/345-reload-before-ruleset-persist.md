# 345：导入非 osu! 谱后马上刷新，全局模式还没落盘，选歌页回到 osu! 把谱过滤掉（taiko 用例偶发红）

**Status:** done

**类别**：测试稳定性 · **区域**：选歌页 / 设置持久化
**来源**：2026-11-25，342 段并入 343 后跑受影响面时发现（远端批次 `c-meter342-r5-surface19`）；leader 同日在 301 之前的提交上复跑对照。

## 现象（实测）

- `tests/122-ux-hud.spec.ts:273`（D-02 taiko 判定字）与 `tests/127-judgement-colour-shots.spec.ts:109`（taiko HUD 判定字）偶发红：刷新后选歌页列表为空（「0 个匹配」），等 `beatmap-row` 240 s 超时。
- 各 ×3：集成头 `96073ca14` 7/9 过；342 分支头 7/9 过；301 合入之前的提交（`f5380179a^1`）9/9 过（标签 `leader-taiko2-pre301`）。

## 原因（机理已读代码核对，竞态本身没有逐次抓到）

- 301 起，导入一批全是别的模式的谱时，`src/screens/SongSelect.svelte:4723` 的 `presentImportedRuleset` 把全局模式切到那个模式。
- 设置按键防抖 100 ms 写回 IndexedDB（`src/settings/store.ts:136`、`:161`）；`pagehide` 时会立即写出，但 `pagehide` 里的 IndexedDB 写入不保证提交（同文件头注释，`tests/39b-imported-skin-gameplay.spec.ts:666` 记过实测）。
- 测试 helper `reloadAndSelectFirst`（`tests/helpers/loader16b.ts:589-592`）导入后立刻刷新。刷新抢在写回之前时，模式回到 osu!，taiko 谱被模式过滤掉。

## Agent Brief（2026-11-25 leader 分诊）

- 修在测试侧：凡是「导入后刷新」的 helper，刷新前等模式设置已经写回持久层（照 39b 等写回落盘的做法，读持久层里的值，不用固定延时）。先 `timeout 30 git grep -n "reloadToSongSelect\|reloadAndSelectFirst" -- tests` 列出所有调用方，判断哪些在导入了非 osu! 谱之后刷新。
- 产品行为不改：官方 `ConfigManager` 也是防抖保存加退出时保存，浏览器里关页时 IndexedDB 不保证提交是平台限制，store 头注释已写明。
- 验收：两条用例在修后的提交上各 ×10 全过；修前（集成头）同一批的红率作对照写进报告。再证明等待确实守住了原因：临时提交把防抖改成 2000 ms，修前 helper 必红、修后 helper 仍绿。
- 范围：`tests/helpers/` 与受影响的 spec，不动 `src/`。

## Comments

- 2026-11-25 leader 关票：并入集成分支 `82c93f481`。测试侧修：新 helper `waitRulesetPersisted` 读 IndexedDB 里的全局模式，刷新前等它与工具栏一致（`openWatch`、`tests/301-global-ruleset.spec.ts`）。修前集成头 11/30 红，修后 30/30；防抖临时拉到 2000 ms 时修前 9/9 红、修后 9/9 绿；301 ×10 170/170。顺带把 17 个文件 22 处「防抖 300 ms」注释改成 100 ms，过期的 `store.ts` 行号引用去掉。无 expected 的调用路径有盲区（两边都还是 osu! 时直接放行），已写进 helper 注释，leader 接受。sonnet 审查小改后通过。产品未改。
