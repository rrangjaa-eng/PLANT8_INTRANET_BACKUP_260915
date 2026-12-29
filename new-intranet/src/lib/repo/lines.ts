import { won } from "../money";
import { verOf } from "../ver";
import { OWN_GONE, ownMark } from "../formMatch";
import { exec, nowKst, one, rows, type Db, pool } from "../db";
import { dropOrder, lineOrderSql, lockProjectLines } from "./lineOrder";
import { adjustNoReasonSql, adjustPickedSql, adjustStatusOf, cardLineSql, LINE_STATUS, lineExpectSql, lineAmounts, lineCompanySql, lineFreeSql, lineRemarkSql, lineStatusSql, lineSumSql } from "../rules";
import { isFreeCate2 } from "../cateRules";
import { teamNameSql } from "../roleSql";
import { heldPartnerStopped, holdPartner, holdRefs, resolveCategory } from "./masters";
import { looseOf, looseSql, orderSql, sqlText, type Sort } from "../sort";

/** 줄 표에 저장된 칸 그대로 (잠그고 다시 읽는 곳·쓰기가 쓴다) */
export type LineRow = {
  num: number;
  pro_num: number;
  cate1_num: number | null;
  cate1_name: string | null;
  cate2_num: number | null;
  cate2_name: string | null;
  // 옛 자료에는 숫자 칸이 비어(NULL) 있는 줄이 있다
  quo_price: number | null;
  quo_soo: number | null;
  quo_day: number | null;
  quo_expect: number | null;
  quo_execute: number | null;
  quo_benefit: number | null;
  quo_company: string | null;
  quo_remark: string | null;
  app_date: string | null;
  card_num: number | null;
  writeID: string | null;
  pay_status: string | null;
};

/**
 * 화면에 내는 줄: 저장된 칸 + 사람이 읽는 업체·비고 글자. 줄을 읽는 함수(listLines·getLine·getLines)가 LINE_COLS 로 한 번 만든다.
 * 화면·인쇄는 quo_company·quo_remark 를 직접 보이지 않고 이 두 칸을 보인다(입력 칸의 기본값만 저장값).
 */
export type Line = LineRow & { company_text: string; remark_text: string };
/** 줄을 사람이 알아보는 이름: 「대분류 / 소분류 / 업체」 (변경 기록 제목·예전 인트라넷 수정 띠가 같이 쓴다) */
export const lineTitle = (l: Pick<Line, "cate1_name" | "cate2_name" | "quo_company"> | undefined) =>
  [l?.cate1_name, l?.cate2_name, l?.quo_company].map((x) => (x ?? "").trim()).filter(Boolean).join(" / ") || "견적 항목";

/**
 * 여러 줄을 한꺼번에 가리킬 때의 이름: 이름이 같은 줄이 둘 이상이면 견적가를 붙여 가린다. 견적가까지 같으면 몇 번째 항목인지 붙인다.
 */
export function lineTitles(list: readonly Line[]): Map<number, string> {
  const again = (names: readonly string[]) => new Set(names.filter((t, i) => names.indexOf(t) !== i));
  const plain = list.map(lineTitle), twice = again(plain);
  const priced = plain.map((t, i) => (twice.has(t) ? `${t} · 견적가 ${won(list[i].quo_expect)}` : t)), still = again(priced);
  return new Map(list.map((l, i) => [l.num, still.has(priced[i]) ? `${priced[i]} · ${i + 1}번째 항목` : priced[i]]));
}

export type LineFilter = { cate1?: string; cate2?: string; company?: string };

