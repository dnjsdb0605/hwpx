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
  subs: Record<RoomSubcollection, string[]>;
}

function makeRoom(ownerUid: string, expireAtMs: number, counts: Partial<Record<RoomSubcollection, number>>): FakeRoom {
  const ids = (prefix: string, n = 0) => Array.from({ length: n }, (_, i) => `${prefix}${i}`);
  return {
    ownerUid,
    expireAtMs,
    subs: {
      chunks: ids('c', counts.chunks),
      snapshot: ids('s', counts.snapshot),
      updates: ids('u', counts.updates),
      presence: ids('p', counts.presence),
    },
  };
}

function makeFakeOps(rooms: Map<string, FakeRoom>) {
  const log: string[] = [];
  const ops: ExpiredRoomCleanupOps = {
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
      log.push(`del ${roomId}/${sub} x${docIds.length}`);
    },
    async deleteRoom(roomId) {
      const room = rooms.get(roomId)!;
      const left = Object.values(room.subs).reduce((n, ids) => n + ids.length, 0);
      if (left > 0) throw new Error('room deleted before its subcollections were emptied');
      rooms.delete(roomId);
      log.push(`del ${roomId}`);
    },
  };
  return { ops, log };
}

const NOW = 1_000_000_000;
const LONG_AGO = NOW - CLOCK_SKEW_MARGIN_MS - 60_000;

describe('만료된 방 조금씩 청소', () => {
  it('한 번에 문서 10개까지만 지우고, 남은 방은 다음 실행에서 이어서 지운다', async () => {
    const rooms = new Map([['big', makeRoom('me', LONG_AGO, { chunks: 15, snapshot: 1, updates: 3, presence: 2 })]]);
    const { ops } = makeFakeOps(rooms);

    const first = await cleanupExpiredRooms(ops, 'me', NOW);
    expect(first.deletedDocs).toBe(MAX_DELETES_PER_RUN);
    expect(first.deletedRooms).toBe(0);
    expect(rooms.has('big')).toBe(true);

    const second = await cleanupExpiredRooms(ops, 'me', NOW);
    expect(second.deletedDocs).toBe(10);
    expect(rooms.has('big')).toBe(true);

    // 15 + 1 + 3 + 2 = 21개 하위 문서 + 방 문서 1개 = 22개 → 세 번째 실행에서 끝
    const third = await cleanupExpiredRooms(ops, 'me', NOW);
    expect(third.deletedDocs).toBe(2);
    expect(third.deletedRooms).toBe(1);
    expect(rooms.has('big')).toBe(false);
  });

  it('하위 문서를 먼저 지우고 방 문서는 마지막에 지운다', async () => {
    const rooms = new Map([['r1', makeRoom('me', LONG_AGO, { chunks: 2, snapshot: 1, updates: 1, presence: 1 })]]);
    const { ops, log } = makeFakeOps(rooms);
    await cleanupExpiredRooms(ops, 'me', NOW);
    expect(log).toEqual([
      'del r1/chunks x2',
      'del r1/snapshot x1',
      'del r1/updates x1',
      'del r1/presence x1',
      'del r1',
    ]);
  });

  it('작은 방 여러 개는 한 번에 같이 정리하되 문서 10개를 넘지 않는다', async () => {
    const rooms = new Map([
      ['a', makeRoom('me', LONG_AGO - 3, { chunks: 1, snapshot: 1 })],
      ['b', makeRoom('me', LONG_AGO - 2, { chunks: 1, snapshot: 1 })],
      ['c', makeRoom('me', LONG_AGO - 1, { chunks: 3, snapshot: 1 })],
    ]);
    const { ops } = makeFakeOps(rooms);
    const result = await cleanupExpiredRooms(ops, 'me', NOW);
    expect(result.deletedDocs).toBeLessThanOrEqual(MAX_DELETES_PER_RUN);
    expect(rooms.has('a')).toBe(false);
    expect(rooms.has('b')).toBe(false);
    expect(rooms.has('c')).toBe(true);
  });

  it('아직 안 끝난 방과 다른 사람 방, 방금 만료된 방은 건드리지 않는다', async () => {
    const rooms = new Map([
      ['active', makeRoom('me', NOW + 60_000, { chunks: 1 })],
      ['justExpired', makeRoom('me', NOW - 1_000, { chunks: 1 })],
      ['others', makeRoom('someoneElse', LONG_AGO, { chunks: 1 })],
    ]);
    const { ops } = makeFakeOps(rooms);
    const result = await cleanupExpiredRooms(ops, 'me', NOW);
    expect(result.deletedDocs).toBe(0);
    expect(rooms.size).toBe(3);
  });
});
