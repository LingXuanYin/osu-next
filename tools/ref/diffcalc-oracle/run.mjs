#!/usr/bin/env node
// Official difficulty oracle runner (see README.md).
//
//   node tools/ref/diffcalc-oracle/run.mjs [--clean] [--no-copy] [--calibrate-only] [--tag <tag>] [--profile 22f]
//
// --profile 22f (ticket 22f): run ONLY the mod-settings job list (Random / Mirror / Difficulty Adjust with settings, jobs below) and write it to
// src/mods/fixtures/oracle-22f/ (built in .tmp/diffcalc-oracle/out-22f/). Without the option nothing below changes.
// OW_ORACLE_NUGET_DIR (env): use that directory as the NuGet package cache instead of .tmp/diffcalc-oracle/nuget (disk-saving: point it at
// another checkout's cache). Unset, nothing changes.
// OW_ORACLE_WORK_DIR (env): use that directory instead of .tmp/diffcalc-oracle as the tool's whole work directory (exported tree, build
// output, NuGet cache unless OW_ORACLE_NUGET_DIR is set, dotnet home, temp, outputs). Unset, nothing changes.
//
// 1. exports the pinned ppy/osu tree once (`git archive`, never a checkout) into
//    .tmp/diffcalc-oracle/osu-<shortsha>/ ;
// 2. builds tools/ref/diffcalc-oracle/DiffcalcOracle.csproj against it (`dotnet build --disable-build-servers`);
// 3. calibrates against ppy's own test vectors - and STOPS (exit 2, nothing written) if any row misses;
// 4. writes the official reference outputs to src/difficulty/fixtures/oracle/.
//
// Everything the toolchain writes stays under .tmp/diffcalc-oracle/ (NuGet cache, dotnet home, temp,
// build output, exported tree). Nothing is written inside the reference tree. No OS-specific tooling is
// used apart from `git`, `tar` and `dotnet` being on PATH.

