// 官方 "难度 5 两侧各自线性插值" 通用公式，移植自
// osu.Game/Beatmaps/IBeatmapDifficultyInfo.cs 的 `DifficultyRange(difficulty, min, mid, max)`
// （pinned-b11b274d）。
//
// 边界说明（务必先读 CLAUDE.md 的"跨文件不变量"一节）：`src/beatmap/difficultyRanges.ts` 是
// AR/OD/HP/CS 换算的**唯一来源模块**，属于 08/16 号票范围，本票明确被要求"不要建它，
// 需要难度参数时把它作为入参接收"。但那条约束针对的是**难度参数本身**（AR/OD 的具体
// 命中窗口 ms 值等）；这里复刻的只是插值算法的**外壳**——喂给它的三个阈值
// （0.99/0.90/0.40、0.975/0.8/0.3 等）是 HP 掉血拟合自己的常数，本来就是本区域
// （spec §0："本区域拥有...掉血/失败模型"）该拥有的东西，不是从难度区域搬运常数。
// 若日后 `src/beatmap/difficultyRanges.ts` 导出了等价函数，这里应该改为直接导入以避免
// 两份实现漂移——目前那个文件不存在（或至少不在本票允许触碰的范围内），先在本地放一份。
export function difficultyRange(difficulty: number, min: number, mid: number, max: number): number {
  if (difficulty > 5) return mid + (max - mid) * ((difficulty - 5) / 5);
  if (difficulty < 5) return mid + (mid - min) * ((difficulty - 5) / 5);
  return mid;
}
