// 23c：把解码好的音轨按 `tempo` 时间伸缩成一份新的 `AudioBuffer`（时长 = 原始 / tempo，音高不变）。算法在 `timeStretch.ts`，
// 在 `timeStretchWorker.ts` 起的 worker 里跑（每次一个，算完即停）；结果交给 `AudioClock.useTimeStretchedTrack()`。
// 49f：这个函数本身每次调用都起一个 worker、算一份新的；同一游玩会话里重开复用结果靠 `playTrackCache.ts`（游玩屏只经它调用）。

import { LocalizedError } from '../i18n/localizedError.ts'
import { GameplayStrings } from '../i18n/strings/gameplay.ts'
import { ChunkLoadError } from '../engine/chunkLoadFailure.ts'
import { timeStretch } from './timeStretch.ts'

export interface TimeStretchRequest {
  readonly channels: Float32Array[]
  readonly sampleRate: number
  readonly tempo: number
}

export interface TimeStretchResponse {
  readonly channels: Float32Array[]
}

export function stretchTrack(context: BaseAudioContext, track: AudioBuffer, tempo: number): Promise<AudioBuffer> {
  // 拷贝出各声道再转移给 worker：`getChannelData()` 返回的是 `AudioBuffer` 自己的存储，不能转移。
  const channels = Array.from({ length: track.numberOfChannels }, (_, i) => track.getChannelData(i).slice())
  // 没有 Worker 的环境（小红书小工具版的容器不给模块 Worker）：同线程算，结果同形。
  if (typeof Worker === 'undefined') {
    return new Promise<AudioBuffer>((resolve) => setTimeout(resolve, 0)).then(() => toBuffer(context, timeStretch(channels, track.sampleRate, tempo), track.sampleRate))
  }
  const worker = new Worker(new URL('./timeStretchWorker.ts', import.meta.url), { type: 'module' })
  return new Promise<AudioBuffer>((resolve, reject) => {
    worker.onmessage = (event: MessageEvent<TimeStretchResponse>) => {
      worker.terminate()
      resolve(toBuffer(context, event.data.channels, track.sampleRate))
    }
    worker.onerror = (event) => {
      worker.terminate()
      // 335：脚本本身取不到（Worker 脚本 404 等）时 `error` 是普通的 Event，没有 message（探针在远端 Chromium 上核对过）：这是分包加载失败，
      // 交给刷新提示（`engine/chunkLoadFailure.ts`）。脚本运行时抛出的异常是 ErrorEvent，带非空的 message，照旧显示。
      // message 为空串的 ErrorEvent 也没有可以显示的原因，同样按这一类处理（判 `!message`，不是判 `typeof !== 'string'`）。
      // 按 message 判断而不是按 `instanceof ErrorEvent`：Node（单测）里没有 ErrorEvent 这个全局，构造器判断会在这里抛 ReferenceError，拒绝永远不发生。
      if (!(event as Partial<ErrorEvent>).message) {
        reject(new ChunkLoadError('timeStretchWorker'))
        return
      }
      // 这条拒绝经游玩屏的装配失败错误条到达界面，所以走文案表（`message` 仍是英文）。
      reject(new LocalizedError(GameplayStrings.errorTimeStretchWorker, { detail: event.message }))
    }
    const request: TimeStretchRequest = { channels, sampleRate: track.sampleRate, tempo }
    worker.postMessage(request, channels.map((c) => c.buffer))
  })
}

function toBuffer(context: BaseAudioContext, out: readonly Float32Array[], sampleRate: number): AudioBuffer {
  const stretched = context.createBuffer(out.length, out[0]!.length, sampleRate)
  out.forEach((data, i) => stretched.copyToChannel(data as Float32Array<ArrayBuffer>, i))
  return stretched
}
