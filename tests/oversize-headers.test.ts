import { describe, expect, test } from "bun:test";
import { validateImage } from "../server/src/actions";

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = (CRC_TABLE[(c ^ b) & 0xff] ?? 0) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: number[]): number[] {
  const body = [...type].map((ch) => ch.charCodeAt(0)).concat(data);
  const crc = crc32(new Uint8Array(body));
  const len = data.length;
  return [len >>> 24, len >>> 16, len >>> 8, len, ...body, crc >>> 24, crc >>> 16, crc >>> 8, crc].map((n) => n & 0xff);
}
const png = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  ...chunk("IHDR", [0, 0, 0x23, 0x28, 0, 0, 0, 10, 8, 2, 0, 0, 0]),
  ...chunk("IDAT", [0x78, 0x9c, 0x03, 0x00, 0x00, 0x00, 0x00, 0x01]),
  ...chunk("IEND", []),
]);
const jpeg = new Uint8Array([
  0xff, 0xd8,
  0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x0a, 0x23, 0x28, 0x01, 0x01, 0x11, 0x00,
  0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00,
  0x7f, 0xff, 0xd9,
]);
const webpBody = [
  ..."WEBP".split("").map((c) => c.charCodeAt(0)),
  ..."VP8X".split("").map((c) => c.charCodeAt(0)),
  10, 0, 0, 0, 0, 0, 0, 0, 0x27, 0x23, 0x00, 0x09, 0x00, 0x00,
];
const webp = new Uint8Array([
  ..."RIFF".split("").map((c) => c.charCodeAt(0)),
  webpBody.length, 0, 0, 0, ...webpBody,
]);
const gif = new Uint8Array([
  ..."GIF89a".split("").map((c) => c.charCodeAt(0)),
  0x28, 0x23, 0x0a, 0x00, 0x00, 0x00, 0x00,
  0x2c, 0, 0, 0, 0, 0x28, 0x23, 0x0a, 0x00, 0x00, 2, 2, 0x44, 0x01, 0, 0x3b,
]);

describe("W-SB10-04 合成檔頭逐格式觸發超限", () => {
  test("PNG", async () => { await expect(validateImage(png, "image/png")).rejects.toThrow(/PNG 超過上限.*9000×10/); });
  test("JPEG", async () => { await expect(validateImage(jpeg, "image/jpeg")).rejects.toThrow(/JPEG 超過上限.*9000×10/); });
  test("WebP", async () => { await expect(validateImage(webp, "image/webp")).rejects.toThrow(/WebP 超過上限.*9000×10/); });
  test("GIF", async () => { await expect(validateImage(gif, "image/gif")).rejects.toThrow(/GIF 單幀 超過上限.*9000×10/); });
});

describe("W-SB11-03 完整有效 PNG 位元組超限", () => {
  test("9000x10 真 IDAT PNG 觸發超限訊息", async () => {
    const { deflateSync } = await import("node:zlib");
    const raw = new Uint8Array(10 * (1 + 9000 * 3));
    const idat = deflateSync(raw);
    const bytes = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
      ...chunk("IHDR", [0, 0, 0x23, 0x28, 0, 0, 0, 10, 8, 2, 0, 0, 0]),
      ...chunk("IDAT", [...idat]),
      ...chunk("IEND", []),
    ]);
    await expect(validateImage(bytes, "image/png")).rejects.toThrow(/PNG 超過上限.*9000×10/);
  });
});
