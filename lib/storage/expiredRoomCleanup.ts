/**
 * 만료된 방 "조금씩" 청소 (Firestore 무료 요금제용)
 *
 * 무료 요금제(Spark)에서는 TTL 자동 삭제와 예약 서버(Cloud Functions 스케줄러)를 쓸 수 없으므로,
 * 사용자가 새 방을 만들 때마다 그 사용자의 만료된 방을 아주 조금씩 지운다.
 *
 * 규칙:
 * - 한 번 실행할 때 지우는 문서는 최대 MAX_DELETES_PER_RUN개(기본 10개)다. 방 개수가 아니라 문서 개수로 센다.
 *   방 하나에 chunks가 최대 16개까지 있으므로, 다 못 지운 방은 다음 실행 때 이어서 지운다.
 * - 하위 컬렉션(chunks → snapshot → updates → presence)을 먼저 지우고, 방 문서는 맨 마지막에 지운다.
 *   중간에 끊겨도 방 문서가 남아 있으므로 다음 청소 때 다시 찾을 수 있다.
 * - 보안 규칙상 방 목록은 "내가 만든 방"만 조회할 수 있고, 만료된 방의 내용도 방을 만든 사람만 조회할 수 있다.
 *   (다른 사람의 파일 이름·방 주소·파일 내용이 새어 나가지 않게 하기 위함)
 *   그래서 각 사용자는 "자기가 예전에 만든 만료 방"을 청소한다.
 * - 청소는 방 만들기를 절대 막거나 실패시키지 않는다. 모든 오류는 조용히 무시한다.
 */

export const MAX_DELETES_PER_RUN = 10;
export const MAX_ROOMS_PER_RUN = 3;

/**
 * 사용자 기기 시계가 서버보다 조금 빨라도 보안 규칙(만료 시각 < 서버 시각)을 통과하도록
 * "지금"보다 이만큼 이전에 만료된 문서만 청소한다.
 */
export const CLOCK_SKEW_MARGIN_MS = 10 * 60 * 1000;

export const ROOM_SUBCOLLECTIONS = ['chunks', 'snapshot', 'updates', 'presence'] as const;
export type RoomSubcollection = (typeof ROOM_SUBCOLLECTIONS)[number];

export interface ExpiredRoomCleanupOps {
  /** ownerUid의 방 중 expireAt < cutoffMs 인 방 id를 만료 시각 순으로 최대 max개 */
  listExpiredRoomIds(ownerUid: string, cutoffMs: number, max: number): Promise<string[]>;
  /** 만료된 방의 하위 컬렉션 문서 id를 최대 max개 (방이 만료됐으니 안의 문서도 모두 만료 상태) */
  listSubDocIds(roomId: string, sub: RoomSubcollection, max: number): Promise<string[]>;
  /** 하위 컬렉션 문서들을 한 번에 삭제 */
  deleteSubDocs(roomId: string, sub: RoomSubcollection, docIds: string[]): Promise<void>;
  /** 방 문서 삭제 (하위 컬렉션이 모두 비었을 때만 호출됨) */
  deleteRoom(roomId: string): Promise<void>;
}

export interface CleanupResult {
  deletedDocs: number;
  deletedRooms: number;
}

export async function cleanupExpiredRooms(
  ops: ExpiredRoomCleanupOps,
  ownerUid: string,
  nowMs: number = Date.now(),
  maxDeletes: number = MAX_DELETES_PER_RUN
): Promise<CleanupResult> {
  const result: CleanupResult = { deletedDocs: 0, deletedRooms: 0 };
  if (!ownerUid || maxDeletes <= 0) return result;

  const cutoffMs = nowMs - CLOCK_SKEW_MARGIN_MS;
  let budget = maxDeletes;

  const roomIds = await ops.listExpiredRoomIds(ownerUid, cutoffMs, MAX_ROOMS_PER_RUN);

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
        // 이번 실행에서 다 못 지움 → 방 문서는 남겨 두고 다음 실행에서 이어서 지운다.
        roomEmptied = false;
        break;
      }
    }

    if (!roomEmptied) break;
    if (budget <= 0) break; // 방 문서는 다음 실행에서 지운다.

    await ops.deleteRoom(roomId);
    budget -= 1;
    result.deletedDocs += 1;
    result.deletedRooms += 1;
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
