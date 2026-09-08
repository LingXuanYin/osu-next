// Worker 边界的 `Beatmap` 深快照/复原。
//
// **问题**：`beatmap.controlPoints` 是 `ControlPointInfo`（`src/beatmap/controlPoints.ts`）的
// **类实例**，`timingPointAt`/`difficultyPointAt` 等查询都挂在原型上的方法。结构化克隆
// （`postMessage`/`structuredClone`）只保留对象**自身的可枚举数据属性**，方法与原型链一律丢失——
// 这与 CLAUDE.md 记录的"Svelte 响应式代理过边界会静默抛 DataCloneError"是同一类问题的另一种表现：
// 那次是直接报错，这次是更隐蔽的静默降级（属性都在、调用 `.timingPointAt()` 才会在运行时炸出
// `TypeError: not a function`），`computeStacking`（08 号票，本区域只读依赖）与本区域自己的
// `buildOsuBeatmapModel` 都会用到这两个方法，两边都要保真。
//
// **修法**：不依赖结构化克隆"顺便"保留 `ControlPointInfo` 的行为，而是显式地：
// 1. 发送前（主线程）用 `ControlPointInfo.allControlPoints`（公开只读 getter，纯数据）导出一份
//    扁平快照，随其余可结构化克隆的字段一起放进消息体；
// 2. 接收后（worker 线程）用 `ControlPointInfo` 的公开构造函数 + `add()` 方法重新灌回一个真正的
//    实例，赋回 `beatmap.controlPoints`，再交给 `computeStacking`/`buildOsuBeatmapModel` 使用。
//
// 全程只调用 `ControlPointInfo` 的公开 API（构造函数、`add`、`allControlPoints`），不触碰其内部
// 私有字段，也不重新推导冗余判定这类业务逻辑——`beatmap/controlPoints.ts` 仍是唯一来源。
// `add()` 的冗余点丢弃逻辑是幂等的：`allControlPoints` 导出的已经是去冗余之后的最终序列，按原始时间
// 顺序回灌一次，每个点在回灌时刻看到的"当前生效值"与它最初被接受时看到的完全一致（被丢弃的冗余点
// 本就不改变这个值），因此重放不会产生二次丢点。

import type { Beatmap } from '../beatmap/types.ts'
import { ControlPointInfo, type ControlPoint } from '../beatmap/controlPoints.ts'

export interface BeatmapWorkerPayload {
  /** `structuredClone`/`postMessage` 处理过的谱面——`controlPoints` 字段在这份里已经是"死"的，只用来提供其余可直接使用的数据（`hitObjects`/`difficulty`/`general` 等本就是纯数据接口，不受影响）。 */
  beatmap: Beatmap
  controlPointSnapshot: readonly ControlPoint[]
}

/** 主线程：把 `beatmap.controlPoints` 的方法面导出成可结构化克隆的扁平快照。 */
export function snapshotControlPoints(beatmap: Beatmap): readonly ControlPoint[] {
  return beatmap.controlPoints.allControlPoints.map((point) => ({ ...point }))
}

/**
 * Worker 线程：用快照重新灌回一个真正可用的 `ControlPointInfo` 实例，并原地替换掉
 * `beatmap.controlPoints`（结构化克隆产生的那个"裸数据壳"）。调用方需保证传入的 `beatmap` 就是
 * 从 `postMessage` 收到的那个对象（本函数会修改它，不做防御性拷贝——worker 里这份数据本就是
 * 一次性使用，不需要保留原状）。
 */
export function rehydrateBeatmapControlPoints(beatmap: Beatmap, controlPointSnapshot: readonly ControlPoint[]): Beatmap {
  const info = new ControlPointInfo()
  for (const point of controlPointSnapshot) info.add(point.time, point)
  beatmap.controlPoints = info
  return beatmap
}
