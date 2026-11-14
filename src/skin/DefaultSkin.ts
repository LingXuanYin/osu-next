import type { RgbColour, SkinSource } from './types.ts'
import { TEXTURE_CATALOGUE } from './svg/catalogue.ts'
import { comboColourAt } from './colours.ts'
import { DEFAULT_SKIN_CONFIG } from './config.ts'
import { resolveSampleUrl } from './audio/hitSounds.ts'

/**
 * 内置默认外观：`SkinSource` 接口目前唯一的实现。四个方法全部同步返回，纹理是运行期拼出的
 * SVG data URI（`svg/catalogue.ts`），打击音是运行期合成的 WAV data URI（`audio/hitSounds.ts`）——
 * 默认皮肤目录（`src/skin/`）下没有任何二进制文件，`noBinaryAssets.test.mts` 断言这一点。
 *
 * 结果按逻辑名缓存：同一个名字重复查询直接命中缓存，不重复重建字符串/重新合成 PCM（纹理/音频
 * 生成本身不算贵，但既然结果是纯函数、天然可缓存，缓存一份没有下行代价）。
 *
 * **全仓只应存在一处对本类的 `new` 构造**——见 `index.ts`。这里之所以仍然 `export class`
 * 而不是只导出单例，是让 `DefaultSkin.test.mts` 能各自 `new` 一份互不共享缓存状态地测试
 * （对齐 `AudioManager.ts` 导出类给测试用、生产代码只用单例的既有写法）。
 */
export class DefaultSkin implements SkinSource {
  #textureCache = new Map<string, string | null>()

  getTextureUrl(elementName: string): string | null {
    const key = elementName.trim().toLowerCase()
    const cached = this.#textureCache.get(key)
    if (cached !== undefined) return cached

    // 48s：名字来自用户文件，只认目录自有的键；`constructor` / `__proto__` 这类与 `Object.prototype` 成员同名的名字是普通的缺图名。
    const entry = Object.hasOwn(TEXTURE_CATALOGUE, key) ? TEXTURE_CATALOGUE[key] : undefined
    const url = entry ? entry.build() : null
    this.#textureCache.set(key, url)
    return url
  }

  getSampleUrl(sampleName: string | readonly string[]): string | null {
    const candidates = typeof sampleName === 'string' ? [sampleName] : sampleName
    for (const candidate of candidates) {
      const url = resolveSampleUrl(candidate.trim().toLowerCase())
      if (url !== null) return url
    }
    return null
  }

  /** 39e：`index` 是官方的连击序号，第一个连击是 1（`beatmap/comboInformation.ts`；官方 ArgonSkin.cs:53-54「this starts from index 1, not 0」，
   *  官方内置色表为此错开了一位）。内置色表这样取，第一个连击仍是表里第 0 色，与 39e 之前的画面一致。 */
  getComboColour(index: number): RgbColour {
    return comboColourAt(index - 1)
  }

  getConfig<T>(key: string): T | undefined {
    return DEFAULT_SKIN_CONFIG[key] as T | undefined
  }
}
