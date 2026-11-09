// 17b S2a：osu 渲染器的 Pixi 节点计数工厂与测试钩子 `window.__owOsuFeedbackStats()`。
//
// 渲染器里所有 `new Sprite / Graphics / Text / Container` 都经 `OsuNodeFactory` 建。工厂只做"计数加一再 new"，
// 不做池化（池化由渲染器自己做，池空时才调到这里）。计数是整数，不分配。
//
// 钩子形态照 `shared/failDropHook.ts`：渲染器构造时装、`dispose()` 时按身份摘（`installOsuFeedbackStatsHook` 返回卸载函数）。
// 产品里没有读取方，只给节点单测与 S3 端到端用。读数在调用时才分配。
//
// 判据（17b 设计 §2.4、票面验收 3）：同一张谱面第二轮播放时，`created` 不增长，每个池的 live + free 不增长。

import { Container, Graphics, Sprite, Text, type Texture, type TextOptions } from 'pixi.js'

export type OsuNodeKind = 'Sprite' | 'Graphics' | 'Text' | 'Container'

/** 渲染器里的可视对象池：圆（含滑条头；导入皮肤与内置 Argon 两种合计）、滑条、转盘、跟随点；17b S2b 加判定文字、环爆环、tick miss 圆点三个池。 */
export type OsuPoolName = 'circle' | 'slider' | 'spinner' | 'follow' | 'judgementText' | 'judgementRing' | 'judgementDot'

export interface OsuPoolReading {
  /** 正在显示（分配给某个物件）的对象数。 */
  readonly live: number
  /** 池里空闲的对象数（已回池）。 */
  readonly free: number
}

export interface OsuFeedbackStatsSnapshot {
  /** 渲染器构造以来，各种类的 Pixi 节点累计新建数（经工厂建的）。 */
  readonly created: Readonly<Record<OsuNodeKind, number>>
  /** 17b S2b-F1：内置跟随圈时间线累计编译次数。事件列表（按下、松开、tick、尾）变了才加一，逐帧读不加；节点单测用它证明「逐帧不重编」。 */
  readonly followCircleBuilds: number
  readonly pools: Readonly<Record<OsuPoolName, OsuPoolReading>>
}

/** 渲染器里所有 Pixi 节点的唯一建造入口，按种类计数。 */
export class OsuNodeFactory {
  private readonly counts: Record<OsuNodeKind, number> = { Sprite: 0, Graphics: 0, Text: 0, Container: 0 }

  sprite(texture: Texture): Sprite {
    this.counts.Sprite += 1
    return new Sprite(texture)
  }

  graphics(): Graphics {
    this.counts.Graphics += 1
    return new Graphics()
  }

  text(options: TextOptions): Text {
    this.counts.Text += 1
    return new Text(options)
  }

  container(): Container {
    this.counts.Container += 1
    return new Container()
  }

  /** 调用时才分配：返回当前计数的副本。 */
  created(): Record<OsuNodeKind, number> {
    return { ...this.counts }
  }
}

type HookWindow = { __owOsuFeedbackStats?: () => OsuFeedbackStatsSnapshot }

/** 装钩子，返回成对的卸载函数（只在钩子仍是自己装的那个时才删）。非浏览器环境（node 单测无 window）什么也不做。 */
export function installOsuFeedbackStatsHook(read: () => OsuFeedbackStatsSnapshot): () => void {
  if (typeof window === 'undefined') return () => undefined
  const w = window as unknown as HookWindow
  w.__owOsuFeedbackStats = read
  return () => {
    if (w.__owOsuFeedbackStats === read) delete w.__owOsuFeedbackStats
  }
}
