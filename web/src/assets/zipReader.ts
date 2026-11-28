/**
 * Minimal zero-dependency ZIP extractor for browser runtime loading of DragonStrike DOS files.
 * Supports STORE (method 0) and DEFLATE (method 8) using the native Web Streams DecompressionStream API.
 */

async function inflateRaw(compressed: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === "undefined") {
    throw new Error("This browser does not support DecompressionStream('deflate-raw'). Please unzip the folder first.");
  }
  const ds = new DecompressionStream("deflate-raw");
  const writer = ds.writable.getWriter();
  // Copy into a fresh ArrayBuffer-backed Uint8Array so TypeScript strict BufferSource checks pass cleanly
  const copy = new Uint8Array(compressed.byteLength);
  copy.set(compressed);
  void writer.write(copy).then(() => writer.close());

  const reader = ds.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      total += value.byteLength;
    }
  }
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.byteLength;
  }
  return out;
}

/**
 * Extract all files from a ZIP archive into a map keyed by uppercase basename (e.g. "MAIN.EXE", "KRYNN.CMP").
 */
export async function extractZipFiles(buffer: ArrayBuffer): Promise<Map<string, Uint8Array>> {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);

  // Locate End of Central Directory (EOCD) signature 0x06054b50 from end of archive
  let eocd = -1;
  const minPos = Math.max(0, bytes.length - 65557);
  for (let i = bytes.length - 22; i >= minPos; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) {
    throw new Error("Invalid ZIP archive (missing End of Central Directory header).");
  }

  const totalEntries = view.getUint16(eocd + 10, true);
  const cdOffset = view.getUint32(eocd + 16, true);
  const dec = new TextDecoder("utf-8", { fatal: false });
  const files = new Map<string, Uint8Array>();

  let pos = cdOffset;
  for (let idx = 0; idx < totalEntries; idx++) {
    if (pos + 46 > bytes.length || view.getUint32(pos, true) !== 0x02014b50) break;

    const method = view.getUint16(pos + 10, true);
    const compSize = view.getUint32(pos + 20, true);
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    const localHeaderOff = view.getUint32(pos + 42, true);
    const rawName = dec.decode(bytes.subarray(pos + 46, pos + 46 + nameLen));
    pos += 46 + nameLen + extraLen + commentLen;

    if (rawName.endsWith("/")) continue; // directory entry
    const baseName = rawName.split(/[/\\]/).pop()?.toUpperCase() ?? "";
    if (!baseName) continue;

    // Read local file header to find exact compressed payload start
    if (localHeaderOff + 30 > bytes.length || view.getUint32(localHeaderOff, true) !== 0x04034b50) continue;
    const localNameLen = view.getUint16(localHeaderOff + 26, true);
    const localExtraLen = view.getUint16(localHeaderOff + 28, true);
    const dataStart = localHeaderOff + 30 + localNameLen + localExtraLen;
    if (dataStart + compSize > bytes.length) continue;

    const slice = bytes.subarray(dataStart, dataStart + compSize);
    if (method === 0) {
      files.set(baseName, new Uint8Array(slice));
    } else if (method === 8) {
      files.set(baseName, await inflateRaw(slice));
    }
  }

  return files;
}