import { spawn, spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(here, '..', '..', '..')
const args = process.argv.slice(2)
const flag = (name) => args.includes(name)
const option = (name, fallback) => {
  const i = args.indexOf(name)
  return i >= 0 ? args[i + 1] : fallback
}

const TAG = option('--tag', '2026.1117.0-lazer')
const PROFILE = option('--profile', null)
if (PROFILE !== null && PROFILE !== '22f') {
  console.error(`[oracle] unknown --profile ${PROFILE} (only 22f)`)
  process.exit(1)
}
const refRoot = resolve(process.env.OW_REF_ROOT ?? join(repoRoot, '..', 'ppy-osu-ref'))
const refOsu = join(refRoot, 'osu')
const work = process.env.OW_ORACLE_WORK_DIR ? resolve(process.env.OW_ORACLE_WORK_DIR) : join(repoRoot, '.tmp', 'diffcalc-oracle')
const outDirRepo = PROFILE === '22f' ? join(repoRoot, 'src', 'mods', 'fixtures', 'oracle-22f') : join(repoRoot, 'src', 'difficulty', 'fixtures', 'oracle')
const outDirWork = PROFILE === '22f' ? join(work, 'out-22f') : join(work, 'out')
const csproj = join(here, 'DiffcalcOracle.csproj')

const env = {
  ...process.env,
  // Keep every file the toolchain writes inside the workspace.
  NUGET_PACKAGES: process.env.OW_ORACLE_NUGET_DIR ? resolve(process.env.OW_ORACLE_NUGET_DIR) : join(work, 'nuget'),
  NUGET_HTTP_CACHE_PATH: join(work, 'nuget-http-cache'),
  NUGET_PLUGINS_CACHE_PATH: join(work, 'nuget-plugins-cache'),
  DOTNET_CLI_HOME: join(work, 'dotnet-home'),
  DOTNET_CLI_TELEMETRY_OPTOUT: '1',
  DOTNET_NOLOGO: '1',
  DOTNET_ADD_GLOBAL_TOOLS_TO_PATH: 'false',
  DOTNET_GENERATE_ASPNET_CERTIFICATE: 'false',
  DOTNET_CLI_UI_LANGUAGE: 'en',
  VSLANG: '1033',
  TEMP: join(work, 'tmp'),
  TMP: join(work, 'tmp'),
  TMPDIR: join(work, 'tmp'),
}

function stamp(label, t0) {
  console.log(`[oracle] ${label} (${((performance.now() - t0) / 1000).toFixed(1)} s)`)
}

function run(cmd, cmdArgs, opts = {}) {
  const r = spawnSync(cmd, cmdArgs, { stdio: 'inherit', env, cwd: work, ...opts })
  if (r.error) throw r.error
  return r.status ?? 1
}

function capture(cmd, cmdArgs, opts = {}) {
  const r = spawnSync(cmd, cmdArgs, { encoding: 'utf8', env, cwd: work, ...opts })
  if (r.error) throw r.error
  if (r.status !== 0) throw new Error(`${cmd} ${cmdArgs.join(' ')} failed (${r.status}): ${r.stderr}`)
  return r.stdout.trim()
}

for (const d of ['', process.env.OW_ORACLE_NUGET_DIR ? null : 'nuget', 'nuget-http-cache', 'nuget-plugins-cache', 'dotnet-home', 'tmp', PROFILE === '22f' ? 'out-22f' : 'out']) if (d !== null) mkdirSync(join(work, d), { recursive: true })

// ---------------------------------------------------------------- 1. export the pinned tree
const t0 = performance.now()
const commit = capture('git', ['-C', refOsu, 'rev-parse', `${TAG}^{commit}`])
const exported = join(work, `osu-${commit.slice(0, 8)}`)
const marker = join(exported, '.exported-from')

if (existsSync(marker) && readFileSync(marker, 'utf8').trim() === commit) {
  console.log(`[oracle] reusing exported tree ${exported}`)
} else {
  if (existsSync(exported)) {
    console.error(`[oracle] ${exported} exists without a matching marker (interrupted export?). Delete that directory by hand and re-run.`)
    process.exit(1)
  }
  mkdirSync(exported, { recursive: true })
  console.log(`[oracle] exporting ${TAG} (${commit}) from ${refOsu} -> ${exported}`)
  // `git archive` reads the object database only; it never touches the reference tree's index or HEAD.
  const archive = spawn('git', ['-C', refOsu, 'archive', '--format=tar', commit], { stdio: ['ignore', 'pipe', 'inherit'] })
  const tar = spawn('tar', ['-x'], { cwd: exported, stdio: ['pipe', 'inherit', 'inherit'] })
  archive.stdout.pipe(tar.stdin)
  const codes = await Promise.all([archive, tar].map((p) => new Promise((res) => p.on('close', res))))
  if (codes.some((c) => c !== 0)) {
    console.error(`[oracle] export failed (git archive ${codes[0]}, tar ${codes[1]}); delete ${exported} by hand and re-run.`)
    process.exit(1)
  }
  writeFileSync(marker, commit + '\n')
}
stamp('export done', t0)

// ---------------------------------------------------------------- clean (build output only; the NuGet cache stays)
if (flag('--clean')) {
  const projects = ['osu.Game', 'osu.Game.Rulesets.Osu', 'osu.Game.Rulesets.Taiko', 'osu.Game.Rulesets.Catch', 'osu.Game.Rulesets.Mania']
  const victims = [join(work, 'build'), ...projects.flatMap((p) => [join(exported, p, 'bin'), join(exported, p, 'obj')])]
  for (const v of victims) {
    console.log(`[oracle] clean ${v}`)
    rmSync(v, { recursive: true, force: true })
  }
  rmSync(outDirWork, { recursive: true, force: true })
  mkdirSync(outDirWork, { recursive: true })
}

// ---------------------------------------------------------------- 2. build
const sdk = capture('dotnet', ['--version'])
console.log(`[oracle] dotnet SDK ${sdk}`)
const t1 = performance.now()
const buildStatus = run('dotnet', [
  'build', csproj,
  '-c', 'Release',
  '--disable-build-servers', // no MSBuild node reuse / compiler server left running afterwards
  `-p:OsuRoot=${exported}${process.platform === 'win32' ? '\\' : '/'}`,
  // Directory.Build.props puts this tool's obj/ and bin/ under OracleWorkDir; keep it in step with `work` (OW_ORACLE_WORK_DIR).
  `-p:OracleWorkDir=${work}${process.platform === 'win32' ? '\\' : '/'}`,
  '-nologo', '-v:minimal',
])
if (buildStatus !== 0) {
  console.error(`[oracle] build failed (exit ${buildStatus})`)
  process.exit(buildStatus)
}
stamp('build done', t1)
const dll = join(work, 'build', 'bin', 'Release', 'net10.0', 'DiffcalcOracle.dll')
const common = ['--osu-root', exported, '--repo-root', repoRoot, '--commit', commit, '--tag', TAG, '--sdk', sdk]

// ---------------------------------------------------------------- jobs (mods come from the product's own catalogues)
const { coreModsForRuleset, EXCLUSION_GROUPS } = await import(pathToFileURL(join(repoRoot, 'src', 'mods', 'catalogue.ts')).href)
const { challengeModsForRuleset, challengeExclusionGroupsForRuleset } = await import(pathToFileURL(join(repoRoot, 'src', 'mods', 'challengeCatalogue.ts')).href)

const RULESETS = ['osu', 'taiko', 'catch', 'mania']
const fixturesIn = (dir) => readdirSync(join(repoRoot, dir)).filter((f) => f.endsWith('.osu')).sort().map((f) => `${dir}/${f}`)
const native = Object.fromEntries(RULESETS.map((r) => [r, fixturesIn(`src/difficulty/${r}/fixtures`)]))
const convertSource = 'src/difficulty/osu/fixtures/diffcalc-test.osu' // ppy's synthetic osu! beatmap, converted by the target ruleset
const catchHardRock = fixturesIn('src/mods/fixtures/catch-conversion').filter((f) => /\/hardrock-[^/]*\.osu$/.test(f))

// 22f: RD's Seed is null unless set, and the official mod then draws one every time it processes a beatmap (`Seed.Value ??= RNG.Next()`), so a default-job row for RD
// would be one random sample that no calculator can reproduce. RD's rows are in `--profile 22f`, where every job carries its seed.
const SEED_DEPENDENT = new Set(['RD'])
const offered = (r) => [...coreModsForRuleset(r), ...challengeModsForRuleset(r)].map((m) => m.acronym).filter((a) => !SEED_DEPENDENT.has(a))
// Mutually exclusive in this ruleset iff one of the product's group tables holds both (e.g. mania's HD/FI/CO/FL, EZ/AC outside taiko).
const exclusive = (r, a, b) => [...EXCLUSION_GROUPS, ...challengeExclusionGroupsForRuleset(r)].some((g) => g.includes(a) && g.includes(b))
const modSets = (r) => {
  const singles = offered(r)
  const sets = [[], ...singles.map((a) => [a])]
  if (singles.includes('HR') && singles.includes('DT')) sets.push(['HR', 'DT'])
  if (singles.includes('EZ') && singles.includes('HT')) sets.push(['EZ', 'HT'])
  // 22h-3c: HD+FL, where both are offered and not exclusive (FL's hidden branch only applies with HD on).
  if (singles.includes('HD') && singles.includes('FL') && !exclusive(r, 'HD', 'FL')) sets.push(['HD', 'FL'])
  // 22h-3d: HD+HR and HD+DT, where both are offered and not exclusive. HR changes AR, hence TimePreempt and HD's
  // fade-out threshold; DT scales `preempt` but OpacityAt reads unscaled times (OsuDifficultyHitObject.cs:146-175).
  if (singles.includes('HD') && singles.includes('HR') && !exclusive(r, 'HD', 'HR')) sets.push(['HD', 'HR'])
  if (singles.includes('HD') && singles.includes('DT') && !exclusive(r, 'HD', 'DT')) sets.push(['HD', 'DT'])
  return sets
}
const job = (fixture, source, target, mods) => ({ fixture, source, target, mods })
const rulesetOfFixture = (r) => r // native fixtures sit in src/difficulty/<ruleset>/fixtures

const jobs = { difficulty: [], playable: {} }
for (const target of RULESETS) {
  const fixtures = [...native[target].map((f) => job(f, rulesetOfFixture(target), target, null))]
  if (target !== 'osu') fixtures.push(job(convertSource, 'osu', target, null))
  for (const f of fixtures) for (const mods of modSets(target)) jobs.difficulty.push({ ...f, mods })
}

const playable = (target, extra) => {
  const list = []
  const base = [...native[target].map((f) => [f, target])]
  if (target !== 'osu') base.push([convertSource, 'osu'])
  for (const [f, source] of base) for (const mods of extra.mods) list.push(job(f, source, target, mods))
  for (const f of extra.hardRock ?? []) for (const mods of [[], ['HR']]) list.push(job(f, 'osu', target, mods))
  return list
}
jobs.playable.taiko = playable('taiko', { mods: [[], ['HR'], ['EZ'], ['DT']] })
jobs.playable.catch = playable('catch', { mods: [[], ['HR'], ['EZ']], hardRock: catchHardRock })
jobs.playable.mania = playable('mania', { mods: [[], ['HR'], ['EZ']] })
jobs.playable.osu = playable('osu', { mods: [[], ['HR'], ['EZ']] })

// ---- 22f profile: the mod-settings job list. A mod is { acronym, settings } with the official APIMod snake_case setting names (the
// oracle applies them through APIMod.ToMod and fails the job if the official bindable does not hold the requested value). Fixtures are ppy's
// synthetic ones plus one written for this ticket (ow-rd-stack.osu, see its header). Nothing here is a community map.
function jobs22f() {
  const OSU = 'src/difficulty/osu/fixtures'
  const mod = (acronym, settings) => ({ acronym, settings })
  const rd = (seed, extra = {}) => mod('RD', { seed, ...extra })
  const list = { difficulty: [], playable: { osu: [], taiko: [], catch: [], mania: [] } }
  const add = (target, fixture, mods, source = target) => list.playable[target].push({ fixture, source, target, mods })

  // osu RD: seeds x AngleSharpness (7 is the default, 3 and 10 are inside [1, 10] with precision 0.1), on a ppy fixture (33 sliders of all
  // path types, 12 spinners) and on the fixture written for this ticket (stacks, 3/4 meter, over-long sliders). One RD+HR job: HR is
  // applied (P6) before RD (P9), and stacking (P8) sits between them.
  for (const seed of [1, 42, 2147483647]) for (const angle_sharpness of [7, 3]) add('osu', `${OSU}/diffcalc-test.osu`, [rd(seed, { angle_sharpness })])
  for (const [seed, angle_sharpness] of [[7, 7], [-123456789, 10], [2024, 1]]) add('osu', 'src/mods/fixtures/oracle-22f/ow-rd-stack.osu', [rd(seed, { angle_sharpness })])
  for (const angle_sharpness of [7, 3.5]) add('osu', `${OSU}/ow-hidden-stack.osu`, [rd(5, { angle_sharpness })])
  add('osu', `${OSU}/diffcalc-test.osu`, ['HR', rd(42, { angle_sharpness: 7 })])
  // The pre-RD state of the same maps: RD must leave StackHeight as stacking (P8) computed it, so the RD jobs' stackHeight is compared with these.
  add('osu', `${OSU}/diffcalc-test.osu`, [])
  add('osu', `${OSU}/diffcalc-test.osu`, ['HR'])
  add('osu', 'src/mods/fixtures/oracle-22f/ow-rd-stack.osu', [])
  add('osu', `${OSU}/ow-hidden-stack.osu`, [])

  // D365 (12c): the Catmull bulb fixture without mods. The default output has the slider end only; this one carries each slider's length
  // (Path.Distance) and every nested object's position, which is what a test needs to compare against the product's slider geometry.
  add('osu', `${OSU}/ow-catmull-bulb.osu`, [])

  // osu MR: the three reflection axes (MirrorType 0 horizontal, 1 vertical, 2 both). Golden only: the comparison is segment B's.
  for (const reflection of [0, 1, 2]) {
    add('osu', `${OSU}/diffcalc-test.osu`, [mod('MR', { reflection })])
    add('osu', 'src/mods/fixtures/oracle-22f/ow-rd-stack.osu', [mod('MR', { reflection })])
  }

  // DA, four rulesets. Golden only (segment B compares). Settings left out stay at their default (null = the beatmap's value).
  add('osu', `${OSU}/diffcalc-test.osu`, [mod('DA', { circle_size: 6, approach_rate: 9.5, overall_difficulty: 8, drain_rate: 4 })])
  add('osu', `${OSU}/diffcalc-test.osu`, [mod('DA', { approach_rate: 9 })])
  add('osu', `${OSU}/diffcalc-test.osu`, [mod('DA', { extended_limits: true, approach_rate: 11, circle_size: 9.5 })])
  add('taiko', 'src/difficulty/taiko/fixtures/diffcalc-test.osu', [mod('DA', { scroll_speed: 2 })])
  add('taiko', 'src/difficulty/taiko/fixtures/diffcalc-test.osu', [mod('DA', { overall_difficulty: 3.5, drain_rate: 2, scroll_speed: 0.5 })])
  add('taiko', 'src/difficulty/taiko/fixtures/diffcalc-test.osu', [mod('DA', { extended_limits: true, overall_difficulty: 11 })])
  add('catch', 'src/difficulty/catch/fixtures/diffcalc-test.osu', [mod('DA', { circle_size: 3, approach_rate: 9, overall_difficulty: 6, drain_rate: 4 })])
  add('catch', 'src/mods/fixtures/catch-conversion/hardrock-stream.osu', [mod('DA', { hard_rock_offsets: true })], 'osu')
  add('catch', 'src/mods/fixtures/catch-conversion/hardrock-stream.osu', [mod('DA', { hard_rock_offsets: true, approach_rate: 10, circle_size: 5 })], 'osu')
  add('mania', 'src/difficulty/mania/fixtures/diffcalc-test.osu', [mod('DA', { overall_difficulty: 9, drain_rate: 3 })])
  add('mania', 'src/difficulty/mania/fixtures/diffcalc-test.osu', [mod('DA', { extended_limits: true, overall_difficulty: 14 })])

  // taiko RD (native taiko fixtures only: the product does not convert osu! maps to taiko or mania), strong hits included.
  for (const seed of [1, 42, 2147483647]) add('taiko', 'src/difficulty/taiko/fixtures/diffcalc-test.osu', [rd(seed)])
  add('taiko', 'src/difficulty/taiko/fixtures/diffcalc-test-strong.osu', [rd(42)])

  // mania RD and MR.
  for (const seed of [1, 42, 2147483647, -5]) add('mania', 'src/difficulty/mania/fixtures/diffcalc-test.osu', [rd(seed)])
  add('mania', 'src/difficulty/mania/fixtures/diffcalc-test.osu', [mod('MR', {})])

  // catch MR: the native fixture, the osu!->catch conversion of the same ppy map (fruits, juice streams, bananas), and the HR fixture
  // with and without HR offsets (MR runs in P9, after the HR offsets).
  add('catch', 'src/difficulty/catch/fixtures/diffcalc-test.osu', [mod('MR', {})])
  add('catch', `${OSU}/diffcalc-test.osu`, [mod('MR', {})], 'osu')
  add('catch', 'src/mods/fixtures/catch-conversion/hardrock-stream.osu', [mod('MR', {})], 'osu')
  add('catch', 'src/mods/fixtures/catch-conversion/hardrock-stream.osu', ['HR', mod('MR', {})], 'osu')
  return list
}

const jobsToRun = PROFILE === '22f' ? jobs22f() : jobs
const jobsPath = join(work, PROFILE === '22f' ? 'jobs-22f.json' : 'jobs.json')
writeFileSync(jobsPath, JSON.stringify(jobsToRun, null, 1) + '\n')
console.log(`[oracle] jobs${PROFILE ? ` (profile ${PROFILE})` : ''}: difficulty ${jobsToRun.difficulty.length}; playable ${Object.entries(jobsToRun.playable).map(([k, v]) => `${k} ${v.length}`).join(', ')}`)

// ---------------------------------------------------------------- 3. calibrate (stop on any miss)
const t2 = performance.now()
rmSync(outDirWork, { recursive: true, force: true })
mkdirSync(outDirWork, { recursive: true })
const calStatus = run('dotnet', [dll, 'calibrate', ...common, '--out', join(outDirWork, 'calibration.json')])
stamp('calibration done', t2)
if (calStatus !== 0) {
  console.error('[oracle] CALIBRATION FAILED: the oracle does not reproduce ppy\'s own vectors. Nothing was written to the repository. Do not adjust the tool to make it pass; report it.')
  process.exit(2)
}
if (flag('--calibrate-only')) process.exit(0)

// ---------------------------------------------------------------- 4. generate
const t3 = performance.now()
const genStatus = run('dotnet', [dll, 'generate', ...common, '--jobs', jobsPath, '--out-dir', outDirWork, ...(PROFILE ? ['--profile', PROFILE] : [])])
stamp('generation done', t3)
if (genStatus !== 0) {
  console.error(`[oracle] generation reported failing jobs (exit ${genStatus}); outputs are in ${outDirWork} but were NOT copied into the repository.`)
  process.exit(genStatus)
}

if (flag('--no-copy')) {
  console.log(`[oracle] --no-copy: outputs left in ${outDirWork}`)
} else {
  mkdirSync(outDirRepo, { recursive: true })
  cpSync(outDirWork, outDirRepo, { recursive: true })
  console.log(`[oracle] wrote ${readdirSync(outDirRepo).join(', ')} -> ${outDirRepo}`)
}
stamp('total', t0)
