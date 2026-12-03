// #17 PR-B：数据带里判定格与小条的标题（`.stat-header` 里的 `.stat-header-text`）放不下时按比例缩小字号，不截断、不换行（17q 的同一条规矩，
// 原先写在 `StatisticDisplay.svelte` 里；V8 的格子更窄，`SPINNER BONUS` 这类长名字更容易放不下）。
// 量宽与 `FixedWidthText` 同一口径：取浏览器排出来的实际宽。先把字号还原到样式表的值再量，所以重复量不抖动；格子尺寸变了、字体到了都重量。
// 缩放下限是样式表字号的 `MIN_RATIO`，到了下限也不截断。

const MIN_RATIO = 0.72
const TOLERANCE_PX = 0.05
const REFINE_STEPS = 6

/** Svelte action：挂在 `.stat-header` 上，缩它里面的 `.stat-header-text`。 */
export function fitHeader(pill: HTMLElement): { destroy(): void } {
  const text = pill.querySelector<HTMLElement>('.stat-header-text')
  if (!text) return { destroy() {} }
  const usableWidth = (): number => {
    const rect = pill.getBoundingClientRect().width
    const style = getComputedStyle(pill)
    const pad = Number.parseFloat(style.paddingLeft) + Number.parseFloat(style.paddingRight)
    const layout = pill.offsetWidth
    return layout > 0 && Number.isFinite(pad) ? (rect * (layout - pad)) / layout : rect
  }
  const fit = (): void => {
    text.style.fontSize = ''
    const basePx = Number.parseFloat(getComputedStyle(text).fontSize)
    const available = usableWidth()
    let width = text.getBoundingClientRect().width
    if (!(basePx > 0) || !(available > 0) || !(width > 0) || width <= available + TOLERANCE_PX) return
    let ratio = 1
    for (let step = 0; step < REFINE_STEPS && width > available + TOLERANCE_PX && ratio > MIN_RATIO; step++) {
      ratio = Math.max(MIN_RATIO, ratio * (available / width) * 0.998)
      text.style.fontSize = `${basePx * ratio}px`
      width = text.getBoundingClientRect().width
    }
  }
  fit()
  const observer = new ResizeObserver(fit)
  observer.observe(pill)
  document.fonts?.addEventListener('loadingdone', fit)
  return {
    destroy() {
      observer.disconnect()
      document.fonts?.removeEventListener('loadingdone', fit)
    },
  }
}
