/**
 * 【1회 이관 검증용】 처음 옮길 때(2026-11) 한 번 쓰고 지금은 어디서도 자동으로 부르지 않는다. 배포·가져오기와 상관없다.
 * 이전 검증: 새 시스템의 목록·합계 쿼리가 옛 데이터 분석 결과(분석산출물/프로젝트_손익_요약.csv)와 같은지 대조한다.
 *   npm run db:verify -- [csv 경로]
 * 프로젝트마다 계산서 합, 견적가 합, 실행가 합, 줄 수, 결재 4칸을 비교하고, 어긋나면 종료 코드 1.
 */
import fs from "node:fs";
import path from "node:path";
import { pool, rows } from "../src/lib/db";
import { yes } from "../src/lib/flags";
import { listProjects, projectTotals } from "../src/lib/repo/projects";
import { ADMIN_SUBTEAM, leaderKeyForSubteam, teamOfSubteam, type Member } from "../src/lib/roles";

function parseCsv(text: string): Record<string, string>[] {
  const lines = text.replace(/^﻿/, "").split(/\r?\n/).filter(Boolean);
  const split = (l: string) => {
    const out: string[] = [];
    let cur = "";
    let q = false;
    for (let i = 0; i < l.length; i++) {
      const ch = l[i];
      if (q) {
        if (ch === '"' && l[i + 1] === '"') (cur += '"'), i++;
        else if (ch === '"') q = false;
        else cur += ch;
      } else if (ch === '"') q = true;
      else if (ch === ",") (out.push(cur), (cur = ""));
      else cur += ch;
    }
    out.push(cur);
    return out;
  };
  const head = split(lines[0]);
  return lines.slice(1).map((l) => Object.fromEntries(split(l).map((v, i) => [head[i], v])));
}

async function main() {
  const csvPath = process.argv[2] ?? path.join(__dirname, "..", "..", "분석산출물", "프로젝트_손익_요약.csv");
  const expected = parseCsv(fs.readFileSync(csvPath, "utf8"));
  // 경영관리 권한으로 전체를 본다 (조회 범위 제한 없음)
  const admin: Member = { neo_no: 0, neo_id: "__verify__", neo_name: "검증", neo_team: teamOfSubteam(ADMIN_SUBTEAM), neo_subteam: ADMIN_SUBTEAM, neo_manager: leaderKeyForSubteam(ADMIN_SUBTEAM), neo_auth: 1, neo_mail: null };
  const { list, total } = await listProjects({}, admin, 0, 100000);
  const counts = new Map(
    (await rows<{ pro_num: number; n: number }>("SELECT pro_num, COUNT(*) n FROM QUOTATION_LINE GROUP BY pro_num")).map((r) => [r.pro_num, Number(r.n)]),
  );
  const byNum = new Map(list.map((p) => [p.pro_num, p]));
  const bad: string[] = [];
  if (total !== expected.length) bad.push(`프로젝트 수: 새 ${total} / 기준 ${expected.length}`);
  let sumInv = 0, sumExp = 0, sumExe = 0;
  for (const e of expected) {
    const n = Number(e.pro_num);
    const p = byNum.get(n);
    if (!p) { bad.push(`#${n} 새 목록에 없음`); continue; }
    const flags = [p.confirm_manager, p.confirm_kuckjang, p.confirm_admin, p.confirm_ceo].map((v) => (yes(v) ? "Y" : "N")).join("");
    const cmp: [string, number | string, number | string][] = [
      ["계산서합", Number(p.invoice_price ?? 0), Number(e["계산서합(invoice_price)"] || 0)],
      ["견적가합", Number(p.expect_total), Number(e["견적가합"] || 0)],
      ["실행가합", Number(p.execute_total), Number(e["실행가합"] || 0)],
      ["줄수", counts.get(n) ?? 0, Number(e["줄수"] || 0)],
      ["결재", flags, e["결재"]],
    ];
    for (const [k, a, b] of cmp) if (a !== b) bad.push(`#${n} ${k}: 새 ${a} / 기준 ${b}`);
    sumInv += Number(e["계산서합(invoice_price)"] || 0);
    sumExp += Number(e["견적가합"] || 0);
    sumExe += Number(e["실행가합"] || 0);
  }
  const t = await projectTotals({}, admin, false);
  if (t.invoice !== sumInv) bad.push(`전체 계산서 합: 새 ${t.invoice} / 기준 ${sumInv}`);
  if (t.expect !== sumExp) bad.push(`전체 견적가 합: 새 ${t.expect} / 기준 ${sumExp}`);
  if (t.execute !== sumExe) bad.push(`전체 실행가 합: 새 ${t.execute} / 기준 ${sumExe}`);
  console.log(`프로젝트 ${expected.length}건 대조 · 전체 합계 계산서 ${sumInv.toLocaleString()} / 견적 ${sumExp.toLocaleString()} / 실행 ${sumExe.toLocaleString()}`);
  if (bad.length) {
    console.log(`불일치 ${bad.length}건`);
    for (const b of bad.slice(0, 50)) console.log(" - " + b);
    process.exitCode = 1;
  } else console.log("불일치 0건: 모두 같음");
  await pool().end();
}

main().catch((e) => { console.error(e); process.exit(1); });
