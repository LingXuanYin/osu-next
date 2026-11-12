/**
 * `sampleResolution.ts` 的纯函数测试——不碰 DOM/AudioContext/SkinSource，只断言候选名优先级、
 * 音量下限、声像公式、断连音真值表。`.mts` 的类型由 `tsconfig.unit.json` 检查（`npm run check` 会跑），
 * 断言由 `node --test` 运行。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { HitSample } from '../beatmap/types.ts'
import {
  MINIMUM_SAMPLE_VOLUME_PERCENT,
  SAMPLE_EXTENSIONS,
  effectiveSampleVolume,
  buildArchiveLookupPlan,
  buildSkinCandidateNames,
  panFor,
  shouldPlayComboBreak,
} from './sampleResolution.ts'

function sample(overrides: Partial<HitSample> = {}): HitSample {
  return {
    name: 'hitnormal',
    normalSet: 'normal',
    additionSet: 'normal',
    index: 0,
    volume: 100,
    filename: '',
    ...overrides,
  }
}

// ---- effectiveSampleVolume ----

test('effectiveSampleVolume: 控制点写 0 仍按 5% 下限播放', () => {
  assert.equal(effectiveSampleVolume(0), MINIMUM_SAMPLE_VOLUME_PERCENT / 100)
})

test('effectiveSampleVolume: 高于下限的值原样换算成 0..1', () => {
  assert.equal(effectiveSampleVolume(70), 0.7)
  assert.equal(effectiveSampleVolume(100), 1)
})

test('effectiveSampleVolume: 低于下限但非零的值仍被拉到下限', () => {
  assert.equal(effectiveSampleVolume(2), 0.05)
})

test('effectiveSampleVolume: 非法输入（NaN/负数）按 0 处理再套下限', () => {
  assert.equal(effectiveSampleVolume(Number.NaN), 0.05)
  assert.equal(effectiveSampleVolume(-10), 0.05)
})

// ---- buildArchiveLookupPlan ----

test('buildArchiveLookupPlan: index=0 且无文件名——空计划，不查归档', () => {
  const plan = buildArchiveLookupPlan(sample({ index: 0 }))
  assert.deepEqual(plan, { exactFilenames: [], probeBaseNames: [] })
})

test('buildArchiveLookupPlan: index=1——查裸 bank 名与跨 bank 裸名，不加后缀', () => {
  const plan = buildArchiveLookupPlan(sample({ index: 1, normalSet: 'soft', name: 'hitclap' }))
  assert.deepEqual(plan.probeBaseNames, ['soft-hitclap', 'hitclap'])
  assert.deepEqual(plan.exactFilenames, [])
})

test('buildArchiveLookupPlan: index>=2——带后缀名 + 跨 bank 裸名，**不含裸 bank 名**', () => {
  const plan = buildArchiveLookupPlan(sample({ index: 2, normalSet: 'normal', name: 'hitnormal' }))
  // 官方 `LegacySkin.getLegacyLookupNames`：`UseCustomSampleBanks == true` 且 Suffix 非空时，
  // `.Where(name => name.EndsWith(Suffix))` 把候选过滤到只剩带后缀的那个——源码注释原文
  // 「it is not allowed to fall back to a non-custom sound」。末尾的跨 bank 裸名是无条件兜底。
  // ⚠️ 这条断言此前写成 `['normal-hitnormal2', 'normal-hitnormal', 'hitnormal']`，
  // 把一处与官方分叉的行为锁成了"预期"：归档里只有 `normal-hitnormal.wav`、没有带后缀名时，
  // 官方会整档查不到转去查皮肤，而多出来的那一步会在归档里就截胡、永远走不到皮肤。
  assert.deepEqual(plan.probeBaseNames, ['normal-hitnormal2', 'hitnormal'])
})

test('buildArchiveLookupPlan: index>=2 且归档只有裸 bank 名时不应命中——官方转去查皮肤', () => {
  const plan = buildArchiveLookupPlan(sample({ index: 3, normalSet: 'soft', name: 'hitwhistle' }))
  assert.ok(!plan.probeBaseNames.includes('soft-hitwhistle'), '不得回退到不带后缀的裸 bank 名')
  assert.deepEqual(plan.probeBaseNames, ['soft-hitwhistle3', 'hitwhistle'])
})

test('buildArchiveLookupPlan: 显式文件名——原样加入 exactFilenames，其后依次是去扩展名的探测名、bank 名、跨 bank 裸名（官方 FileHitSampleInfo.LookupNames 的次序）', () => {
  const plan = buildArchiveLookupPlan(sample({ index: 1, filename: 'my-hit.wav' }))
  assert.deepEqual(plan.exactFilenames, ['my-hit.wav'])
  // 官方：`[Filename, Path.ChangeExtension(Filename, null)]` 接 `HitSampleInfo.LookupNames`（`ConvertHitObjectParser.cs:686-697`）。
  assert.deepEqual(plan.probeBaseNames, ['my-hit', 'normal-hitnormal', 'hitnormal'])
})

test('buildArchiveLookupPlan: 显式文件名但 index 仍是 0——官方 FileHitSampleInfo 强制 customSampleBank=1，\n  这里以"有 filename 就产出计划"覆盖，不依赖调用方先修正 index', () => {
  const plan = buildArchiveLookupPlan(sample({ index: 0, filename: 'hit_1.wav' }))
  assert.deepEqual(plan.exactFilenames, ['hit_1.wav'])
  // index 仍是 0，不产出 bank 名探测——filename 与 index 是两条独立的证据来源；只有去扩展名的那一项跟着文件名走。
  assert.deepEqual(plan.probeBaseNames, ['hit_1'])
})

// 28c-B 号：`lookupNames`（未标 `skinOnly`）视为「谱面文件夹自带一份皮肤」的固定文件名探测——
// 与 index>=1 的 custom sample bank 探测完全独立，即使 index 仍是 0 也要产出候选。
test('buildArchiveLookupPlan: lookupNames 未标 skinOnly——即使 index=0 也加入探测（谱面包自带 spinnerspin.wav）', () => {
  const plan = buildArchiveLookupPlan(sample({ index: 0, lookupNames: ['spinnerspin'] } as Partial<HitSample>))
  assert.deepEqual(plan.probeBaseNames, ['spinnerspin'])
})

test('buildArchiveLookupPlan: lookupNames 标了 skinOnly——不加入归档探测（banana 的 Gameplay/ 路径永远不是合法文件名）', () => {
  const plan = buildArchiveLookupPlan(
    sample({ index: 0, lookupNames: ['Gameplay/catch/fruit-catch-banana'], skinOnly: true } as Partial<HitSample>),
  )
  assert.deepEqual(plan.exactFilenames, [])
  assert.deepEqual(plan.probeBaseNames, [])
})

test('buildArchiveLookupPlan: index>=1 与 lookupNames 同时存在——两条探测都要有（bank 探测在前，lookupNames 追加在后）', () => {
  // name 故意取 HitSampleName 之外的 'spinnerbonus'（这条断言要的正是它的探测名），所以经 unknown 中转。
  const plan = buildArchiveLookupPlan(
    sample({ index: 1, normalSet: 'soft', name: 'spinnerbonus', lookupNames: ['spinnerbonus'] } as unknown as Partial<HitSample>),
  )
  assert.deepEqual(plan.probeBaseNames, ['soft-spinnerbonus', 'spinnerbonus', 'spinnerbonus'])
})

test('SAMPLE_EXTENSIONS: 固定顺序 wav > mp3 > ogg', () => {
  assert.deepEqual(SAMPLE_EXTENSIONS, ['wav', 'mp3', 'ogg'])
})

// ---- buildSkinCandidateNames ----

test('buildSkinCandidateNames: 非 taiko 模式——bank 名之后补上无 bank 的通用名，从不带序号后缀', () => {
  const names = buildSkinCandidateNames(sample({ index: 5, normalSet: 'drum', name: 'hitwhistle' }), 'osu')
  // 官方 `LegacySkin.getLegacyLookupNames`（`LegacySkin.cs:608-632`）：`LookupNames`（`Gameplay/{Bank}-{Name}`、`Gameplay/{Name}`）
  // 各带一个取末段的回退，末尾再无条件 `yield return hitSample.Name`。`UseCustomSampleBanks == false` 的皮肤层把带后缀的名字滤掉。
  assert.deepEqual(names, ['drum-hitwhistle', 'hitwhistle'])
})

test('buildSkinCandidateNames: taiko 模式——taiko- 插在每个候选名前，末尾是无前缀的通用名；内置层只认 bank 名，留在最后', () => {
  const names = buildSkinCandidateNames(sample({ normalSet: 'drum', name: 'hitnormal' }), 'taiko')
  // 官方 `LegacyTaikoSampleInfo.LookupNames`（`TaikoLegacySkinTransformer.cs:257-265`）把 `taiko-` 插进每个候选名的文件名部分之前；
  // 末尾的 universal `hitSample.Name` 是 `LegacySkin` 自己追加的，不带前缀。
  // 最后一项 `drum-hitnormal` 不在官方的玩家皮肤链里：内置默认外观没有带 `taiko-` 的名字，也没有无 bank 的名字，靠它才有声音。
  assert.deepEqual(names, ['taiko-drum-hitnormal', 'taiko-hitnormal', 'hitnormal', 'drum-hitnormal'])
})

test('buildSkinCandidateNames: 自带文件名的采样——文件名与去扩展名的名字排在 bank 名之前（官方 FileHitSampleInfo.LookupNames）', () => {
  const names = buildSkinCandidateNames(sample({ index: 1, filename: 'my.hit.wav' }), 'osu')
  assert.deepEqual(names, ['my.hit.wav', 'my.hit', 'normal-hitnormal', 'hitnormal'])
})

for (const mode of ['catch', 'mania'] as const) {
  test(`buildSkinCandidateNames: ${mode} 模式与 osu! 一样不加前缀`, () => {
    const names = buildSkinCandidateNames(sample(), mode)
    assert.deepEqual(names, ['normal-hitnormal', 'hitnormal'])
  })
}

// ---- panFor ----

test('panFor: 居中位置恒 0', () => {
  assert.equal(panFor(0.5, 0.2), 0)
})

test('panFor: 最左/最右在默认强度下是 ±level', () => {
  assert.equal(panFor(0, 0.2), -0.2)
  assert.equal(panFor(1, 0.2), 0.2)
})

test('panFor: 强度为 0 时恒 0（关闭声像）', () => {
  assert.equal(panFor(0, 0), 0)
  assert.equal(panFor(1, 0), 0)
})

test('panFor: 四分之一位置、强度 1 时按公式算出 -0.5', () => {
  assert.equal(panFor(0.25, 1), -0.5)
})

// ---- shouldPlayComboBreak ----

test('shouldPlayComboBreak: 连击未清零——恒不触发', () => {
  assert.equal(
    shouldPlayComboBreak({ oldCombo: 50, newCombo: 30, firstBreakAlreadyHappened: false, alwaysPlayFirst: true }),
    false,
  )
})

test('shouldPlayComboBreak: 清零且此前连击 > 20——触发', () => {
  assert.equal(
    shouldPlayComboBreak({ oldCombo: 21, newCombo: 0, firstBreakAlreadyHappened: true, alwaysPlayFirst: false }),
    true,
  )
})

test('shouldPlayComboBreak: 清零但连击恰好 20（不 > 20）且已响过首次断连——不触发', () => {
  assert.equal(
    shouldPlayComboBreak({ oldCombo: 20, newCombo: 0, firstBreakAlreadyHappened: true, alwaysPlayFirst: true }),
    false,
  )
})

test('shouldPlayComboBreak: 清零、连击很小、但是本局第一次断连且开关开启——触发', () => {
  assert.equal(
    shouldPlayComboBreak({ oldCombo: 3, newCombo: 0, firstBreakAlreadyHappened: false, alwaysPlayFirst: true }),
    true,
  )
})

test('shouldPlayComboBreak: 清零、连击很小、已经响过首次断连、开关开启——不再触发', () => {
  assert.equal(
    shouldPlayComboBreak({ oldCombo: 3, newCombo: 0, firstBreakAlreadyHappened: true, alwaysPlayFirst: true }),
    false,
  )
})

test('shouldPlayComboBreak: 清零、连击很小、开关关闭——不触发', () => {
  assert.equal(
    shouldPlayComboBreak({ oldCombo: 3, newCombo: 0, firstBreakAlreadyHappened: false, alwaysPlayFirst: false }),
    false,
  )
})

// 19c（D176）：原值 → 新值 + 理由。官方 `ComboEffects.cs:41` 用 `Combo.BindValueChanged` 监听，
// `Bindable.cs:99` 在新旧值相等时直接返回——0 → 0 不触发回调，所以不响断连音，也不记 firstBreakTime。
test('shouldPlayComboBreak: 0 → 0（连击本来就是 0 时再 miss）——不触发，哪怕开关开启且本局还没响过（官方 Bindable 同值不回调）', () => {
  assert.equal(
    shouldPlayComboBreak({ oldCombo: 0, newCombo: 0, firstBreakAlreadyHappened: false, alwaysPlayFirst: true }),
    false,
  )
})

test('shouldPlayComboBreak: 0 → 0 在任何开关组合下都不触发', () => {
  for (const firstBreakAlreadyHappened of [false, true]) {
    for (const alwaysPlayFirst of [false, true]) {
      assert.equal(
        shouldPlayComboBreak({ oldCombo: 0, newCombo: 0, firstBreakAlreadyHappened, alwaysPlayFirst }),
        false,
        `firstBreakAlreadyHappened=${firstBreakAlreadyHappened} alwaysPlayFirst=${alwaysPlayFirst}`,
      )
    }
  }
})

test('shouldPlayComboBreak: 1 → 0（边界：连击刚好 1，首次断连、开关开启）——触发（0 → 0 以外不受影响）', () => {
  assert.equal(
    shouldPlayComboBreak({ oldCombo: 1, newCombo: 0, firstBreakAlreadyHappened: false, alwaysPlayFirst: true }),
    true,
  )
})
