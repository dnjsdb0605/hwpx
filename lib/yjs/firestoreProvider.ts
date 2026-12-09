import * as Y from 'yjs';
import {
  Bytes,
  Timestamp,
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  writeBatch,
  type Firestore,
} from 'firebase/firestore';
import {
  handleFirestoreError,
  isPermissionDeniedError,
  OperationType,
} from '../firebase/client.ts';
import type { ActivePeer, AwarenessUser } from './client.ts';

export type SyncConnectionStatus = 'connecting' | 'connected' | 'disconnected';

export interface SnapshotRecord {
  state: Uint8Array;
  version: number;
}

export interface UpdateRecord {
  id: string;
  update: Uint8Array;
  clientId: string;
}

export interface PresenceRecord {
  clientId: string;
  uid: string;
  name: string;
  color: string;
  focusedNodeId: string | null;
  lastSeenMs: number;
}

/**
 * Storage transport interface for FirestoreYjsProvider.
 * Implemented by createFirebaseFirestoreTransport for production Firestore
 * and mocked in unit tests for deterministic merge/compaction verification.
 */
export interface FirestoreSyncTransport {
  getSnapshot(): Promise<SnapshotRecord | null>;
  appendUpdate(update: Uint8Array, clientId: string): Promise<string>;
  subscribeUpdates(
    onUpdates: (updates: UpdateRecord[], meta: { fromCache: boolean }) => void,
    onError: (err: unknown) => void
  ): () => void;
  compactSnapshot(
    expectedVersion: number | null,
    mergedState: Uint8Array,
    compactedUpdateIds: string[]
  ): Promise<SnapshotRecord>;
  upsertPresence(payload: {
    clientId: string;
    name: string;
    color: string;
    focusedNodeId: string | null;
  }): Promise<void>;
  deletePresence(clientId: string): Promise<void>;
  subscribePresence(
    onPeers: (peers: PresenceRecord[]) => void,
    onError: (err: unknown) => void
  ): () => void;
}

export interface CreateFirebaseTransportOptions {
  db: Firestore;
  roomId: string;
  uid: string;
  expiresAt: number;
}

/**
 * Production Firestore transport backed by:
 * - rooms/{roomId}/snapshot/state
 * - rooms/{roomId}/updates/{updateId}
 * - rooms/{roomId}/presence/{clientId}
 */
