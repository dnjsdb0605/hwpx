/**
 * 만료된 방 "조금씩" 청소 (Firestore 무료 요금제용)
 *
 * 무료 요금제(Spark)에서는 TTL 자동 삭제와 예약 서버(Cloud Functions 스케줄러)를 쓸 수 없으므로,
 * 누군가 새 방을 만들 때마다 만료된 방을 아주 조금씩 지운다.
 *
 * 두 단계로 청소한다. 한 번 실행에서 지우는 문서는 두 단계를 합쳐 최대 MAX_DELETES_PER_RUN개(10개)다.
 * 방 개수가 아니라 문서 개수로 세고, 다 못 지운 방은 다음 실행 때 이어서 지운다.
 *
 * 1단계: 모두의 만료 방 (누가 만들었든)
 *   - roomExpiry/{roomId} "청소 목록"만 조회한다. 여기에는 만료 시각·조각 수·진행 위치만 있고
 *     파일 이름이나 만든 사람 정보는 없다. 보안 규칙상 이미 만료된 항목만 조회할 수 있다.
 *   - 파일 조각(chunks/0, 1, ...)과 스냅샷(snapshot/state)은 문서 id가 정해져 있으므로
 *     내용을 읽지 않고 id로 바로 지운다. 용량의 대부분이 여기서 줄어든다.
 *   - 조각을 다 못 지우면 청소 목록의 nextChunk에 진행 위치를 적어 두고 다음에 이어서 지운다.
 *   - 조각·스냅샷을 다 지우면 청소 목록 항목도 지운다.
 *
 * 2단계: 내가 만든 만료 방 (남은 예산이 있을 때)
 *   - 편집 기록(updates)·접속 표시(presence)는 문서 id가 무작위라 목록을 읽어야만 지울 수 있다.
 *     목록을 읽으면 내용도 함께 내려오므로, 보안 규칙상 방을 만든 사람만 읽을 수 있게 했다.
 *     (만료된 문서 내용이 다른 사람에게 다시 열리지 않게 하기 위함)
 *   - 하위 컬렉션을 먼저 지우고, 방 문서와 청소 목록 항목은 맨 마지막에 지운다.
 *
 * 청소는 방 만들기를 절대 막거나 실패시키지 않는다. 모든 오류는 조용히 무시한다.
 */

export const MAX_DELETES_PER_RUN = 10;
export const MAX_ROOMS_PER_QUERY = 3;

/**
 * 사용자 기기 시계가 서버보다 조금 빨라도 보안 규칙(만료 시각 < 서버 시각)을 통과하도록
 * "지금"보다 이만큼 이전에 만료된 문서만 청소한다.
 */
export const CLOCK_SKEW_MARGIN_MS = 10 * 60 * 1000;

export const ROOM_SUBCOLLECTIONS = ['chunks', 'snapshot', 'updates', 'presence'] as const;
export type RoomSubcollection = (typeof ROOM_SUBCOLLECTIONS)[number];

export interface ExpiryIndexEntry {
  roomId: string;
  chunkCount: number;
  nextChunk: number;
}

export interface ExpiredRoomCleanupOps {
  /** [1단계] 청소 목록에서 expireAt < cutoffMs 인 항목을 만료 시각 순으로 최대 max개 */
  listExpiredIndexEntries(cutoffMs: number, max: number): Promise<ExpiryIndexEntry[]>;
  /**
   * [1단계] chunks/{fromChunk}..chunks/{toChunk - 1}을 id로 삭제하고,
   * finish가 true면 snapshot/state와 청소 목록 항목까지 함께 삭제,
   * false면 청소 목록의 nextChunk를 toChunk로 바꾼다. (한 번에 원자적으로 처리)
   */
  deleteChunksByIndex(
    roomId: string,
    fromChunk: number,
    toChunk: number,
    finish: boolean
  ): Promise<void>;

  /** [2단계] ownerUid의 방 중 expireAt < cutoffMs 인 방 id를 만료 시각 순으로 최대 max개 */
  listExpiredRoomIds(ownerUid: string, cutoffMs: number, max: number): Promise<string[]>;
  /** [2단계] 만료된 내 방의 하위 컬렉션 문서 id를 최대 max개 */
  listSubDocIds(roomId: string, sub: RoomSubcollection, max: number): Promise<string[]>;
  /** [2단계] 하위 컬렉션 문서들을 한 번에 삭제 */
  deleteSubDocs(roomId: string, sub: RoomSubcollection, docIds: string[]): Promise<void>;
  /** [2단계] 방 문서와 청소 목록 항목 삭제 (하위 컬렉션이 모두 비었을 때만 호출됨) — 문서 2개 */
  deleteRoom(roomId: string): Promise<void>;
}

export interface CleanupResult {
  deletedDocs: number;
  deletedRooms: number;
}

