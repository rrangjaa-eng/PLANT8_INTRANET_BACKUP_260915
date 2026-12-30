import Link from "next/link";
import { kindLabel } from "@/lib/leaveRules";
import { dotDate, periodText } from "@/lib/leaveText";
import type { Member } from "@/lib/roles";
import type { LeaveListed } from "@/lib/repo/leave";
import { CancelLeave } from "./CancelLeave";
import { MemoCell, memoKey, MemoWindow } from "./MemoEdit";
import { KindText, SignText, StatusChip, usedOf } from "./parts";

/**
 * 신청 표(전체 신청, 직원 한 명의 신청 내역). who: 신청자·팀 칸을 그리는가. edit: 관리팀이고 메뉴가 열려 있어 취소할 수 있는가, memo: 메모를 입력할 수 있는가.
 * at(memo): 지금 화면의 주소. memo 를 주면 그 메모 창이 열린 주소
 */
export function RequestTable({ list, me, who, edit, memo, at, open }: { list: LeaveListed[]; me: Member; who?: boolean; edit: boolean; memo: boolean; at: (memo?: string) => string; open?: string }) {
  const back = at(), win = memo ? list.find((r) => memoKey("request", r.id) === open) : undefined;
  return (
    <>
      <div className="tbl-wrap m-cards">
        <table>
          <thead><tr>{who && <><th>신청자</th><th>팀</th></>}<th>기간</th><th>구분</th><th className="n">사용 연차</th><th className="n">사용 휴가</th><th>상태</th><th>결재</th><th>메모</th>{edit && <th><span className="sr">취소</span></th>}</tr></thead>
          <tbody>
            {list.map((r) => {
              const used = usedOf(r);
              return (
                <tr key={r.id}>
                  {who && <><td className="nowrap m-title">{r.name}</td><td className="nowrap" data-l="팀">{r.team}</td></>}
                  <td className={`nowrap ${who ? "m-full" : "m-title"}`} data-l={who ? "기간" : undefined}><Link href={`/leave/${r.id}`}>{periodText(r.start_date, r.end_date)}</Link></td>
                  <td className="nowrap m-full" data-l="구분"><KindText r={r} />{!!r.late && <span className="muted"> 사후 신청 {dotDate(r.created_at.slice(0, 10)).slice(5)}</span>}</td>
                  <td className="n" data-l="사용 연차">{used.leave}</td>
                  <td className="n" data-l="사용 휴가">{used.rest}</td>
                  <td className="nowrap" data-l="상태"><StatusChip r={r} /></td>
                  <td className="wrap" data-l="결재"><SignText r={r} /></td>
                  <td className="wrap m-full" data-l="메모"><MemoCell memo={r.memo} href={memo ? at(memoKey("request", r.id)) : undefined} /></td>
                  {edit && <td className="c"><CancelLeave r={r} me={me} back={back} /></td>}
                </tr>
              );
            })}
            {!list.length && <tr><td colSpan={10} className="c muted">신청 내역이 없습니다.</td></tr>}
          </tbody>
        </table>
      </div>
      {win && <MemoWindow where="request" id={win.id} memo={win.memo} name={`${win.name} ${kindLabel(win.kind)} ${periodText(win.start_date, win.end_date)}`} back={back} />}
    </>
  );
}