export function createFirebaseFirestoreTransport(
  options: CreateFirebaseTransportOptions
): FirestoreSyncTransport {
  const { db, roomId, uid, expiresAt } = options;
  const expireAt = Timestamp.fromMillis(expiresAt);

  const snapshotRef = doc(db, 'rooms', roomId, 'snapshot', 'state');
  const updatesCol = collection(db, 'rooms', roomId, 'updates');
  const presenceCol = collection(db, 'rooms', roomId, 'presence');

  return {
    async getSnapshot(): Promise<SnapshotRecord | null> {
      try {
        const snap = await getDoc(snapshotRef);
        if (!snap.exists()) return null;
        const data = snap.data();
        const bytesField = data.state as Bytes;
        return {
          state: bytesField.toUint8Array(),
          version: Number(data.version) || 1,
        };
      } catch (err) {
        if (isPermissionDeniedError(err)) throw err;
        handleFirestoreError(err, OperationType.GET, `rooms/${roomId}/snapshot/state`);
      }
    },

    async appendUpdate(update: Uint8Array, clientId: string): Promise<string> {
      try {
        const ref = await addDoc(updatesCol, {
          update: Bytes.fromUint8Array(update),
          clientId,
          authorUid: uid,
          createdAt: serverTimestamp(),
          expireAt,
        });
        return ref.id;
      } catch (err) {
        if (isPermissionDeniedError(err)) throw err;
        handleFirestoreError(err, OperationType.CREATE, `rooms/${roomId}/updates`);
      }
    },

    subscribeUpdates(onUpdates, onError) {
      const q = query(updatesCol, orderBy('createdAt', 'asc'), limit(500));
      return onSnapshot(
        q,
        { includeMetadataChanges: true },
        (snap) => {
          const updates: UpdateRecord[] = [];
          snap.docs.forEach((docSnap) => {
            const data = docSnap.data();
            const raw = data.update as Bytes | undefined;
            if (!raw) return;
            updates.push({
              id: docSnap.id,
              update: raw.toUint8Array(),
              clientId: String(data.clientId || ''),
            });
          });
          onUpdates(updates, { fromCache: snap.metadata.fromCache });
        },
        (err) => {
          onError(err);
        }
      );
    },

    async compactSnapshot(
      _expectedVersion: number | null,
      mergedState: Uint8Array,
      compactedUpdateIds: string[]
    ): Promise<SnapshotRecord> {
      // Step 1: Transactionally merge into rooms/{roomId}/snapshot/state with optimistic version++
      // Concurrent compactions automatically retry and CRDT-merge both states safely.
      let committed: SnapshotRecord;
      try {
        committed = await runTransaction(db, async (tx) => {
          const snapDoc = await tx.get(snapshotRef);
          if (snapDoc.exists()) {
            const data = snapDoc.data();
            const existingBytes = (data.state as Bytes).toUint8Array();
            const nextVersion = (Number(data.version) || 1) + 1;
            const combined = Y.mergeUpdates([existingBytes, mergedState]);
            tx.update(snapshotRef, {
              state: Bytes.fromUint8Array(combined),
              version: nextVersion,
              updatedBy: uid,
              updatedAt: serverTimestamp(),
            });
            return { state: combined, version: nextVersion };
          } else {
            tx.set(snapshotRef, {
              state: Bytes.fromUint8Array(mergedState),
              version: 1,
              updatedBy: uid,
              updatedAt: serverTimestamp(),
              expireAt,
            });
            return { state: mergedState, version: 1 };
          }
        });
      } catch (err) {
        if (isPermissionDeniedError(err)) throw err;
        handleFirestoreError(err, OperationType.WRITE, `rooms/${roomId}/snapshot/state`);
      }

      // Step 2: Delete compacted updates in batches (<= 400 per batch) ONLY after snapshot commit
      const BATCH_LIMIT = 400;
      for (let i = 0; i < compactedUpdateIds.length; i += BATCH_LIMIT) {
        const batch = writeBatch(db);
        const slice = compactedUpdateIds.slice(i, i + BATCH_LIMIT);
        for (const updateId of slice) {
          batch.delete(doc(db, 'rooms', roomId, 'updates', updateId));
        }
        try {
          await batch.commit();
        } catch {
          // Safe to ignore if another tab already deleted the same update docs
        }
      }

      return committed;
    },

    async upsertPresence(payload) {
      const presenceRef = doc(db, 'rooms', roomId, 'presence', payload.clientId);
      try {
        await setDoc(presenceRef, {
          clientId: payload.clientId,
          uid,
          name: payload.name.slice(0, 40),
          color: payload.color,
          focusedNodeId: payload.focusedNodeId,
          lastSeen: serverTimestamp(),
          expireAt,
        });
      } catch (err) {
        if (isPermissionDeniedError(err)) throw err;
        handleFirestoreError(err, OperationType.WRITE, `rooms/${roomId}/presence/${payload.clientId}`);
      }
    },

    async deletePresence(clientId: string) {
      const presenceRef = doc(db, 'rooms', roomId, 'presence', clientId);
      try {
        await deleteDoc(presenceRef);
      } catch {
        // Ignore cleanup errors on tab close or expired room
      }
    },

    subscribePresence(onPeers, onError) {
      const q = query(presenceCol, limit(100));
      return onSnapshot(
        q,
        (snap) => {
          const nowMs = Date.now();
          const peers: PresenceRecord[] = [];
          snap.docs.forEach((docSnap) => {
            const data = docSnap.data();
            const ts = data.lastSeen as Timestamp | null | undefined;
            const lastSeenMs = ts && typeof ts.toMillis === 'function' ? ts.toMillis() : nowMs;
            peers.push({
              clientId: String(data.clientId || docSnap.id),
              uid: String(data.uid || ''),
              name: String(data.name || '편집자'),
              color: String(data.color || '#0F4C81'),
              focusedNodeId:
                typeof data.focusedNodeId === 'string' ? data.focusedNodeId : null,
              lastSeenMs,
            });
          });
          onPeers(peers);
        },
        (err) => {
          onError(err);
        }
      );
    },
  };
}

