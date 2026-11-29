const capacity = 8
const headerBytes = 2 * Int32Array.BYTES_PER_ELEMENT

/** Single producer and consumer. The writer never overwrites a slot being read. */
export class FloatRing {
  readonly buffer: SharedArrayBuffer
  private readonly cursors: Int32Array
  private readonly data: Float32Array

  constructor(private readonly stride: number, buffer?: SharedArrayBuffer) {
    this.buffer = buffer ?? new SharedArrayBuffer(headerBytes + capacity * stride * Float32Array.BYTES_PER_ELEMENT)
    this.cursors = new Int32Array(this.buffer, 0, 2)
    this.data = new Float32Array(this.buffer, headerBytes)
  }

  push(values: Float32Array) {
    const write = Atomics.load(this.cursors, 0)
    const read = Atomics.load(this.cursors, 1)
    const next = (write + 1) % capacity
    if (next === read) return false
    this.data.set(values, write * this.stride)
    Atomics.store(this.cursors, 0, next)
    return true
  }

  latest(target: Float32Array) {
    const write = Atomics.load(this.cursors, 0)
    const read = Atomics.load(this.cursors, 1)
    if (write === read) return false
    const offset = ((write + capacity - 1) % capacity) * this.stride
    for (let i = 0; i < this.stride; i++) target[i] = this.data[offset + i]
    Atomics.store(this.cursors, 1, write)
    return true
  }
}
