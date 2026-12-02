
class ClyPcm16 extends AudioWorkletProcessor {
  constructor(options) {
    super()
    this.step = sampleRate / options.processorOptions.targetRate
    this.position = 0
    this.previous = 0
    // Kept separately: once a chunk's buffer is transferred to the page, the
    // old array reads as empty, so its length cannot size the next one.
    this.size = options.processorOptions.chunkSamples
    this.chunk = new Int16Array(this.size)
    this.filled = 0
  }
  process(inputs) {
    const input = inputs[0] && inputs[0][0]
    if (!input) return true
    // Linear interpolation from the device rate down to 16 kHz.
    while (this.position < input.length) {
      const index = Math.floor(this.position)
      const fraction = this.position - index
      const a = index === 0 ? this.previous : input[index - 1]
      const b = input[index]
      const value = a + (b - a) * fraction
      const clamped = Math.max(-1, Math.min(1, value))
      this.chunk[this.filled++] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff
      if (this.filled === this.size) {
        this.port.postMessage(this.chunk.buffer, [this.chunk.buffer])
        this.chunk = new Int16Array(this.size)
        this.filled = 0
      }
      this.position += this.step
    }
    this.position -= input.length
    this.previous = input[input.length - 1]
    return true
  }
}
registerProcessor('cly-pcm16', ClyPcm16)