export interface FirestoreYjsProviderOptions {
  clientId: string;
  user: AwarenessUser;
  transport: FirestoreSyncTransport;
  /** Debounce window for batching local Y.Doc updates before writing to Firestore (default 250ms) */
  debounceMs?: number;
  /** Compact updates into snapshot/state when update doc count reaches this threshold (default 200) */
  compactionThreshold?: number;
  /** Presence heartbeat interval in ms (default 5000ms) */
  heartbeatMs?: number;
  /** Hide peers whose lastSeen is older than this timeout in ms (default 20000ms) */
  staleTimeoutMs?: number;
  /** Optional clock override for deterministic unit tests */
  now?: () => number;
  onStatusChange?: (status: SyncConnectionStatus) => void;
  onPeersChange?: (peers: ActivePeer[]) => void;
  onExpired?: () => void;
}

/**
 * Firestore-backed Yjs CRDT + Presence provider.
 * Replaces stateful WebSocket servers so the app scales cleanly across stateless Cloud Run instances.
 */
export class FirestoreYjsProvider {
  readonly doc: Y.Doc;
  readonly clientId: string;

  private readonly transport: FirestoreSyncTransport;
  private readonly debounceMs: number;
  private readonly compactionThreshold: number;
  private readonly heartbeatMs: number;
  private readonly staleTimeoutMs: number;
  private readonly now: () => number;
  private readonly onStatusChange?: (status: SyncConnectionStatus) => void;
  private readonly onPeersChange?: (peers: ActivePeer[]) => void;
  private readonly onExpired?: () => void;

  private user: AwarenessUser;
  private focusedNodeId: string | null = null;
  private status: SyncConnectionStatus = 'connecting';
  private destroyed = false;
  private expiredTriggered = false;

  private snapshotVersion: number | null = null;
  private appliedUpdateIds = new Set<string>();
  private localSentIds = new Set<string>();
  private pendingLocalUpdates: Uint8Array[] = [];
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private isFlushing = false;
  private isCompacting = false;

  private rawPeers: PresenceRecord[] = [];
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private pruneTimer: ReturnType<typeof setInterval> | null = null;
  private unsubUpdates: (() => void) | null = null;
  private unsubPresence: (() => void) | null = null;
  private removeBrowserListeners: (() => void) | null = null;

  constructor(ydoc: Y.Doc, options: FirestoreYjsProviderOptions) {
    this.doc = ydoc;
    this.clientId = options.clientId;
    this.user = { ...options.user };
    this.transport = options.transport;
    this.debounceMs = options.debounceMs ?? 250;
    this.compactionThreshold = options.compactionThreshold ?? 200;
    this.heartbeatMs = options.heartbeatMs ?? 5_000;
    this.staleTimeoutMs = options.staleTimeoutMs ?? 20_000;
    this.now = options.now ?? (() => Date.now());
    this.onStatusChange = options.onStatusChange;
    this.onPeersChange = options.onPeersChange;
    this.onExpired = options.onExpired;
  }

