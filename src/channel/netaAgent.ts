// 「让 Agent 写谱」（Neta Studio / Cohub）：把音频（和要重写时的原谱）放进当前世界，开一轮 agent 对话让它用
// osu-chart-maker skill 写谱，对话结束后把它写进 `charts/` 的新 `.osz` 导入，并弹「Agent 写的谱面」通知。
// 回流有两条路，哪条先到都行（同一个文件只通知一次）：
//   1. agent 写完自己调 `importChart`（带 `source:"agent"` 与摘要），见 `neta.ts`；
//   2. 本模块等这一轮对话结束，扫 `charts/` 里本次开始之后出现的 `.osz`。
// 第 2 条兜底，因为 `cohub desktop open --call` 只送达「发起这轮对话的桌面」，App 经 API 开的对话算不算没有保证。
// SDK 调用全部经 `AgentChartDeps` 注入，单测用假的。

import type { Language } from '../i18n/languages.ts'

export type AgentDifficulty = 'easy' | 'normal' | 'hard' | 'insane'

export const AGENT_DIFFICULTIES: readonly AgentDifficulty[] = ['easy', 'normal', 'hard', 'insane']

export const AGENT_SKILL_ID = '@ncyg191125/osu-chart-maker'

/** agent 这一轮需要的权限：上传音频、开对话（要跑脚本写文件，所以是 fullaccess）、看对话进度。 */
export const AGENT_SCOPES = ['file.edit', 'session.prompt.fullaccess', 'session.view'] as const
export type AgentScope = (typeof AGENT_SCOPES)[number]

export interface AgentAudioSource {
  readonly name: string
  arrayBuffer(): Promise<ArrayBuffer>
}

export interface AgentChartRequest {
  /** 世界里已有的音频（拖入 / 打开），或本地文件（上传进世界）。 */
  readonly audio: { readonly kind: 'space'; readonly path: string } | { readonly kind: 'local'; readonly file: AgentAudioSource }
  /** 重写已有谱面时附上的原 `.osu`，只作参考。 */
  readonly reference?: { readonly name: string; readonly text: string }
  /** 歌名（显示用，也给 agent 当缺省标题）。 */
  readonly songLabel: string
  readonly difficulty: AgentDifficulty
  /** 玩家的要求，原样转给 agent；可为空。 */
  readonly instruction: string
  /** 玩家界面语言，agent 用它回复。 */
  readonly language: Language
  /** Cohub 授权框里给玩家看的理由（已按界面语言取好）。 */
  readonly authorizeReason: string
}

export interface StartedAgentChart {
  readonly sessionId: string
  readonly turnId: string
  readonly startedAt: number
  readonly workDir: string
}

export interface AgentChartDeps {
  /** 这个 App 自己的引用（id 或 `user/space/app`），写进提示让 agent 写完能回调 `importChart`；拿不到为 null。 */
  readonly appRef: string | null
  readonly now: () => number
  readonly authorize: (scopes: readonly AgentScope[], reason: string) => Promise<boolean>
  /** 上传一个文件到世界里的目录，返回它在世界里的路径。 */
  readonly upload: (name: string, bytes: ArrayBuffer, dir: string) => Promise<string>
  readonly writeText: (path: string, text: string) => Promise<void>
  readonly prompt: (title: string, text: string) => Promise<{ sessionId: string; turnId: string }>
}

export class AgentChartDeclined extends Error {}

