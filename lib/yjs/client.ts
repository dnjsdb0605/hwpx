export interface AwarenessUser {
  name: string;
  color: string;
}

export interface ActivePeer {
  clientId: string;
  name: string;
  color: string;
  focusedNodeId: string | null;
  isSelf: boolean;
}

const ADJECTIVES = [
  '차분한',
  '명석한',
  '꼼꼼한',
  '신속한',
  '단정한',
  '부지런한',
  '성실한',
  '정확한',
  '깔끔한',
  '유연한',
];

const NOUNS = [
  '편집자',
  '기획자',
  '담당자',
  '검토자',
  '작성자',
  '연구자',
  '진행자',
  '기록자',
];

const PEER_COLORS = [
  '#0F4C81',
  '#0D9488',
  '#B45309',
  '#BE123C',
  '#4338CA',
  '#15803D',
  '#7C2D12',
  '#0369A1',
];

// User-explicitly edited nickname is remembered across tabs/sessions in localStorage
const CUSTOM_NICKNAME_KEY = 'hwpx-drop:custom-nickname';
// Auto-generated nickname, color, and tab nonce live in sessionStorage so each browser tab stays distinct
const TAB_NICKNAME_KEY = 'hwpx-drop:tab-nickname';
const TAB_COLOR_KEY = 'hwpx-drop:tab-color';
const TAB_NONCE_KEY = 'hwpx-drop:tab-nonce';

function randomInt(maxExclusive: number): number {
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const arr = new Uint32Array(1);
    crypto.getRandomValues(arr);
    return arr[0] % maxExclusive;
  }
  return Math.floor(Math.random() * maxExclusive);
}

function randomBase64Url(byteLen: number): string {
  const bytes = new Uint8Array(byteLen);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < byteLen; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * Returns a tab-unique presence clientId prefixed with the authenticated Firebase UID
 * so Firestore rules can enforce own-document presence writes while allowing multiple tabs per browser.
 */
export function getTabClientId(uid: string): string {
  if (typeof window === 'undefined') {
    return `${uid}_server`;
  }
  let nonce = window.sessionStorage.getItem(TAB_NONCE_KEY);
  if (!nonce || !/^[a-zA-Z0-9_-]{4,32}$/.test(nonce)) {
    nonce = randomBase64Url(8);
    window.sessionStorage.setItem(TAB_NONCE_KEY, nonce);
  }
  return `${uid}_${nonce}`;
}

export function getOrCreateLocalUser(): AwarenessUser {
  if (typeof window === 'undefined') {
    return { name: '편집자', color: PEER_COLORS[0] };
  }

  const customName = window.localStorage.getItem(CUSTOM_NICKNAME_KEY)?.trim();
  let name = customName || window.sessionStorage.getItem(TAB_NICKNAME_KEY);

  if (!name) {
    const adj = ADJECTIVES[randomInt(ADJECTIVES.length)];
    const noun = NOUNS[randomInt(NOUNS.length)];
    const num = randomInt(90) + 10;
    name = `${adj} ${noun} ${num}`;
    window.sessionStorage.setItem(TAB_NICKNAME_KEY, name);
  }

  let color = window.sessionStorage.getItem(TAB_COLOR_KEY);
  if (!color || !PEER_COLORS.includes(color)) {
    color = PEER_COLORS[randomInt(PEER_COLORS.length)];
    window.sessionStorage.setItem(TAB_COLOR_KEY, color);
  }

  return { name, color };
}

export function saveLocalNickname(name: string): void {
  const trimmed = name.trim();
  if (typeof window !== 'undefined' && trimmed) {
    window.localStorage.setItem(CUSTOM_NICKNAME_KEY, trimmed);
    window.sessionStorage.setItem(TAB_NICKNAME_KEY, trimmed);
  }
}