  async start(): Promise<void> {
    if (this.destroyed) return;
    this.setStatus('connecting');

    this.doc.on('update', this.handleLocalDocUpdate);

    // 1. Load initial compacted snapshot
    try {
      const snapshot = await this.transport.getSnapshot();
      if (this.destroyed) return;
      if (snapshot && snapshot.state.byteLength > 0) {
        this.snapshotVersion = snapshot.version;
        Y.applyUpdate(this.doc, snapshot.state, this);
      }
    } catch (err) {
      if (isPermissionDeniedError(err)) {
        this.triggerExpired();
        return;
      }
      this.setStatus('disconnected');
    }

    if (this.destroyed) return;

    // 2. Subscribe to incremental updates
    this.unsubUpdates = this.transport.subscribeUpdates(
      (updates, meta) => {
        if (this.destroyed) return;
        this.applyIncomingUpdates(updates);

        const isOnline =
          typeof navigator === 'undefined' || typeof navigator.onLine !== 'boolean'
            ? true
            : navigator.onLine;
        this.setStatus(meta.fromCache || !isOnline ? 'disconnected' : 'connected');

        if (!meta.fromCache && this.pendingLocalUpdates.length > 0 && !this.isFlushing) {
          void this.flushPendingUpdates();
        }

        if (!meta.fromCache && updates.length >= this.compactionThreshold) {
          void this.compactUpdates(updates);
        }
      },
      (err) => {
        if (this.destroyed) return;
        if (isPermissionDeniedError(err)) {
          this.triggerExpired();
          return;
        }
        this.setStatus('disconnected');
      }
    );

    // 3. Subscribe to presence & start 5s heartbeat + stale peer pruning
    this.unsubPresence = this.transport.subscribePresence(
      (peers) => {
        if (this.destroyed) return;
        this.rawPeers = peers;
        this.emitActivePeers();
      },
      (err) => {
        if (this.destroyed) return;
        if (isPermissionDeniedError(err)) {
          this.triggerExpired();
        }
      }
    );

    void this.writePresence();
    this.heartbeatTimer = setInterval(() => {
      if (!this.destroyed) {
        void this.writePresence();
      }
    }, this.heartbeatMs);

    this.pruneTimer = setInterval(() => {
      if (!this.destroyed) {
        this.emitActivePeers();
      }
    }, 5_000);

    // 4. Browser network & unload listeners
    if (typeof window !== 'undefined') {
      const handleOnline = () => {
        if (this.destroyed) return;
        if (this.pendingLocalUpdates.length > 0) {
          void this.flushPendingUpdates();
        }
      };
      const handleOffline = () => {
        if (!this.destroyed) this.setStatus('disconnected');
      };
      const handleUnload = () => {
        void this.transport.deletePresence(this.clientId);
      };

      window.addEventListener('online', handleOnline);
      window.addEventListener('offline', handleOffline);
      window.addEventListener('beforeunload', handleUnload);
      window.addEventListener('pagehide', handleUnload);

      this.removeBrowserListeners = () => {
        window.removeEventListener('online', handleOnline);
        window.removeEventListener('offline', handleOffline);
        window.removeEventListener('beforeunload', handleUnload);
        window.removeEventListener('pagehide', handleUnload);
      };
    }
  }

  setFocusedNodeId(nodeId: string | null): void {
    if (this.focusedNodeId === nodeId) return;
    this.focusedNodeId = nodeId;
    if (!this.destroyed) {
      void this.writePresence();
    }
  }

  setUser(nextUser: AwarenessUser): void {
    this.user = { ...nextUser };
    if (!this.destroyed) {
      void this.writePresence();
    }
  }

  async flushPendingUpdates(): Promise<void> {
    if (this.destroyed || this.isFlushing || this.pendingLocalUpdates.length === 0) return;

    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }

    this.isFlushing = true;
    const batch = this.pendingLocalUpdates.splice(0, this.pendingLocalUpdates.length);
    const merged = batch.length === 1 ? batch[0] : Y.mergeUpdates(batch);

