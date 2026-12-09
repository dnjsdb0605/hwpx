import { describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import {
  FirestoreYjsProvider,
  type FirestoreSyncTransport,
  type PresenceRecord,
  type SnapshotRecord,
  type UpdateRecord,
} from '../lib/yjs/firestoreProvider.ts';
import type { ActivePeer } from '../lib/yjs/client.ts';

/**
 * Deterministic in-memory Firestore hub simulating shared rooms/{roomId} subcollections:
 * - snapshot/state (with optimistic transactional CRDT merge + version++)
 * - updates/{id}
 * - presence/{clientId}
 */
class MockFirestoreRoomHub {
  snapshot: SnapshotRecord | null = null;
  updates: UpdateRecord[] = [];
  presence = new Map<string, PresenceRecord>();

  appendCalls = 0;
  compactCalls = 0;
  deletePresenceCalls: string[] = [];

  private nextUpdateSeq = 1;
  private updateListeners = new Set<
    (updates: UpdateRecord[], meta: { fromCache: boolean }) => void
  >();
  private presenceListeners = new Set<(peers: PresenceRecord[]) => void>();
  private errorListeners = new Set<(err: unknown) => void>();
  private fromCache = false;
  private clock: () => number;

  constructor(clock: () => number = () => Date.now()) {
    this.clock = clock;
  }

  setFromCache(fromCache: boolean): void {
    this.fromCache = fromCache;
    this.broadcastUpdates();
  }

  triggerPermissionDenied(): void {
    const err = Object.assign(new Error('Missing or insufficient permissions.'), {
      code: 'permission-denied',
    });
    for (const listener of this.errorListeners) {
      listener(err);
    }
  }

  createTransport(uid: string): FirestoreSyncTransport {
    return {
      getSnapshot: async () => {
        if (!this.snapshot) return null;
        return {
          state: new Uint8Array(this.snapshot.state),
          version: this.snapshot.version,
        };
      },

      appendUpdate: async (update: Uint8Array, clientId: string) => {
        this.appendCalls += 1;
        const id = `u_${this.nextUpdateSeq++}`;
        this.updates.push({
          id,
          update: new Uint8Array(update),
          clientId,
        });
        this.broadcastUpdates();
        return id;
      },

      subscribeUpdates: (onUpdates, onError) => {
        this.updateListeners.add(onUpdates);
        this.errorListeners.add(onError);
        onUpdates(this.cloneUpdates(), { fromCache: this.fromCache });
        return () => {
          this.updateListeners.delete(onUpdates);
          this.errorListeners.delete(onError);
        };
      },

      compactSnapshot: async (_expectedVersion, mergedState, compactedUpdateIds) => {
        this.compactCalls += 1;
        // Simulate Firestore runTransaction CRDT merge with version++
        if (this.snapshot) {
          const combined = Y.mergeUpdates([this.snapshot.state, mergedState]);
          this.snapshot = {
            state: combined,
            version: this.snapshot.version + 1,
          };
        } else {
          this.snapshot = {
            state: new Uint8Array(mergedState),
            version: 1,
          };
        }

        const deletedSet = new Set(compactedUpdateIds);
        this.updates = this.updates.filter((u) => !deletedSet.has(u.id));
        this.broadcastUpdates();
        return {
          state: new Uint8Array(this.snapshot.state),
          version: this.snapshot.version,
        };
      },

      upsertPresence: async (payload) => {
        this.presence.set(payload.clientId, {
          clientId: payload.clientId,
          uid,
          name: payload.name,
          color: payload.color,
          focusedNodeId: payload.focusedNodeId,
          lastSeenMs: this.clock(),
        });
        this.broadcastPresence();
      },

      deletePresence: async (clientId: string) => {
        this.deletePresenceCalls.push(clientId);
        this.presence.delete(clientId);
        this.broadcastPresence();
      },

      subscribePresence: (onPeers, onError) => {
        this.presenceListeners.add(onPeers);
        this.errorListeners.add(onError);
        onPeers(this.clonePresence());
        return () => {
          this.presenceListeners.delete(onPeers);
          this.errorListeners.delete(onError);
        };
      },
    };
  }

  private cloneUpdates(): UpdateRecord[] {
    return this.updates.map((u) => ({
      id: u.id,
      update: new Uint8Array(u.update),
      clientId: u.clientId,
    }));
  }

  private clonePresence(): PresenceRecord[] {
    return Array.from(this.presence.values()).map((p) => ({ ...p }));
  }

  private broadcastUpdates(): void {
    const snapshot = this.cloneUpdates();
    for (const listener of this.updateListeners) {
      listener(snapshot, { fromCache: this.fromCache });
    }
  }

  private broadcastPresence(): void {
    const snapshot = this.clonePresence();
    for (const listener of this.presenceListeners) {
      listener(snapshot);
    }
  }
}

describe('FirestoreYjsProvider', () => {
  it('syncs Y.Map("texts") updates between two clients without echo loops', async () => {
    const hub = new MockFirestoreRoomHub();

    // Seed initial room snapshot (as created by FirestoreRoomStorageAdapter.createRoom)
    const seedDoc = new Y.Doc();
    seedDoc.getMap<string>('texts').set('s0_p0_r0_t0', '원본 제목');
    hub.snapshot = { state: Y.encodeStateAsUpdate(seedDoc), version: 1 };

    const docA = new Y.Doc();
    const docB = new Y.Doc();

    const providerA = new FirestoreYjsProvider(docA, {
      clientId: 'uidA_tab1',
      user: { name: '편집자 A', color: '#0F4C81' },
      transport: hub.createTransport('uidA'),
      debounceMs: 10,
      heartbeatMs: 60_000,
    });
    const providerB = new FirestoreYjsProvider(docB, {
      clientId: 'uidB_tab1',
      user: { name: '편집자 B', color: '#0F766E' },
      transport: hub.createTransport('uidB'),
      debounceMs: 10,
      heartbeatMs: 60_000,
    });

    await providerA.start();
    await providerB.start();

    expect(docA.getMap<string>('texts').get('s0_p0_r0_t0')).toBe('원본 제목');
    expect(docB.getMap<string>('texts').get('s0_p0_r0_t0')).toBe('원본 제목');

    // Client A edits a cell
    docA.getMap<string>('texts').set('s0_p0_r0_t0', '수정된 공문 제목');
    await providerA.flushPendingUpdates();

    expect(docB.getMap<string>('texts').get('s0_p0_r0_t0')).toBe('수정된 공문 제목');
    // Receiving Client B must NOT echo the remote update back to Firestore
    await new Promise((r) => setTimeout(r, 30));
    expect(hub.appendCalls).toBe(1);

    // Client B edits another cell concurrently
    docB.getMap<string>('texts').set('s0_tbl0_r1_c1_p0_t0', '빈 셀 입력값');
    await providerB.flushPendingUpdates();

    expect(docA.getMap<string>('texts').get('s0_tbl0_r1_c1_p0_t0')).toBe('빈 셀 입력값');
    expect(hub.appendCalls).toBe(2);

    providerA.destroy();
    providerB.destroy();
  });

  it('debounces rapid local edits into a single merged Firestore update', async () => {
    const hub = new MockFirestoreRoomHub();
    const doc = new Y.Doc();

    const provider = new FirestoreYjsProvider(doc, {
      clientId: 'uid1_tab1',
      user: { name: '작성자', color: '#0F4C81' },
      transport: hub.createTransport('uid1'),
      debounceMs: 40,
      heartbeatMs: 60_000,
    });

    await provider.start();

    const texts = doc.getMap<string>('texts');
    texts.set('n1', '한');
    texts.set('n1', '한글');
    texts.set('n1', '한글 공동편집');
    texts.set('n2', '두 번째 문단');

    expect(hub.appendCalls).toBe(0);
    await new Promise((r) => setTimeout(r, 70));

    expect(hub.appendCalls).toBe(1);
    expect(hub.updates).toHaveLength(1);

    // Verify the single merged update reproduces final state on a brand-new Y.Doc
    const freshDoc = new Y.Doc();
    Y.applyUpdate(freshDoc, hub.updates[0].update);
    expect(freshDoc.getMap<string>('texts').get('n1')).toBe('한글 공동편집');
    expect(freshDoc.getMap<string>('texts').get('n2')).toBe('두 번째 문단');

    provider.destroy();
  });

  it('compacts updates into snapshot/state when threshold is reached and deletes compacted updates', async () => {
    const hub = new MockFirestoreRoomHub();
    const docA = new Y.Doc();

    const providerA = new FirestoreYjsProvider(docA, {
      clientId: 'uidA_tab1',
      user: { name: '편집자 A', color: '#0F4C81' },
      transport: hub.createTransport('uidA'),
      debounceMs: 5,
      compactionThreshold: 3,
      heartbeatMs: 60_000,
    });

    await providerA.start();

    const textsA = docA.getMap<string>('texts');
    textsA.set('cell_1', '첫째');
    await providerA.flushPendingUpdates();
    expect(hub.compactCalls).toBe(0);

    textsA.set('cell_2', '둘째');
    await providerA.flushPendingUpdates();
    expect(hub.compactCalls).toBe(0);

    // 3rd update reaches compactionThreshold=3
    textsA.set('cell_3', '셋째');
    await providerA.flushPendingUpdates();
    await new Promise((r) => setTimeout(r, 20));

    expect(hub.compactCalls).toBe(1);
    expect(hub.snapshot).not.toBeNull();
    expect(hub.snapshot?.version).toBe(1);
    expect(hub.updates).toHaveLength(0);

    // Subsequent edit after compaction appends cleanly
    textsA.set('cell_4', '넷째');
    await providerA.flushPendingUpdates();
    expect(hub.updates).toHaveLength(1);

    // A fresh third client joining late should hydrate both compacted snapshot and post-compaction update
    const lateDoc = new Y.Doc();
    const lateProvider = new FirestoreYjsProvider(lateDoc, {
      clientId: 'uidLate_tab1',
      user: { name: '후발 편집자', color: '#B45309' },
      transport: hub.createTransport('uidLate'),
      debounceMs: 10,
      heartbeatMs: 60_000,
    });
    await lateProvider.start();

    expect(lateDoc.getMap<string>('texts').get('cell_1')).toBe('첫째');
    expect(lateDoc.getMap<string>('texts').get('cell_2')).toBe('둘째');
    expect(lateDoc.getMap<string>('texts').get('cell_3')).toBe('셋째');
    expect(lateDoc.getMap<string>('texts').get('cell_4')).toBe('넷째');

    providerA.destroy();
    lateProvider.destroy();
  });

  it('preserves edits from both clients during concurrent snapshot compaction via CRDT merge', async () => {
    const hub = new MockFirestoreRoomHub();
    const docA = new Y.Doc();
    const docB = new Y.Doc();

    const transportA = hub.createTransport('uidA');
    const transportB = hub.createTransport('uidB');

    // Simulate two clients editing distinct fields while temporarily out of sync before compacting
    docA.getMap<string>('texts').set('field_a', 'A에서 작성');
    docB.getMap<string>('texts').set('field_b', 'B에서 작성');

    const [snapA, snapB] = await Promise.all([
      transportA.compactSnapshot(null, Y.encodeStateAsUpdate(docA), []),
      transportB.compactSnapshot(null, Y.encodeStateAsUpdate(docB), []),
    ]);

    expect(snapA.version).toBe(1);
    expect(snapB.version).toBe(2);
    expect(hub.snapshot?.version).toBe(2);

    const hydrated = new Y.Doc();
    Y.applyUpdate(hydrated, hub.snapshot!.state);
    expect(hydrated.getMap<string>('texts').get('field_a')).toBe('A에서 작성');
    expect(hydrated.getMap<string>('texts').get('field_b')).toBe('B에서 작성');
  });

  it('filters out stale presence peers older than 20s and removes own presence on destroy', async () => {
    let nowMs = 100_000;
    const hub = new MockFirestoreRoomHub(() => nowMs);

    // Pre-populate one fresh peer (5s ago) and one stale peer (25s ago)
    hub.presence.set('uidFresh_t1', {
      clientId: 'uidFresh_t1',
      uid: 'uidFresh',
      name: '활성 참여자',
      color: '#0F766E',
      focusedNodeId: 's0_p1_r0_t0',
      lastSeenMs: nowMs - 5_000,
    });
    hub.presence.set('uidStale_t1', {
      clientId: 'uidStale_t1',
      uid: 'uidStale',
      name: '오래된 유령 탭',
      color: '#6D28D9',
      focusedNodeId: 's0_p2_r0_t0',
      lastSeenMs: nowMs - 25_000,
    });

    let latestPeers: ActivePeer[] = [];
    const doc = new Y.Doc();
    const provider = new FirestoreYjsProvider(doc, {
      clientId: 'uidSelf_t1',
      user: { name: '나', color: '#0F4C81' },
      transport: hub.createTransport('uidSelf'),
      staleTimeoutMs: 20_000,
      heartbeatMs: 60_000,
      now: () => nowMs,
      onPeersChange: (peers) => {
        latestPeers = peers;
      },
    });

    await provider.start();

    expect(latestPeers.map((p) => p.clientId)).toEqual(['uidSelf_t1', 'uidFresh_t1']);
    expect(latestPeers.find((p) => p.clientId === 'uidFresh_t1')?.focusedNodeId).toBe(
      's0_p1_r0_t0'
    );

    // Update local focus node and confirm presence propagates
    provider.setFocusedNodeId('s0_tbl0_r0_c0_p0_t0');
    await new Promise((r) => setTimeout(r, 10));
    expect(hub.presence.get('uidSelf_t1')?.focusedNodeId).toBe('s0_tbl0_r0_c0_p0_t0');

    // Advance clock past staleTimeout for uidFresh_t1 and trigger broadcast
    nowMs += 20_000;
    provider.setUser({ name: '나(변경)', color: '#0F4C81' });
    await new Promise((r) => setTimeout(r, 10));
    expect(latestPeers.map((p) => p.clientId)).toEqual(['uidSelf_t1']);

    provider.destroy();
    expect(hub.deletePresenceCalls).toContain('uidSelf_t1');
  });

  it('tracks Firestore fromCache reconnect status and triggers onExpired on permission-denied', async () => {
    const hub = new MockFirestoreRoomHub();
    const statuses: string[] = [];
    const onExpired = vi.fn();

    const doc = new Y.Doc();
    const provider = new FirestoreYjsProvider(doc, {
      clientId: 'uid1_t1',
      user: { name: '사용자', color: '#0F4C81' },
      transport: hub.createTransport('uid1'),
      heartbeatMs: 60_000,
      onStatusChange: (status) => statuses.push(status),
      onExpired,
    });

    await provider.start();
    expect(statuses).toContain('connected');

    hub.setFromCache(true);
    expect(statuses[statuses.length - 1]).toBe('disconnected');

    hub.setFromCache(false);
    expect(statuses[statuses.length - 1]).toBe('connected');

    hub.triggerPermissionDenied();
    expect(onExpired).toHaveBeenCalledTimes(1);

    provider.destroy();
  });
});
