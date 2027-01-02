// Runs in a dedicated Node thread. The same WASM backend works in dev and in musl-based images.
import { readFile } from "node:fs/promises";
import { parentPort, workerData } from "node:worker_threads";

import * as ort from "onnxruntime-web";
ort.env.wasm.numThreads = 1;
const session = await ort.InferenceSession.create(await readFile(workerData.model), { executionProviders: ["wasm"] });
const { size } = workerData;
const pixels = size * size;
if (session.inputMetadata[0].shape.join(",") !== `1,3,${size},${size}` ||
    session.outputMetadata[0].shape.join(",") !== `1,1,${size},${size}`) {
  throw new Error("Unexpected ink model dimensions");
}

parentPort.on("message", async rgb => {
  // The exported model consumes RGB (0..255) in NCHW, with paper = 1 and ink = 0.
  const planes = new Float32Array(pixels * 3);
  for (let i = 0; i < pixels; i++) {
    planes[i] = rgb[i * 3];
    planes[pixels + i] = rgb[i * 3 + 1];
    planes[pixels * 2 + i] = rgb[i * 3 + 2];
  }
  const input = new ort.Tensor("float32", planes, [1, 3, size, size]);
  const output = (await session.run({ [session.inputNames[0]]: input }))[session.outputNames[0]];
  const gray = new Uint8Array(pixels);
  for (let i = 0; i < pixels; i++) gray[i] = Math.round(Math.max(0, Math.min(1, output.data[i])) * 255);
  input.dispose();
  output.dispose();
  parentPort.postMessage(gray, [gray.buffer]);
});
