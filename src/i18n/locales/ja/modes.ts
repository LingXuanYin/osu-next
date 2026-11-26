import type { TranslationTable } from '../../core.ts'

export default {
  'modes.mania.scroll_speed_label': '{ms}ms（速度 {speed}）',

  'modes.skin.builtin_name': '内蔵デフォルト',
  'modes.skin.random_name': 'ランダムスキン',

  'modes.engine.webgl_unavailable': 'プレイ画面には WebGL レンダラーが必要ですが、Pixi の初期化後に得られたレンダラーの種類は {actual} でした（RendererType: WEBGL={webgl}, WEBGPU={webgpu}, CANVAS={canvas}）',
} satisfies TranslationTable
