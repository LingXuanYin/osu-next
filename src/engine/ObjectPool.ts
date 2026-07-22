// SPEC.md #3: steady-state gameplay must allocate zero new pooled objects per frame.
// Every mode's hit-object visuals (sprites, particles) must be acquired/released through a pool.

export class ObjectPool<T> {
  private readonly free: T[] = []
  private readonly create: () => T
  private readonly reset: (item: T) => void

  constructor(create: () => T, reset: (item: T) => void, initialSize = 0) {
    this.create = create
    this.reset = reset
    for (let i = 0; i < initialSize; i++) this.free.push(create())
  }

  acquire(): T {
    const item = this.free.pop()
    return item ?? this.create()
  }

  release(item: T): void {
    this.reset(item)
    this.free.push(item)
  }

  releaseAll(items: Iterable<T>): void {
    for (const item of items) this.release(item)
  }

  get pooledCount(): number {
    return this.free.length
  }
}
