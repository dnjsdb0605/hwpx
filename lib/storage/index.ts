import { FirestoreRoomStorageAdapter } from './firestoreAdapter.ts';
import type { RoomStorageAdapter } from './types.ts';

export * from './types.ts';
export { FirestoreRoomStorageAdapter } from './firestoreAdapter.ts';

let storageInstance: RoomStorageAdapter | null = null;

export function getRoomStorage(): RoomStorageAdapter {
  if (!storageInstance) {
    storageInstance = new FirestoreRoomStorageAdapter();
  }
  return storageInstance;
}
