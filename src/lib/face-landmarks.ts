import { FaceLandmarker, FilesetResolver } from '@mediapipe/tasks-vision'
import loader from '@mediapipe/tasks-vision/vision_wasm_internal.js?url'
import wasm from '@mediapipe/tasks-vision/vision_wasm_internal.wasm?url'
import classicLoader from '@mediapipe/tasks-vision/vision_wasm_nosimd_internal.js?url'
import classicWasm from '@mediapipe/tasks-vision/vision_wasm_nosimd_internal.wasm?url'

let engine: Promise<FaceLandmarker> | undefined
let closeTimer: ReturnType<typeof setTimeout> | undefined
async function initialize() {
  const simd = await FilesetResolver.isSimdSupported()
  const response = await fetch('/face-v1/face_landmarker.task', { signal: AbortSignal.timeout(45000) })
  if (!response.ok) throw new Error('未能加载人脸模型')
  const modelAssetBuffer = new Uint8Array(await response.arrayBuffer())
  return FaceLandmarker.createFromOptions(
    {
      wasmLoaderPath: simd ? loader : classicLoader,
      wasmBinaryPath: simd ? wasm : classicWasm,
    },
    {
      baseOptions: { modelAssetBuffer, delegate: 'CPU' },
      runningMode: 'IMAGE',
      numFaces: 4,
      minFaceDetectionConfidence: 0.71,
      minFacePresenceConfidence: 0.94,
    }
  )
}

// The graph owns WASM memory and a canvas. Keep one instance for a burst, no landmark history.
export async function detectFaces(source: HTMLCanvasElement) {
  clearTimeout(closeTimer)
  const task = (engine ??= initialize())
  try {
    const detector = await task
    clearTimeout(closeTimer)
    closeTimer = setTimeout(() => {
      detector.close()
      engine = undefined
    }, 45_000)
    return detector.detect(source).faceLandmarks
  } catch (e) {
    if (engine === task) {
      clearTimeout(closeTimer)
      engine = undefined
      void task.then(detector => detector.close()).catch(() => undefined)
    }
    throw e
  }
}
