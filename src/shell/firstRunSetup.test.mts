// 41：首次运行向导的流程规则（官方 `FirstRunSetupOverlay.cs` + `WizardOverlay.cs` 的状态与弹出机制）。
// 期望值取自官方源码的行为（`pinned-b11b274d`），不是从本仓实现反推：
//   · `FirstRunSetupOverlay.cs:54-56`：`ShowFirstRunSetup` 为真时在 `LoadComplete` 调 `Show()`；
//   · `:59-70`：`Show()` 先 `PerformFromScreen(…, MainMenu)`，到了主菜单再 `ReturnToOsuLogo()` 并弹出；
//   · `:72-89`：`PopOut` 时 `CurrentStepIndex != null`（没走完）发「点击继续」通知，点它 `Show()`；
//   · `:91-97`：只有 `ShowNextStep` 之后 `CurrentStepIndex == null`（走完最后一步）才把 `ShowFirstRunSetup` 置 false；
//   · `WizardOverlay.cs:124-135`：返回钮在第 0 步返回 false（浮层照常关闭），其余步骤退一步；
//   · `:142-148`、`:187-209`：弹出时 `CurrentStepIndex == null` 才从第 0 步开始，中途关掉再开停在原来的步骤。

import test from 'node:test'
import assert from 'node:assert/strict'
import { FIRST_RUN_STEPS, createFirstRunSetup, isLastFirstRunStep } from './firstRunSetup.ts'

type Location = 'startup' | 'menu' | 'elsewhere'

function harness(options: { flag?: boolean; location?: Location } = {}) {
  const log: string[] = []
  let flag = options.flag ?? true
  let resume: (() => void) | undefined
  const setup = createFirstRunSetup({
    showFirstRunSetup: () => flag,
    markDone: () => {
      flag = false
      log.push('done')
    },
    returnToMainMenu: () => log.push('toMenu'),
    returnToOsuLogo: () => log.push('logo'),
    notifyResume: (onActivate) => {
      log.push('notify')
      resume = onActivate
    },
  })
  setup.setLocation(options.location ?? 'menu')
  return {
    setup,
    log,
    get flag() {
      return flag
    },
    activateResumeNotification: () => resume?.(),
  }
}

test('两步：语言（welcome）→ 导入（beatmaps）', () => {
  assert.deepEqual([...FIRST_RUN_STEPS], ['welcome', 'beatmaps'])
  assert.equal(isLastFirstRunStep(0), false)
  assert.equal(isLastFirstRunStep(1), true)
})

test('启动：设置为真且在主菜单 ⇒ 先回到 logo 态再弹出第 0 步（官方 Show()：ReturnToOsuLogo 后 base.Show）', () => {
  const h = harness()
  h.setup.startup()
  assert.deepEqual(h.setup.state, { open: true, stepIndex: 0 })
  assert.deepEqual(h.log, ['logo'])
})

test('启动：设置为假 ⇒ 不弹', () => {
  const h = harness({ flag: false })
  h.setup.startup()
  assert.deepEqual(h.setup.state, { open: false, stepIndex: null })
  assert.deepEqual(h.log, [])
})

test('启动时还在启动屏（Intro）：等到主菜单才弹，不去打断 Intro', () => {
  const h = harness({ location: 'startup' })
  h.setup.startup()
  assert.equal(h.setup.state.open, false)
  assert.deepEqual(h.log, [], '启动屏上不调「回主菜单」')
  h.setup.setLocation('menu')
  assert.deepEqual(h.setup.state, { open: true, stepIndex: 0 })
  assert.deepEqual(h.log, ['logo'])
})

test('在别的屏上请求（设置页的「运行设置向导」）：先回主菜单，到了才弹出（官方 PerformFromScreen(MainMenu)）', () => {
  const h = harness({ location: 'elsewhere' })
  h.setup.show()
  assert.equal(h.setup.state.open, false)
  assert.deepEqual(h.log, ['toMenu'])
  h.setup.setLocation('menu')
  assert.deepEqual(h.setup.state, { open: true, stepIndex: 0 })
  assert.deepEqual(h.log, ['toMenu', 'logo'])
})

