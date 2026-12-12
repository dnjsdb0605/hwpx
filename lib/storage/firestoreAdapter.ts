import * as Y from 'yjs';
import {
  Bytes,
  Timestamp,
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  db,
  handleFirestoreError,
  isPermissionDeniedError,
  OperationType,
} from '../firebase/client.ts';
import {
  CHUNK_SIZE_BYTES,
  EXPIRY_DURATIONS_MS,
  MAX_HWPX_SIZE_BYTES,
  computeSha256Hex,
  generateRoomId,
  isRoomExpired,
  isValidRoomId,
  sanitizeDisplayFileName,
  type CreateRoomInput,
  type RoomMeta,
  type RoomStorageAdapter,
} from './types.ts';
import {
  runExpiredRoomCleanupInBackground,
  type ExpiredRoomCleanupOps,
} from './expiredRoomCleanup.ts';

/** 파일 이름 등 민감한 정보 없이 만료 시각·조각 수·청소 진행 위치만 담는 청소 목록 컬렉션 */
export const ROOM_EXPIRY_COLLECTION = 'roomExpiry';

/**
 * 만료된 방 청소에 쓰는 실제 Firestore 동작.
 * - 청소 목록(roomExpiry)은 만료된 항목만 조회한다(단일 필드 색인이라 별도 색인 설정 불필요).
 * - 방 목록은 "내 방 + 만료 시각이 기준보다 이전"인 것만 조회한다(복합 색인 ownerUid + expireAt 필요).
 * - 하위 문서 목록은 보안 규칙이 "만료된 방의 주인"에게만 허용한다.
 */
export const firestoreExpiredRoomCleanupOps: ExpiredRoomCleanupOps = {
  async listExpiredIndexEntries(cutoffMs, max) {
    const q = query(
      collection(db, ROOM_EXPIRY_COLLECTION),
      where('expireAt', '<', Timestamp.fromMillis(cutoffMs)),
      orderBy('expireAt', 'asc'),
      limit(max)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        roomId: d.id,
        chunkCount: Number(data.chunkCount) || 0,
        nextChunk: Number(data.nextChunk) || 0,
      };
    });
  },

  async deleteChunksByIndex(roomId, fromChunk, toChunk, finish) {
    const batch = writeBatch(db);
    for (let i = fromChunk; i < toChunk; i++) {
      batch.delete(doc(db, 'rooms', roomId, 'chunks', String(i)));
    }
    const indexRef = doc(db, ROOM_EXPIRY_COLLECTION, roomId);
    if (finish) {
      batch.delete(doc(db, 'rooms', roomId, 'snapshot', 'state'));
      batch.delete(indexRef);
    } else {
      batch.update(indexRef, { nextChunk: toChunk });
    }
    await batch.commit();
  },

  async listExpiredRoomIds(ownerUid, cutoffMs, max) {
    const q = query(
      collection(db, 'rooms'),
      where('ownerUid', '==', ownerUid),
      where('expireAt', '<', Timestamp.fromMillis(cutoffMs)),
      orderBy('expireAt', 'asc'),
      limit(max)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.id);
  },

  async listSubDocIds(roomId, sub, max) {
    const q = query(collection(db, 'rooms', roomId, sub), limit(max));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.id);
  },

  async deleteSubDocs(roomId, sub, docIds) {
    const batch = writeBatch(db);
    for (const id of docIds) {
      batch.delete(doc(db, 'rooms', roomId, sub, id));
    }
    await batch.commit();
  },

  async deleteRoom(roomId) {
    const batch = writeBatch(db);
    batch.delete(doc(db, ROOM_EXPIRY_COLLECTION, roomId));
    batch.delete(doc(db, 'rooms', roomId));
    await batch.commit();
  },
};

function encodeInitialYjsState(initialTexts: Record<string, string>): Uint8Array {
  const docInstance = new Y.Doc();
  try {
    const yMap = docInstance.getMap<string>('texts');
    docInstance.transact(() => {
      for (const [key, value] of Object.entries(initialTexts)) {
        yMap.set(key, value);
      }
    });
    return Y.encodeStateAsUpdate(docInstance);
  } finally {
    docInstance.destroy();
  }
}

