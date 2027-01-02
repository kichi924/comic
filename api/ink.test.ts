import { afterEach, describe, expect, it, vi } from "vitest";
import { createInkApi } from "./ink";

const size = 320 * 320;
const rgb = new Uint8Array(size * 3);
const mime = "application/octet-stream";
const origin = "https://comic.example";
const headers = { origin, "content-type": mime };
const url = origin + "/";

function testApi(enabled = true) {
  const render = vi.fn(async (frame: Uint8Array) => new Uint8Array(size).fill(frame[1]));
  const api = createInkApi(render, enabled);
  const send = (body: RequestInit["body"] = rgb, extra: Record<string, string> = {}) =>
    api.request(url, { method: "POST", headers: { ...headers, ...extra }, body, duplex: "half" } as RequestInit);
  return { render, send };
}

afterEach(() => vi.useRealTimers());

describe("cloud ink", () => {
  it("accepts an exact RGB frame and returns a private binary ink plane", async () => {
    const { render, send } = testApi();
    const pixels = rgb.slice();
    pixels[1] = 21;
    const response = await send(pixels);
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe(mime);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
    const result = new Uint8Array(await response.arrayBuffer());
    expect(result.length).toBe(size);
    expect(result[0]).toBe(21);
    expect(render).toHaveBeenCalledTimes(1);
  });

  it("allows same-origin proxy traffic, rejects cross-site or missing origin", async () => {
    const { send, render } = testApi();
    const proxy = { origin: "https://proxy.example" };
    expect((await send(rgb, proxy)).status).toBe(403);
    expect((await send(rgb, { origin: "" })).status).toBe(403);
    expect((await send(rgb, { "sec-fetch-site": "cross-site" })).status).toBe(403);
    expect((await send(rgb, { ...proxy, "sec-fetch-site": "same-origin" })).status).toBe(200);
    expect(render).toHaveBeenCalledTimes(1);
  });

  it("does not process invalid content, disabled engines, short or oversized streams", async () => {
    const { send, render } = testApi();
    expect((await testApi(false).send()).status).toBe(503);
    expect((await send(rgb, { "content-type": "text/plain" })).status).toBe(415);
    expect((await send(rgb, { "content-length": String(rgb.length + 1) })).status).toBe(413);
    expect((await send(rgb.slice(1))).status).toBe(400);
    const large = new ReadableStream({
      start(controller) {
        controller.enqueue(rgb);
        controller.enqueue(new Uint8Array(1));
        controller.close();
      },
    });
    expect((await send(large)).status).toBe(413);
    expect(render).not.toHaveBeenCalled();
  });

  it("expires stalled uploads and releases their slots", async () => {
    vi.useFakeTimers();
    const { send, render } = testApi();
    const slow = Array.from({ length: 3 }, () => send(new ReadableStream()));
    const busy = await send();
    expect(busy.status).toBe(429);
    expect(busy.headers.get("Retry-After")).toBeTruthy();
    await vi.advanceTimersByTimeAsync(15_001);
    for (const request of slow) expect((await request).status).toBe(408);
    expect((await send()).status).toBe(200);
    expect(render).toHaveBeenCalledTimes(1);
  });

  it("serializes work and recovers the queue after a failed inference", async () => {
    const { send, render } = testApi();
    let fail!: () => void;
    render.mockImplementationOnce(() => new Promise((_, reject) => { fail = reject; }));
    const first = send(), second = send();
    await vi.waitFor(() => expect(render).toHaveBeenCalledTimes(1));
    fail();
    expect((await first).status).toBe(503);
    expect((await second).status).toBe(200);
    expect(render).toHaveBeenCalledTimes(2);
  });

  it("caps total admitted frames per minute, then reopens", async () => {
    vi.useFakeTimers();
    const { send, render } = testApi();
    for (let i = 0; i < 40; i++) expect((await send()).status).toBe(200);
    expect((await send()).status).toBe(429);
    await vi.advanceTimersByTimeAsync(60_001);
    expect((await send()).status).toBe(200);
    expect(render).toHaveBeenCalledTimes(41);
  });
});
