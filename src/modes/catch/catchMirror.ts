// catch 的 Mirror（转谱之后的物件层面）。
//
// 官方 `CatchModMirror`（osu.Game.Rulesets.Catch/Mods/CatchModMirror.cs，pinned-b11b274d）是 IApplicableToBeatmap，
// 在相位 P9 上跑，即 PostProcess（施加 HR 偏移）之后（WorkingBeatmap.cs:345-349；CatchModMirror.cs:20-24 的注释）。
//
// 本仓的 catch 转谱之后，每个物件只剩有效位置 `x`（= clamp(OriginalX + XOffset, 0, 512)，CatchHitObject.cs:72），
// 果汁流的路径也不保留。所以镜像在转谱之后的物件上做，逐类对照官方：
//   - 水果 Fruit：OriginalX → 512 - OriginalX，XOffset → -XOffset（CatchModMirror.cs:55-58）。
//     有效位置 clamp(512 - O - X, 0, 512) = 512 - clamp(O + X, 0, 512)，clamp 关于 256 对称（I4，单测里对网格逐点核过）。
//   - 果汁流里的嵌套 Droplet、TinyDroplet：同上，走 :60-64 的嵌套循环。它们的 OriginalX 在转谱时就算好了（JuiceStream.cs:106、:123、:134），
//     镜像只改它们自己的位置。
//   - 香蕉 Banana（香蕉雨的嵌套）：只改 XOffset，且是 512 - XOffset，不是 -XOffset（CatchModMirror.cs:82-86）。
//     香蕉的 OriginalX 恒为 0（Banana.cs 与 BananaShower.cs 都不给 X 赋值，I3），有效位置就是 XOffset，所以同样得到 512 - x。
//   - 香蕉雨本身（BananaShower）：官方只改它的嵌套香蕉（:46-48），它自己没有 X，转谱后也不产出这个物件。
//   - 果汁流的路径：控制点 x → -x，y 与类型不变（CatchModMirror.cs:70-77）。转谱之后路径不保留，它的嵌套位置已经算好，
//     所以这个函数在本仓的游玩路径上没有调用方；它是官方那条规则的等价实现，单测里和嵌套位置的对称关系一起核过。
//
// hyperDashTarget：官方的 HyperDashTarget 指向同一个物件，镜像后它的位置跟着变。官方不重算 hyper dash（PostProcess 已经定完），
// 这里也不重算，只把目标的 x 镜像（时间不变）。
//
// 只改位置，返回新对象，不改入参。

import type { CatchGameplayObject, CatchHyperDashTarget } from './convert.ts'
import { PLAYFIELD_WIDTH } from './geometry.ts'

/** 有效位置的镜像：`WIDTH - x`（CatchModMirror.cs:57，等价于 :58 与 :85 的组合，见文件头）。 */
export function mirrorCatchX(x: number): number {
  return PLAYFIELD_WIDTH - x
}

function mirrorTarget(target: CatchHyperDashTarget | null): CatchHyperDashTarget | null {
  return target === null ? null : { x: mirrorCatchX(target.x), time: target.time }
}

/**
 * 转谱之后的 catch 物件流整体镜像（CatchModMirror.ApplyToBeatmap，:25-29）。按类别逐个列出（fruit、droplet、tinyDroplet、
 * banana 各自的出处见文件头），`never` 检查保证以后加了新类别会在这里编译报错，而不是悄悄漏掉。
 */
export function mirrorCatchObjects(objects: readonly CatchGameplayObject[]): CatchGameplayObject[] {
  return objects.map((object) => {
    switch (object.kind) {
      case 'fruit':
      case 'droplet':
      case 'tinyDroplet':
      case 'banana':
        return { ...object, x: mirrorCatchX(object.x), hyperDashTarget: mirrorTarget(object.hyperDashTarget) }
      default: {
        const unreachable: never = object.kind
        throw new Error(`Unknown catch object type: ${String(unreachable)}`)
      }
    }
  })
}

/**
 * 果汁流路径的控制点镜像（CatchModMirror.cs:70-77）：x → -x，其余字段（y、类型）原样保留。
 * 路径相对于起点，所以是关于 x=0 取反。写成 `0 - x` 是为了让 0 得到 +0，而不是 -0。
 */
export function mirrorCatchJuiceStreamPath<P extends { readonly x: number }>(points: readonly P[]): P[] {
  return points.map((point) => ({ ...point, x: 0 - point.x }))
}