    try {
      const docId = await this.transport.appendUpdate(merged, this.clientId);
      this.localSentIds.add(docId);
      this.appliedUpdateIds.add(docId);
    } catch (err) {
      if (isPermissionDeniedError(err)) {
        this.triggerExpired();
        return;
      }
      // Put back at front of queue so updates merge automatically once reconnected
      this.pendingLocalUpdates.unshift(merged);
      this.setStatus('disconnected');
    } finally {
      this.isFlushing = false;
      if (!this.destroyed && this.pendingLocalUpdates.length > 0 && this.status === 'connected') {
        this.scheduleFlush();
      }
    }
  }

  async compactUpdates(updates: UpdateRecord[]): Promise<void> {
    if (this.destroyed || this.isCompacting || updates.length === 0) return;
    this.isCompacting = true;

    try {
      // Ensure every update we are about to delete is already applied to this.doc
      this.applyIncomingUpdates(updates);
      const mergedState = Y.encodeStateAsUpdate(this.doc);
      const idsToDelete = updates.map((u) => u.id);

      const committed = await this.transport.compactSnapshot(
        this.snapshotVersion,
        mergedState,
        idsToDelete
      );
      this.snapshotVersion = committed.version;
      // Apply committed state (in case a concurrent compactor merged additional updates)
      if (!this.destroyed && committed.state.byteLength > 0) {
        Y.applyUpdate(this.doc, committed.state, this);
      }
    } catch (err) {
      if (isPermissionDeniedError(err)) {
        this.triggerExpired();
      }
      // Transient transaction contention is safe to ignore; next threshold snapshot will retry
    } finally {
      this.isCompacting = false;
    }
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;

    this.doc.off('update', this.handleLocalDocUpdate);

    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.pruneTimer) {
      clearInterval(this.pruneTimer);
      this.pruneTimer = null;
    }

    this.unsubUpdates?.();
    this.unsubUpdates = null;
    this.unsubPresence?.();
    this.unsubPresence = null;
    this.removeBrowserListeners?.();
    this.removeBrowserListeners = null;

    void this.transport.deletePresence(this.clientId);
  }

  private handleLocalDocUpdate = (update: Uint8Array, origin: unknown): void => {
    // Ignore updates applied by this provider itself (from Firestore snapshot/updates)
    if (origin === this || this.destroyed) return;
    this.pendingLocalUpdates.push(update);
    this.scheduleFlush();
  };

  private scheduleFlush(): void {
    if (this.flushTimer || this.destroyed) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      void this.flushPendingUpdates();
    }, this.debounceMs);
  }

  private applyIncomingUpdates(updates: UpdateRecord[]): void {
    this.doc.transact(() => {
      for (const rec of updates) {
        if (this.appliedUpdateIds.has(rec.id)) continue;
        this.appliedUpdateIds.add(rec.id);
        if (this.localSentIds.has(rec.id)) continue;
        if (rec.update.byteLength > 0) {
          Y.applyUpdate(this.doc, rec.update, this);
        }
      }
    }, this);
  }

  private async writePresence(): Promise<void> {
    if (this.destroyed) return;
    try {
      await this.transport.upsertPresence({
        clientId: this.clientId,
        name: this.user.name,
        color: this.user.color,
        focusedNodeId: this.focusedNodeId,
      });
    } catch (err) {
      if (isPermissionDeniedError(err)) {
        this.triggerExpired();
      }
    }
  }

  private emitActivePeers(): void {
    const cutoff = this.now() - this.staleTimeoutMs;
    const active: ActivePeer[] = [];
    let hasSelf = false;

    for (const p of this.rawPeers) {
      const isSelf = p.clientId === this.clientId;
      if (!isSelf && p.lastSeenMs < cutoff) {
        continue;
      }
      if (isSelf) hasSelf = true;
      active.push({
        clientId: p.clientId,
        name: p.name,
        color: p.color,
        focusedNodeId: p.focusedNodeId,
        isSelf,
      });
    }

    if (!hasSelf) {
      active.push({
        clientId: this.clientId,
        name: this.user.name,
        color: this.user.color,
        focusedNodeId: this.focusedNodeId,
        isSelf: true,
      });
    }

    active.sort((a, b) => (a.isSelf ? -1 : b.isSelf ? 1 : a.clientId.localeCompare(b.clientId)));
    this.onPeersChange?.(active);
  }

  private setStatus(next: SyncConnectionStatus): void {
    if (this.status === next) return;
    this.status = next;
    this.onStatusChange?.(next);
  }

  private triggerExpired(): void {
    if (this.expiredTriggered) return;
    this.expiredTriggered = true;
    this.onExpired?.();
  }
}
