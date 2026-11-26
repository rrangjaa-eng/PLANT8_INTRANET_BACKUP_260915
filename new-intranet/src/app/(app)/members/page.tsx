import { getMemberByNo, listMembers, MEMBER_SORT } from "@/lib/repo/members";
import { SortTh, type SortCtx } from "@/components/SortTh";
import { parseSort, sortParams } from "@/lib/sort";

import { showStamp } from "@/lib/dates";
import { requireAdminTeam } from "@/lib/session";
import { idOf, qs, sp } from "@/lib/form";
import { Once } from "@/components/Once";
import { managerLabel } from "@/lib/roles";
import { getSettings } from "@/lib/settings";
import { allSubteamsOf } from "@/lib/settingsRules";
import { Flash } from "@/components/Flash";
import { removeMember, saveMember } from "./actions";
import { DelButton } from "@/components/DelButton";

export default async function MembersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireAdminTeam(); // 관리팀 계정만 (사용자 결정 2026-11-26: 대표 계정이 팀·비밀번호를 바꿔 관리팀 전용 화면에 들어갈 수 있었다)
  const q = sp(await searchParams);
  const sort = parseSort(q, MEMBER_SORT);
  const list = await listMembers(q.q ?? "", sort);
  const keep = sortParams(sort);
  const back = "/members" + qs(keep);
  const sc: SortCtx = { base: "/members", params: {}, sort };
  const edit = idOf(q.edit) ? await getMemberByNo(idOf(q.edit)) : undefined;
  const showForm = !!edit || q.new === "1";
  const st = await getSettings();
  // 팀 목록에서 뺀 팀·역할인 직원을 고칠 때는 지금 값도 고를 수 있게 둔다
  const curTeam = (edit?.neo_subteam ?? "").trim();
  const curRole = (edit?.neo_manager ?? "").trim();
  const ALL_SUBTEAMS = [...new Set([...allSubteamsOf(st), curTeam].filter(Boolean))];
  const SUBTEAMS = [...new Set([...st.teams, ...(curRole && curRole !== "admin" && curRole !== "ceo" ? [curRole] : [])])];
  const noMail = list.filter((m) => !m.neo_mail).length;
  return (
    <>
      <div className="head">
        <h1>직원 현황</h1>
        {!showForm && <a className="btn primary" href={"/members" + qs({ ...keep, new: 1 })}>직원 등록</a>}
      </div>
      <Flash q={q} />
      {noMail > 0 && <p className="muted">메일 주소가 비어 있는 직원이 {noMail}명 있습니다. 반려 메일은 메일 주소가 있어야 나갑니다.</p>}
      {showForm && (
        <div className="panel">
          <h2>{edit ? `${edit.neo_name} 수정` : "새 직원"}</h2>
          <form action={saveMember} className="form">
            <input type="hidden" name="neo_no" value={edit?.neo_no ?? ""} />
            <input type="hidden" name="back" value={back} />
            {!edit && <Once />}
            <span className="label">이름</span><input name="neo_name" defaultValue={edit?.neo_name ?? ""} required maxLength={45} />
            <span className="label">아이디</span><input name="neo_id" defaultValue={edit?.neo_id ?? ""} readOnly={!!edit} required={!edit} maxLength={45} pattern="[A-Za-z0-9._\-]+" title="영문·숫자와 . _ - 만" autoComplete="off" />
            <span className="label">비밀번호</span><input name="neo_pass" type="password" autoComplete="new-password" placeholder={edit ? `바꿀 때만 입력 (${st.passMin}자 이상)` : `${st.passMin}자 이상`} required={!edit} minLength={st.passMin} />
            <span className="label">메일</span><input name="neo_mail" type="email" defaultValue={edit?.neo_mail ?? ""} maxLength={45} placeholder="반려 메일을 받을 주소" />
            <span className="label">팀</span>
            <span>
              <select name="neo_subteam" defaultValue={edit?.neo_subteam ?? ""} required>
                <option value="">선택</option>
                {ALL_SUBTEAMS.map((t) => <option key={t}>{t}</option>)}
              </select>
              <small className="muted"> 국은 팀에 따라 정해집니다 (대표·관리팀은 경영관리, 나머지는 기획실).</small>
            </span>
            <span className="label">팀장 여부</span>
            <select name="neo_manager" defaultValue={edit?.neo_manager ?? ""}>
              <option value="">팀장아님</option>
              {SUBTEAMS.map((t) => <option key={t} value={t}>{t} 팀장</option>)}
              <option value="admin">관리팀</option>
              <option value="ceo">대표</option>
            </select>
            <span className="label">로그인</span>
            <select name="neo_auth" defaultValue={String(edit?.neo_auth ?? 1)}>
              <option value="1">허용</option>
              <option value="0">차단</option>
            </select>
            <div className="full inline">
              <button className="btn primary" type="submit">저장</button>
              <a className="btn" href={back}>취소</a>
            </div>
          </form>
        </div>
      )}
      <div className="tbl-wrap">
        <table>
          <thead><tr><SortTh k="name" ctx={sc}>이름</SortTh><SortTh k="id" ctx={sc}>아이디</SortTh><SortTh k="team" ctx={sc}>국</SortTh><SortTh k="subteam" ctx={sc}>팀</SortTh><SortTh k="role" ctx={sc}>결재 역할</SortTh><SortTh k="mail" ctx={sc}>메일</SortTh><SortTh k="auth" ctx={sc}>로그인</SortTh><SortTh k="enter" ctx={sc}>마지막 로그인</SortTh><th>관리</th></tr></thead>
          <tbody>
            {list.map((m) => (
              <tr key={m.neo_no}>
                <td>{m.neo_name}</td>
                <td>{m.neo_id}</td>
                <td>{m.neo_team}</td>
                <td>{m.neo_subteam}</td>
                <td>{m.neo_manager ? managerLabel(m.neo_manager) : <span className="muted">-</span>}</td>
                <td>{m.neo_mail || <span className="chip warn">없음</span>}</td>
                <td>{Number(m.neo_auth) === 0 ? <span className="chip bad">차단</span> : <span className="chip ok">허용</span>}</td>
                <td>{m.enter_date ? showStamp(String(m.enter_date)) : <span className="muted">없음</span>}</td>
                <td className="row-actions">
                  <a className="btn mini" href={"/members" + qs({ ...keep, edit: m.neo_no })}>수정</a>
                  <form action={removeMember}>
                    <input type="hidden" name="neo_no" value={m.neo_no} />
                    <input type="hidden" name="back" value={back} />
                    <DelButton message={`${m.neo_name} 직원을 삭제하시겠습니까?`} />
                  </form>
                </td>
              </tr>
            ))}
            {!list.length && <tr><td colSpan={9} className="c muted">등록된 직원이 없습니다.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}
