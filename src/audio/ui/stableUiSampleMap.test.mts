// #198「对齐 stable」：界面音效事件 → stable 皮肤音效文件名的映射表（`stableUiSampleMap.ts`）。期望值是 stable 皮肤包里的文件名字面量。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { STABLE_UI_SAMPLE_NAMES, stableSampleNameFor } from './stableUiSampleMap.ts'
import { HOVER_SETS, UI_SAMPLE_IDS } from './uiSamples.ts'

test('悬停与点击：一般控件是 click-short / click-short-confirm（七个样本集都是）', () => {
  for (const set of HOVER_SETS) {
    assert.equal(stableSampleNameFor(`hover:${set}`, 'any'), 'click-short', set)
    assert.equal(stableSampleNameFor(`select:${set}`, 'any'), 'click-short-confirm', set)
  }
})

test('勾选、返回、换屏确认、选歌展开与选难度', () => {
  assert.equal(stableSampleNameFor('checkOn', 'mod-toggle'), 'check-on')
  assert.equal(stableSampleNameFor('checkOff', 'mod-toggle'), 'check-off')
  assert.equal(stableSampleNameFor('screenBack', 'screen-exit'), 'menuback')
  assert.equal(stableSampleNameFor('confirmSelection', 'confirm-selection'), 'menuhit')
  assert.equal(stableSampleNameFor('menuLogoSelect', 'menu-logo'), 'menuhit')
  assert.equal(stableSampleNameFor('carouselExpand', 'carousel-activate:set'), 'select-expand')
  assert.equal(stableSampleNameFor('dropdownOpen', ''), 'select-expand')
  assert.equal(stableSampleNameFor('carouselDifficulty', 'carousel-activate:beatmap'), 'select-difficulty')
  assert.equal(stableSampleNameFor('carouselDifficulty', 'carousel-traversal'), 'select-difficulty')
})

test('返回钮：按来源认出来，悬停 back-button-hover、点击 back-button-click', () => {
  assert.equal(stableSampleNameFor('hover:default', 'screen-back:footer-back'), 'back-button-hover')
  assert.equal(stableSampleNameFor('select:default', 'screen-back:results-back'), 'back-button-click')
})

test('选歌转盘悬停谱面是 menuclick；分组标题按普通的框', () => {
  assert.equal(stableSampleNameFor('hover:default', 'carousel-panel:set'), 'menuclick')
  assert.equal(stableSampleNameFor('hover:default', 'carousel-panel:beatmap'), 'menuclick')
  assert.equal(stableSampleNameFor('hover:default', 'carousel-panel:standalone'), 'menuclick')
  assert.equal(stableSampleNameFor('hover:default', 'carousel-panel:group'), 'click-short')
})

test('主菜单按钮：每个按钮各有悬停与点击（桌面、竖屏入口同一套）', () => {
  const cases: [string, string][] = [
    ['play', 'menu-play'],
    ['solo', 'menu-freeplay'],
    ['roam', 'menu-multiplayer'],
    ['settings', 'menu-options'],
    ['back', 'menu-back'],
  ]
  for (const [kind, stem] of cases) {
    assert.equal(stableSampleNameFor('menuButtonHover', `menu-button-hover:${kind}`), `${stem}-hover`, kind)
    assert.equal(stableSampleNameFor('menuButtonPlay', `menu-button-${kind}`), `${stem}-click`, kind)
  }
  assert.equal(stableSampleNameFor('menuButtonDefault', 'menu-portrait-browse'), 'menu-direct-click')
  assert.equal(stableSampleNameFor('select:button', 'menu-portrait-settings'), 'menu-options-click')
  assert.equal(stableSampleNameFor('menuButtonHover', 'menu-button-hover:unknown'), null, '不认识的按钮种类不乱猜')
})

test('暂停 / 失败菜单按钮：继续、重来、退出各有悬停与点击（来源 gameplay-menu:<id>）', () => {
  const cases: [string, string][] = [
    ['continue', 'pause-continue'],
    ['retry', 'pause-retry'],
    ['quit', 'pause-back'],
  ]
  for (const [id, stem] of cases) {
    assert.equal(stableSampleNameFor('hover:button', `gameplay-menu:${id}`), `${stem}-hover`, id)
    assert.equal(stableSampleNameFor('select:button', `gameplay-menu:${id}`), `${stem}-click`, id)
  }
  // 不认识的 id 照一般按钮。
  assert.equal(stableSampleNameFor('hover:button', 'gameplay-menu:other'), 'click-short')
  assert.equal(stableSampleNameFor('select:button', 'gameplay-menu:other'), 'click-short-confirm')
})

test('打字、滑条、心跳、关掉通知', () => {
  assert.deepEqual(
    (['keyPress1', 'keyPress2', 'keyPress3', 'keyPress4'] as const).map((s) => stableSampleNameFor(s, 'text-input')),
    ['key-press-1', 'key-press-2', 'key-press-3', 'key-press-4'],
  )
  assert.equal(stableSampleNameFor('keyDelete', ''), 'key-delete')
  assert.equal(stableSampleNameFor('keyConfirm', ''), 'key-confirm')
  assert.equal(stableSampleNameFor('keyMove', ''), 'key-movement')
  assert.equal(stableSampleNameFor('notchTick', ''), 'sliderbar')
  assert.equal(stableSampleNameFor('menuLogoHeartbeat', ''), 'heartbeat')
  assert.equal(stableSampleNameFor('menuLogoDownbeat', ''), 'heartbeat')
  assert.equal(stableSampleNameFor('notificationCancel', ''), 'click-close')
})

test('stable 没有对应文件的事件不映射（照常用合成音）', () => {
  for (const id of ['overlayPopIn', 'osdChange', 'notificationDefault', 'resultsPopIn', 'pauseLoop', 'rulesetSwitch', 'selectDisabled', 'error', 'menuButtonHover'] as const) {
    assert.equal(stableSampleNameFor(id, ''), null, id)
  }
})

test('预解码名单含表里每一个能映射出来的名字，且没有重复', () => {
  const produced = new Set<string>()
  const tags = ['', 'screen-back:x', 'carousel-panel:beatmap', ...['play', 'solo', 'roam', 'settings', 'back', 'browse'].flatMap((k) => [`menu-button-${k}`, `menu-button-hover:${k}`, `menu-portrait-${k}`]), ...['continue', 'retry', 'quit'].map((k) => `gameplay-menu:${k}`)]
  for (const id of UI_SAMPLE_IDS) for (const tag of tags) {
    const name = stableSampleNameFor(id, tag)
    if (name !== null) produced.add(name)
  }
  assert.deepEqual([...produced].sort(), [...STABLE_UI_SAMPLE_NAMES].sort())
  assert.equal(new Set(STABLE_UI_SAMPLE_NAMES).size, STABLE_UI_SAMPLE_NAMES.length)
})
