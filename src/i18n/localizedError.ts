// 33 段 D 补丁：会显示到界面上的异常（经游玩屏错误条、「谱面加载失败」一类通知）的文案出口。
// 抛出处写 `throw new LocalizedError(XxxStrings.some, { param })`：`message` 是英文原文（日志与调试用，不随语言变），
// 界面显示处用 `errorText(err)`，取当前界面语言的文案；不是 `LocalizedError` 的异常照旧显示它自己的 `message`。
// 到不了界面的内部异常不用它，直接抛英文 `Error`（见 `core.ts` 头注释）。

import { translate, type Message, type ParamArgs } from './core.ts'
import { t } from './index.ts'

export class LocalizedError<S extends string = string> extends Error {
  readonly #text: Message<S>
  readonly #args: ParamArgs<S>

  constructor(text: Message<S>, ...args: ParamArgs<S>) {
    super(translate('en', text, ...args))
    this.name = 'LocalizedError'
    this.#text = text
    this.#args = args
  }

  /** 当前界面语言的文案（显示时才取，所以不随抛出时的语言）。 */
  localized(): string {
    return t(this.#text, ...this.#args)
  }
}

/** 把一个异常变成界面上显示的文字。 */
export function errorText(err: unknown): string {
  if (err instanceof LocalizedError) return err.localized()
  return err instanceof Error ? err.message : String(err)
}
