// #159：漫游台的触屏手势（官方没有漫游台，也没有这种手势；`PRODUCT.md` 偏离登记）。这里只有判定：一次按下到抬起的位移与时长 → 动作。
// DOM 的挂接（哪些目标不算、多指取消、抽屉开着不收）在 `RoamStage.svelte`。
//
// 语义与台上已有的两个入口一致：
//   - 「下一首」= 「换一首」（→ 键、`roam-another`）：当前卡记「跳过」进巡航记录，换到流里的下一张；
//   - 「上一首」= 点唱机的上一首：漫游电台的流只进不退，上一首就是在播的这一首从头放（`jukebox.ts` 的 `prev()`，#87 Q7），不回到跳过的卡；
//   - 点按 = 「开始游玩」：整曲在放时由开局那一侧走「从电台当前位置开打」（#135），这里不区分。
// 方向：上滑、左滑是下一首（内容朝上、朝左走开，下一张从下方、右方进来，同竖向短视频流的习惯）；下滑、右滑是上一首。

/** 一次触点从按下到抬起：位移（CSS px，抬起减按下，y 向下为正）与时长（ms）。 */
export interface RoamGestureSample {
  readonly dx: number
  readonly dy: number
  readonly durationMs: number
}

export type RoamGesture = 'next' | 'previous' | 'tap' | 'none'

/** 滑动的最小位移（主轴，CSS px）：约一个指腹宽，比手指按下时的自然抖动大得多。 */
export const ROAM_SWIPE_MIN_PX = 48
/** 主轴位移至少是副轴的这么多倍才算这一方向的滑动；斜着划（夹角超过约 34°）不算，免得把「想往下拖」读成「往左」。 */
export const ROAM_SWIPE_AXIS_RATIO = 1.5
/** 按住拖得太久（ms）不算滑动：那更像是在看、在犹豫，松手不该换歌。 */
export const ROAM_SWIPE_MAX_MS = 1000
/** 点按：总位移不超过这么多 CSS px …… */
export const ROAM_TAP_MAX_PX = 10
/** …… 且按住不超过这么久（ms）。更久的是长按，不开局。 */
export const ROAM_TAP_MAX_MS = 400

/** 判定一次触点是什么动作。位移介于点按与滑动之间、斜划、太慢、太久都是 `none`（什么也不做）。 */
export function classifyRoamGesture(s: RoamGestureSample): RoamGesture {
  if (!Number.isFinite(s.dx) || !Number.isFinite(s.dy) || !Number.isFinite(s.durationMs) || s.durationMs < 0) return 'none'
  const ax = Math.abs(s.dx)
  const ay = Math.abs(s.dy)
  if (Math.hypot(s.dx, s.dy) <= ROAM_TAP_MAX_PX) return s.durationMs <= ROAM_TAP_MAX_MS ? 'tap' : 'none'
  if (s.durationMs > ROAM_SWIPE_MAX_MS) return 'none'
  if (ay >= ROAM_SWIPE_MIN_PX && ay >= ROAM_SWIPE_AXIS_RATIO * ax) return s.dy < 0 ? 'next' : 'previous'
  if (ax >= ROAM_SWIPE_MIN_PX && ax >= ROAM_SWIPE_AXIS_RATIO * ay) return s.dx < 0 ? 'next' : 'previous'
  return 'none'
}