/** [1단계] 모두의 만료 방에서 파일 조각과 스냅샷을 내용을 읽지 않고 지운다. 남은 예산을 돌려준다. */
async function cleanupHeavyDataForEveryone(
  ops: ExpiredRoomCleanupOps,
  cutoffMs: number,
  budget: number,
  result: CleanupResult
): Promise<number> {
  const entries = await ops.listExpiredIndexEntries(cutoffMs, MAX_ROOMS_PER_QUERY);

  for (const entry of entries) {
    if (budget <= 0) break;

    const remaining = Math.max(0, entry.chunkCount - entry.nextChunk);
    const n = Math.min(remaining, budget);
    // 조각을 다 지우고도 스냅샷 + 청소 목록 항목(2개)을 지울 예산이 남으면 이번에 마무리한다.
    const finish = n === remaining && budget - n >= 2;

    if (finish) {
      await ops.deleteChunksByIndex(entry.roomId, entry.nextChunk, entry.nextChunk + n, true);
      budget -= n + 2;
      result.deletedDocs += n + 2;
    } else if (n > 0) {
      await ops.deleteChunksByIndex(entry.roomId, entry.nextChunk, entry.nextChunk + n, false);
      budget -= n;
      result.deletedDocs += n;
      break; // 예산을 다 썼으므로 다음 실행에서 이어서
    } else {
      break;
    }
  }

  return budget;
}

/** [2단계] 내가 만든 만료 방의 남은 문서(편집 기록·접속 표시 등)와 방 문서를 지운다. */
async function cleanupOwnRooms(
  ops: ExpiredRoomCleanupOps,
  ownerUid: string,
  cutoffMs: number,
  budget: number,
  result: CleanupResult
): Promise<number> {
  const roomIds = await ops.listExpiredRoomIds(ownerUid, cutoffMs, MAX_ROOMS_PER_QUERY);

  for (const roomId of roomIds) {
    if (budget <= 0) break;

    let roomEmptied = true;
    for (const sub of ROOM_SUBCOLLECTIONS) {
      if (budget <= 0) {
        roomEmptied = false;
        break;
      }
      // budget보다 1개 더 조회해서 "이 하위 컬렉션에 남은 게 더 있는지"를 같이 알아낸다.
      const ids = await ops.listSubDocIds(roomId, sub, budget + 1);
      const toDelete = ids.slice(0, budget);
      if (toDelete.length > 0) {
        await ops.deleteSubDocs(roomId, sub, toDelete);
        budget -= toDelete.length;
        result.deletedDocs += toDelete.length;
      }
      if (ids.length > toDelete.length) {
        roomEmptied = false;
        break;
      }
    }

    if (!roomEmptied) break;
    if (budget < 2) break; // 방 문서 + 청소 목록 항목은 다음 실행에서 지운다.

    await ops.deleteRoom(roomId);
    budget -= 2;
    result.deletedDocs += 2;
    result.deletedRooms += 1;
  }

  return budget;
}

export async function cleanupExpiredRooms(
  ops: ExpiredRoomCleanupOps,
  ownerUid: string,
  nowMs: number = Date.now(),
  maxDeletes: number = MAX_DELETES_PER_RUN
): Promise<CleanupResult> {
  const result: CleanupResult = { deletedDocs: 0, deletedRooms: 0 };
  if (maxDeletes <= 0) return result;

  const cutoffMs = nowMs - CLOCK_SKEW_MARGIN_MS;
  let budget = maxDeletes;

  // 1단계 실패(예: 규칙 미배포)는 2단계를 막지 않는다.
  try {
    budget = await cleanupHeavyDataForEveryone(ops, cutoffMs, budget, result);
  } catch (error) {
    console.warn('[hwpx] 만료 방 파일 조각 청소를 건너뛰었습니다:', error);
  }

  if (budget > 0 && ownerUid) {
    budget = await cleanupOwnRooms(ops, ownerUid, cutoffMs, budget, result);
  }

  return result;
}

let cleanupRunning = false;

/**
 * 방 만들기 뒤에 "기다리지 않고" 호출하는 청소.
 * 같은 탭에서 동시에 두 번 돌지 않으며, 어떤 오류도 밖으로 던지지 않는다.
 */
export function runExpiredRoomCleanupInBackground(
  ops: ExpiredRoomCleanupOps,
  ownerUid: string
): void {
  if (cleanupRunning) return;
  cleanupRunning = true;
  cleanupExpiredRooms(ops, ownerUid)
    .catch((error) => {
      // 색인(index)이 아직 없거나 보안 규칙이 배포되지 않았으면 여기로 온다. 방 만들기에는 영향 없음.
      console.warn('[hwpx] 만료된 방 청소를 건너뛰었습니다:', error);
    })
    .finally(() => {
      cleanupRunning = false;
    });
}
