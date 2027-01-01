import { Why } from "@/components/Why";
import { FieldName } from "@/components/FieldName";
import { getMemberByNo, listMembers, lockedLogins, MEMBER_SORT, MEMBER_VER, idsWithRecords, leaderSeat, soleLead, teamLeaders } from "@/lib/repo/members";
import { verOf } from "@/lib/action";
import { listPayments } from "@/lib/repo/payments";
import { listProjects } from "@/lib/repo/projects";
import { LeaderGap, LeaderSave } from "@/components/LeaderSave";
import { TeamFields } from "@/components/TeamFields";
import { SortHead, SortTh, type SortCtx } from "@/components/SortTh";
import { parseSort, sortParams } from "@/lib/sort";

import { showStamp } from "@/lib/dates";
import { requireAdminTeam } from "@/lib/session";
import { idOf, qs, rowBack, sp } from "@/lib/form";
import { Once } from "@/components/Once";
import { canLogin, choiceOf, deptLabel, isAdminTeam, isCeo, leaderKeyForSubteam, managerLabel, nameKey, noLeadText, roleOf, teamChoices } from "@/lib/roles";
import { getSettings } from "@/lib/settings";
import { futureLeaves } from "@/lib/repo/leave";
import { leftText, leftWork } from "@/lib/repo/todo";
import { kindLabel } from "@/lib/leaveRules";
import { periodText } from "@/lib/leaveText";
import { allSubteamsOf } from "@/lib/settingsRules";
import { FirstFocus } from "@/components/FirstFocus";
import { Flash } from "@/components/Flash";
import { LeaveGap } from "./LeaveGap";
import { removeMember, saveMember, unlockLoginAction } from "./actions";
import { DelButton } from "@/components/DelButton";
import { ActionForm } from "@/components/ActionForm";

/** 브라우저 탭 이름 (탭을 여러 개 열어도 구분되게) */
export const metadata = { title: "직원 현황" };

