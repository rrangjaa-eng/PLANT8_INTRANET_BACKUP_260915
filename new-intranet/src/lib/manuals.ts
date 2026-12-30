import { isAdminTeam, isCeo, type Member } from "./roles";

type Who = Pick<Member, "neo_subteam" | "neo_manager">;
export type Manual = { href: string; label: string; icon: "book" | "note"; file: string; saveAs: string };

/** 가장 새 사용설명서(불편-57): 보는 사람의 자격에 맞는 PDF */
export const mainManual = (me: Who): Manual => {
  const [file, who] = isAdminTeam(me) ? ["admin.pdf", "관리팀용"] : isCeo(me) ? ["ceo.pdf", "대표용"] : ["staff.pdf", "기획팀용"];
  return { href: "/manual", label: "사용설명서", icon: "book", file, saveAs: `인트라넷 사용설명서(${who}).pdf` };
};

/**
 * 아직 사용설명서에 넣지 않은 새 기능 안내. 메뉴 「사용설명서」 아래에 따로 둔다(사용자 결정 2026-12-30).
 * 기획팀·대표에게만 보이고(관리팀용 설명서에는 리저브 장이 이미 있다), 리저브 메뉴가 닫혀 있으면 볼 화면이 없으므로 함께 숨긴다.
 * 리저브 사용이 확정되어 사용설명서에 넣으면 이 항목과 PDF 를 지운다.
 */
export const reserveManual = (me: Who, reserveOn: boolean): Manual | null =>
  reserveOn && !isAdminTeam(me) ? { href: "/manual/reserve", label: "신규기능_리저브현황", icon: "note", file: "new-reserve.pdf", saveAs: "신규기능_리저브현황.pdf" } : null;

/** 메뉴에 보일 안내 문서. PC 왼쪽 메뉴와 휴대폰 「전체」 메뉴가 같은 목록을 쓴다 */
export const manualsFor = (me: Who, reserveOn: boolean): Manual[] => [mainManual(me), reserveManual(me, reserveOn)].filter((m) => m !== null);
