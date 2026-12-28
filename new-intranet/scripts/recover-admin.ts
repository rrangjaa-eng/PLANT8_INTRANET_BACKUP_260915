/**
 * 관리팀 계정 복구. 직원 현황·시스템 설정·변경 기록은 관리팀 계정만 쓰므로(대표 계정도 못 씀),
 * 관리팀 계정이 하나도 없거나 비밀번호를 모두 잊으면 화면에서는 되살릴 길이 없다. 그때 쓰는 명령이다.
 * 평소에는 쓰지 않는다. Cloud Shell에서는 deploy/recover-admin.sh 로 실행한다.
 *
 *   RECOVER_PASS=<새 비밀번호> tsx scripts/recover-admin.ts <아이디>
 *
 * 그 아이디가 있으면: 관리팀으로 되돌리고(국 경영관리·팀 관리팀·결재 역할 관리팀·로그인 허용) 비밀번호를 새로 정한다.
 * 그 아이디가 없으면: 관리팀 계정을 새로 만든다(이름은 「관리팀」. 로그인 뒤 직원 현황에서 고친다).
 * 다른 직원·자료는 건드리지 않는다. 한 일은 변경 기록에 남긴다. 비밀번호는 명령줄에 남지 않게 환경 변수로만 받는다.
 */
import { audit } from "../src/lib/audit";
import { pool } from "../src/lib/db";
import { getMemberById, insertMember, MEMBER_VER, NEXT_LATER, updateMember } from "../src/lib/repo/members";
import { verOf } from "../src/lib/ver";
import { ADMIN_SUBTEAM, CEO_SUBTEAM, leaderKeyForSubteam, teamOfSubteam } from "../src/lib/roles";
import { restoreLoading } from "../src/lib/restoreHold";
import { applyAppTables } from "./dbSetup";

// 팀·국·결재 역할 값은 roles.ts 규칙에서 만든다(글자를 따로 적으면 규칙이 바뀔 때 복구 계정만 옛 값이 된다)
const ADMIN = { neo_team: teamOfSubteam(ADMIN_SUBTEAM), neo_subteam: ADMIN_SUBTEAM, neo_manager: leaderKeyForSubteam(ADMIN_SUBTEAM), neo_auth: 1 };
const ACTOR = { neo_id: "(복구 명령)", neo_name: "복구 명령" };
const shown = (m: { neo_team: string | null; neo_subteam: string | null; neo_manager: string | null; neo_auth: number | null }) =>
  ({ neo_team: m.neo_team, neo_subteam: m.neo_subteam, neo_manager: m.neo_manager, neo_auth: m.neo_auth });

/**
 * 복구 본체 (명령줄 없이 부를 수 있게 떼어 냄: tests/core-flows.test.ts 가 로컬 DB 에서 돌린다).
 * 돌려주는 값: 새로 만들었는지와 바꾸기 전 모습
 */
export async function recoverAdmin(id: string, pass: string): Promise<{ created: boolean; before?: { neo_name: string | null; neo_subteam: string | null; neo_manager: string | null; neo_auth: number | null }; /** 이 계정이 하나뿐인 팀장(대표)이던 팀: 새로 정할 때까지 결재가 멈춘다 */ vacant?: string }> {
  if (!/^[A-Za-z0-9._-]{1,45}$/.test(id)) throw new Error("아이디를 적어 주세요. 영문·숫자와 . _ - 만 쓸 수 있습니다. (예: manage)");
  if (pass.length < 8) throw new Error("새 비밀번호는 8자 이상으로 해 주세요.");
  if (Buffer.byteLength(pass, "utf8") > 72) throw new Error("비밀번호가 너무 깁니다. 72자(한글은 24자) 안으로 해 주세요.");
  const cur = await getMemberById(id);
  if (cur) {
    // 화면의 직원 저장과 같은 함수로 저장한다(저장 모양·팀장 정리·로그인 끊기 규칙이 하나)
    // 화면이 없으니 방금 읽은 값의 지문으로 저장한다(그사이 누가 고쳤으면 멈춘다). 직원·비밀번호·변경 기록은 한 트랜잭션
    // 하나뿐인 팀장이던 계정이면 다음 팀장은 나중에 정한다: 이 명령에는 고르는 칸이 없고, 관리팀이 살아나야 직원 현황에서 정할 수 있다
    const { vacant } = await updateMember(cur.neo_no, verOf(cur, MEMBER_VER), { neo_name: cur.neo_name ?? "", neo_mail: cur.neo_mail ?? "", ...ADMIN }, {
      pass,
      next: NEXT_LATER,
      alsoDo: (c, r) => audit(ACTOR, { kind: "member", action: "수정", num: cur.neo_no, title: `${cur.neo_name} (${cur.neo_id})`, before: shown(r.before), after: ADMIN, note: "복구 명령으로 관리팀 계정으로 되돌리고 비밀번호를 새로 정함(값은 남기지 않음)." }, c),
    });
    return { created: false, before: { neo_name: cur.neo_name, neo_subteam: cur.neo_subteam, neo_manager: cur.neo_manager, neo_auth: cur.neo_auth }, vacant };
  }
  await insertMember({ neo_name: ADMIN_SUBTEAM, neo_id: id, neo_mail: "", ...ADMIN }, pass, (c, r) =>
    audit(ACTOR, { kind: "member", action: "추가", num: r.no, title: `${ADMIN_SUBTEAM} (${id})`, after: { neo_id: id, neo_name: ADMIN_SUBTEAM, ...ADMIN }, note: "복구 명령으로 관리팀 계정을 새로 만듦." }, c));
  return { created: true };
}

async function main() {
  const id = (process.argv[2] ?? "").trim();
  // 반쯤 들어온 자료의 표를 맞추거나 곧 사라질 DB 에 계정을 만들지 않게
  if (await restoreLoading()) throw new Error("DB 를 되살리는 중입니다. 되살리기가 끝난 뒤 다시 하세요");
  await applyAppTables();
  const r = await recoverAdmin(id, process.env.RECOVER_PASS ?? "");
  if (r.created) console.log(`완료: ${id} 아이디가 없어 관리팀 계정을 새로 만들었습니다. 로그인한 뒤 직원 현황에서 이름·메일을 고쳐 주세요.`);
  else {
    console.log(`완료: ${r.before?.neo_name} (${id}) 계정을 관리팀으로 되돌리고 비밀번호를 새로 정했습니다.`);
    console.log(`  전: 팀 ${r.before?.neo_subteam ?? ""} / 결재 역할 ${r.before?.neo_manager ?? ""} / 로그인 ${r.before?.neo_auth === 0 ? "막힘" : "허용"}`);
    if (r.vacant) console.log(`  주의: 이 계정이 하나뿐인 ${r.vacant} ${r.vacant === CEO_SUBTEAM ? "계정" : "팀장"}이었습니다. 새로 정할 때까지 그 결재가 멈추니, 로그인한 뒤 직원 현황에서 정해 주세요.`);
  }
  console.log("이 계정의 예전 로그인은 모두 끊겼습니다. 새 비밀번호로 로그인하세요.");
}

if (require.main === module) {
  main()
    .then(() => pool().end())
    .catch(async (e) => {
      console.error(`복구하지 못했습니다: ${(e as Error)?.message ?? e}`);
      await pool().end();
      process.exit(1);
    });
}
