import { requireUser } from "@/lib/session";
import { sp } from "@/lib/form";
import { isAdminTeam, managerLabel } from "@/lib/roles";
import { Flash } from "@/components/Flash";
import { getSettings } from "@/lib/settings";
import { saveProfile } from "./actions";

export default async function ProfilePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await requireUser();
  const q = sp(await searchParams);
  const min = (await getSettings()).passMin;
  // 비밀번호는 관리팀만 스스로 바꾼다. 다른 직원 것은 관리팀이 직원현황에서 바꾼다 (사용자 결정 2026-11-25)
  const canPass = isAdminTeam(me);
  return (
    <>
      <div className="head"><h1>내 정보 수정</h1></div>
      <Flash q={q} />
      <div className="panel">
        <form action={saveProfile} className="form">
          <span className="label">아이디</span><span>{me.neo_id}</span>
          <span className="label">소속</span><span>{me.neo_team} · {me.neo_subteam} · {managerLabel(me.neo_manager)}</span>
          <span className="label">메일</span><span>{me.neo_mail || <span className="muted">없음 (경영관리에 등록을 요청해 주세요)</span>}</span>
          <span className="label">이름</span><input name="neo_name" defaultValue={me.neo_name} required maxLength={45} />
          {canPass ? (
            <>
              <span className="label">지금 비밀번호</span><input name="current" type="password" autoComplete="current-password" placeholder="비밀번호를 바꿀 때만" />
              <span className="label">새 비밀번호</span><input name="next" type="password" autoComplete="new-password" placeholder={`${min}자 이상`} minLength={min} />
              <span className="label">새 비밀번호 확인</span><input name="next2" type="password" autoComplete="new-password" minLength={min} />
            </>
          ) : (
            <><span className="label">비밀번호</span><span className="muted">비밀번호는 관리팀에서 바꿉니다. 바꿔야 하면 관리팀에 요청해 주세요.</span></>
          )}
          <div className="full"><button className="btn primary" type="submit">저장</button></div>
        </form>
      </div>
    </>
  );
}
