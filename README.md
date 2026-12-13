# HWPX-Drop

별도의 회원가입이나 로그인 없이 `.hwpx` 한글 문서를 임시 공유 폴더(방)에 올려 링크로 공유하고, 여러 명이 브라우저에서 실시간으로 문단과 표(중첩 표 포함)를 공동편집한 뒤 **원본 서식이 100% 유지된 `.hwpx`**로 내려받는 오픈소스 웹앱입니다.

---

## 아키텍처 개요 (Stateless Web + Firebase Firestore)

멀티 인스턴스 / 0으로 축소(Scale-to-Zero)되는 Cloud Run 환경에서도 방 데이터와 실시간 동기화가 끊기지 않도록 **완전 무상태(Stateless) 정적 웹앱 + Firebase Firestore + Firebase Anonymous Auth** 구조로 동작합니다.

- **자동 익명 인증 (`Firebase Anonymous Auth`)**: 회원가입/로그인 화면 없이 브라우저 진입 시 자동으로 익명 인증을 수행하며, Firestore Security Rules는 `request.auth != null` 기준으로 접근을 제어합니다.
- **원본 `.hwpx` 청크 저장 & 무결성 검증**: 원본 바이너리(최대 10MB)는 `rooms/{roomId}/chunks/{index}`에 최대 **700KB `Bytes`** 단위로 분할 저장됩니다. 문서를 열거나 다운로드할 때 순서대로 재조립한 뒤 `SHA-256` 해시와 바이트 길이를 검증합니다. 원본 청크는 생성 후 수정·삭제할 수 없습니다.
- **브라우저 측 무손실 파싱 & 재압축**: `.hwpx` 업로드 검증, DOM 워커 파싱(`lib/hwpx/parser.ts`), 그리고 `[원본파일명]_edited.hwpx` 무손실 생성(`lib/hwpx/exporter.ts`)이 모두 브라우저에서 실행되므로 서버 메모리나 로컬 디스크를 전혀 사용하지 않습니다.
- **Firestore 기반 Yjs 실시간 동기화 (`lib/yjs/firestoreProvider.ts`)**:
  - 로컬 `Y.Map('texts')` 변경을 짧은 디바운스(250ms)로 병합(`Y.mergeUpdates`)해 `rooms/{roomId}/updates`에 추가합니다.
  - `onSnapshot`으로 다른 사용자의 업데이트를 수신해 `Y.applyUpdate(doc, u, provider)`로 적용하며, `origin === provider` 가드로 에코 루프를 방지합니다.
  - 업데이트 문서가 200개 이상 쌓이면 Firestore 트랜잭션(`runTransaction`)으로 `rooms/{roomId}/snapshot/state`에 `version + 1`과 CRDT 병합 상태를 원자적으로 기록한 뒤 반영된 업데이트 문서를 배치 삭제합니다.
- **실시간 Presence (접속자 & 포커스 표시)**: `rooms/{roomId}/presence/{clientId}`에 5초 하트비트로 닉네임·색상·포커스 중인 노드 ID를 기록하며, 탭별 고유 `clientId`로 같은 브라우저의 다중 탭도 별도 편집자로 표시됩니다. 20초 이상 갱신되지 않은 피어는 자동 숨김 처리됩니다.
- **만료 차단 & Firestore TTL**: 모든 방 문서와 하위 컬렉션 문서에 `expireAt: Timestamp` 필드가 기록되며, 클라이언트와 `firestore.rules`(`request.time < expireAt`) 양쪽에서 만료된 방 접근을 즉시 차단합니다.

---

## 주요 기능

- **임시 공유 폴더 생성**: `.hwpx` 파일 드래그앤드롭 업로드(최대 10MB), 자동 삭제 만료 기간 선택(`1시간` / `24시간` / `3일` / `7일`), 추측 불가능한 20자 base64url 랜덤 방 ID
- **통합 DOM 워커 기반 무손실 XML 파싱 & 주입 (`lib/hwpx/walker.ts`)**:
  - `parser.ts`와 `exporter.ts`가 동일한 `walkSectionDocument` 순회 로직을 공유해 노드 ID 불일치를 구조적으로 차단
  - **중첩 표 재귀 지원**: 표 셀 안에 포함된 중첩 표와 셀 내부의 일반 문단을 모두 순회 (`s0_tbl0_r2_c3_tbl0_r0_c1_p0_t0`)
  - **혼합 콘텐츠 보존**: `<hp:t>` 내부에 `<hp:tab/>`, `<hp:lineBreak/>`, `<hp:fwSpace/>` 등이 섞여 있으면 텍스트 노드만 개별 구간(`_x0`, `_x1`)으로 분리 편집하고 원본 XML 자식 요소를 그대로 보존
  - **누름틀·하이퍼링크 필드 지원 및 머리말/꼬리말/각주 보호**: `<hp:ctrl>` 안의 `<hp:fieldBegin>`/`<hp:fieldEnd>` 경계 마커는 원본 그대로 보존하면서 내부 `<hp:t>` 텍스트(`CLICK_HERE`, `HYPERLINK`)를 편집 가능하게 노출하고, 머리말/꼬리말/각주/미주/메모는 원본 유지
  - **무손실 재압축**: 미수정 파일은 원본 바이트와 원본 압축 방식(`STORE`/`DEFLATE`) 그대로 유지, 디렉터리 엔트리 합성 차단, `mimetype`은 **비압축(`STORE`) 첫 번째 엔트리**로 저장
