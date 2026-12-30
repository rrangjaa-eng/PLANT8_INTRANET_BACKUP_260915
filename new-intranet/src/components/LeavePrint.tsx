/**
 * 연차(휴가) 신청서 인쇄용 문서. 페이먼트(PaymentPrint)와 같은 머리·표·꼬리를 쓰고, 인쇄할 때만 나온다.
 * 이름과 팀은 신청한 때의 것이다. 팀장에게는(full 아님) 입사일·사용 기한·남은 연차 표 없이 신청 뒤 남은 연차만 적는다.
 * 구분에 맞지 않는 칸은 빼고 그린다: 사용 기한·남은 연차는 연차에서 쓰는 구분만, 사용 휴가는 휴가만, 재택은 쓰는 일수가 없다.
 */
import { Fragment } from "react";
import { showDate } from "@/lib/dates";
import { daysText, kindLabel, LEAVE_KINDS } from "@/lib/leaveRules";
import { leaveNo, leaveSigns, periodDays, sheetTitle } from "@/lib/leaveSheet";
import { dotDate, spanText } from "@/lib/leaveText";
import type { LeaveSheet } from "@/lib/repo/leaveSheet";
import { PrintFoot, PrintHead, type PrintStamp } from "./PrintHead";
import { Sign } from "./Sign";

export function LeavePrint({ sheet: { r, full, hire, until, skipped, left, next, leftAfter, nextAfter }, ...p }: PrintStamp & { sheet: LeaveSheet }) {
  const group = LEAVE_KINDS[r.kind].group, signs = leaveSigns(r, r.turn), kind = `${kindLabel(r.kind)}${r.start_time ? ` ${spanText(r.start_time)}` : ""}`;
  const after = [["신청 뒤 남은 연차", leftAfter] as const, ["신청 뒤 내년 남은 연차", nextAfter] as const].flatMap(([k, q]) => (q === null ? [] : [[k, q] as const]));
  const cols = <colgroup><col className="k" /><col /><col className="k" /><col /></colgroup>;
  return (
    <section className="print-doc leave-print" aria-hidden="true">
      <PrintHead title={sheetTitle(r.kind)} sub={`신청번호 ${leaveNo(r)} · 신청일 ${showDate(r.created_at)}${r.late ? " · 사후 신청" : ""}`} site={p.site} logo={p.logo} printed={p.printed}>
        <table className="pd-sign">
          <thead><tr>{signs.map((s) => <th key={s.title}>{s.title}</th>)}</tr></thead>
          <tbody><tr>{signs.map((s) => <td key={s.title}>{s.at ? <Sign s={s} /> : " "}</td>)}</tr></tbody>
        </table>
      </PrintHead>

      <table className="pd-info">
        {cols}
        <tbody>
          <tr><th>신청자</th><td>{r.asked_name ?? r.name}</td><th>팀</th><td>{(r.asked_team ?? r.team) || "-"}</td></tr>
          {full && <tr><th>입사일</th><td colSpan={until.length ? 1 : 3}>{hire ? dotDate(hire) : "-"}</td>{until.length > 0 && <><th>사용 기한</th><td>{until.map(dotDate).join(", ")}</td></>}</tr>}
        </tbody>
      </table>

      <h2>신청 내용</h2>
      <table className="pd-info">
        {cols}
        <tbody>
          <tr>
            <th>구분</th><td colSpan={group === "재택" ? 3 : 1}>{kind}</td>
            {group !== "재택" && <><th>{group === "연차" ? "사용 연차" : "사용 휴가"}</th><td><b>{daysText(r.q)}</b>{skipped && ` (${skipped} 제외)`}</td></>}
          </tr>
          <tr><th>기간</th><td colSpan={3} className="strong">{periodDays(r.start_date, r.end_date)}</td></tr>
          {!full && after.map(([label, q]) => <tr key={label}><th>{label}</th><td colSpan={3}>{daysText(q)}</td></tr>)}
          <tr><th>사유</th><td colSpan={3}>{r.reason || "-"}</td></tr>
        </tbody>
      </table>

      {([["남은 연차", left], ["내년 남은 연차", next]] as const).map(([title, left]) => left && (
        <Fragment key={title}>
          <h2>{title}</h2>
          <table>
            <thead><tr><th>부여</th><th>신청 전 사용</th><th>이번 신청</th><th>신청 뒤 남은 연차</th></tr></thead>
            <tbody><tr><td className="n">{daysText(left.granted)}</td><td className="n">{daysText(left.before)}</td><td className="n">{daysText(left.q)}</td><td className="n strong">{daysText(left.left)}</td></tr></tbody>
          </table>
        </Fragment>
      ))}
      <PrintFoot site={p.site} printed={p.printed} />
    </section>
  );
}
