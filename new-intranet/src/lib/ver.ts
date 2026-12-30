/* 두 사람이 같은 자료를 고칠 때 나중 저장·승인이 앞사람 것을 말없이 덮는 것 막기.
 * 화면(server action)과 저장소(repo) 둘 다 쓰므로 서버 전용 모듈(action.ts)이 아닌 여기에 둔다. */
import { createHash } from "node:crypto";
import { lockedProject } from "./rules";

/** 화면을 열었을 때의 내용 지문. 저장할 때 지금 DB 내용의 지문과 다르면 그사이 누가 고친 것이다. */
export function verOf(row: object | null | undefined, keys: string[]): string {
  if (!row) return "";
  const r = row as Record<string, unknown>;
  // 값마다 따로 적는다(JSON 배열). 구분 글자로 이어 붙이면 값 안에 같은 글자를 넣어 다른 내용을 같은 지문으로 만들 수 있었다 (12-17 검토)
  const s = JSON.stringify(keys.map((k) => (r[k] === null || r[k] === undefined ? "" : String(r[k]))));
  return createHash("sha1").update(s).digest("hex").slice(0, 16);
}

/**
 * 화면이 보낸 지문이 지금 내용과 같은가. 지문이 비어 있으면(화면이 보내지 않음) 같다고 보지 않는다:
 * 예전엔 빈 지문이면 비교를 건너뛰어, 지문 칸이 빠진 화면·요청은 남이 고친 내용을 말없이 덮거나 승인했다.
 * 저장·승인 지문 비교는 모두 이 함수를 쓴다.
 */
export const sameVer = (sent: string, now: string) => sent !== "" && sent === now;


/** 지문은 바뀌었다는 것만 안다. 내가 다른 창에서 고쳤거나 15분 가져오기가 바꿨을 수도 있어 누가 했는지는 말하지 않는다 */
const CHANGED = "이 화면을 연 뒤에 내용이 바뀌었습니다.";
/** 이름 잠금을 얻지 못했을 때. 잠금도 누가 쥐었는지 모른다(내 두 번 누름, 가져오기). what: 「업체 저장」 */
export const busyText = (what: string) => `앞서 시작한 ${what}이 아직 끝나지 않았습니다. 잠시 뒤 다시 눌러 주세요.`;

/** 지문이 달라 저장을 받지 않을 때의 안내 (저장 화면 공통) */
export const STALE_SAVE =
  `${CHANGED} 그래서 아직 저장하지 않았습니다. 그사이 바뀐 칸은 새 값으로 두고, 내가 수정한 칸만 다시 채웠습니다. 내가 수정한 칸이 그사이 다르게 바뀌었으면 노란색으로 표시하고 현재 저장된 값을 칸 아래에 표시합니다. 확인하고 한 번 더 저장해 주세요.`;

/** 지문이 달라 삭제를 받지 않을 때. 되채울 것이 없으므로 STALE_SAVE 의 「다시 채웠습니다」를 쓰지 않는다 */
export const STALE_DELETE =
  `${CHANGED} 그래서 삭제하지 않았습니다. 화면에 새로 불러온 내용을 확인하고, 그래도 삭제하려면 다시 눌러 주세요.`;

/** 회사 로고 저장·되돌리기가 같은 까닭으로 거절될 때. 파일 칸은 다시 채울 수 없으므로 「다시 채웠습니다」를 쓰지 않는다 */
export const STALE_LOGO =
  `${CHANGED} 그래서 로고를 변경하지 않았습니다. 현재 로고를 확인하고, 그래도 변경하려면 다시 진행해 주세요.`;

/** 표의 줄 바로 저장(「수정」 단추)이 같은 까닭으로 거절될 때 (components/LineCells 가 줄을 새로 받아 내가 고친 칸만 남긴다) */
export const STALE_ROW =
  `${CHANGED} 그래서 아직 저장하지 않았습니다. 그사이 바뀐 칸은 새 값으로 바꾸고 내가 수정한 칸은 그대로 두었습니다. 내가 수정한 칸이 그사이 다르게 바뀌었으면 노란색입니다. 확인하고 「수정」을 다시 눌러 주세요.`;

/** 여러 지문을 하나로 (프로젝트 + 견적 줄처럼 여러 행을 함께 보고 승인하는 것) */
export const verJoin = (parts: string[]) => createHash("sha1").update(parts.join(",")).digest("hex").slice(0, 16);

/** 안내에 적는 항목 이름들. 많으면 앞의 다섯만 */
const namesOf = (names: string[]) => names.slice(0, 5).join(", ") + (names.length > 5 ? ` 외 ${names.length - 5}건` : "");

/** 항목을 고치거나 지울 수 없게 된 까닭. locked: 프로젝트가 승인됨, card: 법인카드 사용에서 온 항목(법인카드 화면에서 고친다), stuck: 묶인 페이먼트의 결재가 진행됨. 가리지 않아 프로젝트 승인으로 막힌 때도 페이먼트 결재라고 알렸다(5차 검토 66) */
export type OffWhy = "locked" | "card" | "stuck";
/** p: 그 항목의 프로젝트. 실제로 승인한 쪽(관리팀·대표)만 적는다 */
type Approved = Parameters<typeof lockedProject>[0];
export const nowLocked = (p: Approved) => `그사이 ${lockedProject(p)}가 되어`;
export const offWhyText = (why: OffWhy, p: Approved) => ({ locked: nowLocked(p), card: "법인카드 사용 항목이라", stuck: "그사이 페이먼트 결재가 진행되어" })[why];

/**
 * 「일괄 저장」을 받지 못하는 까닭을 한 번에 모아 적는다(없으면 null). gone: 지워짐, locked·card·stuck: 위 OffWhy, stale: 남이 고침, bad: 잘못 적음.
 * 지워지거나 결재가 진행된 항목은 돌아온 표에 고칠 칸이 없다: 다른 까닭만 알리면 거기 적은 내용이 말없이 사라진다.
 * p: 이 항목들의 프로젝트(승인 상태). rest: 그 밖에 함께 보낸 항목이 있어 화면에 다시 채워지는가. 없는데 「나머지 항목은 다시 채웠다」고 하지 않는다(5차 검토 66).
 */
export function bulkProblem({ gone, locked, card, stuck, stale, bad, rest, p }: { gone: string[]; stale: string[]; bad: string[]; rest: boolean; p: Approved } & Record<OffWhy, string[]>): string | null {
  if (!gone.length && !locked.length && !card.length && !stuck.length && !stale.length && !bad.length) return null;
  return [
    gone.length ? `${namesOf(gone)} 항목은 그사이 삭제되었습니다. 그 항목에 입력한 내용은 저장되지 않습니다.` : "",
    ...([["locked", locked], ["card", card], ["stuck", stuck]] as const).map(([why, names]) =>
      names.length ? `${namesOf(names)} 항목은 ${offWhyText(why, p)} 수정할 수 없습니다. 그 항목에 입력한 내용은 저장되지 않습니다.` : ""),
    bad[0] ?? "",
    stale.length ? `${namesOf(stale)} 항목: ${STALE_SAVE}` : bad.length || !rest ? "" : "나머지 항목은 입력한 내용을 다시 채웠습니다. 확인하고 한 번 더 저장해 주세요.",
  ].filter(Boolean).join(" ");
}
