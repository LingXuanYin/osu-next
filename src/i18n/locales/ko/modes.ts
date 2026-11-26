import type { TranslationTable } from '../../core.ts'

export default {
  'modes.mania.scroll_speed_label': '{ms}ms (속도 {speed})',

  'modes.skin.builtin_name': '기본 내장',
  'modes.skin.random_name': '랜덤 스킨',

  'modes.engine.webgl_unavailable': '플레이 화면에는 WebGL 렌더러가 필요하지만, Pixi 초기화 후 얻은 렌더러 종류는 {actual}이었습니다 (RendererType: WEBGL={webgl}, WEBGPU={webgpu}, CANVAS={canvas})',
} satisfies TranslationTable