/** 페이먼트·견적 표 머리글 정렬 */
export const LINE_SORT: Record<string, string> = {
  cate1: sqlText("cate1_name"),
  cate2: sqlText("cate2_name"),
  price: "COALESCE(quo_price, 0)",
  qty: "COALESCE(quo_soo, 0)",
  day: "COALESCE(quo_day, 0)",
  expect: "COALESCE(quo_expect, 0)",
  execute: "COALESCE(quo_execute, 0)",
  // 매출이익은 화면 어디서나 견적가 − 실행가로 보인다 (lineBenefit). 정렬도 같은 값으로
  benefit: "(COALESCE(quo_expect, 0) - COALESCE(quo_execute, 0))",
  // 화면에 보이는 업체 글자(법인카드 줄은 「법인카드 7564」)와 같은 값으로 정렬한다
  company: sqlText(lineCompanySql()),
  // 화면에 보이는 상태(조정 줄 포함)와 같은 값으로 정렬한다
  status: lineStatusSql(),
};

/** 줄을 읽는 칸: 저장된 칸 + 보이는 업체·비고 글자. 비고의 하위 질의는 별칭 cu 라 WHERE·ORDER 의 칸 이름은 그대로 줄 표를 가리킨다 */
const LINE_COLS = `l.*, ${lineCompanySql("l.")} AS company_text, ${lineRemarkSql("l.")} AS remark_text`;

export async function listLines(proNum: number, f: LineFilter = {}, sort?: Sort, db: Db = pool()) {
  const w = ["pro_num = ?"];
  const p: unknown[] = [proNum];
  // 고르는 칸(usedCategories)은 이름이므로 이름으로만 거른다: 숫자를 번호로 보면 「2026」처럼 숫자로 적은 분류 이름이 다른 분류로 걸러진다
  if (f.cate1) (w.push(`${teamNameSql("cate1_name")} = ?`), p.push(f.cate1));
  if (f.cate2) (w.push(`${teamNameSql("cate2_name")} = ?`), p.push(f.cate2));
  if (f.company) (w.push(looseSql(lineCompanySql())), p.push(looseOf(f.company)));
  return rows<Line>(`SELECT ${LINE_COLS} FROM QUOTATION_LINE l WHERE ${w.join(" AND ")} ORDER BY ${orderSql(sort, LINE_SORT, lineOrderSql("l."))}`, p, db);
}

/** 여러 프로젝트의 항목 전부를 프로젝트마다 보이는 차례대로 (삭제 확인·지문·기록) */
export const linesOf = (proNums: number[], db: Db = pool()) =>
  rows<Line>(`SELECT ${LINE_COLS} FROM QUOTATION_LINE l WHERE l.pro_num IN (?) ORDER BY l.pro_num, ${lineOrderSql("l.")}`, [proNums], db);

export const getLine = (num: number, db: Db = pool()) => one<Line>(`SELECT ${LINE_COLS} FROM QUOTATION_LINE l WHERE num = ?`, [num], db);

export const getLines = (proNum: number, nums: number[], db: Db = pool()) =>
  nums.length
    ? rows<Line>(`SELECT ${LINE_COLS} FROM QUOTATION_LINE l WHERE pro_num = ? AND num IN (${nums.map(() => "?").join(",")}) ORDER BY ${lineOrderSql("l.")}`, [
        proNum,
        ...nums,
      ], db)
    : Promise.resolve([] as Line[]);

/** 이 프로젝트 줄에 쓰인 분류 (실행 견적 화면 거르개) */
export const usedCategories = (proNum: number) =>
  rows<{ cate1_name: string; cate2_name: string }>(
    "SELECT DISTINCT cate1_name, cate2_name FROM QUOTATION_LINE WHERE pro_num = ? AND (cate1_name <> '' OR cate2_name <> '')",
    [proNum],
  );

export type LineInput = {
  cate1: number;
  cate2: number;
  cate1_text: string;
  cate2_text: string;
  price: number;
  qty: number;
  days: number;
  execute?: number;
  company?: string;
  remark?: string;
  /** 「조정」을 골랐는가. 실행가가 마이너스면 고르지 않아도 조정 줄로 저장한다 */
  adjust?: boolean;
};

