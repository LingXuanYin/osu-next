# 取回参照实现 b11b274d，或改钉 fc819e0

Type: task
Status: open

## Question
CLAUDE.md 与 `docs/SPEC.md` 都把参照实现锁定在 ppy/osu @ `b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d`，
但本机唯一的 C# 副本 `$OW_REF_ROOT/osu` 是 **depth-1 浅克隆、`fc819e0`（2026-07-22）**，
`git cat-file -e b11b274d` 失败，取不到。

**这张票阻塞全部 14 张盘点票**：在参照基准确定之前盘点，等于可能对着错误的源码建清单。

要做的：
1. 尝试 `git fetch --depth=1 origin b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d`（需要网络）。
2. 若取得：跑 `git diff --stat b11b274d fc819e0 -- osu.Game osu.Game.Rulesets.*`，
   给出两者在**功能面**上的差异规模，判断盘点该用哪个。
3. 若取不到：给出改钉 `fc819e0` 的建议，并说明代价——`docs/ALGORITHMS.md` 里所有引用
   `b11b274d` 行号的地方需要重新校准。

答案要记录：最终钉哪个 commit、为什么、以及两者差异的量级。