export class FirestoreRoomStorageAdapter implements RoomStorageAdapter {
  async createRoom(input: CreateRoomInput): Promise<RoomMeta> {
    const { originalHwpx, expiry, initialTexts, ownerUid } = input;
    const fileName = sanitizeDisplayFileName(input.fileName);

    if (originalHwpx.byteLength === 0 || originalHwpx.byteLength > MAX_HWPX_SIZE_BYTES) {
      throw new Error('파일 크기는 최대 10MB까지만 업로드할 수 있습니다.');
    }

    const roomId = generateRoomId();
    const createdAt = Date.now();
    const expiresAt = createdAt + EXPIRY_DURATIONS_MS[expiry];
    const expireAt = Timestamp.fromMillis(expiresAt);
    const sha256 = await computeSha256Hex(originalHwpx);
    const chunkCount = Math.ceil(originalHwpx.byteLength / CHUNK_SIZE_BYTES);
    const storageKey = `firestore://rooms/${roomId}/chunks`;

    const meta: RoomMeta = {
      id: roomId,
      fileName,
      createdAt,
      expiresAt,
      storageKey,
      ownerUid,
      chunkCount,
      byteLength: originalHwpx.byteLength,
      sha256,
    };

    const roomPath = `rooms/${roomId}`;
    try {
      await setDoc(doc(db, 'rooms', roomId), {
        ...meta,
        expireAt,
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, roomPath);
    }

    // 청소 목록에 등록 (파일 이름 없이 만료 시각·조각 수만). 실패해도 방 만들기는 계속한다.
    try {
      await setDoc(doc(db, ROOM_EXPIRY_COLLECTION, roomId), {
        expireAt,
        chunkCount,
        nextChunk: 0,
      });
    } catch (error) {
      console.warn('[hwpx] 청소 목록 등록을 건너뛰었습니다:', error);
    }

    // Upload immutable <= 700KB binary chunks concurrently
    const chunkWrites: Promise<void>[] = [];
    for (let i = 0; i < chunkCount; i++) {
      const start = i * CHUNK_SIZE_BYTES;
      const end = Math.min(start + CHUNK_SIZE_BYTES, originalHwpx.byteLength);
      const slice = originalHwpx.slice(start, end);
      const chunkPath = `rooms/${roomId}/chunks/${i}`;

      chunkWrites.push(
        setDoc(doc(db, 'rooms', roomId, 'chunks', String(i)), {
          index: i,
          data: Bytes.fromUint8Array(slice),
          ownerUid,
          expireAt,
        }).catch((error) => handleFirestoreError(error, OperationType.CREATE, chunkPath))
      );
    }
    await Promise.all(chunkWrites);

    // Seed initial Y.Map('texts') snapshot exactly once by room creator
    const initialState = encodeInitialYjsState(initialTexts);
    const snapshotPath = `rooms/${roomId}/snapshot/state`;
    try {
      await setDoc(doc(db, 'rooms', roomId, 'snapshot', 'state'), {
        state: Bytes.fromUint8Array(initialState),
        version: 1,
        updatedBy: ownerUid,
        updatedAt: serverTimestamp(),
        expireAt,
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, snapshotPath);
    }

    // 새 방이 다 만들어진 뒤, 만료된 방(누가 만들었든)을 최대 10개 문서만 조용히 청소한다.
    // 기다리지 않으므로(fire-and-forget) 방 만들기 속도나 성공 여부에 영향을 주지 않는다.
    runExpiredRoomCleanupInBackground(firestoreExpiredRoomCleanupOps, ownerUid);

    return meta;
  }

  async getRoomMeta(roomId: string): Promise<RoomMeta | null> {
    if (!isValidRoomId(roomId)) return null;

    const roomPath = `rooms/${roomId}`;
    try {
      const snap = await getDoc(doc(db, 'rooms', roomId));
      if (!snap.exists()) return null;

      const data = snap.data();
      const meta: RoomMeta = {
        id: String(data.id),
        fileName: String(data.fileName),
        createdAt: Number(data.createdAt),
        expiresAt: Number(data.expiresAt),
        storageKey: String(data.storageKey),
        ownerUid: String(data.ownerUid),
        chunkCount: Number(data.chunkCount),
        byteLength: Number(data.byteLength),
        sha256: String(data.sha256),
      };

      if (isRoomExpired(meta)) {
        return null;
      }

      return meta;
    } catch (error) {
      // Firestore security rules reject expired/non-existent room reads with permission-denied
      if (isPermissionDeniedError(error)) {
        return null;
      }
      handleFirestoreError(error, OperationType.GET, roomPath);
    }
  }

  async getOriginalFile(roomId: string, providedMeta?: RoomMeta): Promise<Uint8Array | null> {
    if (!isValidRoomId(roomId)) return null;

    const meta = providedMeta ?? (await this.getRoomMeta(roomId));
    if (!meta || isRoomExpired(meta)) return null;

    const chunksPath = `rooms/${roomId}/chunks`;
    try {
      const q = query(
        collection(db, 'rooms', roomId, 'chunks'),
        orderBy('index', 'asc'),
        limit(16)
      );
      const snap = await getDocs(q);

      if (snap.size !== meta.chunkCount) {
        throw new Error(
          `원본 파일 청크가 불완전합니다 (예상 ${meta.chunkCount}개, 실제 ${snap.size}개).`
        );
      }

      const chunks: Uint8Array[] = [];
      let totalLength = 0;

      snap.docs.forEach((docSnap, expectedIdx) => {
        const data = docSnap.data();
        if (Number(data.index) !== expectedIdx) {
          throw new Error('원본 파일 청크 순서가 일치하지 않습니다.');
        }
        const bytesField = data.data as Bytes;
        const arr = bytesField.toUint8Array();
        chunks.push(arr);
        totalLength += arr.byteLength;
      });

      if (totalLength !== meta.byteLength) {
        throw new Error('원본 파일 크기가 메타데이터와 일치하지 않습니다.');
      }

      const merged = new Uint8Array(totalLength);
      let offset = 0;
      for (const chunk of chunks) {
        merged.set(chunk, offset);
        offset += chunk.byteLength;
      }

      const actualSha256 = await computeSha256Hex(merged);
      if (actualSha256 !== meta.sha256) {
        throw new Error('원본 파일 SHA-256 무결성 검증에 실패했습니다.');
      }

      return merged;
    } catch (error) {
      if (isPermissionDeniedError(error)) {
        return null;
      }
      if (error instanceof Error && error.message.includes('원본 파일')) {
        throw error;
      }
      handleFirestoreError(error, OperationType.LIST, chunksPath);
    }
  }
}
