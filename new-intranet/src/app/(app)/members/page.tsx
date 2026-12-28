import { getMemberByNo, listMembers, lockedLogins, MEMBER_SORT, MEMBER_VER, openWorkByMember, teamLeaders } from "@/lib/repo/members";
import { verOf } from "@/lib/action";
import { LeaderSave } from "@/components/LeaderSave";
import { SortTh, type SortCtx } from "@/components/SortTh";
import { parseSort, sortParams } from "@/lib/sort";

import { showStamp } from "@/lib/dates";
import { requireAdminTeam } from "@/lib/session";
import { idOf, qs, rowBack, sp } from "@/lib/form";
import { Once } from "@/components/Once";
import { choiceOf, deptLabel, managerLabel, MGMT_SUBTEAMS, roleOf, teamChoices } from "@/lib/roles";
import { getSettings } from "@/lib/settings";
import { allSubteamsOf } from "@/lib/settingsRules";
import { Flash } from "@/components/Flash";
import { removeMember, saveMember, unlockLoginAction } from "./actions";
import { DelButton } from "@/components/DelButton";
import { ActionForm } from "@/components/ActionForm";

/** 브라우저 탭 이름 (탭을 여러 개 열어도 구분되게) */
export const metadata = { title: "직원현황" };

export default async function MembersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireAdminTeam(); // 관리팀 계정만 (대표 계정이 팀·비밀번호를 바꿔 관리팀 전용 화면에 들어갈 수 있었다)
  const q = sp(await searchParams);
  const sort = parseSort(q, MEMBER_SORT);
  const list = await listMembers(sort);
  const keep = sortParams(sort);
  const back = "/members" + qs(keep);
  const sc: SortCtx = { base: "/members", params: {}, sort };
  const edit = idOf(q.edit) ? await getMemberByNo(idOf(q.edit)) : undefined;
  const showForm = !!edit || q.new === "1";
  const backOf = rowBack("/members", keep, edit?.neo_no, showForm);
  const st = await getSettings();
  // 팀 목록에서 뺀 팀인 직원을 고칠 때는 지금 값도 고를 수 있게 둔다
  const ALL_SUBTEAMS = teamChoices(allSubteamsOf(st), [...allSubteamsOf(st), edit?.neo_subteam]);
  const open = await openWorkByMember();
  // 비밀번호를 5번 연달아 틀려 잠긴 계정(동시-22): 아이디 → 잠긴 때
  const locked = await lockedLogins();
  // 팀장을 지정할 때 그 팀에 이미 팀장이 있으면 바꿀지 묻는다 (한 팀에 팀장은 한 명)
  const leaders = showForm ? await teamLeaders() : {};
  /** 삭제 확인 글: 끝나지 않은 일이 몇 건인지, 되살릴 수 없다는 것, 퇴사자는 로그인 차단이 안전하다는 것 */
  const delMessage = (m: { neo_name: string | null; neo_id: string }) => {
    const w = open.get((m.neo_id ?? "").trim());
    const left = [w?.pays ? `대표 승인 전인 페이먼트 ${w.pays}건` : "", w?.projects ? `대표 승인 전인 프로젝트 ${w.projects}건` : ""].filter(Boolean);
    return (
      `${m.neo_name} 직원을 삭제하시겠습니까?\n\n` +
      (left.length ? `이 직원이 등록한 ${left.join(", ")}이 남아 있습니다. 삭제하면 본인이 고치거나 다시 요청할 수 없습니다.\n` : "") +
      "삭제한 직원은 되살릴 수 없습니다(같은 아이디로 새로 등록해야 합니다).\n퇴사한 직원은 삭제하지 말고 「수정」에서 로그인을 「차단」으로 바꾸는 편이 안전합니다."
    );
  };
  const noMail = list.filter((m) => !m.neo_mail).length;
  return (
    <div className="m-page">
      <div className="head">
        <h1>직원현황</h1>
        {!showForm && <a className="btn primary" href={"/members" + qs({ ...keep, new: 1 })}>직원 등록</a>}
      </div>
      <Flash q={q} />
      {noMail > 0 && <p className="muted">메일 주소가 비어 있는 직원이 {noMail}명 있습니다. 반려 메일은 메일 주소가 있어야 나갑니다.</p>}
      {showForm && (
        <div className="panel">
          <h2>{edit ? `${edit.neo_name} 수정` : "새 직원"}</h2>
          <ActionForm ver={edit ? verOf(edit, MEMBER_VER) : undefined} action={saveMember} className="form">
            <input type="hidden" name="neo_no" value={edit?.neo_no ?? ""} />
            <input type="hidden" name="back" value={back} />
            {!edit && <Once />}
            <label className="label" htmlFor="mb-name">이름</label><input id="mb-name" name="neo_name" defaultValue={edit?.neo_name ?? ""} required maxLength={45} />
            <label className="label" htmlFor="mb-id">아이디</label><input id="mb-id" name="neo_id" defaultValue={edit?.neo_id ?? ""} readOnly={!!edit} required={!edit} maxLength={45} pattern="[A-Za-z0-9._\-]+" title="영문·숫자와 . _ - 만" autoComplete="off" />
            <label className="label" htmlFor="mb-pass">비밀번호</label><input id="mb-pass" name="neo_pass" type="password" autoComplete="new-password" placeholder={edit ? `바꿀 때만 입력 (${st.passMin}자 이상)` : `${st.passMin}자 이상`} required={!edit} minLength={st.passMin} />
            <label className="label" htmlFor="mb-mail">메일</label><input id="mb-mail" name="neo_mail" type="email" pattern="[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+" title="예: hong@plant8.co.kr" defaultValue={edit?.neo_mail ?? ""} maxLength={45} placeholder="반려 메일을 받을 주소" />
            <label className="label" htmlFor="mb-team">팀</label>
            <span>
              <select id="mb-team" name="neo_subteam" defaultValue={choiceOf(ALL_SUBTEAMS, edit?.neo_subteam)} required>
                <option value="">선택</option>
                {ALL_SUBTEAMS.map((t) => <option key={t}>{t}</option>)}
              </select>
              <small className="muted"> 국은 팀에 따라 정해집니다 (대표·관리팀은 경영관리, 나머지는 기획실).</small>
            </span>
            <label className="label" htmlFor="mb-role">팀장 여부</label>
            <span>
              <select id="mb-role" name="neo_leader" defaultValue={edit && roleOf(edit).leader ? "Y" : ""}>
                <option value="">팀장아님</option>
                <option value="Y">팀장</option>
              </select>
              <small className="muted"> 고른 팀의 팀장이 됩니다. {MGMT_SUBTEAMS.join("·")}은 「팀장」이면 자기 건이 그 단계까지 바로 넘어갑니다.</small>
            </span>
            <label className="label" htmlFor="mb-auth">로그인</label>
            <select id="mb-auth" name="neo_auth" defaultValue={String(edit?.neo_auth ?? 1)}>
              <option value="1">허용</option>
              <option value="0">차단</option>
            </select>
            <div className="full inline">
              <LeaderSave leaders={leaders} selfNo={edit?.neo_no ?? 0} />
              <a className="btn" href={back}>취소</a>
            </div>
          </ActionForm>
        </div>
      )}
      <div className="tbl-wrap m-cards">
        <table>
          <thead><tr><SortTh k="name" ctx={sc}>이름</SortTh><SortTh k="id" ctx={sc}>아이디</SortTh><SortTh k="team" ctx={sc}>국</SortTh><SortTh k="subteam" ctx={sc}>팀</SortTh><SortTh k="role" ctx={sc}>결재 역할</SortTh><SortTh k="mail" ctx={sc}>메일</SortTh><SortTh k="auth" ctx={sc}>로그인</SortTh><SortTh k="enter" ctx={sc}>마지막 로그인</SortTh><th>관리</th></tr></thead>
          <tbody>
            {list.map((m) => (
              <tr key={m.neo_no}>
                <td className="m-title">{m.neo_name}</td>
                <td className="m-no" data-l="아이디">{m.neo_id}</td>
                <td data-l="국">{deptLabel(m.neo_subteam)}</td>
                <td data-l="팀">{m.neo_subteam}</td>
                <td data-l="결재 역할">{roleOf(m).leader ? managerLabel(m.neo_manager) : <span className="muted">-</span>}</td>
                <td data-l="메일">{m.neo_mail || <span className="chip warn">없음</span>}</td>
                <td className="m-date">
                  <span className="m-only">로그인 </span>{Number(m.neo_auth) === 0 ? <span className="chip bad">차단</span> : <span className="chip ok">허용</span>}
                  {locked.has(m.neo_id) && <> <span className="chip bad" title={`${showStamp(locked.get(m.neo_id)!)} 비밀번호를 5번 연달아 틀려 잠김`}>잠김</span></>}
                </td>
                <td data-l="마지막 로그인">{m.enter_date ? showStamp(String(m.enter_date)) : <span className="muted">없음</span>}</td>
                <td className="row-actions m-acts">
                  {locked.has(m.neo_id) && (
                    <ActionForm action={unlockLoginAction}>
                      <input type="hidden" name="neo_no" value={m.neo_no} />
                      <input type="hidden" name="back" value={backOf(m.neo_no)} />
                      <button className="btn mini" aria-label={`${m.neo_name} 로그인 잠금 풀기`}>잠금 풀기</button>
                    </ActionForm>
                  )}
                  <a className="btn mini" href={"/members" + qs({ ...keep, edit: m.neo_no })} aria-label={`${m.neo_name} 수정`}>수정</a>
                  <ActionForm action={removeMember}>
                    <input type="hidden" name="neo_no" value={m.neo_no} />
                    <input type="hidden" name="back" value={backOf(m.neo_no, true)} />
                    <DelButton message={delMessage(m)} what={m.neo_name ?? m.neo_id} />
                  </ActionForm>
                </td>
              </tr>
            ))}
            {!list.length && <tr><td colSpan={9} className="c muted m-full">등록된 직원이 없습니다.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
