// 共享 logo 的占位登记（纯逻辑，不碰 DOM）。
//
// 同一时刻只有一个 owner 持有 logo（主菜单、选歌页、过渡屏各自认领）。owner 切换时，交接起点取上一个 owner
// 最后一次报告的帧（几何与值）。释放只清掉自己：当前 owner 仍是自己时才清，所以新屏的认领与旧屏的释放先后无关。
// 释放之后 logo 仍在过渡动画里（没有 owner），交接层继续报告帧，那些帧同样是下一段的起点。
//
// 点击门（官方 OsuLogo.cs:383）：HandlePositionalInput = base && Alpha > 0.2f。过渡屏的输入是悬停，不走点击开局
// （PlayerLoader.cs:136-144，Action 为 null）。

import type { LogoArrival, LogoFrame, LogoGeometry, LogoOwner, PriorLogo } from './logoHandoff.ts'

/** OsuLogo.cs:383：Alpha > 0.2f 才接收输入。 */
export const LOGO_POINTER_MIN_ALPHA = 0.2

/** 一个 owner 的占位。geometry() 每帧读取；交接层用它做 incoming / outgoing 的几何。 */
export interface LogoSlot {
  readonly owner: LogoOwner
  geometry(): LogoGeometry | null
  /** 'click'：主菜单、选歌页；'hover'：过渡屏（只做悬停检测，不触发 onActivate）。 */
  readonly input: 'click' | 'hover'
  /** 选歌页：!canStartSelected。 */
  readonly disabled: boolean
  onActivate?(): void
  onHoverChange?(hovered: boolean): void
  /** 到达方式（官方 `LogoArriving` 的 `resuming`、过渡屏的 `QuickRestart`）；缺省 `enter`，主菜单由上一个持有者推断。 */
  readonly arrival?: LogoArrival
  /** 同一持有者内几何的「状态」（主菜单的 Initial / TopLevel）。变了就按 `stateTween` 补间，其余几何变化（页脚移动、窗口缩放）瞬时跟随。 */
  stateKey?(): string
  readonly stateTween?: { readonly ms: number; readonly easing: number }
  /** 为真时 logo 淡出（选歌页 Mods 浮层打开，官方 `SongSelect.cs:393-400` 200 ms OutQuint）。 */
  dimmed?(): boolean
  /** 按钮的可访问名称（主菜单「展开或收起菜单」、选歌页「开始当前选中的难度」）；缺省 `osu! logo`。 */
  readonly ariaLabel?: string
  /** 层每帧算出 logo 帧之后回调持有者（主菜单据此让按钮行里的占位跟着 logo 的当前尺寸，D308）。 */
  onFrame?(frame: LogoFrame): void
}

export interface LogoClaim {
  readonly owner: LogoOwner
  /** 认领时上一个 owner 的交接起点（最后一帧）；没有上一个 owner 或它从未报告过帧时为 null。 */
  readonly handoffFrom: PriorLogo | null
  /** 释放。只在当前 owner 仍是这次认领时才清；被别的 owner 取代之后调用无效果。 */
  release(): void
}

export interface LogoRegistry {
  claim(slot: LogoSlot): LogoClaim
  /** 交接层每帧报告它画出的 logo 帧（不论当前有没有 owner）。 */
  report(frame: LogoFrame): void
  /** 当前 owner 的名字，没有则为 null。 */
  owner(): LogoOwner | null
}

export function createLogoRegistry(): LogoRegistry {
  let current: { slot: LogoSlot } | null = null
  let lastOwner: LogoOwner | null = null
  let lastFrame: LogoFrame | null = null
  return {
    claim(slot) {
      const handoffFrom: PriorLogo | null =
        lastOwner !== null && lastFrame !== null ? { owner: lastOwner, last: lastFrame } : null
      const record = { slot }
      current = record
      lastOwner = slot.owner
      return {
        owner: slot.owner,
        handoffFrom,
        release() {
          if (current === record) current = null
        },
      }
    },
    report(frame) {
      lastFrame = frame
    },
    owner() {
      return current?.slot.owner ?? null
    },
  }
}

const defaultRegistry = createLogoRegistry()

/** 认领 logo 的占位（默认登记）。 */
export function claimLogo(slot: LogoSlot): LogoClaim {
  return defaultRegistry.claim(slot)
}

/** 交接层报告本帧的 logo（默认登记）。 */
export function reportLogoFrame(frame: LogoFrame): void {
  defaultRegistry.report(frame)
}

/** 当前 owner（默认登记）。 */
export function currentLogoOwner(): LogoOwner | null {
  return defaultRegistry.owner()
}

/** 点击门：只有点击输入、未禁用、且 logo 透明度大于 0.2 时才算点击开局（OsuLogo.cs:383）。 */
export function acceptsLogoClick(slot: Pick<LogoSlot, 'input' | 'disabled'>, alpha: number): boolean {
  return slot.input === 'click' && !slot.disabled && alpha > LOGO_POINTER_MIN_ALPHA
}
