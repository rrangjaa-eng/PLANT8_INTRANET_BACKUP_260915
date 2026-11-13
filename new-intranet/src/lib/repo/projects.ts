import { exec, nowKst, one, rows, tx, type Db, pool } from "../db";
import { isMgmt, type Member } from "../roles";
import { composeName, nextCode, splitCode, yearPrefix } from "../projectCode";

export type Project = {
  pro_num: number;
  writeid: string | null;
  client: string | null;
  client_kor: string | null;
  client_name: string | null;
  team: string | null;
  subteam: string | null;
  project_edate: string | null;
  project_quotation: number | null;
  project_date: string | null;
  project_place: string | null;
  project_target: string | null;
  project_name: string | null;
  invoice_money: string | null;
  invoice_date: string | null;
  invoice_price: number | null;
  confirm_manager: string | null;
  confirm_kuckjang: string | null;
  confirm_admin: string | null;
  confirm_ceo: string | null;
  project_appdate: string | null;
  po_gbn: string | null;
  po_number: string | null;
  description: string | null;
  common_project: string | null;
};

export type ProjectFilter = {
  gyear?: string;
  team?: string;
  subteam?: string;
  client?: string;
  writer?: string;
  search?: string;
  po_number?: string;
  invoice?: string; // 발행 | 미발행
  confirm?: string; // K | A | Y
  start_date?: string;
  end_date?: string;
};

/** 옛 get_projectlist의 검색 조건 + 경영관리 아닌 사람의 조회 범위 */
function where(f: ProjectFilter, m: Member, alias = "") {
  const a = alias ? alias + "." : "";
  const w: string[] = ["1=1"];
  const p: unknown[] = [];
  if (f.gyear) (w.push(`YEAR(${a}project_edate) = ?`), p.push(f.gyear));
  if (f.team) (w.push(`${a}team = ?`), p.push(f.team));
  if (f.subteam) (w.push(`${a}subteam = ?`), p.push(f.subteam));
  if (f.client) (w.push(`${a}client = ?`), p.push(f.client));
  if (f.writer) (w.push(`${a}writeid = ?`), p.push(f.writer));
  if (f.search) (w.push(`${a}project_name LIKE ?`), p.push(`%${f.search}%`));
  if (f.po_number) (w.push(`${a}po_number = ?`), p.push(f.po_number));
  if (f.invoice === "발행") w.push(`${a}invoice_price > 0`);
  else if (f.invoice === "미발행") w.push(`(${a}invoice_price = 0 OR ${a}invoice_price IS NULL)`);
  if (f.confirm === "K") w.push(`(${a}confirm_manager = 'Y' AND ${a}confirm_kuckjang = 'N')`);
  else if (f.confirm === "A") w.push(`(${a}confirm_manager = 'Y' AND ${a}confirm_admin = 'N')`);
  else if (f.confirm === "Y") w.push(`(${a}confirm_admin = 'Y' AND ${a}confirm_ceo = 'N')`);
  if (f.start_date && f.end_date) (w.push(`${a}project_edate >= ? AND ${a}project_edate <= ?`), p.push(f.start_date, f.end_date));
  if (!isMgmt(m)) {
    w.push(`((${a}team = ? AND ${a}subteam = ?) OR ${a}common_project = 'common')`);
    p.push(m.neo_team ?? "", m.neo_subteam ?? "");
  }
  return { sql: w.join(" AND "), params: p };
}

export type ProjectRow = Project & { expect_total: number; execute_total: number };

export async function listProjects(f: ProjectFilter, m: Member, offset: number, limit: number) {
  const w = where(f, m, "p");
  const list = await rows<ProjectRow>(
    `SELECT p.*, COALESCE(s.expect_total, 0) AS expect_total, COALESCE(s.execute_total, 0) AS execute_total
     FROM fone_project p
     LEFT JOIN (SELECT pro_num, SUM(quo_expect) expect_total, SUM(quo_execute) execute_total
                FROM QUOTATION_LINE GROUP BY pro_num) s ON s.pro_num = p.pro_num
     WHERE ${w.sql} ORDER BY p.pro_num DESC LIMIT ?, ?`,
    [...w.params, offset, limit],
  );
  const total = (await one<{ n: number }>(`SELECT COUNT(*) n FROM fone_project p WHERE ${w.sql}`, w.params))?.n ?? 0;
  return { list, total };
}