- **네트워크 복구 배너**: Firestore `onSnapshot`의 `metadata.fromCache` 및 `navigator.onLine`을 감지해 오프라인·재연결 상태를 안내하고 복구 시 대기 중인 로컬 변경을 자동 병합

---

## 프로젝트 폴더 구조

```text
.
├── app/
│   ├── page.tsx                     # 방 생성 화면 (드래그앤드롭, 만료 선택, .hwpx/10MB 브라우저 검증)
│   └── room/
│       └── [id]/
│           └── page.tsx             # 실시간 공동편집 화면 (FirestoreYjsProvider, Presence, 브라우저 다운로드)
├── components/
│   ├── CountdownTimer.tsx           # 만료 카운트다운 (tabular-nums)
│   ├── DocumentEditor.tsx           # 문단/표/중첩 표 편집 폼 (한글 IME 안전 처리, 누름틀 표시, 검색/필터)
│   ├── ErrorBoundary.tsx            # 전역 React 에러 바운더리
│   ├── ExpiredRoomView.tsx          # 만료/삭제 폴더 안내 화면
│   ├── PresenceBar.tsx              # 실시간 접속자 목록 및 닉네임 변경
│   └── UploadDropzone.tsx           # 브라우저 측 .hwpx 검증·파싱 및 Firestore 방 생성
├── lib/
│   ├── firebase/
│   │   └── client.ts                # Firebase App/Firestore/Auth 초기화, Anonymous Auth, 오류 처리
│   ├── hwpx/
│   │   ├── types.ts                 # 파싱 블록, 재귀 셀 블록 및 혼합 콘텐츠 토큰 타입
│   │   ├── xmlDom.ts                # @xmldom/xmldom 래퍼, XML 선언 보존 및 네임스페이스 헬퍼
│   │   ├── zipMeta.ts               # ZIP 중앙 디렉터리/로컬 헤더(0x04034b50) 파서
│   │   ├── walker.ts                # section*.xml 통합 DOM 워커
│   │   ├── parser.ts                # walker 기반 HWPX 문서 파서
│   │   ├── exporter.ts              # walker 기반 DOM 치환 & 무손실 ZIP 재압축
│   │   └── sample.ts                # 테스트/체험용 샘플 .hwpx 생성기
│   ├── storage/
│   │   ├── types.ts                 # RoomMeta, 방 ID 생성/검증, SHA-256, ZIP 시그니처 헬퍼
│   │   ├── firestoreAdapter.ts      # Firestore 메타 + 700KB 청크 + 초기 Yjs 스냅샷 어댑터
│   │   └── index.ts
│   └── yjs/
│       ├── client.ts                # 탭별 clientId 및 닉네임/색상 프로필 헬퍼
│       └── firestoreProvider.ts     # Firestore 기반 Yjs CRDT 동기화, 스냅샷 압축 및 Presence 프로바이더
├── src/
│   ├── App.tsx                      # 클라이언트 라우터 (/ 및 /room/[id])
│   ├── index.css                    # Tailwind CSS v4 스타일
│   └── main.tsx                     # React 엔트리포인트
├── tests/
│   ├── hwpx.test.ts                 # 무손실 HWPX 파서/익스포터 단위 테스트
│   ├── storage.test.ts              # 방 ID, SHA-256, 만료, ZIP 시그니처 단위 테스트
│   └── firestoreProvider.test.ts    # FirestoreYjsProvider 병합·디바운스·압축·동시성·Presence 테스트
├── firebase-blueprint.json          # Firestore 데이터 모델 청사진
├── firebase-applet-config.json      # Firebase 프로젝트/데이터베이스 연결 설정
├── firestore.rules                  # Firestore 보안 규칙 (익명 인증, 만료 차단, 스키마·크기 검증)
├── eslint.config.mjs                # firestore.rules 보안 규칙 정적 분석 설정
├── server.ts                        # Stateless 웹 서버 (개발 Vite 미들웨어 / 운영 dist SPA 서빙)
└── README.md
```

---

## Firebase 초기 설정 가이드

### 1. Anonymous Auth 활성화 (필수)

로그인 UI 없이 자동 익명 인증을 사용하므로 Firebase Console에서 Anonymous 공급자를 켜야 합니다.