test('走完两步：下一步 ×2 ⇒ 关闭、步骤清空、设置置 false，且不发通知', () => {
  const h = harness()
  h.setup.startup()
  h.setup.next()
  assert.deepEqual(h.setup.state, { open: true, stepIndex: 1 })
  assert.equal(h.flag, true, '第一步走完设置还不能翻')
  h.setup.next()
  assert.deepEqual(h.setup.state, { open: false, stepIndex: null })
  assert.equal(h.flag, false)
  assert.deepEqual(h.log, ['logo', 'done'], '没有 notify')
})

test('中途关掉：设置不翻，发一条「点击继续」通知；点通知回到原来的那一步', () => {
  const h = harness()
  h.setup.startup()
  h.setup.next()
  h.setup.hide()
  assert.deepEqual(h.setup.state, { open: false, stepIndex: 1 })
  assert.equal(h.flag, true, '中途关掉下次启动还要弹')
  assert.deepEqual(h.log, ['logo', 'notify'])
  h.activateResumeNotification()
  assert.deepEqual(h.setup.state, { open: true, stepIndex: 1 })
  assert.deepEqual(h.log, ['logo', 'notify', 'logo'])
})

test('第 0 步关掉同样算中途：发通知、设置不翻', () => {
  const h = harness()
  h.setup.startup()
  h.setup.hide()
  assert.deepEqual(h.setup.state, { open: false, stepIndex: 0 })
  assert.equal(h.flag, true)
  assert.deepEqual(h.log, ['logo', 'notify'])
})

test('返回：第 1 步退回第 0 步；第 0 步的返回就是关闭（带通知）', () => {
  const h = harness()
  h.setup.startup()
  h.setup.next()
  h.setup.back()
  assert.deepEqual(h.setup.state, { open: true, stepIndex: 0 })
  assert.deepEqual(h.log, ['logo'])
  h.setup.back()
  assert.deepEqual(h.setup.state, { open: false, stepIndex: 0 })
  assert.deepEqual(h.log, ['logo', 'notify'])
})

test('走完之后再弹（设置页重开）：从第 0 步重来，再中途关掉照样发通知', () => {
  const h = harness()
  h.setup.startup()
  h.setup.next()
  h.setup.next()
  assert.equal(h.flag, false)
  h.setup.show()
  assert.deepEqual(h.setup.state, { open: true, stepIndex: 0 })
  h.setup.hide()
  assert.deepEqual(h.log, ['logo', 'done', 'logo', 'notify'])
})

test('走完之后设置已经是假：再次走完不重复置位以外的事（设置页重开走完照样调 markDone，幂等）', () => {
  const h = harness({ flag: false })
  h.setup.show()
  h.setup.next()
  h.setup.next()
  assert.deepEqual(h.log, ['logo', 'done'])
  assert.equal(h.flag, false)
})

test('没开着时 hide / next / back 都是空操作；开着时再 show 也是空操作', () => {
  const h = harness()
  h.setup.hide()
  h.setup.next()
  h.setup.back()
  assert.deepEqual(h.setup.state, { open: false, stepIndex: null })
  assert.deepEqual(h.log, [])
  h.setup.show()
  h.setup.show()
  assert.deepEqual(h.log, ['logo'])
})

test('订阅：状态变化时通知订阅者；退订后不再通知', () => {
  const h = harness()
  const seen: string[] = []
  const unsubscribe = h.setup.subscribe((state) => seen.push(`${state.open}:${state.stepIndex}`))
  h.setup.show()
  h.setup.next()
  unsubscribe()
  h.setup.next()
  assert.deepEqual(seen, ['true:0', 'true:1'])
})
