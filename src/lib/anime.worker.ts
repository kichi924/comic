import * as ort from 'onnxruntime-web/wasm'
import loader from 'onnxruntime-web/ort-wasm-simd-threaded.mjs?url'
import binary from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url'

ort.env.wasm.numThreads = 1
ort.env.wasm.wasmPaths = {
  mjs: new URL(loader, self.location.origin).href,
  wasm: new URL(binary, self.location.origin).href,
}
const size = 320 * 320
let session: ort.InferenceSession | undefined
async function draw(rgb: Uint8Array | null) {
  if (!session) {
    const file = await fetch('/ink-v1/anime.onnx', { cache: 'force-cache' })
    if (!file.ok) throw new Error('日漫模型下载失败')
    const bytes = await file.arrayBuffer()
    if (bytes.byteLength !== 17925367) throw new Error('日漫模型下载不完整')
    if (crypto.subtle) {
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
      if (
        Array.from(digest, b => b.toString(16).padStart(2, '0')).join('') !==
        '3f2bd78a0531373fe2d35e35b6eb53ff1cbb425dfda156c156aff86bbd5bd385'
      )
        throw new Error('日漫模型校验异常')
    }
    session = await ort.InferenceSession.create(bytes, { executionProviders: ['wasm'], logSeverityLevel: 3 })
  }
  if (!rgb) return new Uint8Array()
  const planes = new Float32Array(3 * size)
  for (let i = 0; i < size; i++) {
    planes[i] = rgb[3 * i]
    planes[i + size] = rgb[3 * i + 1]
    planes[i + 2 * size] = rgb[3 * i + 2]
  }
  const input = new ort.Tensor('float32', planes, [1, 3, 320, 320])
  const result = await session.run({ input_image: input })
  const values = result.output_image.data as Float32Array
  if (values.length !== size) throw new Error('日漫模型输出尺寸异常')
  const lines = new Uint8Array(size)
  for (let i = 0; i < size; i++) lines[i] = Math.round(255 * values[i])
  input.dispose()
  result.output_image.dispose()
  return lines
}
self.onmessage = ({ data }) => {
  draw(data)
    .then(lines => self.postMessage(lines, { transfer: [lines.buffer] }))
    .catch(e => self.postMessage({ error: e instanceof Error ? e.message : '日漫模型无法运行' }))
}
