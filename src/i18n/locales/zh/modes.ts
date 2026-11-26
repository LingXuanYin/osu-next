import type { TranslationTable } from '../../core.ts'

export default {
  'modes.mania.scroll_speed_label': '{ms}ms（速度 {speed}）',

  'modes.skin.builtin_name': '内置默认外观',
  'modes.skin.random_name': '随机皮肤',

  'modes.engine.webgl_unavailable': '游玩画面需要 WebGL 渲染器，但 Pixi 初始化后得到的渲染器类型是 {actual}（RendererType: WEBGL={webgl}, WEBGPU={webgpu}, CANVAS={canvas}）',
} satisfies TranslationTable
