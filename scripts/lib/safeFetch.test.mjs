import { describe, expect, it, vi } from "vitest";
import { HttpStatusError, IMAGE_MAX_BYTES, fetchBytes, fetchImage, fetchJsonLimited, isPngOrWebp } from "./safeFetch.mjs";

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
const WEBP = Buffer.concat([Buffer.from("RIFF"), Buffer.from([1, 2, 3, 4]), Buffer.from("WEBPVP8X")]);
const opts = (fetchImpl, maxBytes = 1000) => ({ maxBytes, timeoutMs: 1000, fetchImpl });

/** Content-Length を付けずに、指定のかたまりを順に流す応答 */
const streamed = (chunks) =>
  new Response(
    new ReadableStream({
      start(c) {
        for (const x of chunks) c.enqueue(new Uint8Array(x));
        c.close();
      },
    })
  );

describe("fetchBytes", () => {
  it("https でない URL は取りに行かない", async () => {
    const fetchImpl = vi.fn();
    await expect(fetchBytes("http://example.com/a.png", opts(fetchImpl))).rejects.toThrow("https でない");
    await expect(fetchBytes("file:///etc/passwd", opts(fetchImpl))).rejects.toThrow("https でない");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("リダイレクトは追わない設定と、時間切れの signal を渡す", async () => {
    const fetchImpl = vi.fn(async () => new Response("ok"));
    await fetchBytes("https://example.com/a", opts(fetchImpl));
    const [, init] = fetchImpl.mock.calls[0];
    expect(init.redirect).toBe("error");
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("2xx 以外は HTTP の番号つきで失敗する", async () => {
    const err = await fetchBytes("https://example.com/a", opts(async () => new Response("no", { status: 404 }))).catch((e) => e);
    expect(err).toBeInstanceOf(HttpStatusError);
    expect(err.status).toBe(404);
    expect(err.message).toBe("HTTP 404");
  });

  it("Content-Length が上限を超えていたら読まずに失敗する", async () => {
    const res = new Response("x", { headers: { "content-length": "2000" } });
    await expect(fetchBytes("https://example.com/a", opts(async () => res))).rejects.toThrow("大きすぎる");
  });

  // Content-Length が無い・小さく偽った応答でも、読みながら数えて止める
  it("Content-Length の無い応答も、読んだ量が上限を超えたら失敗する", async () => {
    const res = streamed([Buffer.alloc(600), Buffer.alloc(600)]);
    await expect(fetchBytes("https://example.com/a", opts(async () => res))).rejects.toThrow("を超えた");
  });

  it("上限ちょうどまでは読む", async () => {
    const buf = await fetchBytes("https://example.com/a", opts(async () => streamed([Buffer.alloc(600), Buffer.alloc(400)])));
    expect(buf.length).toBe(1000);
  });
});

describe("isPngOrWebp", () => {
  it("PNG と WebP の先頭だけを通す", () => {
    expect(isPngOrWebp(PNG)).toBe(true);
    expect(isPngOrWebp(WEBP)).toBe(true);
    expect(isPngOrWebp(Buffer.from("<html><body>403</body></html>"))).toBe(false);
    expect(isPngOrWebp(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]))).toBe(false); // JPEG
    expect(isPngOrWebp(Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WAVE")]))).toBe(false);
    expect(isPngOrWebp(PNG.subarray(0, 4))).toBe(false);
    expect(isPngOrWebp("not a buffer")).toBe(false);
  });
});

describe("fetchImage", () => {
  it("PNG・WebP はそのまま返す", async () => {
    expect(await fetchImage("https://example.com/a.png", { fetchImpl: async () => new Response(PNG) })).toEqual(PNG);
    expect(await fetchImage("https://example.com/a.webp", { fetchImpl: async () => new Response(WEBP) })).toEqual(WEBP);
  });

  // 拡張子と Content-Type が画像でも、中身で決める
  it("中身が PNG・WebP でなければ失敗する", async () => {
    const res = new Response("<svg onload=alert(1)>", { headers: { "content-type": "image/png" } });
    await expect(fetchImage("https://example.com/a.png", { fetchImpl: async () => res })).rejects.toThrow("PNG でも WebP でもない");
  });

  it("画像の上限は 10MB", async () => {
    const res = new Response("x", { headers: { "content-length": String(IMAGE_MAX_BYTES + 1) } });
    await expect(fetchImage("https://example.com/a.png", { fetchImpl: async () => res })).rejects.toThrow("大きすぎる");
  });
});

describe("fetchJsonLimited", () => {
  it("JSON を読んで返す。壊れていれば失敗する", async () => {
    expect(await fetchJsonLimited("https://example.com/a.json", { fetchImpl: async () => new Response('[{"a":1}]') })).toEqual([{ a: 1 }]);
    await expect(fetchJsonLimited("https://example.com/a.json", { fetchImpl: async () => new Response("<html>") })).rejects.toThrow();
  });
});
