export type ExpiryOption = '1h' | '24h' | '3d' | '7d';

export const EXPIRY_DURATIONS_MS: Record<ExpiryOption, number> = {
  '1h': 60 * 60 * 1000,
  '24h': 24 * 60 * 60 * 1000,
  '3d': 3 * 24 * 60 * 60 * 1000,
  '7d': 7 * 24 * 60 * 60 * 1000,
};

export const EXPIRY_LABELS: Record<ExpiryOption, string> = {
  '1h': '1시간',
  '24h': '24시간',
  '3d': '3일',
  '7d': '7일',
};

export const MAX_HWPX_SIZE_BYTES = 10 * 1024 * 1024; // 10MB
export const CHUNK_SIZE_BYTES = 700 * 1024; // 700KB (safe under Firestore 1MB doc limit)

export interface RoomMeta {
  id: string;
  fileName: string;
  createdAt: number;
  expiresAt: number;
  storageKey: string;
  ownerUid: string;
  chunkCount: number;
  byteLength: number;
  sha256: string;
}

export interface CreateRoomInput {
  fileName: string;
  originalHwpx: Uint8Array;
  expiry: ExpiryOption;
  initialTexts: Record<string, string>;
  ownerUid: string;
}

export interface RoomStorageAdapter {
  createRoom(input: CreateRoomInput): Promise<RoomMeta>;
  getRoomMeta(roomId: string): Promise<RoomMeta | null>;
  getOriginalFile(roomId: string, meta?: RoomMeta): Promise<Uint8Array | null>;
}

export function isRoomExpired(meta: Pick<RoomMeta, 'expiresAt'>, now: number = Date.now()): boolean {
  return now >= meta.expiresAt;
}

/**
 * Unguessable base64url room ID validation (minimum 16 chars, maximum 64 chars).
 */
export function isValidRoomId(roomId: string): boolean {
  return /^[a-zA-Z0-9_-]{16,64}$/.test(roomId);
}

/**
 * Generates an unguessable 20-character base64url room ID (120 bits of entropy).
 */
export function generateRoomId(): string {
  const bytes = new Uint8Array(15);
  crypto.getRandomValues(bytes);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * Computes lowercase hex SHA-256 checksum using Web Crypto API (works in browser & Node 20+).
 */
export async function computeSha256Hex(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest('SHA-256', copy.buffer);
  const hashArray = Array.from(new Uint8Array(digest));
  return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function sanitizeDisplayFileName(fileName: string): string {
  const base = fileName.replace(/[/\\]/g, '_').replace(/[\r\n\0"]/g, '').trim();
  return base.slice(0, 255) || 'document.hwpx';
}

export function isZipSignature(buf: Uint8Array): boolean {
  return (
    buf.byteLength >= 4 &&
    buf[0] === 0x50 &&
    buf[1] === 0x4b &&
    buf[2] === 0x03 &&
    buf[3] === 0x04
  );
}
