// 23c：把解码好的音轨按 `tempo` 时间伸缩成一份新的 `AudioBuffer`（时长 = 原始 / tempo，音高不变）。算法在 `timeStretch.ts`，
// 在 `timeStretchWorker.ts` 起的 worker 里跑（每次一个，算完即停）；结果交给 `AudioClock.useTimeStretchedTrack()`。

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
  const worker = new Worker(new URL('./timeStretchWorker.ts', import.meta.url), { type: 'module' })
  return new Promise<AudioBuffer>((resolve, reject) => {
    worker.onmessage = (event: MessageEvent<TimeStretchResponse>) => {
      worker.terminate()
      const out = event.data.channels
      const stretched = context.createBuffer(out.length, out[0]!.length, track.sampleRate)
      out.forEach((data, i) => stretched.copyToChannel(data as Float32Array<ArrayBuffer>, i))
      resolve(stretched)
    }
    worker.onerror = (event) => {
      worker.terminate()
      reject(new Error(`Time-stretch worker error: ${event.message}`))
    }
    const request: TimeStretchRequest = { channels, sampleRate: track.sampleRate, tempo }
    worker.postMessage(request, channels.map((c) => c.buffer))
  })
}
