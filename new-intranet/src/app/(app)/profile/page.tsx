import { requireUser } from "@/lib/session";
import { FieldName } from "@/components/FieldName";
import { sp } from "@/lib/form";
import { type Member, isAdminTeam, leaderKeyForSubteam, managerLabel, nameKey, roleOf, teamOfSubteam } from "@/lib/roles";
import { Flash } from "@/components/Flash";
import { getSettings } from "@/lib/settings";
import { saveProfile } from "./actions";
import { ActionForm } from "@/components/ActionForm";
import { verOf } from "@/lib/action";
import { leadersByKey, PROFILE_VER } from "@/lib/repo/members";

/** 브라우저 탭 이름 (탭을 여러 개 열어도 구분되게) */
export const metadata = { title: "내 정보" };

export default async function ProfilePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  // 누구나 자기 것만 본다. 고치는 것은 관리팀만이고 다른 직원의 정보·연락처는 보이지 않는다(12-28 사용자 결정 「내 것만 보게 하기」)
  const me = await requireUser();
  const q = sp(await searchParams);
  if (!isAdminTeam(me)) return <MyInfo me={me} q={q} />;
  const min = (await getSettings()).passMin;
  return (
    <>
      <div className="head"><h1>내 정보</h1></div>
      <Flash q={q} />
      <div className="panel solo">
        <ActionForm ver={verOf(me, PROFILE_VER)} action={saveProfile} className="form">
          <span className="label">아이디</span><span>{me.neo_id}</span>
          <span className="label">소속</span><span>{teamOfSubteam(me.neo_subteam)} · {me.neo_subteam} · {roleOf(me).leader ? managerLabel(me.neo_manager) : "팀장 아님"}</span>
          <span className="label">메일</span><span>{me.neo_mail || <span className="muted">없음 (<a href="/members">직원 현황</a>에서 내 계정을 수정해 주세요)</span>}</span>
          <label className="label" htmlFor="pf-name"><FieldName req>이름</FieldName></label><input id="pf-name" name="neo_name" defaultValue={me.neo_name} required maxLength={45} />
          <label className="label" htmlFor="pf-cur">현재 비밀번호</label><input id="pf-cur" name="current" type="password" autoComplete="current-password" placeholder="비밀번호를 바꿀 때만" />
          <label className="label" htmlFor="pf-next">새 비밀번호</label><input id="pf-next" name="next" type="password" autoComplete="new-password" placeholder={`${min}자 이상`} minLength={min} />
          <label className="label" htmlFor="pf-next2">새 비밀번호 확인</label><input id="pf-next2" name="next2" type="password" autoComplete="new-password" minLength={min} />
          <div className="full"><button className="btn primary" type="submit">저장</button></div>
        </ActionForm>
      </div>
    </>
  );
}

/** 보기만 하는 「내 정보」: 내 팀, 내 팀장, 메일 주소 */
async function MyInfo({ me, q }: { me: Member; q: Record<string, string> }) {
  const { team } = roleOf(me);
  // 팀장은 결재가 실제로 가는 사람과 같은 곳(leadersByKey)에서 찾는다. 팀장이 둘이면 번호가 빠른 사람이 결재한다
  const lead = team ? (await leadersByKey()).get(nameKey(leaderKeyForSubteam(team)))?.[0] : undefined;
  return (
    <>
      <div className="head"><h1>내 정보</h1></div>
      <Flash q={q} />
      <div className="panel solo">
        <div className="form">
          <span className="label">이름</span><span>{me.neo_name}</span>
          <span className="label">아이디</span><span>{me.neo_id}</span>
          <span className="label">팀</span><span>{team || <span className="muted">없음</span>}</span>
          <span className="label">팀장</span>
          <span>{lead?.no === me.neo_no ? "본인" : lead?.name || <span className="muted">없음</span>}</span>
          <span className="label">메일 주소</span>
          <span>{me.neo_mail || <span className="chip warn">없음 · 페이먼트가 반려되어도 메일을 받지 못합니다.</span>}</span>
        </div>
        <p className="muted">잘못된 내용이 있으면 관리팀에 수정을 요청해 주세요. 비밀번호 변경도 관리팀에 요청해 주세요.</p>
      </div>
    </>
  );
}