const safeSegment = (s: string): string =>
  s
    .replace(/[^\p{L}\p{N}._-]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'song'

const LANGUAGE_NAMES: Readonly<Record<Language, string>> = { en: 'English', zh: 'Chinese', ja: 'Japanese', ko: 'Korean' }

/** 给 agent 的提示：英文写操作步骤（skill 也是英文），玩家原话原样嵌入，并说明用什么语言回复。 */
export function buildAgentPrompt(input: {
  readonly audioPath: string
  readonly referencePath: string | null
  readonly songLabel: string
  readonly difficulty: AgentDifficulty
  readonly instruction: string
  readonly language: Language
  readonly appRef: string | null
}): string {
  const lines = [
    `Chart this song for osu!next with the osu-chart-maker skill, from start to a packed .osz, without asking me anything.`,
    ``,
    `- If .agents/skills/osu-chart-maker/ is missing, install it first: npx -y @neta-art/neta-search-cli@latest skills add ${AGENT_SKILL_ID}`,
    `- Audio: ${input.audioPath}`,
    `- Song: ${input.songLabel} (take the real title and artist from the file tags or name if you can; otherwise use this as the title and "Unknown" as the artist)`,
    `- Difficulty: ${input.difficulty[0]!.toUpperCase()}${input.difficulty.slice(1)}`,
  ]
  if (input.referencePath) {
    lines.push(`- This is a rewrite. The player's current chart is ${input.referencePath}: read it to see what they had, then write a new chart from the analysis. Do not copy its objects.`)
  }
  const instruction = input.instruction.trim()
  lines.push(instruction ? `- The player's request, verbatim (follow it as far as the skill allows): «${instruction}»` : `- The player gave no extra request.`)
  lines.push(`- Pack the result into charts/ with chart.py pack.`)
  if (input.appRef) {
    lines.push(
      `- Then import it into the player's game: cohub desktop open ${input.appRef} --call importChart --data '{"path":"charts/<file>.osz","source":"agent","summary":{"version":"<difficulty name>","stars":<star rating>,"note":"<one short sentence on what the chart follows>"}}'. If that command fails, just finish: the game also picks up new files in charts/ by itself.`,
    )
  }
  lines.push(`- Reply to the player in ${LANGUAGE_NAMES[input.language]}.`)
  return lines.join('\n')
}

/** 申请权限 → 放音频（和原谱）进世界 → 开对话。玩家拒绝授权时抛 `AgentChartDeclined`。 */
export async function startAgentChart(request: AgentChartRequest, deps: AgentChartDeps): Promise<StartedAgentChart> {
  if (!(await deps.authorize(AGENT_SCOPES, request.authorizeReason))) throw new AgentChartDeclined('authorization declined')
  const startedAt = deps.now()
  const workDir = `work/agent-chart/${safeSegment(request.songLabel)}-${startedAt}`
  const audioPath =
    request.audio.kind === 'space' ? request.audio.path : await deps.upload(request.audio.file.name, await request.audio.file.arrayBuffer(), workDir)
  let referencePath: string | null = null
  if (request.reference) {
    referencePath = `${workDir}/${safeSegment(request.reference.name.replace(/[.]osu$/i, ''))}.osu`
    await deps.writeText(referencePath, request.reference.text)
  }
  const text = buildAgentPrompt({
    audioPath,
    referencePath,
    songLabel: request.songLabel,
    difficulty: request.difficulty,
    instruction: request.instruction,
    language: request.language,
    appRef: deps.appRef,
  })
  const title = `osu!next chart: ${request.songLabel}`.slice(0, 120)
  const { sessionId, turnId } = await deps.prompt(title, text)
  return { sessionId, turnId, startedAt, workDir }
}

export interface ChartFileEntry {
  readonly path: string
  readonly mtimeMs: number
}

/** 这一轮开始之后出现在 `charts/` 的 `.osz`，最新的在前（容许两秒时钟误差）。 */
export function newChartsSince(entries: readonly ChartFileEntry[], startedAt: number): string[] {
  return entries
    .filter((e) => /[.]osz$/i.test(e.path) && e.mtimeMs >= startedAt - 2000)
    .sort((a, b) => b.mtimeMs - a.mtimeMs)
    .map((e) => e.path)
}

export interface FinishAgentChartDeps {
  /** 等这一轮对话结束，返回最终状态（`completed` / `failed` / …）。 */
  readonly waitForTurn: (sessionId: string, turnId: string) => Promise<string>
  readonly listCharts: () => Promise<readonly ChartFileEntry[]>
  /** agent 已经自己调过 `importChart` 导入了这个文件（特殊通知也已弹过）。 */
  readonly importedByAgent: (path: string) => boolean
  /** 从世界里导入；成功返回谱面集 id（不知道时 null），失败返回 false。 */
  readonly importChart: (path: string) => Promise<{ setId: string | null } | false>
}

export type AgentChartOutcome =
  | { readonly kind: 'imported'; readonly path: string; readonly setId: string | null }
  | { readonly kind: 'already-imported'; readonly path: string }
  | { readonly kind: 'no-chart'; readonly status: string }

/** 对话结束后收尾：agent 已经自己导入了就什么也不做，否则导入这一轮新写出的那张。 */
export async function finishAgentChart(started: StartedAgentChart, deps: FinishAgentChartDeps): Promise<AgentChartOutcome> {
  const status = await deps.waitForTurn(started.sessionId, started.turnId)
  const [newest] = newChartsSince(await deps.listCharts(), started.startedAt)
  if (newest === undefined) return { kind: 'no-chart', status }
  if (deps.importedByAgent(newest)) return { kind: 'already-imported', path: newest }
  const result = await deps.importChart(newest)
  return result === false ? { kind: 'no-chart', status } : { kind: 'imported', path: newest, setId: result.setId }
}
