<script lang="ts">
  // 38f：设置变更提示条（OSD）的界面。官方 `osu.Game/Overlays/OnScreenDisplay.cs`（容器与时序）+ `Overlays/OSD/Toast.cs`、`TrackedSettingToast.cs`
  // （提示条本身）（`$OW_REF_ROOT/osu` @ `pinned-b11b274d`）。数据来自 `src/settings/osd.ts` 的单槽通道 `osdChannel`：
  // 设置变更与音乐热键等往里 `show`，本组件只画最新的一条。设计稿 `design/component-toast.html`（04 号票）。
  //
  // 结构：
  //   · 位置：屏幕水平居中、垂直 75%（`OnScreenDisplay.cs:39-44` `Position = (0.5, 0.75)`、`Origin = Centre`）；高 110，圆角 20（:30、:44）；
  //     最小宽 240（`Toast.cs:27` `toast_minimum_width`）。
  //   · 三层文字（`Toast.cs:56-85`）：描述（上，14 粗体、大写、字距 1）、值（中，24 细体）、快捷键提示（下，12 粗体、大写、不透明度 0.3）。
  //     有灯时值挨着灯上方（`TrackedSettingToast.cs:88`）。
  //   · 灯（`TrackedSettingToast.cs:66-77`、`:136-200`）：bool 一个灯、亮 = 真；enum 每个值一个灯、只亮当前值。灯 25 × 5、圆角 3、间距 5，
  //     不亮时白 0.4，亮时白并发光，300 ms OutQuint。
  //   · 同一时刻只有一条：新的替换旧的（`:92-96` `box.Child = toast`）——下面用 `{#key seq}` 让内容整个换掉。
  // 时序（`:103-123`）：第一次出现淡入 500 ms OutQuint、高度 99 → 110；最后一次 show 之后保持 500 ms，再淡出 1500 ms InQuint、高度回到 99；
  //   淡入进行中又来新的不重启淡入；淡出中来新的就回到不透明（又开一轮保持 + 淡出）。
  //
  // 声音（`TrackedSettingToast.cs:93-131`，44 段 E）：每条提示出现时播一次，规则在 `settings/osdSounds.ts`（bool 开 / 关、枚举与其它改值；与悬停音共用全局时间戳）；
  // 音乐热键的提示没有声音。提示条不是 `Notification`，不触发通知的弹出 / 关闭音。
  // 输入：纯展示，不接收任何指针与键盘事件（`pointer-events: none`）；读屏通过常驻的 `role="status"` 容器读到新内容。
  import { onMount } from 'svelte'
  import { OSD_FADE_MS, OSD_HOLD_MS, type OsdChannel, type OsdShown } from '../settings/osd.ts'
  import { playOsdSound } from '../settings/osdSounds.ts'
  import { uiSounds } from '../audio/ui/uiSounds.ts'

  let { channel }: { channel: OsdChannel } = $props()

  /** `entering`：刚挂上、还是透明（下一帧切到 `shown`，让 CSS 过渡有起点）；`hidden`：不渲染提示。 */
  type Phase = 'hidden' | 'entering' | 'shown' | 'fading'

  let phase = $state<Phase>('hidden')
  let shown = $state<OsdShown | null>(null)

  let holdTimer: ReturnType<typeof setTimeout> | undefined
  let endTimer: ReturnType<typeof setTimeout> | undefined
  let frame = 0

  function schedule(): void {
    clearTimeout(holdTimer)
    clearTimeout(endTimer)
    holdTimer = setTimeout(() => (phase = 'fading'), OSD_HOLD_MS)
    endTimer = setTimeout(() => (phase = 'hidden'), OSD_HOLD_MS + OSD_FADE_MS)
  }

  onMount(() => {
    const unsubscribe = channel.subscribe(() => {
      shown = channel.latest()
      if (shown !== null) playOsdSound(uiSounds, shown.toast)
      if (phase === 'hidden') {
        phase = 'entering'
        cancelAnimationFrame(frame)
        frame = requestAnimationFrame(() => {
          frame = requestAnimationFrame(() => {
            if (phase === 'entering') phase = 'shown'
          })
        })
      } else if (phase === 'fading') {
        phase = 'shown'
      }
      schedule()
    })
    return () => {
      unsubscribe()
      clearTimeout(holdTimer)
      clearTimeout(endTimer)
      cancelAnimationFrame(frame)
    }
  })
</script>

