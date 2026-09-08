// 全站皮肤系统的公开入口。`modes/*`/`ui/*` 只应从这里 import 类型与单例，不应直接 import
// `./DefaultSkin.ts` 或任何具体实现——这条边界让皮肤实现可以在不触碰调用方的前提下演进
// （用户皮肤导入/skin.ini 解析/来源优先级合成都是另外的票，届时会在这里补出对应的构造/组合函数，
// 接口形状已在 `types.ts` 定义好，不需要改调用方）。

import { DefaultSkin } from './DefaultSkin.ts'

export type { RgbColour, SkinSource } from './types.ts'

/**
 * 全 app 唯一的默认外观实例——**全仓仅此一处对 `DefaultSkin` 的 `new` 构造**（14 号票验收条件）。
 * 各处各自 new 一份会让 `getTextureUrl`/`getSampleUrl` 的内部缓存实际失效（CLAUDE.md
 * 「四条接缝」：全站只能有一个默认外观实例）。
 */
export const defaultSkin = new DefaultSkin()