/**
 * 아직 페이먼트로 올리지 않은 줄(페이먼트등록·조정)만 상태를 새 값으로 바꾸는 SET 조각. 페이먼트에 묶인 줄(상태 칸이 '페이먼트등록'으로 남은 옛 줄 포함)·법카 줄의 상태는 그대로 둔다.
 * SET 맨 앞에 둔다(MySQL은 SET을 왼쪽부터 적용하므로 금액 칸을 바꾸기 전 상태로 가린다).
 */
const OPEN_STATUS_SET = `pay_status = CASE WHEN ${lineFreeSql("QUOTATION_LINE.")} THEN ? ELSE pay_status END`;

/** keep: 고치는 줄에 지금 적힌 분류·업체명(없어졌거나 사용 중지했어도 그대로 두기 허용, masters.resolveCategory·holdPartner) */
async function values(v: LineInput, db: Db, keep?: { cate1: number | null; cate2: number | null; company: string | null }) {
  const c = await resolveCategory(v.cate1, v.cate2, v.cate1_text.trim(), v.cate2_text.trim(), db, keep);
  await holdPartner(v.company ?? "", db, keep?.company);
  const a = lineAmounts({ price: v.price, qty: v.qty, days: v.days, execute: v.execute });
  return { c, a };
}

/**
 * 분류표에서 없어진 분류를 그대로 둔 채 다른 칸만 고치면, 이름을 찾을 곳이 없어 적혀 있던 분류 이름이 지워졌다. 그대로 둔 분류는 적혀 있던 이름을 지킨다.
 * 견적 항목과 법인카드 사용(repo/cards)이 함께 쓴다.
 */
export function keepCateNames<T extends { cate1_name: string; cate2_name: string }>(
  c: T, v: { cate1: number; cate2: number }, old: Pick<LineRow, "cate1_num" | "cate1_name" | "cate2_num" | "cate2_name">,
): T {
  const same1 = v.cate1 === Number(old.cate1_num ?? 0);
  const same2 = same1 && v.cate2 === Number(old.cate2_num ?? 0) && !isFreeCate2(v.cate2);
  return { ...c, cate1_name: c.cate1_name || (same1 ? old.cate1_name ?? "" : ""), cate2_name: c.cate2_name || (same2 ? old.cate2_name ?? "" : "") };
}

