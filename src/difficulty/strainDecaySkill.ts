// `StrainDecaySkill`：taiko 的 Colour/Reading/Rhythm、catch 的 Movement、mania 的 Strain 共用的基类，
// 逐字对照官方 `osu.Game/Rulesets/Difficulty/Skills/StrainDecaySkill.cs`
// （`git show pinned-b11b274d:<path>` 只读核对）。
//
// **为什么是独立文件而不是加进 `skillBase.ts`**：`skillBase.ts` 的头注释本身预留了这一步（"13 号票
// 如果需要，届时照官方源码单独补"），但它是 12 号（osu!）线正在用的共享文件，改坏了会同时打断两条线。
// 这个类是纯新增、不依赖 `skillBase.ts` 任何私有状态，只用它已导出的 `StrainSkill`——独立成文件后
// 对 `skillBase.ts` 零改动、零冲突面，比"改共享文件+等确认"更安全，效果完全等价（官方源码里
// `StrainDecaySkill` 本就是 `StrainSkill` 的独立子类，不是同一个类的一部分）。
//
// **官方 `CurrentStrain` 是 `protected double CurrentStrain { get; private set; }`**——`private set`
// 意味着只有 `StrainDecaySkill` 自己（`strainValueAt`/`calculateInitialStrain`）能写它，子类
// （taiko 的 Colour/Reading/Rhythm、catch 的 Movement、mania 的 Strain）**只能读，不能赋值**
// （mania 的 `Strain.strainValueOf` 就读了它，读到的是"已衰减、未叠加本物件难度值"的中间态，
// 见该类源码头注释）。TS 没有等价的"子类只读、声明类可写"语法，这里 `protected currentStrain`
// 是一个普通可写字段，类型系统层面比官方的只读约束弱——**约定俗成：任何子类都不得对
// `this.currentStrain` 赋值（`+=`/`=`/`*=` 均不行），只能读**。本仓库目前所有子类都只读它
// （逐个检查过：`mania/skills/strain.ts` 读但不写，其余子类根本不碰它），如果哪个新 skill
// 需要维护自己的一份 strain 状态，开一个不同名字的私有字段（参照 `taiko/skills/reading.ts` 的
// `innerStrain`），不要复用/改写这个字段。

import { StrainSkill, type MinimalDifficultyHitObject } from './skillBase.ts'
import { pow } from './mathUtils.ts'

/** `StrainDecaySkill` 要求的最小形状：在 `MinimalDifficultyHitObject` 之上再加 `deltaTime`
 *  （官方 `DifficultyHitObject.DeltaTime`，各模式的具体 DifficultyHitObject 类都提供这个字段，
 *  但它不属于四模式共享的 `MinimalDifficultyHitObject`——避免为了这一个类反过来扩大共享接口）。 */
export interface DeltaTimedDifficultyHitObject extends MinimalDifficultyHitObject {
  readonly deltaTime: number
}

export abstract class StrainDecaySkill<T extends DeltaTimedDifficultyHitObject> extends StrainSkill<T> {
  protected abstract readonly skillMultiplier: number
  protected abstract readonly strainDecayBase: number

  /** 对应官方 `CurrentStrain`：子类的 `strainValueOf` 在这里被调用之前已经衰减过、尚未叠加本物件难度值。 */
  protected currentStrain = 0

  protected strainDecay(ms: number): number {
    return pow(this.strainDecayBase, ms / 1000)
  }

  protected calculateInitialStrain(time: number, current: T): number {
    const prev = current.previous(0)
    // 官方 `current.Previous(0).StartTime`：非空断言由调用契约保证——`StrainSkill.processInternal`
    // 只在 `current.startTime > currentSectionEnd`（即已经处理过至少一个物件）时才会调用这里。
    return this.currentStrain * this.strainDecay(time - (prev as T).startTime)
  }

  protected strainValueAt(current: T): number {
    this.currentStrain *= this.strainDecay(current.deltaTime)
    this.currentStrain += this.strainValueOf(current) * this.skillMultiplier

    return this.currentStrain
  }

  protected abstract strainValueOf(current: T): number
}
