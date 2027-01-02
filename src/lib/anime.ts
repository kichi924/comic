// Both engines use the same Informative Drawings weights. Never send pixels to
// a server as a fallback for a local error. A page only opts in for one project.
export type InkEngine = 'local' | 'server'
let worker: Worker | undefined
let idle: ReturnType<typeof setTimeout>
let queue: Promise<unknown> = Promise.resolve()
function release() {
  worker?.terminate()
  worker = undefined
}
function enqueue(frame: Uint8Array<ArrayBuffer> | null) {
  const task = queue.then(
    () =>
      new Promise<Uint8Array>((resolve, reject) => {
        clearTimeout(idle)
        const client = (worker ??= new Worker(new URL('./anime.worker.ts', import.meta.url), { type: 'module' }))
        const timer = setTimeout(() => failed('本机 AI 等待超时，可切换到云端线稿'), 90000)
        function failed(reason: string) {
          clearTimeout(timer)
          release()
          reject(new Error(reason))
        }
        client.onerror = () => failed('浏览器无法加载 AI 组件，请切换到云端线稿')
        client.onmessage = ({ data }) => {
          clearTimeout(timer)
          if (data.error) return failed(data.error)
          idle = setTimeout(release, 60_000)
          resolve(data)
        }
        client.postMessage(frame, frame ? [frame.buffer] : [])
      })
  )
  queue = task.catch(() => undefined)
  return task
}

export function prepareAnime() {
  return enqueue(null)
}

async function infer(rgb: Uint8Array<ArrayBuffer>, engine: InkEngine) {
  if (engine === 'local') return enqueue(rgb)
  const result = await fetch('/api/ink', {
    method: 'POST',
    body: rgb,
    headers: { 'Content-Type': 'application/octet-stream' },
    signal: AbortSignal.timeout(85000),
  }).catch(() => {
    throw new Error('云端线稿连接中断，请重试或换用本机 AI')
  })
  if (!result.ok) throw new Error(result.status === 429 ? '云端繁忙，请换用本机 AI' : '云端线稿无法处理，请换用本机 AI')
  const data = new Uint8Array(await result.arrayBuffer())
  if (data.length !== 320 * 320) throw new Error('云端线稿不完整，请重试')
  return data
}

export async function animeLines(source: HTMLCanvasElement, engine: InkEngine) {
  const plate = document.createElement('canvas')
  plate.width = plate.height = 320
  const c = plate.getContext('2d', { willReadFrequently: true })!
  c.drawImage(source, 0, 0, 320, 320)
  const pixels = c.getImageData(0, 0, 320, 320)
  const rgb = new Uint8Array(3 * 320 * 320)
  for (let i = 0; i < 320 * 320; i++) {
    rgb[3 * i] = pixels.data[4 * i]
    rgb[3 * i + 1] = pixels.data[4 * i + 1]
    rgb[3 * i + 2] = pixels.data[4 * i + 2]
  }
  const lines = await infer(rgb, engine)
  for (let i = 0; i < lines.length; i++) pixels.data[4 * i] = pixels.data[4 * i + 1] = pixels.data[4 * i + 2] = lines[i]
  c.putImageData(pixels, 0, 0)
  return plate
}
