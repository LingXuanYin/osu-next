// 「让 Agent 写谱」的任务列表（只在 Cohub App 里用）：顶栏的进度块与进度面板读它，`netaAgentRuntime.ts` 写它。
// 纯逻辑：阶段从 agent 实际跑过的命令推出来（osu-chart-maker 每一步都是固定脚本），任务落盘的格式与校验也在这里；
// 存哪、怎么轮询由调用方注入。

/** 一张谱从提交到进库的六段。`upload` 是我们自己把音频放进世界；其余五段从 agent 的命令推出。 */
export const AGENT_STAGES = ['upload', 'analyse', 'chart', 'check', 'pack', 'import'] as const
export type AgentStage = (typeof AGENT_STAGES)[number]

export type AgentJobStatus = 'running' | 'done' | 'failed'

export interface AgentJob {
  /** 这一轮对话的 turn id（一轮一张谱）。 */
  readonly id: string
  readonly spaceId: string
  readonly sessionId: string
  readonly songLabel: string
  readonly difficulty: string
  readonly startedAt: number
  readonly stage: AgentStage
  readonly status: AgentJobStatus
  readonly finishedAt: number | null
  /** 进库后的谱面集 id（`done` 且导入成功时）。 */
  readonly setId: string | null
  /** 宿主能不能打开这轮对话（独立 `/w/...` 页面不能）。 */
  readonly canOpenChat: boolean
  /** 玩家看过结果（点开面板之后）；没看过的完成任务让顶栏一直亮着。 */
  readonly seen: boolean
}

// ---- 阶段解析 -------------------------------------------------------------------------------------------------------

/** 命令里出现这些就说明到了这一段（按段的先后排；取到过的最后一段）。 */
const STAGE_MARKERS: ReadonlyArray<readonly [AgentStage, RegExp]> = [
  ['analyse', /analyze[.]py|setup[.]sh/],
  ['chart', /brief[.]md|plan[.]txt|chart[.]py\s+(draft|build)/],
  ['check', /validate[.]mjs/],
  ['pack', /chart[.]py\s+pack/],
  ['import', /importChart/],
]

/** 一条消息内容里能当作「做了什么」的文字：shell 命令，以及工具调用参数里的字符串（命令、文件路径）。 */
export function signalsFromContent(content: readonly unknown[]): string[] {
  const out: string[] = []
  for (const block of content) {
    if (typeof block !== 'object' || block === null) continue
    const b = block as { type?: unknown; command?: unknown; input?: unknown }
    if (b.type === 'shell_command' && typeof b.command === 'string') out.push(b.command)
    else if (b.type === 'tool_use' && typeof b.input === 'object' && b.input !== null) {
      for (const value of Object.values(b.input as Record<string, unknown>)) if (typeof value === 'string') out.push(value.slice(0, 2000))
    }
  }
  return out
}

/** 走到过的最后一段；一条都没认出来时保持 `current`（阶段只进不退）。 */
export function stageFromSignals(signals: readonly string[], current: AgentStage): AgentStage {
  let index = AGENT_STAGES.indexOf(current)
  for (const text of signals) {
    for (const [stage, re] of STAGE_MARKERS) {
      const i = AGENT_STAGES.indexOf(stage)
      if (i > index && re.test(text)) index = i
    }
  }
  return AGENT_STAGES[index]!
}

// ---- 显示 -----------------------------------------------------------------------------------------------------------