export type Totals = { invoice: number; quotation: number; expect: number; execute: number };

/** 목록 아래 합계 두 줄: 검색 조건 전체 / 관리팀 승인 끝난 것만 */
export async function projectTotals(f: ProjectFilter, m: Member, adminOnly: boolean): Promise<Totals> {
  const w = where(f, m, "p");
  const extra = adminOnly ? " AND p.confirm_admin = 'Y'" : "";
  const a = await one<{ invoice: number; quotation: number }>(
    `SELECT COALESCE(SUM(p.invoice_price),0) invoice, COALESCE(SUM(p.project_quotation),0) quotation
     FROM fone_project p WHERE ${w.sql}${extra}`,
    w.params,
  );
  const b = await one<{ expect: number; execute: number }>(
    `SELECT COALESCE(SUM(l.quo_expect),0) expect, COALESCE(SUM(l.quo_execute),0) execute
     FROM fone_project p JOIN QUOTATION_LINE l ON l.pro_num = p.pro_num WHERE ${w.sql}${extra}`,
    w.params,
  );
  return {
    invoice: Number(a?.invoice ?? 0),
    quotation: Number(a?.quotation ?? 0),
    expect: Number(b?.expect ?? 0),
    execute: Number(b?.execute ?? 0),
  };
}

export const getProject = (proNum: number, db: Db = pool()) =>
  one<Project>("SELECT * FROM fone_project WHERE pro_num = ?", [proNum], db);

export type ProjectInput = {
  client: string;
  client_kor: string;
  client_name: string;
  team: string;
  subteam: string;
  project_quotation: number;
  start_date: string;
  end_date: string;
  project_place: string;
  project_target: string;
  project_name: string;
  po_gbn: string;
  po_number: string;
  description: string;
  common_project: string;
  /** 비우면 자동 채번. 같은 행사를 나눠 등록할 때처럼 기존 번호를 이어 쓰려면 적는다. */
  code?: string;
};

/** 이 연도 접두어로 쓰인 가장 큰 번호 (행사명 앞 [YYNNN]) */
export async function maxCodeForYear(prefix: string, db: Db = pool()): Promise<number | null> {
  const list = await rows<{ c: string }>(
    `SELECT REGEXP_SUBSTR(project_name, '[0-9]{5,}') c FROM fone_project WHERE project_name REGEXP ?`,
    [`^[[:space:]]*\\[${prefix}[0-9]{3,}\\]`],
    db,
  );
  const nums = list.map((x) => Number(x.c)).filter((n) => Number.isFinite(n));
  return nums.length ? Math.max(...nums) : null;
}

/** 다음 등록 때 받을 번호 미리보기 (실제 번호는 저장할 때 다시 정한다) */
export async function previewNextCode(at: string = nowKst()) {
  const prefix = yearPrefix(at);
  return nextCode(prefix, await maxCodeForYear(prefix));
}

/** 옛 write_ok: project_date = "시작-종료", project_edate = 시작일 */
export function projectDates(start: string, end: string) {
  const s = start.trim();
  const e = end.trim();
  const project_date = e ? `${s}-${e}` : s;
  const iso = s.replace(/[./]/g, "-");
  const project_edate = /^\d{4}-\d{1,2}-\d{1,2}$/.test(iso) ? iso : null;
  return { project_date, project_edate };
}

export function splitProjectDate(v: string | null) {
  const t = (v ?? "").trim();
  const m = t.match(/^(\d{4}[./-]\d{1,2}[./-]\d{1,2})\s*-\s*(\d{4}[./-]\d{1,2}[./-]\d{1,2})$/);
  if (m) return { start: m[1], end: m[2] };
  return { start: t, end: "" };
}

