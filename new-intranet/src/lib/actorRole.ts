/**
 * 저장하는 사람의 자격을 「저장하는 순간」 다시 본다. 로그인과 권한은 저장을 시작하기 전에 한 번 확인하므로,
 * 그 뒤 잠금을 기다리는 사이 관리팀이 그 직원을 다른 팀으로 옮기거나 로그인을 막아도 옛 자격으로 저장됐다(2차 검토 뒤 찾음).
 * 저장 화면의 트랜잭션은 모두 db.tx 가 시작할 때 이것을 부른다(once.ts 의 자리에 적힌 사람). 화면마다 따로 부르지 않아 새 저장도 빠지지 않는다.
 * db.ts 가 쓰므로 db.ts 를 부르지 않는다(연결을 받아 바로 묻는다).
 */
import type { RowDataPacket } from "mysql2/promise";
import { FormError } from "./form";
import { canLogin, roleOf, type Member } from "./roles";
import { actingMember } from "./once";

/** 저장하는 사이 관리팀이 이 직원을 삭제했을 때 */
export const ACTOR_GONE = "그사이 삭제된 계정이라 저장하지 않았습니다. 관리팀에 문의해 주세요.";
/** 저장하는 사이 관리팀이 이 직원의 팀·결재 역할을 바꾸거나 로그인을 막았을 때 */
export const ACTOR_CHANGED = "그사이 내 팀이나 결재 역할이 바뀌어 저장하지 않았습니다. 화면을 새로 불러와 확인한 뒤 다시 해 주세요.";

type Conn = { query: (sql: string, params?: unknown[]) => Promise<unknown> };
type Now = Pick<Member, "neo_name" | "neo_subteam" | "neo_manager" | "neo_auth">;

/** 직원 줄을 저장이 끝날 때까지 잡고 지금 내용을 읽는다(다른 저장과는 함께 잡을 수 있고, 직원 수정·삭제만 기다린다) */
export async function holdMemberRow(no: number, c: Conn): Promise<Now> {
  const [r] = (await c.query("SELECT neo_name, neo_subteam, neo_manager, neo_auth FROM fone_member WHERE neo_no = ? FOR SHARE", [no])) as [(Now & RowDataPacket)[]];
  if (!r[0]) throw new FormError(ACTOR_GONE);
  return r[0];
}

/**
 * 화면을 열 때 읽은 자격(팀·결재 역할·로그인 허용)이 지금도 같은가. 다르면 저장하지 않는다.
 * 이름은 바뀌었어도 저장하되 actor 에 지금 이름을 적어 둔다: 변경 기록·결재 기록·인쇄본 결재란이 모두 이 actor 의 이름을 적으므로,
 * 저장을 누른 뒤 잠금을 기다리는 사이 관리팀이 이름을 고치면 옛 이름이 남았다
 */
export async function holdRole(actor: Member, c: Conn) {
  if (!actor.neo_no) return;
  const now = await holdMemberRow(actor.neo_no, c);
  const [a, b] = [roleOf(actor), roleOf(now)];
  if (a.team !== b.team || a.level !== b.level || !canLogin(now)) throw new FormError(ACTOR_CHANGED);
  actor.neo_name = now.neo_name;
}

/** 이 요청에서 로그인을 확인한 사람(session.requireUser)의 자격을 본다. 화면이 없는 작업(가져오기·명령줄)은 볼 사람이 없다 */
export async function holdActing(c: Conn) {
  const me = actingMember();
  if (me) await holdRole(me, c);
}