1. [Firebase Console → Authentication → Sign-in method](https://console.firebase.google.com/project/gen-lang-client-0147711961/authentication/providers)로 이동합니다.
2. **새 공급업체 추가** → **익명(Anonymous)** 을 선택하고 **사용 설정**을 켠 뒤 저장합니다.

### 2. Firestore TTL 정책 설정 (만료 문서 자동 영구 삭제)

만료 시각(`expireAt`)이 지난 방 메타, 원본 `.hwpx` 청크, Yjs 업데이트, 스냅샷, Presence 문서를 Firestore가 백그라운드에서 자동 삭제하도록 컬렉션 그룹별 TTL 정책을 1회 설정하세요.

```bash
PROJECT_ID="gen-lang-client-0147711961"
DATABASE_ID="ai-studio-hwpxdrop-51fc485b-dcd2-4f09-a6d2-42cb480269ea"

for GROUP in rooms chunks updates snapshot presence; do
  gcloud firestore fields ttls update expireAt \
    --project="$PROJECT_ID" \
    --database="$DATABASE_ID" \
    --collection-group="$GROUP" \
    --enable-ttl
done
```

> 참고: TTL 정책이 실제 물리 삭제를 완료하기 전이라도 클라이언트와 `firestore.rules`(`request.time < expireAt`)가 만료 시각 즉시 접근을 차단합니다.

---

## GitHub Pages 정적 배포

- **배포 주소**: [https://dnjsdb0605.github.io/hwpx/](https://dnjsdb0605.github.io/hwpx/)
- **동작 방식**: 별도 백엔드 서버 없이 정적 `dist/` 빌드 + Firebase Firestore/Anonymous Auth만으로 방 생성, 실시간 공동편집, 무손실 다운로드가 동작합니다.
- **자동 배포 워크플로**: `.github/workflows/deploy.yml`이 `main` 브랜치 푸시 시 `VITE_BASE=/hwpx/ npm run build`로 서브경로 빌드를 수행하고 `dist/404.html`(SPA 새로고침 대응)과 `dist/.nojekyll`을 포함해 GitHub Pages로 배포합니다.

### GitHub 저장소 최초 1회 설정

1. GitHub 저장소 상단 **Settings** → 좌측 메뉴 **Pages**로 이동합니다.
2. **Build and deployment** → **Source**를 **GitHub Actions**로 선택합니다.
3. `main` 브랜치에 푸시하면 **Actions** 탭에서 `Deploy HWPX-Drop to GitHub Pages` 워크플로가 자동 실행되어 `https://dnjsdb0605.github.io/hwpx/`에 반영됩니다.

> 참고: Firebase Console → Authentication → Settings → **Authorized domains**에 `dnjsdb0605.github.io`를 추가하면 GitHub Pages 도메인에서도 익명 인증이 정상 동작합니다.

---

## 실행 및 검증 방법

```bash
# 1. 의존성 설치
npm install

# 2. 개발 서버 실행 (포트 3000, 루트 경로 '/')
npm run dev

# 3. 단위 테스트 실행 (HWPX 엔진 + 스토리지 헬퍼 + FirestoreYjsProvider)
npm test

# 4. TypeScript 타입 검사 & Firestore 보안 규칙 정적 검사
npm run lint
npx eslint firestore.rules

# 5. GitHub Pages 서브경로 정적 빌드 (/hwpx/)
VITE_BASE=/hwpx/ npm run build
```

---

## 예외 처리 안내

- `.hwp` 등 `.hwpx`가 아닌 파일 업로드 시 차단:
  > *"현재는 .hwpx 형식만 지원합니다. 한글 프로그램에서 '다른 이름으로 저장 -> HWPX'로 변환 후 올려주세요."*
- 10MB 초과 파일 업로드 차단
- 만료되었거나 존재하지 않는 방 접속 시 *"만료되어 삭제된 폴더입니다"* 화면 및 `[새 방 만들기]` 제공

---

## 라이선스

- HWPX-Drop 소스 코드는 [MIT 라이선스](./LICENSE)로 공개됩니다.
- 웹 번들에 포함된 오픈소스 패키지(React, Yjs, Firebase JS SDK, jszip 등)의 저작권·라이선스 고지는 빌드할 때 `scripts/thirdPartyLicenses.ts`가 자동으로 모아 `dist/licenses.txt`로 만들고, 앱 하단의 **오픈소스 라이선스** 링크에서 볼 수 있습니다. jszip은 MIT·GPL-3.0 이중 라이선스 중 MIT 조건으로 사용합니다.
- 웹 폰트(Noto Sans KR, JetBrains Mono, Plus Jakarta Sans)는 Google Fonts에서 SIL Open Font License 1.1로 불러옵니다.
- `public/sample.hwpx`는 이 프로젝트를 위해 한글 2022로 새로 작성한 가상의 문서입니다.
- “한글”, “HWP”, “HWPX”는 (주)한글과컴퓨터의 상표입니다. HWPX-Drop은 한글과컴퓨터와 관련 없는 독립 프로젝트이며, 한글과컴퓨터가 공개한 HWPX(OWPML) 문서 형식을 참고해 개발했습니다.