/**
 * 프로젝트 등록 + 자동 채번. 두 사람이 동시에 등록해도 번호가 겹치지 않도록 이름 잠금(GET_LOCK) 안에서
 * 가장 큰 번호를 읽고 저장까지 끝낸다.
 */
export async function insertProject(v: ProjectInput, writer: string, at: string = nowKst()): Promise<{ id: number; code: string }> {
  const d = projectDates(v.start_date, v.end_date);
  const conn = await pool().getConnection();
  try {
    const lock = await one<{ ok: number }>("SELECT GET_LOCK('plant8_project_code', 10) ok", [], conn);
    if (Number(lock?.ok) !== 1) throw new Error("프로젝트 번호를 정하지 못했습니다. 잠시 뒤 다시 시도해 주세요.");
    try {
      await conn.beginTransaction();
      const prefix = yearPrefix(at);
      const code = v.code || nextCode(prefix, await maxCodeForYear(prefix, conn));
      const r = await exec(
        `INSERT INTO fone_project (writeid, client, client_kor, client_name, team, subteam, project_quotation, project_date,
           project_edate, project_place, project_target, project_name, po_gbn, po_number, description, common_project, project_appdate)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [
          writer, v.client, v.client_kor, v.client_name, v.team, v.subteam, v.project_quotation, d.project_date,
          d.project_edate, v.project_place, v.project_target, composeName(code, splitCode(v.project_name).rest), v.po_gbn,
          v.po_number, v.description, v.common_project, at,
        ],
        conn,
      );
      await conn.commit();
      return { id: r.insertId, code };
    } catch (e) {
      await conn.rollback();
      throw e;
    } finally {
      await one("SELECT RELEASE_LOCK('plant8_project_code')", [], conn);
    }
  } finally {
    conn.release();
  }
}

/** 수정 때 번호는 그대로 둔다. 직접 적은 번호가 있으면 그 번호로 바꾼다. */
export async function updateProject(proNum: number, v: ProjectInput) {
  const d = projectDates(v.start_date, v.end_date);
  const cur = await getProject(proNum);
  const code = v.code || splitCode(cur?.project_name).code;
  const name = composeName(code, splitCode(v.project_name).rest);
  await exec(
    `UPDATE fone_project SET client=?, client_kor=?, client_name=?, team=?, subteam=?, project_quotation=?, project_date=?,
       project_edate=?, project_place=?, project_target=?, project_name=?, po_gbn=?, po_number=?, description=?, common_project=?
     WHERE pro_num = ?`,
    [
      v.client, v.client_kor, v.client_name, v.team, v.subteam, v.project_quotation, d.project_date, d.project_edate,
      v.project_place, v.project_target, name, v.po_gbn, v.po_number, v.description, v.common_project, proNum,
    ],
  );
}

/** 계산서는 경영관리만. 옛 형식 그대로 JSON 배열 문자열 + 합계 */
export async function updateInvoices(proNum: number, items: { money: string; date: string }[]) {
  const kept = items.filter((i) => i.money.trim() || i.date.trim());
  const money = kept.map((i) => i.money.trim());
  const dates = kept.map((i) => i.date.trim());
  const total = money.reduce((s, x) => s + (parseInt(x.replace(/[^0-9]/g, ""), 10) || 0), 0);
  await exec("UPDATE fone_project SET invoice_money = ?, invoice_date = ?, invoice_price = ? WHERE pro_num = ?", [
    JSON.stringify(money),
    JSON.stringify(dates),
    total,
    proNum,
  ]);
}

export function parseInvoices(p: Pick<Project, "invoice_money" | "invoice_date">) {
  const arr = (v: string | null) => {
    try {
      const x = JSON.parse(v ?? "[]");
      return Array.isArray(x) ? x.map(String) : [];
    } catch {
      return [];
    }
  };
  const money = arr(p.invoice_money);
  const dates = arr(p.invoice_date);
  return money.map((mny, i) => ({ money: mny, date: dates[i] ?? "" }));
}

export async function childCounts(proNum: number) {
  // LINES는 MySQL 8 예약어라 별칭을 n_ 로 둔다
  const r = await one<{ n_lines: number; n_payments: number; n_cards: number }>(
    `SELECT (SELECT COUNT(*) FROM QUOTATION_LINE WHERE pro_num = ?) n_lines,
            (SELECT COUNT(*) FROM QUOTATION_PAYMENT WHERE pro_num = ?) n_payments,
            (SELECT COUNT(*) FROM CARD_USED WHERE event_num = ?) n_cards`,
    [proNum, proNum, proNum],
  );
  return { lines: Number(r?.n_lines ?? 0), payments: Number(r?.n_payments ?? 0), cards: Number(r?.n_cards ?? 0) };
}

export const deleteProject = (proNum: number) => exec("DELETE FROM fone_project WHERE pro_num = ?", [proNum]);

const FLAG = { manager: "confirm_manager", leader: "confirm_kuckjang", admin: "confirm_admin", ceo: "confirm_ceo" } as const;

export async function setProjectFlag(proNum: number, step: keyof typeof FLAG, actor: Member, reason = "") {
  await tx(async (c) => {
    await exec(`UPDATE fone_project SET ${FLAG[step]} = 'Y' WHERE pro_num = ?`, [proNum], c);
    await logApproval("project", proNum, proNum, step, actor, reason, c);
  });
}

export async function resetProjectFlags(proNum: number, actor: Member, reason = "") {
  await tx(async (c) => {
    await exec(
      "UPDATE fone_project SET confirm_manager='N', confirm_kuckjang='N', confirm_admin='N', confirm_ceo='N' WHERE pro_num = ?",
      [proNum],
      c,
    );
    await logApproval("project", proNum, proNum, "ceoCancel", actor, reason, c);
  });
}

/** 법인카드 등록 때 고르는 행사: 관리팀 승인 전 프로젝트 (옛 Client_m 285행) */
export const searchOpenProjects = (q: string) =>
  rows<Pick<Project, "pro_num" | "project_name" | "project_date">>(
    `SELECT pro_num, project_name, project_date FROM fone_project
     WHERE project_name LIKE ? AND (confirm_admin = 'N' OR confirm_admin IS NULL) ORDER BY pro_num DESC LIMIT 20`,
    [`%${q}%`],
  );

export async function logApproval(
  target: "project" | "payment",
  targetNum: number,
  proNum: number | null,
  action: string,
  actor: Member,
  reason: string,
  db: Db = pool(),
) {
  await exec(
    `INSERT INTO app_approval_log (target, target_num, pro_num, action, actor_id, actor_name, reason, created_at)
     VALUES (?,?,?,?,?,?,?,?)`,
    [target, targetNum, proNum, action, actor.neo_id, actor.neo_name, reason || null, nowKst()],
    db,
  );
}

export const approvalLog = (target: "project" | "payment", num: number) =>
  rows<{ action: string; actor_name: string; reason: string | null; created_at: string }>(
    "SELECT action, actor_name, reason, created_at FROM app_approval_log WHERE target = ? AND target_num = ? ORDER BY id ASC",
    [target, num],
  );

/** 법인카드 등록 때 고를 수 있는 행사: 내가 볼 수 있고 관리팀 승인 전인 프로젝트 */
export async function openProjectsFor(m: Member) {
  const w = where({}, m, "p");
  return rows<Pick<Project, "pro_num" | "project_name" | "project_date" | "project_edate">>(
    `SELECT p.pro_num, p.project_name, p.project_date, p.project_edate FROM fone_project p
     WHERE ${w.sql} AND (p.confirm_admin = 'N' OR p.confirm_admin IS NULL) ORDER BY p.pro_num DESC LIMIT 500`,
    w.params,
  );
}