export default async function MembersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await requireAdminTeam(); // 관리팀 계정만 (대표 계정이 팀·비밀번호를 바꿔 관리팀 전용 화면에 들어갈 수 있었다)
  const q = sp(await searchParams);
  const sort = parseSort(q, MEMBER_SORT);
  // 로그인을 막은 직원은 맨 아래에 둔다: 고른 정렬은 그 안에서 지킨다
  const all = await listMembers(sort), list = [...all.filter(canLogin), ...all.filter((m) => !canLogin(m))];
  const keep = sortParams(sort);
  const back = "/members" + qs(keep);
  const sc: SortCtx = { base: "/members", params: {}, sort };
  const edit = idOf(q.edit) ? await getMemberByNo(idOf(q.edit)) : undefined;
  const self = edit?.neo_no === me.neo_no; // 자기 계정은 막거나 관리팀 밖으로 옮길 수 없다(actions.saveMember)
  const showForm = !!edit || q.new === "1";
  const backOf = rowBack("/members", keep, edit?.neo_no, showForm);
  const st = await getSettings();
  // 팀 목록에서 뺀 팀인 직원을 고칠 때는 지금 값도 고를 수 있게 둔다
  const ALL_SUBTEAMS = teamChoices(allSubteamsOf(st), [...allSubteamsOf(st), edit?.neo_subteam]);
  // 업무 기록이 있는 직원은 삭제 단추 없이 로그인 차단만(불편-30)
  const recorded = await idsWithRecords();
  // 자기 계정도 서버가 삭제를 막으므로 단추를 두지 않는다(마지막 관리팀 계정은 늘 지금 보는 사람 자신이다)
  recorded.add(nameKey(me.neo_id));
  // 혼자 팀장(대표)인 직원도 삭제할 수 없다. 저장할 때 보는 것과 같은 판단(leaderSeat)으로 단추를 미리 뺀다
  const onlyLeader = new Set<number>();
  /** 삭제하면 팀장 결재를 받을 사람이 없어지는 관리팀·대표 팀 (직원 번호 → 팀) */
  const leadGone = new Map<number, string>();
  for (const m of list) {
    if (recorded.has(nameKey(m.neo_id))) continue;
    if (await leaderSeat(m)) onlyLeader.add(Number(m.neo_no));
    else {
      const t = await soleLead(m);
      if (t) leadGone.set(Number(m.neo_no), t);
    }
  }
  // 비밀번호를 5번 연달아 틀려 잠긴 계정(동시-22): 아이디(nameKey) → 잠긴 때
  const locked = await lockedLogins();
  // 팀장을 지정할 때 그 팀에 이미 팀장이 있으면 바꿀지 묻는다 (한 팀에 팀장은 한 명)
  const leaders = showForm ? await teamLeaders() : {};
  // 지금 팀장을 고치는 화면이면: 자리를 비울 때 멈출 결재 건수와 다음 팀장으로 고를 직원(불편-31)
  const seat = edit ? await leaderSeat(edit) : null;
  // 관리팀·대표 팀의 하나뿐인 「팀장」이면 그 팀 이름: 승인은 이어지지만 그 팀 건의 팀장 결재를 받을 사람이 없어진다
  const lead = edit ? await soleLead(edit) : null;
  const waits = edit && seat
    ? await Promise.all([listPayments({ awaitsMe: true, gyear: "all" }, edit, 0, 1), listProjects({ awaitsMe: true, gyear: "all" }, edit, 0, 1)]).then(([a, b]) => ({ pays: a.total, projects: b.total }))
    : null;
  // 로그인을 막을 때 취소할 신청(퇴사한 직원의 앞날 연차). 연차 메뉴가 닫혀 있으면 열어 볼 화면이 없다
  const rests = edit && st.leaveOn ? (await futureLeaves(edit.neo_id)).map((r) => ({ id: r.id, what: `${kindLabel(r.kind)} ${periodText(r.start_date, r.end_date)} (${r.status})` })) : [];
  // 막거나 다른 팀으로 옮기면 이 직원이 이어서 처리할 수 없게 되는 건
  const left = edit ? leftText(await leftWork(edit.neo_id)) : "";
  /** 목록의 「로그인 차단」으로 열었으면 차단이 선택되어 있다. 저장을 눌러야 막힌다 */
  const block = q.block === "1" && !!edit && !self;
  /** 삭제 확인 글 (기록이 하나도 없는 직원만 삭제할 수 있다) */
  const delMessage = (m: { neo_no: number; neo_name: string | null }) =>
    `${m.neo_name} 직원을 삭제하시겠습니까?\n\n이 직원이 남긴 프로젝트·페이먼트·결재·연차 기록은 없습니다.\n삭제한 직원은 되살릴 수 없습니다.${leadGone.has(Number(m.neo_no)) ? `\n\n${noLeadText(leadGone.get(Number(m.neo_no))!)}` : ""}`;
  const noMail = list.filter((m) => !m.neo_mail).length;
  return (
    <div className="m-page">
      <div className="head">
        <h1>직원 현황</h1>
        {!showForm && <a className="btn primary" href={"/members" + qs({ ...keep, new: 1 })}>직원 등록</a>}
      </div>
      <Flash q={q} />
      {noMail > 0 && <p className="muted">메일 주소가 없어 메일을 받지 못하는 직원이 {noMail}명 있습니다.</p>}
      {showForm && (
        <div className="panel">
          <h2>{edit ? `${edit.neo_name} 수정` : "새 직원"}</h2>
          <ActionForm data-item={edit ? `member:${edit.neo_no}` : undefined} ver={edit ? verOf(edit, MEMBER_VER) : undefined} action={saveMember} className="form">
            <input type="hidden" name="neo_no" value={edit?.neo_no ?? ""} />
            <input type="hidden" name="back" value={back} />
            {!edit && <Once />}
            <FirstFocus key={edit?.neo_no ?? "new"} />
            <label className="label" htmlFor="mb-name"><FieldName req>이름</FieldName></label><input id="mb-name" name="neo_name" defaultValue={edit?.neo_name ?? ""} required maxLength={45} />
            <label className="label" htmlFor="mb-id"><FieldName req={!(edit)}>아이디</FieldName></label><input id="mb-id" name="neo_id" defaultValue={edit?.neo_id ?? ""} readOnly={!!edit} required={!edit} maxLength={45} pattern="[A-Za-z0-9._\-]+" title="영문·숫자와 . _ - 만" autoComplete="off" />
            <label className="label" htmlFor="mb-pass"><FieldName req={!(edit)}>비밀번호</FieldName></label><input id="mb-pass" name="neo_pass" type="password" autoComplete="new-password" placeholder={edit ? `바꿀 때만 입력 (${st.passMin}자 이상)` : `${st.passMin}자 이상`} required={!edit} minLength={st.passMin} />
            <label className="label" htmlFor="mb-mail">메일</label><input id="mb-mail" name="neo_mail" type="email" pattern="[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+" title="예: hong@plant8.co.kr" defaultValue={edit?.neo_mail ?? ""} maxLength={45} placeholder="메일 수신 주소" />
            <TeamFields team={choiceOf(ALL_SUBTEAMS, edit?.neo_subteam)} leader={edit && roleOf(edit).leader ? "Y" : ""} teams={ALL_SUBTEAMS} shut={self ? ALL_SUBTEAMS.filter((t) => !isAdminTeam({ neo_subteam: t, neo_manager: null })) : []} />
            <label className="label" htmlFor="mb-auth">로그인</label>
            <span>
              <select key={block ? 0 : 1} id="mb-auth" name="neo_auth" defaultValue={block ? "0" : String(edit?.neo_auth ?? 1)}>
                <option value="1">허용</option>
                <option value="0" disabled={self}>차단{edit && roleOf(edit).leader && " (팀장 해제)"}</option>
              </select>
            </span>
            {(seat || lead) && <LeaderGap seat={seat} waits={waits} lead={lead} />}
            {(rests.length > 0 || left) && edit && <LeaveGap list={rests} left={left} team={edit.neo_subteam ?? ""} />}
            <div className="full inline">
              <LeaderSave edit={!!edit} leaders={leaders} selfNo={edit?.neo_no ?? 0} />
              <a className="btn" href={back}>취소</a>
            </div>
          </ActionForm>
        </div>
      )}
      <div className="tbl-wrap m-cards">
        <table>
          <SortHead ctx={sc}><tr><SortTh k="name" ctx={sc}>이름</SortTh><SortTh k="id" ctx={sc}>아이디</SortTh><SortTh k="team" ctx={sc}>국</SortTh><SortTh k="subteam" ctx={sc}>팀</SortTh><SortTh k="role" ctx={sc}>결재 역할</SortTh><SortTh k="mail" ctx={sc}>메일</SortTh><SortTh k="auth" ctx={sc}>로그인</SortTh><SortTh k="enter" ctx={sc}>마지막 로그인</SortTh><th className="l">관리</th></tr></SortHead>
          <tbody>
            {list.map((m) => (
              <tr key={m.neo_no} className={canLogin(m) ? undefined : "done"}>
                <td className="m-title">{m.neo_name}</td>
                <td className="m-no" data-l="아이디">{m.neo_id}</td>
                <td data-l="국">{deptLabel(m.neo_subteam)}</td>
                <td data-l="팀">{m.neo_subteam}</td>
                <td data-l="결재 역할">{canLogin(m) && (roleOf(m).leader || isCeo(m)) ? managerLabel(leaderKeyForSubteam(m.neo_subteam)) + (roleOf(m).leader ? "" : " (팀장 아님)") : <span className="muted">-</span>}</td>
                <td data-l="메일">{m.neo_mail || <span className="chip warn">없음</span>}</td>
                <td className="m-date">
                  <span className="m-only">로그인 </span>{canLogin(m) ? <span className="chip ok">허용</span> : <span className="chip bad">차단</span>}
                  {locked.has(nameKey(m.neo_id)) && <> <Why className="chip bad" text={`${showStamp(locked.get(nameKey(m.neo_id))!)} 비밀번호를 5번 연속으로 잘못 입력해 잠김`}>잠김</Why></>}
                </td>
                <td data-l="마지막 로그인">{m.enter_date ? showStamp(String(m.enter_date)) : <span className="muted">없음</span>}</td>
                <td className="row-actions m-acts">
                  {locked.has(nameKey(m.neo_id)) && (
                    <ActionForm ver={locked.get(nameKey(m.neo_id))} action={unlockLoginAction}>
                      <input type="hidden" name="neo_no" value={m.neo_no} />
                      <input type="hidden" name="back" value={backOf(m.neo_no)} />
                      <button className="btn mini" aria-label={`${m.neo_name} 로그인 잠금 해제`}>잠금 해제</button>
                    </ActionForm>
                  )}
                  <a className="btn mini" href={"/members" + qs({ ...keep, edit: m.neo_no })} aria-label={`${m.neo_name} 수정`}>수정</a>
                  {canLogin(m) && m.neo_no !== me.neo_no && <a className="btn mini" href={"/members" + qs({ ...keep, edit: m.neo_no, block: 1 })} aria-label={`${m.neo_name} 로그인 차단`}>로그인 차단</a>}
                  {onlyLeader.has(Number(m.neo_no)) ? (
                    <small className="muted">다른 {isCeo(m) ? "대표를" : "팀장을"} 정한 뒤 삭제</small>
                  ) : !recorded.has(nameKey(m.neo_id)) && (
                    <ActionForm data-drops={`member:${m.neo_no}`} ver={verOf(m, MEMBER_VER)} action={removeMember}>
                      <input type="hidden" name="neo_no" value={m.neo_no} />
                      <input type="hidden" name="back" value={backOf(m.neo_no, true)} />
                      <DelButton message={delMessage(m)} what={m.neo_name ?? m.neo_id} />
                    </ActionForm>
                  )}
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
