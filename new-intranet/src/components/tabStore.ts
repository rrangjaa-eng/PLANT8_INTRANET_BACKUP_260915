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
 * 이 문서(탭)의 화면을 연 직원. 문서를 연 때 한 번 정하고 문서가 바뀔 때까지 바꾸지 않는다(DataEpoch.useOwner): 도중에 바꾸거나 비우면
 * 앞 직원이 고른 것이 남은 화면이 새 직원의 것으로 보여 서버가 막지 못한다. 스스로 로그아웃한 때만 비운다(FormKeeper 의 /login)
 */
let owner = "";
export const ownerNow = () => owner;
export const setOwner = (who: string) => void (owner = who);
/** 지금 화면 틀을 서버에 달라고 한 때: 문서를 부른 때, 이 문서에서 로그인했으면 로그인 단추를 누른 때(FormKeeper) */
let asked = 0;
export const askedAt = () => asked || performance.timeOrigin;
/** 로그인 단추를 눌렀다. 다른 탭에도 알린다(누구인지는 아직 모른다 ""): 그 전에 부른 화면이 늦게 떠도 저만 새로 열고 끼어들지 않게 */
export const loginSent = () => {
  tellNow("");
  asked = Date.now();
};

/** 이 브라우저에 마지막으로 로그인한 직원(localStorage). 로그인은 탭끼리 함께 쓰므로, 한 탭이 새 직원의 화면을 받으면 다른 탭도 바로 안다(storage 알림. DataEpoch.useOwner) */
const NOW = "p8:who";
type Now = { who: string; at: number };
export const nowIn = (): Now | null => {
  try {
    return JSON.parse(localStorage.getItem(NOW) ?? "null") as Now | null;
  } catch {
    return null;
  }
};
/** 적었으면 true */
export const tellNow = (who: string): boolean => {
  try {
    localStorage.setItem(NOW, JSON.stringify({ who, at: Date.now() } satisfies Now));
    return true;
  } catch {
    return false;
  }
};
