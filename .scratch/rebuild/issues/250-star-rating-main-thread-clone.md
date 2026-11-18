# 250：大难度的谱面在主线程上整份克隆两次（取回解析结果 + 发给星级 Worker），选中集合冻 1.4–1.7 s

**Status:** done

**类别**：bug（高，性能） · **区域**：选歌页星级计算 / 谱面解析 Worker
**来源**：2026-11-19 模块级复查 F N-1，见 `.scratch/rebuild/audit-2026-11-19/F.md`，证据在 `<repo>/.tmp/recheck-2026-11-19/F/`；前情 F-01 / 124。

## 现象

- `src/beatmap/oszOffThread.ts:52-58`：Worker 解析出的整份 `Beatmap`，在 `worker.onmessage` 里由主线程 `decode`。
- `src/screens/songSelectRawBeatmap.ts:64-75`：为了算星级，把整份 `Beatmap` 取回主线程并缓存。
- `src/difficulty/workerClient.ts:131,164`：`postMessage` 把整份谱面和控制点快照再发给星级 Worker，主线程做同步结构化克隆。
- 星级跟随方为每个可见难度行都发请求，所以只选集合里的小难度也会触发。

读数：
- 本机真实谱面（test_map 的 Ice - iL）：点集合有一个 1716 ms 的任务。
- 远端合成重集（20 万行 mania）：`onmessage` 383–765 ms，星级 337–379 ms。

官方：
- `BeatmapDifficultyCache.cs:39,187-200`：取谱面与计算都在后台线程，Update / Draw 线程不碰谱面对象。
- `WorkingBeatmap.cs:228-253`：只解析被选中的那一份。

## Agent Brief

**Category:** bug
**Summary:** 让星级计算不再经主线程中转整份谱面。
- 做法一：星级 Worker 直接从归档字节或谱面文本自己解析再算，主线程只收结果数值。
- 做法二：oszWorker 解析完顺手算星级。
- 主线程不再为了星级持有大难度的 `Beatmap`。
- 选中难度进入游玩时要整份谱面的路径不受影响，即走原有加载路径。

星级数值与现在逐位相同，用单测对比若干谱面。先红用复查的合成复现：F 报告里 `recheckF-audit.spec.ts.txt` 的 S6（证据目录 `method/`）改成正式 spec，判据是点重集与切到重集时主线程最长任务的上限，依据改前读数写进报告。
**Acceptance criteria:**
- [ ] 星级数值不变（单测）。
- [ ] 先红改前远端红、改后 ×5 绿；124、43 系选歌页 spec、星级相关 spec 远端全绿；`npm run check` 退出 0。

## Comments

- 2026-11-19 leader 关票：并入集成分支 `a5a15a0b`。c-starclone 做完，并入 a5a15a0b（check 9875/9875）。星级改为 Worker 自己从归档字节解析计算，主线程不再持有或克隆大难度谱面；重集最长任务远端 372–806 → 0–55 ms，星级数值逐位不变。测试拖慢补丁随协议静默失效的问题转 256。报告 close-2026-11-14/c-starclone.md。
