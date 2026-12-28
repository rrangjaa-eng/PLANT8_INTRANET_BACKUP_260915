import { requireAdminTeam } from "@/lib/session";
import { sp } from "@/lib/form";
import { managerLabel, roleOf, teamOfSubteam } from "@/lib/roles";
import { Flash } from "@/components/Flash";
import { getSettings } from "@/lib/settings";
import { saveProfile } from "./actions";
import { ActionForm } from "@/components/ActionForm";
import { verOf } from "@/lib/action";
import { PROFILE_VER } from "@/lib/repo/members";

/** 브라우저 탭 이름 (탭을 여러 개 열어도 구분되게) */
export const metadata = { title: "내정보수정" };

export default async function ProfilePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  // 관리팀 전용 화면. 다른 계정은 메뉴에도 없고 주소로 와도 돌려보낸다.
  const me = await requireAdminTeam();
  const q = sp(await searchParams);
  const min = (await getSettings()).passMin;
  return (
    <>
      <div className="head"><h1>내정보수정</h1></div>
      <Flash q={q} />
      <div className="panel">
        <ActionForm key={verOf(me, PROFILE_VER)} action={saveProfile} className="form">
          <input type="hidden" name="_ver" value={verOf(me, PROFILE_VER)} />
          <span className="label">아이디</span><span>{me.neo_id}</span>
          <span className="label">소속</span><span>{teamOfSubteam(me.neo_subteam)} · {me.neo_subteam} · {roleOf(me).leader ? managerLabel(me.neo_manager) : "팀장아님"}</span>
          <span className="label">메일</span><span>{me.neo_mail || <span className="muted">없음 (<a href="/members">직원현황</a>에서 내 계정을 고쳐 등록해 주세요)</span>}</span>
          <label className="label" htmlFor="pf-name">이름</label><input id="pf-name" name="neo_name" defaultValue={me.neo_name} required maxLength={45} />
          <label className="label" htmlFor="pf-cur">지금 비밀번호</label><input id="pf-cur" name="current" type="password" autoComplete="current-password" placeholder="비밀번호를 바꿀 때만" />
          <label className="label" htmlFor="pf-next">새 비밀번호</label><input id="pf-next" name="next" type="password" autoComplete="new-password" placeholder={`${min}자 이상`} minLength={min} />
          <label className="label" htmlFor="pf-next2">새 비밀번호 확인</label><input id="pf-next2" name="next2" type="password" autoComplete="new-password" minLength={min} />
          <div className="full"><button className="btn primary" type="submit">저장</button></div>
        </ActionForm>
      </div>
    </>
  );
}