export async function insertLine(proNum: number, v: LineInput, writer: string, db: Db): Promise<number> {
  const { c, a } = await values(v, db);
  const r = await exec(
    `INSERT INTO QUOTATION_LINE (pro_num, cate1_num, cate1_name, cate2_num, cate2_name, quo_price, quo_soo, quo_day,
       quo_expect, quo_execute, quo_benefit, quo_company, quo_remark, writeID, app_date, pay_status)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      proNum, v.cate1, c.cate1_name, v.cate2, c.cate2_name, a.price, a.qty, a.days, a.expect, a.execute, a.benefit,
      (v.company ?? "").trim(), (v.remark ?? "").trim(), writer, nowKst(), adjustStatusOf(!!v.adjust, a.execute),
    ],
    db,
  );
  return r.insertId;
}

/** 복사한 결과. noReason: 사유가 없어 복사하지 않은 조정 항목의 번호, stoppedPartners: 사용 중지라 비운 업체명, stoppedCates: 사용 중지됐지만 그대로 복사한 분류 */
export type CopiedLines = { count: number; firstId: number; noReason: number[]; stoppedPartners: string[]; stoppedCates: string[] };
/** 사용 중지라 비웠거나 그대로 둔 것을 알리는 글(프로젝트 복사·항목 복사가 함께 쓴다). 없으면 빈 글자 */
export const copyStopNote = (r: Pick<CopiedLines, "stoppedPartners" | "stoppedCates">) =>
  (r.stoppedPartners.length ? ` 사용 중지한 업체(${r.stoppedPartners.join(", ")})의 항목은 업체명을 비웠으니 다시 적어 주세요.` : "") +
  (r.stoppedCates.length ? ` 사용 중지한 분류(${r.stoppedCates.join(", ")})의 항목은 분류를 다시 골라 주세요.` : "");

/**
 * 저장된 항목을 그대로 베껴 새 항목으로 넣는다(프로젝트 복사 = 법인카드 항목을 뺀 전부, 항목 복사 = 한 항목). 넣은 수와 첫 번호를 돌려준다.
 * 결재·페이먼트는 베끼지 않는다: 「조정」으로 저장된 것만 조정, 나머지는 페이먼트등록 상태로 시작한다. 견적가·매출이익은 다시 계산한다.
 * 넣는 차례가 새 항목의 등록 차례가 되므로, 바꿔 둔 순서대로 넣는다.
 * 조정 항목은 비고에 사유가 있어야 새로 만들 수 있다(rules.adjustReasonProblem). 사유 없는 옛 조정 항목은 복사하지 않고 그 번호를 noReason 으로 알린다: 부른 곳이 사용자에게 알린다.
 * 원본 프로젝트의 항목을 모두 번호 순으로 잠근 뒤(한 항목만 복사할 때도: 이어서 순서를 적으려고 전부 잠근다) 세고 베낀다: 세는 것과 베끼는 것 사이에 원본이 바뀌면 알린 수와 들어간 항목이 어긋난다.
 * 수량·일수가 빈 옛 항목은 1로 적는다(rules.countInput: 견적가를 그렇게 계산했다).
 * 복사한 것도 새 항목이다: 사용 중지한 업체는 업체명을 비워 다시 고르게 하고(stoppedPartners), 사용 중지한 분류는 비우면 항목이 무엇인지
 * 알 수 없으므로 그대로 두고 이름을 돌려준다(stoppedCates). 부른 곳이 copyStopNote 로 알린다. 부른 곳은 toPro 프로젝트를 잠그고 있어야 한다.
 */
export async function copyLines(from: { pro: number; num?: number }, toPro: number, writer: string, at: string, db: Db): Promise<CopiedLines> {
  const single = from.num !== undefined;
  const pick = `l.pro_num = ?${single ? " AND l.num = ?" : ""}`;
  const srcArgs = single ? [from.pro, from.num] : [from.pro];
  await lockProjectLines(from.pro, db);
  const noReason = (await rows<{ num: number }>(`SELECT l.num FROM QUOTATION_LINE l WHERE ${pick} AND NOT ${cardLineSql("l.")} AND ${adjustNoReasonSql("l.")} ORDER BY l.num`, srcArgs, db)).map((r) => Number(r.num));
  const r = await exec(
    `INSERT INTO QUOTATION_LINE (pro_num, cate1_num, cate1_name, cate1_align, cate2_num, cate2_name, cate2_align, quo_price, quo_soo, quo_day,
       quo_expect, quo_execute, quo_benefit, quo_company, quo_remark, writeID, app_date, pay_status)
     SELECT ?, l.cate1_num, l.cate1_name, l.cate1_align, l.cate2_num, l.cate2_name, l.cate2_align, l.quo_price, COALESCE(l.quo_soo, 1), COALESCE(l.quo_day, 1),
       ${lineExpectSql("l.")}, l.quo_execute, ${lineExpectSql("l.")} - COALESCE(l.quo_execute, 0), l.quo_company, l.quo_remark, ?, ?,
       CASE WHEN ${adjustPickedSql("l.")} THEN '${LINE_STATUS.adjust}' ELSE ? END
     FROM QUOTATION_LINE l WHERE ${pick} AND NOT ${cardLineSql("l.")} AND NOT ${adjustNoReasonSql("l.")} ORDER BY ${lineOrderSql("l.")}`,
    [toPro, writer, at, LINE_STATUS.registered, ...srcArgs],
    db,
  );
  // 방금 넣은 항목: 이 프로젝트는 잠겨 있어 다른 사람의 새 항목이 섞이지 않는다
  const made = r.affectedRows
    ? await rows<{ num: number; company: string; cate: string; off: number }>(
        `SELECT L.num, ${teamNameSql("L.quo_company")} company, CONCAT_WS(' > ', NULLIF(L.cate1_name, ''), NULLIF(L.cate2_name, '')) cate,
           EXISTS (SELECT 1 FROM app_cate_off O WHERE (O.level = 1 AND O.cate_id = L.cate1_num) OR (O.level = 2 AND O.cate_id = L.cate2_num)) off
         FROM QUOTATION_LINE L WHERE L.pro_num = ? AND L.num >= ?`,
        [toPro, r.insertId], db)
    : [];
  await holdRefs(db, { companies: made.map((x) => x.company) });
  const stoppedPartners: string[] = [];
  for (const name of [...new Set(made.map((x) => x.company ?? ""))].sort())
    if (await heldPartnerStopped(name, db)) {
      await exec("UPDATE QUOTATION_LINE SET quo_company = '' WHERE num IN (?)", [made.filter((x) => (x.company ?? "") === name).map((x) => x.num)], db);
      stoppedPartners.push(name);
    }
  const stoppedCates = [...new Set(made.filter((x) => Number(x.off)).map((x) => x.cate))].sort();
  return { count: r.affectedRows, firstId: r.insertId, noReason, stoppedPartners, stoppedCates };
}

declare const LOCKED: unique symbol;
/**
 * lineLock.lockLineForEdit 가 같은 트랜잭션에서 잠그고 다시 확인한 줄(프로젝트 승인·페이먼트 결재·지문).
 * 줄을 고치고 지우는 함수는 줄 번호 대신 이 값을 받는다: 확인을 건너뛴 쓰기는 타입 오류가 난다 (tests/no-bypass: 이 타입으로 바꾸는 곳은 lineLock.ts 하나).
 */
export type LockedLine = LineRow & { readonly [LOCKED]: true };

export async function updateLine(line: LockedLine, v: LineInput, writer: string, db: Db) {
  const num = line.num;
  // 저장할 때는 늘 계산값(견적가 = 단가×수량×일수, 매출이익 = 견적가 − 실행가). 옛 저장값을 되살리지 않는다
  const keep = { cate1: line.cate1_num, cate2: line.cate2_num, company: line.quo_company };
  const { c: found, a } = await values(v, db, keep);
  const c = keepCateNames(found, v, line);
  await exec(
    `UPDATE QUOTATION_LINE SET ${OPEN_STATUS_SET}, cate1_num=?, cate1_name=?, cate2_num=?, cate2_name=?, quo_price=?, quo_soo=?, quo_day=?,
       quo_expect=?, quo_execute=?, quo_benefit=?, quo_company=?, quo_remark=?, writeID=? WHERE num = ?`,
    [
      adjustStatusOf(!!v.adjust, a.execute), v.cate1, c.cate1_name, v.cate2, c.cate2_name, a.price, a.qty, a.days, a.expect, a.execute, a.benefit,
      (v.company ?? "").trim(), (v.remark ?? "").trim(), writer, num,
    ],
    db,
  );
}

/** 표에서 바로 고치기: 분류는 그대로 두고 금액·업체·비고만 바꾼다 */
export async function updateLineCells(
  line: LockedLine,
  v: { price: number; qty: number; days: number; execute: number; company: string; remark: string; adjust: boolean },
  writer: string,
  db: Db,
) {
  const num = line.num;
  const a = lineAmounts(v);
  await holdPartner(v.company, db, line.quo_company);
  await exec(
    `UPDATE QUOTATION_LINE SET ${OPEN_STATUS_SET}, quo_price=?, quo_soo=?, quo_day=?, quo_expect=?, quo_execute=?, quo_benefit=?, quo_company=?, quo_remark=?, writeID=?
     WHERE num = ?`,
    [adjustStatusOf(v.adjust, a.execute), a.price, a.qty, a.days, a.expect, a.execute, a.benefit, v.company.trim(), v.remark.trim(), writer, num],
    db,
  );
}

/** 줄 내용 지문에 쓰는 칸 (두 사람이 같은 줄을 고칠 때 덮어쓰기 막기) */
export const LINE_VER = ["cate1_num", "cate1_name", "cate2_num", "cate2_name", "quo_price", "quo_soo", "quo_day", "quo_execute", "quo_company", "quo_remark", "pay_status"];
/** 그룹페이먼트로 묶으려고 고를 때 본 것: 업체와 실행가. 고르는 칸의 data-of */
export const linePick = (l: Line | undefined) => verOf(l, ["quo_company", "quo_execute"]);
/** 이 저장으로 업체·실행가가 바뀐 항목들(formMatch.ownMark) */
export const ownLines = (saved: readonly (readonly [before: Line | undefined, after: Line | undefined])[]) =>
  ownMark(saved.flatMap(([a, b]) => (b ? [{ box: `line=${b.num}`, from: linePick(a), to: linePick(b) }] : [])));
/** 이 항목들을 페이먼트로 올렸다 */
export const ownBound = (lines: readonly Line[]) => ownMark(lines.map((l) => ({ box: `line=${l.num}`, from: linePick(l), to: OWN_GONE })));
/**
 * 결재자가 보는 견적 줄 내용(줄의 페이먼트 진행 상태는 뺌). 프로젝트 승인 지문(projects.projectSeen)과
 * 페이먼트 승인 지문(payments PAYMENT_BODY 의 body_lines)이 함께 쓴다.
 */
export const LINE_BODY = ["num", "quo_expect", ...LINE_VER.filter((k) => k !== "pay_status")];

/**
 * 여러 행의 내용 지문(SQL 식). 행 수·순서와 상관없이 잘리지 않게 행마다 해시해 더한다(GROUP_CONCAT 은 길이 한도에서 잘린다). 칸마다 따로 적는다(JSON 배열, ver.verOf 와 같은 까닭).
 * 페이먼트에 묶인 견적 항목(payments)과 프로젝트를 지울 때 함께 지워지는 것(projects)이 함께 쓴다
 */
export const rowSetSig = (cols: readonly string[]) => {
  const fp = `JSON_ARRAY(${cols.join(", ")})`;
  return `CONCAT(COUNT(*), ':', COALESCE(SUM(CRC32(${fp})), 0), ':', COALESCE(BIT_XOR(CAST(CONV(LEFT(SHA1(${fp}), 15), 16, 10) AS UNSIGNED)), 0))`;
};

/**
 * 삭제 단추의 지문에 쓰는 칸: 지우면 없어지는 저장값. 고치기·승인 지문(LINE_VER·LINE_BODY)과 따로 둔다.
 * 그 목록에는 저장된 견적가·매출이익과 이어진 카드 사용이 없어, 화면과 달라진 항목이 확인 없이 지워졌다.
 */
export const LINE_DELETE_VER = [...LINE_VER, "num", "pro_num", "quo_expect", "quo_benefit", "card_num"];

export async function deleteLine(line: LockedLine, db: Db) {
  await exec("DELETE FROM QUOTATION_LINE WHERE num = ?", [line.num], db);
  await dropOrder(line.num, db);
}

export async function setLineStatus(proNum: number, nums: number[], status: string, db: Db = pool()) {
  if (!nums.length) return;
  // 법인카드 줄은 페이먼트 결재로 상태가 바뀌지 않는다. 옛 페이먼트의 줄 번호 목록에 카드 줄이 섞여 있어도 「법카사용」을 지키려고 늘 뺀다
  await exec(
    `UPDATE QUOTATION_LINE SET pay_status = ? WHERE pro_num = ? AND num IN (${nums.map(() => "?").join(",")}) AND NOT ${cardLineSql()}`,
    [status, proNum, ...nums],
    db,
  );
}

export async function lineSums(proNum: number) {
  const r = await one<{ expect: number; execute: number }>(
    `SELECT ${lineSumSql("quo_expect")} expect, ${lineSumSql("quo_execute")} execute FROM QUOTATION_LINE WHERE pro_num = ?`,
    [proNum],
  );
  return { expect: Number(r?.expect ?? 0), execute: Number(r?.execute ?? 0) };
}