<div class="osd" data-testid="osd" role="status" aria-live="polite">
  {#if shown !== null && phase !== 'hidden'}
    <div class="osd-box" data-testid="osd-toast" data-phase={phase}>
      {#key shown.seq}
        <div class="osd-content" class:has-lights={shown.toast.lights.length > 0}>
          <div class="osd-desc" data-testid="osd-toast-title">{shown.toast.description}</div>
          <div class="osd-mid">
            <div class="osd-value" data-testid="osd-toast-value">{shown.toast.value}</div>
            {#if shown.toast.lights.length > 0}
              <div class="osd-lights" data-testid="osd-toast-lights">
                {#each shown.toast.lights as lit, i (i)}
                  <span class="osd-light" class:lit data-testid="osd-toast-light" data-lit={lit ? 'true' : 'false'}></span>
                {/each}
              </div>
            {/if}
          </div>
          <div class="osd-extra" data-testid="osd-toast-shortcut">{shown.toast.shortcut}</div>
        </div>
      {/key}
    </div>
  {/if}
</div>

<style>
  /* 容器：只负责定位与 live region，不占版面、不接收输入。z-index 65：在音量浮层（64）与通知托盘（60）之上、FPS 表（70）之下。 */
  .osd {
    position: fixed;
    inset: 0;
    z-index: 65;
    pointer-events: none;
  }

  /* 提示条：水平居中、垂直 75%（`OnScreenDisplay.cs:39-44`）。底色、描边、阴影照设计稿 `component-toast.html`。 */
  .osd-box {
    position: absolute;
    left: 50%;
    top: 75%;
    box-sizing: border-box;
    height: calc(var(--s1) * 110);
    min-width: calc(var(--s1) * 240);
    border-radius: calc(var(--s1) * 20);
    background: linear-gradient(165deg, var(--surface-4), var(--surface-2));
    border: 1px solid var(--border-strong);
    box-shadow: var(--shadow-inset-highlight, none), var(--shadow-lg);
    color: var(--text-primary);
    /* 第一次出现：淡入 500 ms OutQuint，同时高度 99 → 110（用纵向缩放近似，设计稿同一做法）。 */
    opacity: 1;
    transform: translate(-50%, -50%) scaleY(1);
    transition:
      opacity var(--duration-hover, 500ms) var(--ease-out-quint, cubic-bezier(0.23, 1, 0.32, 1)),
      transform var(--duration-hover, 500ms) var(--ease-out-quint, cubic-bezier(0.23, 1, 0.32, 1));
  }
  .osd-box[data-phase='entering'] {
    opacity: 0;
    transform: translate(-50%, -50%) scaleY(0.9);
    transition: none;
  }
  /* 淡出：1500 ms InQuint，高度回到 99（`OnScreenDisplay.cs:116-122`）。 */
  .osd-box[data-phase='fading'] {
    opacity: 0;
    transform: translate(-50%, -50%) scaleY(0.9);
    transition:
      opacity var(--duration-toast-exit, 1500ms) var(--ease-in-quint, cubic-bezier(0.755, 0.05, 0.855, 0.06)),
      transform var(--duration-toast-exit, 1500ms) var(--ease-in-quint, cubic-bezier(0.755, 0.05, 0.855, 0.06));
  }

  .osd-content {
    box-sizing: border-box;
    height: 100%;
    padding: calc(var(--s1) * 10) calc(var(--s1) * 24) calc(var(--s1) * 15);
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
  }

  /* 描述：14 粗体、大写、字距 1（`Toast.cs:62-70`）。 */
  .osd-desc {
    font-size: calc(var(--s1) * 14);
    font-weight: var(--font-weight-bold, 700);
    letter-spacing: 0.07em;
    text-transform: uppercase;
    color: var(--text-secondary);
    white-space: nowrap;
  }

  /* 中间：值（24 细体，`Toast.cs:71-79`）。有灯时值在灯的上方（`TrackedSettingToast.cs:88`：值的 Origin 是 BottomCentre）。 */
  .osd-mid {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: calc(var(--s1) * 6);
  }
  .osd-value {
    font-size: calc(var(--s1) * 24);
    font-weight: var(--font-weight-light, 300);
    line-height: 1.2;
    white-space: nowrap;
  }

  .osd-lights {
    display: flex;
    gap: calc(var(--s1) * 5);
  }
  /* 灯：25 × 5、圆角 3；不亮白 0.4，亮时白并发光，300 ms OutQuint（`TrackedSettingToast.cs:136-200`）。 */
  .osd-light {
    width: calc(var(--s1) * 25);
    height: calc(var(--s1) * 5);
    border-radius: calc(var(--s1) * 3);
    background: hsl(0 0% 100% / 0.4);
    transition:
      background-color 300ms var(--ease-out-quint, ease-out),
      box-shadow 300ms var(--ease-out-quint, ease-out);
  }
  .osd-light.lit {
    background: hsl(0 0% 100%);
    box-shadow: 0 0 calc(var(--s1) * 8) hsl(var(--accent-h) 80% 70% / 0.4);
  }

  /* 快捷键提示：12 粗体、大写、不透明度 0.3（`Toast.cs:80-90`）。没有提示时仍占一行高度，版式不随有无跳动。 */
  .osd-extra {
    min-height: 1em;
    font-size: calc(var(--s1) * 12);
    font-weight: var(--font-weight-bold, 700);
    line-height: 1;
    text-transform: uppercase;
    color: var(--text-muted);
    white-space: nowrap;
  }
</style>
