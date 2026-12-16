/**
 * 外から取る画像と譜面の値の取得（取り込みの 3 本が共通で使う）。
 *
 * 取得先は有志の配信 Moesekai（https://pjsk.moe）。出典の表記「Moesekai (pjsk.moe)」が利用の条件
 * （利用規約の第3条と README に書いてある。条件の原文は StarMoe-org/Moesekai の web/src/lib/assets.ts の冒頭）。
 * 2026-12-13 の午後から storage.sekai.best がプログラムからの取得を 403 で拒むようになった。拒否を偽装で抜けることは
 * しない（User-Agent を変えるなど）。代わりに、利用を認めている Moesekai から取る（オーナーの判断。2026-12-17 に切り替え）。
 * ★ マイセカイの家具の画像だけは、まだ sekai.best のまま（refresh-mysekai-data.mjs。画像の有無で公開を判定しているため）。
 *
 * ★ 取ったものは実行しない・画像は sharp で作り直す・ファイル名は公式マスタ由来、は呼ぶ側で守っている。ここで足すのは:
 *   - https だけ。リダイレクトは追わずに失敗にする（別の場所へ連れて行かれない）
 *   - 時間切れ（応答しない相手で取り込みを止めない）
 *   - 大きさの上限（画像 10MB・JSON 30MB）。Content-Length だけでなく、読みながら数える
 *   - 画像は先頭のバイトが PNG か WebP のものだけを返す（sharp に渡すのはその 2 つだけ）
 * ★ やり直し・予備の配信先へのつなぎ替えはしない。相手は有志のサービスなので、叩く量を今の取り込み（無いファイルだけ取る）から増やさない。
 */

export const MOESEKAI_ASSET_BASE = "https://storage.pjsk.moe/sekai-jp-assets";
export const MOESEKAI_METAS_URL = "https://moe.exmeaning.com/data/music_meta/music_metas.json";

export const IMAGE_MAX_BYTES = 10 * 1024 * 1024;
export const JSON_MAX_BYTES = 30 * 1024 * 1024;
/** 画像 1 枚の時間切れ。ふだんは 1 秒かからない */
export const IMAGE_TIMEOUT_MS = 30_000;
/** 譜面の値（約 6MB）の時間切れ */
export const JSON_TIMEOUT_MS = 60_000;

/** 2xx 以外の応答。message は「HTTP 404」の形（取り込みのログの「取得できなかったもの」にそのまま出る） */
export class HttpStatusError extends Error {
  constructor(status) {
    super(`HTTP ${status}`);
    this.name = "HttpStatusError";
    this.status = status;
  }
}

/**
 * url の中身をバイト列で返す。https でない・リダイレクト・2xx 以外・時間切れ・maxBytes を超える、はどれも例外。
 * @param {string} url
 * @param {{ maxBytes: number, timeoutMs: number, fetchImpl?: typeof fetch }} options fetchImpl はテスト用
 * @returns {Promise<Buffer>}
 */
export async function fetchBytes(url, { maxBytes, timeoutMs, fetchImpl = fetch }) {
  const target = new URL(url);
  if (target.protocol !== "https:") throw new Error(`https でない URL は取らない: ${target.protocol}`);
  const res = await fetchImpl(target, { redirect: "error", signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) {
    await res.body?.cancel();
    throw new HttpStatusError(res.status);
  }
  const declared = Number(res.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await res.body?.cancel();
    throw new Error(`大きすぎる（${declared} バイト。上限 ${maxBytes}）`);
  }
  if (!res.body) return Buffer.alloc(0);
  const chunks = [];
  let total = 0;
  // ★ Content-Length が無い・偽りの応答もあるので、読みながら数えて上限で打ち切る（ループを抜けると読み込みも止まる）
  for await (const chunk of res.body) {
    total += chunk.byteLength;
    if (total > maxBytes) throw new Error(`大きすぎる（${maxBytes} バイトを超えた）`);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, total);
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** 先頭のバイトが PNG か WebP（RIFF....WEBP）か。拡張子や Content-Type は見ない */
export function isPngOrWebp(buf) {
  if (!Buffer.isBuffer(buf)) return false;
  if (buf.length >= 8 && buf.subarray(0, 8).equals(PNG_SIGNATURE)) return true;
  return buf.length >= 12 && buf.toString("latin1", 0, 4) === "RIFF" && buf.toString("latin1", 8, 12) === "WEBP";
}

/**
 * 画像を 1 枚取る。PNG か WebP でなければ例外（sharp に渡さない）。
 * @param {string} url
 * @param {{ fetchImpl?: typeof fetch }} [options]
 */
export async function fetchImage(url, { fetchImpl } = {}) {
  const buf = await fetchBytes(url, { maxBytes: IMAGE_MAX_BYTES, timeoutMs: IMAGE_TIMEOUT_MS, fetchImpl });
  if (!isPngOrWebp(buf)) throw new Error("PNG でも WebP でもない");
  return buf;
}

/**
 * JSON を取る（譜面の値）。中身の形は呼ぶ側で確かめる。
 * @param {string} url
 * @param {{ fetchImpl?: typeof fetch }} [options]
 */
export async function fetchJsonLimited(url, { fetchImpl } = {}) {
  const buf = await fetchBytes(url, { maxBytes: JSON_MAX_BYTES, timeoutMs: JSON_TIMEOUT_MS, fetchImpl });
  return JSON.parse(buf.toString("utf8"));
}
