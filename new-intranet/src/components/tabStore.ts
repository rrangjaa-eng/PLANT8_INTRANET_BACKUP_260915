/**
 * 이 탭에만 두는 작은 보관함(sessionStorage). 화면을 떠났다 돌아와도 남고 탭을 닫으면 사라진다.
 * 저장 공간을 못 쓰는 브라우저에서는 이 문서가 살아 있는 동안만 메모리에 둔다.
 */
const memory = new Map<string, string>();

export function readTab(key: string): unknown {
  let raw = memory.get(key);
  try {
    raw = sessionStorage.getItem(key) ?? raw;
  } catch {
    /* 메모리에 둔 것을 쓴다 */
  }
  try {
    return JSON.parse(raw ?? "null");
  } catch {
    return null;
  }
}

/** 값이 null 이면 지운다. 화면을 새로 열어도 남게 적었으면 true */
export function writeTab(key: string, value: unknown): boolean {
  memory.delete(key);
  try {
    if (value === null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    // 가득 차서 못 적었으면 옛 값이 남지 않게 지우고 메모리에 둔다
    try { sessionStorage.removeItem(key); } catch { /* 저장 공간을 아예 못 쓴다 */ }
    if (value !== null) memory.set(key, JSON.stringify(value));
    return false;
  }
}

/**
 * 로그인한 직원 번호. (app)/layout 의 맨 바깥 칸(.shell)이 data-who 로 적어 둔다. 로그인 화면 등에서는 "".
 * 비밀이 아니다(자기 번호): 보관한 내용이 같은 사람 것인지 가리는 데만 쓴다(공용 PC).
 */
export const whoNow = () => (typeof document === "undefined" ? "" : document.querySelector<HTMLElement>("[data-who]")?.dataset.who ?? "");

/**
 * 이 문서(탭)의 화면을 연 직원. 다른 탭에서 다른 직원으로 로그인해도, 새 직원의 화면을 받기 전까지 이 화면은 앞 직원의 것이다(DataEpoch.useOwner).
 * 스스로 로그아웃하면 비운다(FormKeeper.forgetKept): 이어서 로그인한 사람은 바뀐 것이 아니라 새로 온 것이다
 */
let owner = "";
export const ownerNow = () => owner;
export const setOwner = (who: string) => void (owner = who);
