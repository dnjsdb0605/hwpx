import { describe, expect, it } from 'vitest';
import {
  CHUNK_SIZE_BYTES,
  MAX_HWPX_SIZE_BYTES,
  computeSha256Hex,
  generateRoomId,
  isRoomExpired,
  isValidRoomId,
  isZipSignature,
  sanitizeDisplayFileName,
} from '../lib/storage/types.ts';

describe('Room storage helpers & integrity invariants', () => {
  it('generates unguessable base64url room IDs (>= 16 chars) and rejects unsafe IDs', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 20; i++) {
      const id = generateRoomId();
      expect(id.length).toBeGreaterThanOrEqual(16);
      expect(isValidRoomId(id)).toBe(true);
      seen.add(id);
    }
    expect(seen.size).toBe(20);

    expect(isValidRoomId('short')).toBe(false);
    expect(isValidRoomId('../etc/passwd123456')).toBe(false);
    expect(isValidRoomId('room/with/slashes1234')).toBe(false);
    expect(isValidRoomId('room with spaces 1234')).toBe(false);
  });

  it('computes deterministic SHA-256 hex digest for binary integrity checks', async () => {
    const sample = new TextEncoder().encode('HWPX-Drop integrity test');
    const hashA = await computeSha256Hex(sample);
    const hashB = await computeSha256Hex(new Uint8Array(sample));

    expect(hashA).toMatch(/^[a-f0-9]{64}$/);
    expect(hashA).toBe(hashB);

    const mutated = new Uint8Array(sample);
    mutated[0] ^= 0xff;
    expect(await computeSha256Hex(mutated)).not.toBe(hashA);
  });

  it('evaluates room expiration and ZIP local-header magic bytes accurately', () => {
    expect(isRoomExpired({ expiresAt: 1_000 }, 999)).toBe(false);
    expect(isRoomExpired({ expiresAt: 1_000 }, 1_000)).toBe(true);
    expect(isRoomExpired({ expiresAt: 1_000 }, 2_000)).toBe(true);

    expect(isZipSignature(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14]))).toBe(true);
    expect(isZipSignature(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0]))).toBe(false); // legacy .hwp OLE2
    expect(isZipSignature(new Uint8Array([0x50, 0x4b]))).toBe(false);
  });

  it('enforces chunk ceiling under Firestore 1MB limit and sanitizes filenames', () => {
    expect(CHUNK_SIZE_BYTES).toBe(700 * 1024);
    expect(MAX_HWPX_SIZE_BYTES).toBe(10 * 1024 * 1024);
    expect(Math.ceil(MAX_HWPX_SIZE_BYTES / CHUNK_SIZE_BYTES)).toBeLessThanOrEqual(16);

    expect(sanitizeDisplayFileName('../../../공문서\r\n"2026".hwpx')).toBe(
      '.._.._.._공문서2026.hwpx'
    );
    expect(sanitizeDisplayFileName('   ')).toBe('document.hwpx');
  });
});
