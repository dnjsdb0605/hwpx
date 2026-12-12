import { describe, expect, it } from 'vitest';
import {
  CLOCK_SKEW_MARGIN_MS,
  MAX_DELETES_PER_RUN,
  cleanupExpiredRooms,
  type ExpiredRoomCleanupOps,
  type RoomSubcollection,
} from '../lib/storage/expiredRoomCleanup.ts';

interface FakeRoom {
  ownerUid: string;
  expireAtMs: number;
  chunkCount: number;
  subs: Record<RoomSubcollection, string[]>;
  index: { nextChunk: number } | null;
}

function makeRoom(
  ownerUid: string,
  expireAtMs: number,
  counts: { chunks: number; updates?: number; presence?: number },
  withIndex = true
): FakeRoom {
  const ids = (prefix: string, n = 0) => Array.from({ length: n }, (_, i) => `${prefix}${i}`);
  return {
    ownerUid,
    expireAtMs,
    chunkCount: counts.chunks,
    subs: {
      chunks: Array.from({ length: counts.chunks }, (_, i) => String(i)),
      snapshot: ['state'],
      updates: ids('u', counts.updates),
      presence: ids('p', counts.presence),
    },
    index: withIndex ? { nextChunk: 0 } : null,
  };
}

function makeFakeOps(rooms: Map<string, FakeRoom>) {
  const log: string[] = [];
  const ops: ExpiredRoomCleanupOps = {
    async listExpiredIndexEntries(cutoffMs, max) {
      return [...rooms.entries()]
        .filter(([, r]) => r.index && r.expireAtMs < cutoffMs)
        .sort((a, b) => a[1].expireAtMs - b[1].expireAtMs)
        .slice(0, max)
        .map(([roomId, r]) => ({ roomId, chunkCount: r.chunkCount, nextChunk: r.index!.nextChunk }));
    },
    async deleteChunksByIndex(roomId, from, to, finish) {
      const room = rooms.get(roomId)!;
      for (let i = from; i < to; i++) room.subs.chunks = room.subs.chunks.filter((id) => id !== String(i));
      if (finish) {
        if (room.subs.chunks.length > 0) throw new Error('index removed while chunks remain');
        room.subs.snapshot = [];
        room.index = null;
        log.push(`heavy ${roomId} chunks ${from}-${to} +snapshot +index`);
      } else {
        room.index!.nextChunk = to;
        log.push(`heavy ${roomId} chunks ${from}-${to}`);
      }
    },
    async listExpiredRoomIds(ownerUid, cutoffMs, max) {
      return [...rooms.entries()]
        .filter(([, r]) => r.ownerUid === ownerUid && r.expireAtMs < cutoffMs)
        .sort((a, b) => a[1].expireAtMs - b[1].expireAtMs)
        .slice(0, max)
        .map(([id]) => id);
    },
    async listSubDocIds(roomId, sub, max) {
      return rooms.get(roomId)!.subs[sub].slice(0, max);
    },
    async deleteSubDocs(roomId, sub, docIds) {
      const room = rooms.get(roomId)!;
      room.subs[sub] = room.subs[sub].filter((id) => !docIds.includes(id));
      log.push(`own ${roomId}/${sub} x${docIds.length}`);
    },
    async deleteRoom(roomId) {
      const room = rooms.get(roomId)!;
      const left = Object.values(room.subs).reduce((n, ids) => n + ids.length, 0);
      if (left > 0) throw new Error('room deleted before its subcollections were emptied');
      rooms.delete(roomId);
      log.push(`own ${roomId} room`);
    },
  };
  return { ops, log };
}

const NOW = 1_000_000_000;
const LONG_AGO = NOW - CLOCK_SKEW_MARGIN_MS - 60_000;

async function runUntilStable(ops: ExpiredRoomCleanupOps, uid: string, maxRuns = 20) {
  const perRun: number[] = [];
  for (let i = 0; i < maxRuns; i++) {
    const r = await cleanupExpiredRooms(ops, uid, NOW);
    if (r.deletedDocs === 0) break;
    perRun.push(r.deletedDocs);
  }
  return perRun;
}

describe('만료된 방 조금씩 청소', () => {
  it('다른 사람이 만든 만료 방의 파일 조각·스냅샷도 지우고, 한 번에 10개를 넘지 않는다', async () => {
    const rooms = new Map([['others', makeRoom('someoneElse', LONG_AGO, { chunks: 15, updates: 2 })]]);
    const { ops, log } = makeFakeOps(rooms);

    const perRun = await runUntilStable(ops, 'me');
    expect(Math.max(...perRun)).toBeLessThanOrEqual(MAX_DELETES_PER_RUN);
    const room = rooms.get('others')!;
    expect(room.subs.chunks).toEqual([]);
    expect(room.subs.snapshot).toEqual([]);
    expect(room.index).toBeNull();
    // 남의 방 편집 기록은 내용을 읽어야 지울 수 있으므로 건드리지 않는다
    expect(room.subs.updates.length).toBe(2);
    expect(log[0]).toBe('heavy others chunks 0-10');
    expect(log[1]).toBe('heavy others chunks 10-15 +snapshot +index');
  });

  it('내 만료 방은 남은 문서까지 모두 지우고, 방 문서는 맨 마지막에 지운다', async () => {
    const rooms = new Map([['mine', makeRoom('me', LONG_AGO, { chunks: 2, updates: 1, presence: 1 })]]);
    const { ops, log } = makeFakeOps(rooms);
    const result = await cleanupExpiredRooms(ops, 'me', NOW);
    expect(result.deletedDocs).toBeLessThanOrEqual(MAX_DELETES_PER_RUN);
    expect(rooms.has('mine')).toBe(false);
    expect(log).toEqual([
      'heavy mine chunks 0-2 +snapshot +index',
      'own mine/updates x1',
      'own mine/presence x1',
      'own mine room',
    ]);
  });

  it('청소 목록에 없던 예전 내 방도 내 청소에서 지운다', async () => {
    const rooms = new Map([['legacy', makeRoom('me', LONG_AGO, { chunks: 3, updates: 2 }, false)]]);
    const { ops } = makeFakeOps(rooms);
    const perRun = await runUntilStable(ops, 'me');
    expect(Math.max(...perRun)).toBeLessThanOrEqual(MAX_DELETES_PER_RUN);
    expect(rooms.has('legacy')).toBe(false);
  });

  it('아직 안 끝난 방과 방금 만료된 방(시계 오차 여유 10분)은 건드리지 않는다', async () => {
    const rooms = new Map([
      ['active', makeRoom('someoneElse', NOW + 60_000, { chunks: 1 })],
      ['justExpired', makeRoom('me', NOW - 1_000, { chunks: 1 })],
    ]);
    const { ops } = makeFakeOps(rooms);
    const result = await cleanupExpiredRooms(ops, 'me', NOW);
    expect(result.deletedDocs).toBe(0);
    expect(rooms.get('active')!.subs.chunks.length).toBe(1);
    expect(rooms.get('justExpired')!.subs.chunks.length).toBe(1);
  });

  it('1단계가 실패해도 2단계(내 방 청소)는 계속한다', async () => {
    const rooms = new Map([['mine', makeRoom('me', LONG_AGO, { chunks: 1 }, false)]]);
    const { ops } = makeFakeOps(rooms);
    ops.listExpiredIndexEntries = async () => {
      throw new Error('rules not deployed');
    };
    const result = await cleanupExpiredRooms(ops, 'me', NOW);
    expect(result.deletedRooms).toBe(1);
  });
});
