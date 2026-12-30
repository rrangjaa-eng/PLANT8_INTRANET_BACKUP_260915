import { isAdminTeam, isCeo, type Member } from "./roles";

type Who = Pick<Member, "neo_subteam" | "neo_manager">;
/** group: 메뉴에서 이 이름 아래에 묶어 보인다 */
export type Manual = { href: string; label: string; icon: "book" | "note"; file: string; saveAs: string; group?: string };

/** 아직 사용설명서에 넣지 않은 새 기능의 안내 문서를 묶는 이름(사용자 요청 2026-12-30) */
const NEW = "신규기능";

/** 가장 새 사용설명서(불편-57): 보는 사람의 자격에 맞는 PDF */
export const mainManual = (me: Who): Manual => {
  const [file, who] = isAdminTeam(me) ? ["admin.pdf", "관리팀용"] : isCeo(me) ? ["ceo.pdf", "대표용"] : ["staff.pdf", "기획팀용"];
  return { href: "/manual", label: "사용설명서", icon: "book", file, saveAs: `인트라넷 사용설명서(${who}).pdf` };
};

/**
 * 아직 사용설명서에 넣지 않은 새 기능 안내. 메뉴 「사용설명서」 아래 「신규기능」 묶음에 둔다(사용자 결정 2026-12-30).
 * 기획팀·대표에게만 보이고(관리팀용 설명서에는 리저브 장이 이미 있다), 리저브 메뉴가 닫혀 있으면 볼 화면이 없으므로 함께 숨긴다.
 * 리저브 사용이 확정되어 사용설명서에 넣으면 이 항목과 PDF 를 지운다.
 */
export const reserveManual = (me: Who, reserveOn: boolean): Manual | null =>
  reserveOn && !isAdminTeam(me) ? { href: "/manual/reserve", label: "리저브 현황", group: NEW, icon: "note", file: "new-reserve.pdf", saveAs: "신규기능_리저브현황.pdf" } : null;

/**
 * 연차 안내. 기능보다 먼저 올려 사용 방법을 미리 알린다(사용자 결정 2026-12-30). 그래서 메뉴가 열렸는지와 상관없이 기획팀·대표에게 보인다.
 * 사용설명서에 연차를 넣으면 이 항목과 PDF 를 지운다.
 */
export const leaveManual = (me: Who): Manual | null =>
  isAdminTeam(me) ? null : { href: "/manual/leave", label: "연차", group: NEW, icon: "note", file: "new-leave.pdf", saveAs: "신규기능_연차.pdf" };

/** 메뉴에 보일 안내 문서. PC 왼쪽 메뉴와 휴대폰 「전체」 메뉴가 같은 목록을 쓰고, 주소(/manual/○○)로 열 때도 이 목록에 있는 것만 연다 */
export const manualsFor = (me: Who, reserveOn: boolean): Manual[] => [mainManual(me), leaveManual(me), reserveManual(me, reserveOn)].filter((m) => m !== null);
