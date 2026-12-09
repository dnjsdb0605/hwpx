export interface ZipEntryMeta {
  name: string;
  compressionMethod: number;
  compressedSize: number;
  uncompressedSize: number;
  isDirectory: boolean;
}

const SIG_LOCAL_FILE_HEADER = 0x04034b50;
const SIG_CENTRAL_DIR_HEADER = 0x02014b50;
const SIG_EOCD = 0x06054b50;

function readUint16LE(bytes: Uint8Array, offset: number): number {
  return bytes[offset] | (bytes[offset + 1] << 8);
}

function readUint32LE(bytes: Uint8Array, offset: number): number {
  return (
    (bytes[offset] |
      (bytes[offset + 1] << 8) |
      (bytes[offset + 2] << 16) |
      (bytes[offset + 3] << 24)) >>>
    0
  );
}

/**
 * Parses the raw ZIP Central Directory directly from bytes.
 * Returns only entries actually present in the archive, in exact original order,
 * with their real compression methods (0 = STORE, 8 = DEFLATE).
 */
export function readZipCentralDirectory(bytes: Uint8Array): ZipEntryMeta[] {
  const decoder = new TextDecoder('utf-8');

  // Locate End of Central Directory (EOCD) scanning backward from the end (max comment 65535)
  const minPos = Math.max(0, bytes.length - 65557);
  let eocdOffset = -1;
  for (let pos = bytes.length - 22; pos >= minPos; pos--) {
    if (readUint32LE(bytes, pos) === SIG_EOCD) {
      eocdOffset = pos;
      break;
    }
  }

  if (eocdOffset === -1) {
    throw new Error('유효한 ZIP 중앙 디렉터리(EOCD)를 찾을 수 없습니다.');
  }

  const totalEntries = readUint16LE(bytes, eocdOffset + 10);
  const centralDirOffset = readUint32LE(bytes, eocdOffset + 16);

  const entries: ZipEntryMeta[] = [];
  let cursor = centralDirOffset;

  for (let i = 0; i < totalEntries; i++) {
    if (cursor + 46 > bytes.length || readUint32LE(bytes, cursor) !== SIG_CENTRAL_DIR_HEADER) {
      throw new Error('ZIP 중앙 디렉터리 헤더가 손상되었습니다.');
    }

    const compressionMethod = readUint16LE(bytes, cursor + 10);
    const compressedSize = readUint32LE(bytes, cursor + 20);
    const uncompressedSize = readUint32LE(bytes, cursor + 24);
    const fileNameLen = readUint16LE(bytes, cursor + 28);
    const extraLen = readUint16LE(bytes, cursor + 30);
    const commentLen = readUint16LE(bytes, cursor + 32);

    const name = decoder.decode(bytes.subarray(cursor + 46, cursor + 46 + fileNameLen));
    entries.push({
      name,
      compressionMethod,
      compressedSize,
      uncompressedSize,
      isDirectory: name.endsWith('/'),
    });

    cursor += 46 + fileNameLen + extraLen + commentLen;
  }

  return entries;
}

/**
 * Walks ZIP Local File Headers (0x04034b50) sequentially from byte offset 0.
 * Uses Central Directory sizes as fallback if a local header uses bit-3 data descriptors.
 */
export function readZipLocalHeaders(bytes: Uint8Array): ZipEntryMeta[] {
  const decoder = new TextDecoder('utf-8');
  const centralEntries = readZipCentralDirectory(bytes);
  const centralByName = new Map(centralEntries.map((e) => [e.name, e]));

  const entries: ZipEntryMeta[] = [];
  let offset = 0;

  while (offset + 30 <= bytes.length && readUint32LE(bytes, offset) === SIG_LOCAL_FILE_HEADER) {
    const flags = readUint16LE(bytes, offset + 6);
    const compressionMethod = readUint16LE(bytes, offset + 8);
    let compressedSize = readUint32LE(bytes, offset + 18);
    let uncompressedSize = readUint32LE(bytes, offset + 22);
    const fileNameLen = readUint16LE(bytes, offset + 26);
    const extraLen = readUint16LE(bytes, offset + 28);

    const name = decoder.decode(bytes.subarray(offset + 30, offset + 30 + fileNameLen));
    const hasDataDescriptor = (flags & 0x08) !== 0;

    if (hasDataDescriptor && compressedSize === 0) {
      const cd = centralByName.get(name);
      if (cd) {
        compressedSize = cd.compressedSize;
        uncompressedSize = cd.uncompressedSize;
      }
    }

    entries.push({
      name,
      compressionMethod,
      compressedSize,
      uncompressedSize,
      isDirectory: name.endsWith('/'),
    });

    offset += 30 + fileNameLen + extraLen + compressedSize;
    if (hasDataDescriptor) {
      // Optional data descriptor signature (0x08074b50) + 12 bytes, or 12 bytes directly
      if (offset + 4 <= bytes.length && readUint32LE(bytes, offset) === 0x08074b50) {
        offset += 16;
      } else {
        offset += 12;
      }
    }
  }

  return entries;
}