/** `mm:ss`，一小时以上 `h:mm:ss`。 */
export function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const mm = String(m).padStart(2, '0')
  const ss = String(s).padStart(2, '0')
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`
}

/** 顶栏状态块要显示的那一条：最早开始、还在跑的任务；没有在跑的就是最近一条没看过的完成 / 失败任务；都没有为 null（顶栏不占位）。 */
export function headlineJob(jobs: readonly AgentJob[]): { job: AgentJob; running: number } | null {
  const running = jobs.filter((j) => j.status === 'running')
  if (running.length > 0) return { job: running.reduce((a, b) => (a.startedAt <= b.startedAt ? a : b)), running: running.length }
  const unseen = jobs.filter((j) => !j.seen)
  if (unseen.length === 0) return null
  return { job: unseen.reduce((a, b) => ((a.finishedAt ?? 0) >= (b.finishedAt ?? 0) ? a : b)), running: 0 }
}

// ---- 落盘 -----------------------------------------------------------------------------------------------------------

/** 落盘的东西不可信（旧版本、手改）：逐字段校验，不合格的整条丢掉。 */
export function parseStoredJob(value: unknown): AgentJob | null {
  if (typeof value !== 'object' || value === null) return null
  const v = value as Record<string, unknown>
  const str = (k: string): string | null => (typeof v[k] === 'string' && (v[k] as string).length > 0 ? (v[k] as string) : null)
  const num = (k: string): number | null => (typeof v[k] === 'number' && Number.isFinite(v[k]) ? (v[k] as number) : null)
  const id = str('id')
  const spaceId = str('spaceId')
  const sessionId = str('sessionId')
  const startedAt = num('startedAt')
  if (!id || !spaceId || !sessionId || startedAt === null) return null
  const stage = AGENT_STAGES.includes(v.stage as AgentStage) ? (v.stage as AgentStage) : 'analyse'
  const status: AgentJobStatus = v.status === 'done' || v.status === 'failed' ? v.status : 'running'
  return {
    id,
    spaceId,
    sessionId,
    songLabel: typeof v.songLabel === 'string' ? v.songLabel.slice(0, 200) : '',
    difficulty: typeof v.difficulty === 'string' ? v.difficulty.slice(0, 20) : '',
    startedAt,
    stage,
    status,
    finishedAt: num('finishedAt'),
    setId: str('setId'),
    canOpenChat: v.canOpenChat === true,
    seen: v.seen === true,
  }
}

/** 落盘的任务多久以后不再保留：跑着的超过这个时长按超时处理，结束的超过这个时长清掉。 */
export const AGENT_JOB_KEEP_MS = 24 * 60 * 60_000

/** 读回来之后的清理：太旧的丢掉，最多留 `max` 条（新的在前）。 */
export function pruneJobs(jobs: readonly AgentJob[], now: number, max = 10): AgentJob[] {
  return jobs
    .filter((j) => now - (j.finishedAt ?? j.startedAt) < AGENT_JOB_KEEP_MS)
    .sort((a, b) => b.startedAt - a.startedAt)
    .slice(0, max)
}

// ---- 内存里的任务表 ---------------------------------------------------------------------------------------------------

export interface AgentJobList {
  readonly subscribe: (run: (jobs: readonly AgentJob[]) => void) => () => void
  get(): readonly AgentJob[]
  /** 放进一条（同 id 覆盖），按开始时间新的在前。 */
  put(job: AgentJob): void
  update(id: string, patch: Partial<Omit<AgentJob, 'id'>>): void
  remove(id: string): void
  /** 把所有结束了的标成看过（打开面板时）。 */
  markSeen(): void
}

/** `persist`：每次变动后整表交给调用方落盘（调用方自己去抖、吞错）。 */
export function createAgentJobList(initial: readonly AgentJob[] = [], persist: (jobs: readonly AgentJob[]) => void = () => {}): AgentJobList {
  let jobs: readonly AgentJob[] = initial
  const listeners = new Set<(jobs: readonly AgentJob[]) => void>()
  const set = (next: readonly AgentJob[]): void => {
    jobs = next
    for (const l of [...listeners]) l(jobs)
    persist(jobs)
  }
  return {
    subscribe(run) {
      listeners.add(run)
      run(jobs)
      return () => listeners.delete(run)
    },
    get: () => jobs,
    put: (job) => set([job, ...jobs.filter((j) => j.id !== job.id)].sort((a, b) => b.startedAt - a.startedAt)),
    update: (id, patch) => {
      if (!jobs.some((j) => j.id === id)) return
      set(jobs.map((j) => (j.id === id ? { ...j, ...patch } : j)))
    },
    remove: (id) => set(jobs.filter((j) => j.id !== id)),
    markSeen: () => {
      if (!jobs.some((j) => j.status !== 'running' && !j.seen)) return
      set(jobs.map((j) => (j.status !== 'running' && !j.seen ? { ...j, seen: true } : j)))
    },
  }
}
