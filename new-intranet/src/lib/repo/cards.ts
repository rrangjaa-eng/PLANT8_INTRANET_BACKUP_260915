import { exec, nowKst, one, pool, rows, tx, type Db } from "../db";
import type { PoolConnection } from "mysql2/promise";
import { FormError } from "../form";
import { checkSeen } from "../fresh";
import { sameVer, verOf } from "../ver";
import { canSeeProject, isMgmt, teamOfSubteam, type Member } from "../roles";
import { activeSql, idIsSql, roleTeamSql, seeCardWhere, subteamIsSql, teamNameSql } from "../roleSql";
import { CARD_GENERAL, CARD_RETURN, cardEventOf, KIND_ALIAS } from "../cardKinds";
import { canEditCardUse, canReturnCardUse, LINE_STATUS, projectLocked, lineAmounts, type CardProject } from "../rules";
import { holdCard, resolveCategory } from "./masters";
import { reopenLeaderReview } from "./projects";
import { cmpYmd, dotOf, isoOf, parseYmd, yearInRange, yearOfDateSql } from "../dates";
import { looseOf, looseSql, orderRange, orderSql, sqlDate, sqlText, type Sort } from "../sort";

export type CardUse = {
  num: number;
  cate1_num: number | null;
  cate1_name: string | null;
  cate2_num: number | null;
  cate2_name: string | null;
  neo_team: string | null;
  neo_subteam: string | null;
  card_gbn: string | null;
  gubun: string | null;
  writer: string | null;
  writeID: string | null;
  event_num: number | null;
  event_tit: string | null;
  event_date: string | null;
  used_name: string | null;
  used_date: string | null;
  used_reason: string | null;
  used_remark: string | null;
  used_money: number | null;
  app_date: string | null;
};

// 구분 규칙은 cardKinds.ts 하나(브라우저 고르는 칸과 같이 쓴다). 여기서는 SQL 판만 만든다
export { CARD_GENERAL, KIND_ALIAS, kindOf } from "../cardKinds";
const lit = (v: string) => `'${v.replace(/'/g, "''")}'`;
/** kindOf 의 SQL 판 (검색·정렬). tests/role-sql.test.ts 가 같은 답인지 확인 */
export const kindSql = (col: string) =>
  `(CASE ${teamNameSql(col)} ${[...Object.entries(KIND_ALIAS), ...CARD_GENERAL.map((k) => [k, k])].map(([k, v]) => `WHEN ${lit(k)} THEN ${lit(v)}`).join(" ")} ELSE '' END)`;

export type CardFilter = {
  kind?: string; // event | 일반관리비 | 접대비
  /** 사용일의 해 (2026). 없거나 all 이면 모든 해 */
  year?: string;
  event_num?: string;
  team?: string;
  date_type?: string; // used_date | app_date
  start_date?: string;
  end_date?: string;
  search?: string;
  /** 업체·사용 내용 일부 */
  text?: string;
  /** 사용자 이름 */
  user?: string;
  /** 등록자 이름 */
  writer?: string;
  card?: string;
  /** "1" = 「내 행사 아님」으로 돌아와 프로젝트를 다시 골라야 하는 것만 (내가 등록한 것, 관리팀·대표는 모두) */
  returned?: string;
};

export type CardRow = CardUse & {
  /** 연결된 프로젝트가 지금 있으면 그 번호·담당 팀·공통 여부 (열람·수정 판단: rules.canSeeCardUse) */
  project_num: number | null;
  project_subteam: string | null;
  project_common: string | null;
  confirm_manager: string | null;
  confirm_kuckjang: string | null;
  confirm_admin: string | null;
  confirm_ceo: string | null;
  /** 연결된 프로젝트의 지금 이름·행사일 (행사 없는 사용이면 null) */
  project_name: string | null;
  project_date: string | null;
  /** 연결된 프로젝트의 등록자 아이디 */
  project_writeid: string | null;
  /** 「내 행사 아님」으로 돌아온 내역이면 돌려보낸 사람과 떼기 전 프로젝트 이름 */
  returned_by: string | null;
  returned_from: string | null;
};

/**
 * 사용일은 옛 자료가 "2026.09.01"(점), 한동안의 새 자료가 "2026-09-01"(줄표)로 섞여 있어
 * 점 형식으로 맞춰 비교한다. 행사 번호로 들어온 경우에도 다른 검색 조건을 함께 건다.
 */
function where(f: CardFilter, me: Member) {
  const w = ["1=1"];
  const p: unknown[] = [];
  if (f.event_num && /^\d{1,9}$/.test(f.event_num)) (w.push("A.event_num = ?"), p.push(Number(f.event_num)));
  const [from, to] = orderRange(parseYmd(f.start_date), parseYmd(f.end_date), cmpYmd);
  if (f.date_type === "app_date") {
    if (from) (w.push("A.app_date >= ?"), p.push(isoOf(from)));
    if (to) (w.push("A.app_date <= ?"), p.push(`${isoOf(to)} 23:59:59`));
  } else {
    const col = "REPLACE(REPLACE(A.used_date, '-', '.'), '/', '.')";
    if (from) (w.push(`${col} >= ?`), p.push(dotOf(from)));
    if (to) (w.push(`${col} <= ?`), p.push(dotOf(to)));
  }
  // 연도 칸: 사용일의 해. 날짜 기준을 「등록일」로 두어도 연도는 사용일로 본다
  if (f.year && /^\d{4}$/.test(f.year)) (w.push(`${yearOfDateSql("A.used_date")} = ?`), p.push(Number(f.year)));
  // 팀은 권한과 같은 식으로 견준다(「 기획1팀」·옛 「경영관리」로 적힌 내역도 고른 팀으로 나온다). 고르는 목록도 같은 식
  if (f.team) {
    const t = subteamIsSql("A.neo_subteam", f.team);
    (w.push(t.sql), p.push(...t.params));
  }
  // 행사명: 사용 내역에 복사해 둔 이름과 프로젝트의 지금 이름을 모두 본다 (등록 뒤 프로젝트 이름·번호가 바뀐 옛 자료가 있다)
  if (f.search) (w.push(`(${looseSql("A.event_tit")} OR ${looseSql("B.project_name")})`), p.push(looseOf(f.search), looseOf(f.search)));
  // 업체·사용 내용: 행사 없는 사용(일반관리비·접대비)도 글자로 찾을 수 있게
  if (f.text) (w.push(`(${looseSql("A.used_reason")} OR ${looseSql("A.used_remark")})`), p.push(looseOf(f.text), looseOf(f.text)));
  if (f.user) (w.push(`${teamNameSql("A.used_name")} = ?`), p.push(f.user.trim()));
  if (f.writer) (w.push(`${teamNameSql("A.writer")} = ?`), p.push(f.writer.trim()));
  if (f.card) (w.push("A.card_gbn = ?"), p.push(f.card));
  if (f.kind === "event") w.push(`${kindSql("A.gubun")} = ''`);
  else if (f.kind && (CARD_GENERAL as readonly string[]).includes(f.kind)) (w.push(`${kindSql("A.gubun")} = ?`), p.push(f.kind));
  if (f.returned === "1") {
    w.push("EXISTS (SELECT 1 FROM app_card_return R WHERE R.card_use_num = A.num)");
    if (!isMgmt(me)) {
      const mine = idIsSql("A.writeID", me.neo_id);
      (w.push(mine.sql), p.push(...mine.params));
    }
  }
  // 열람 범위: 규칙은 rules.canSeeCardUse 하나, SQL 판은 roleSql.seeCardWhere (목록·검색 칸 목록이 모두 이 where 를 쓴다)
  const see = seeCardWhere("A.", "B.", me);
  if (see) (w.push(see.sql), p.push(...see.params));
  return { sql: w.join(" AND "), params: p };
}

/**
 * 사용 내역 지문에 쓰는 칸. updateCardUse 가 저장하는 칸은 모두 여기 있어야 한다.
 * 빠진 것은 저장할 때 다른 칸에서 다시 만드는 칸뿐이다(tests/fresh.test.ts DERIVED). 예전엔 팀·대분류 이름이 빠져 있었다
 */
export const CARD_VER = ["cate1_num", "cate2_num", "cate1_name", "cate2_name", "card_gbn", "gubun", "neo_subteam", "event_num", "used_name", "used_date", "used_reason", "used_remark", "used_money"];

/** 목록 머리글 정렬: 칸 이름 → 정렬 식 (구분·카드는 화면에 보이는 이름으로) */
export const CARD_SORT: Record<string, string> = {
  kind: `COALESCE(NULLIF(${kindSql("A.gubun")}, ''), '행사')`,
  cate: `${sqlText("A.cate1_name")} ;; ${sqlText("A.cate2_name")}`,
  used: sqlDate("A.used_date"),
  company: sqlText("A.used_reason"),
  card: `COALESCE((SELECT MIN(K.card_name) FROM fone_card K WHERE K.card_num = A.card_gbn), ${sqlText("A.card_gbn")})`,
  writer: sqlText("A.writer"),
  user: sqlText("A.used_name"),
  // 화면에 보이는 값(프로젝트의 지금 행사일·이름, 없으면 복사해 둔 값)으로 정렬한다
  edate: `COALESCE(${sqlDate("B.project_date")}, ${sqlDate("A.event_date")})`,
  event: `COALESCE(${sqlText("B.project_name")}, ${sqlText("A.event_tit")})`,
  money: "A.used_money",
};

export async function listCardUses(f: CardFilter, me: Member, offset: number, limit: number, sort?: Sort) {
  const w = where(f, me);
  const list = await rows<CardRow>(
    `SELECT A.*, B.pro_num project_num, B.subteam project_subteam, B.common_project project_common,
            B.confirm_manager, B.confirm_kuckjang, B.confirm_admin, B.confirm_ceo, B.project_name, B.project_date, B.writeid project_writeid,
            T.returned_by, IF(T.card_use_num IS NULL, NULL, A.event_tit) returned_from
     FROM CARD_USED A LEFT JOIN fone_project B ON A.event_num = B.pro_num LEFT JOIN app_card_return T ON T.card_use_num = A.num
     WHERE ${w.sql} ORDER BY ${orderSql(sort, CARD_SORT, "A.app_date DESC, A.num DESC")} LIMIT ?, ?`,
    [...w.params, offset, limit],
  );
  const agg = await one<{ n: number; total: number }>(
    `SELECT COUNT(*) n, COALESCE(SUM(A.used_money),0) total FROM CARD_USED A LEFT JOIN fone_project B ON A.event_num = B.pro_num WHERE ${w.sql}`,
    w.params,
  );
  return { list, total: Number(agg?.n ?? 0), money: Number(agg?.total ?? 0) };
}

export const getCardUse = (num: number, db: Db = pool()) => one<CardUse>("SELECT * FROM CARD_USED WHERE num = ?", [num], db);

export type CardUseInput = {
  /** "" = 행사 사용(견적 줄이 함께 생김), 그 밖 = 일반관리비·접대비(행사·분류·견적 줄 없음) */
  gubun: string;
  cate1: number;
  cate2: number;
  cate1_text: string;
  cate2_text: string;
  neo_team: string;
  neo_subteam: string;
  card_gbn: string;
  /** 행사명·행사일 복사본은 받지 않는다: 저장할 때 잠근 프로젝트에서 만든다(lockCardProjects → cardEventOf) */
  event_num: number | null;
  writer: string; // 등록자 이름
};

/** 영수증 한 장: 사용일(점 형식)·사용자·업체·금액·사용 내용. 한 번에 등록해도 영수증마다 쓴 날과 쓴 사람이 다르다 */
export type CardItem = { used_date: string; used_name: string; reason: string; money: number; remark: string };

/**
 * 법인카드 사용 등록 (옛 cardused_insert): CARD_USED 한 행 + 같은 프로젝트의 견적 줄 한 행
 * (견적가 0, 실행가 = 사용 금액, 상태 '법카사용', card_num 으로 연결).
 */
type CardOwnerRow = { writeID: string | null; neo_subteam: string | null };
/** 카드 사용의 열람·수정 판단에 쓰는 프로젝트 칸(rules.CardProject)과 행사명·행사일 복사본을 만드는 칸(cardKinds.cardEventOf) */
type LockedProject = CardProject & { project_name: string | null; project_date: string | null };
const CARD_PROJECT_COLS = "project_name, project_date, writeid, subteam, common_project, confirm_manager, confirm_kuckjang, confirm_admin, confirm_ceo";
const NO_CATE = { cate1_name: "", cate2_name: "", cate1_align: null, cate2_align: null };

/**
 * 카드 사용이 붙는(붙어 있던) 프로젝트 행을 잠그고, 그사이 관리팀·대표 승인이 났으면 멈춘다 (
 * 화면에서 확인한 뒤 저장 전에 승인이 나면 승인 끝난 프로젝트의 실행가가 바뀌었다). 번호 순서로 잠가 교착을 피한다.
 * 잠그는 차례(decisions.md 「잠그는 차례」): 프로젝트 → 견적 줄 → 페이먼트 → 법인카드 사용. 고치기·지우기는 카드 행을
 * 프로젝트보다 먼저 잠그면 프로젝트를 먼저 잡는 승인·프로젝트 저장과 서로 기다리다 멈췄다.
 * 그래서 프로젝트를 다 잠근 뒤에 lockCard 로 카드 행을 잠그고, 그 행이 처음 본 행사에 그대로 붙어 있는지 다시 본다.
 * target: 저장한 뒤 카드가 붙어 있을 프로젝트. 화면에서 본 규칙(있는지, 내가 볼 수 있는지)을 잠근 행에 다시 적용하고, 잠근 행을 돌려준다.
 * 행사명·행사일 복사본은 이 행으로 만든다(예전엔 잠그기 전에 읽은 값을 적어, 그사이 바뀐 프로젝트 이름·행사일을 옛 값으로 되돌렸다)
 */
async function lockCardProjects<T extends CardOwnerRow & { event_num: number | null }>(
  nums: (number | null | undefined)[],
  conn: Db,
  opt: { target?: { num: number | null; me?: Member }; owner?: { me?: Member; lockCard: () => Promise<T> } } = {},
): Promise<{ card?: T; target?: LockedProject }> {
  const found = new Map<number, LockedProject | undefined>();
  for (const n of [...new Set(nums.map(Number).filter((x) => x > 0))].sort((a, b) => a - b)) {
    const p = await one<LockedProject>(`SELECT ${CARD_PROJECT_COLS} FROM fone_project WHERE pro_num = ? FOR UPDATE`, [n], conn);
    const isTarget = n === Number(opt.target?.num);
    // 붙일 행사가 그사이 지워졌으면 없는 행사에 카드·견적 줄이 생기지 않게 멈춘다
    if (!p && isTarget) throw new FormError("그사이 프로젝트가 삭제되었습니다. 화면을 새로 불러와 다른 프로젝트를 골라 주세요.");
    // 고른 뒤 저장 전에 다른 팀 프로젝트로 바뀌었으면 볼 수 없는 프로젝트에 붙이지 않는다(이름도 드러내지 않는다)
    if (p && isTarget && opt.target?.me && !canSeeProject(opt.target.me, p))
      throw new FormError("그사이 고른 프로젝트를 볼 권한이 없어졌습니다. 화면을 새로 불러와 다른 프로젝트를 골라 주세요.");
    // 지워진 프로젝트에 남은 옛 카드 사용은 지우거나 다른 프로젝트로 옮길 수 있게 둔다
    if (p && projectLocked(p))
      throw new FormError("그사이 관리팀·대표 승인이 난 프로젝트라 법인카드 사용을 바꿀 수 없습니다. 화면을 새로 불러와 확인해 주세요.");
    found.set(n, p);
  }
  const target = found.get(Number(opt.target?.num));
  if (!opt.owner) return { target };
  const card = await opt.owner.lockCard();
  const old = Number(card.event_num) > 0 ? Number(card.event_num) : null;
  // 카드 행을 잠그기 전에 다른 사람이 행사를 옮겼으면 잠근 프로젝트가 맞지 않는다
  if (old !== null && !found.has(old)) throw new FormError("그사이 내역이 바뀌어 고치거나 지울 수 없습니다. 화면을 새로 불러와 확인해 주세요.");
  // 원래 행사에서 그사이 승인요청이 올라갔으면 등록한 직원은 더 고치거나 지울 수 없다(화면에서 확인한 규칙을 잠근 행에 다시 적용).
  // 행사 없는 내역(일반관리비·접대비)도 잠근 카드 행으로 한 번 더 본다(그사이 사용 팀이 「대표」로 바뀐 경우)
  if (opt.owner.me && !canEditCardUse(opt.owner.me, card, old === null ? null : (found.get(old) ?? null)))
    throw new FormError(old === null
      ? "그사이 내역이 바뀌어 고치거나 지울 수 없습니다. 화면을 새로 불러와 확인해 주세요."
      : "그사이 프로젝트 승인요청이 올라가 이 내역을 바꿀 수 없습니다. 화면을 새로 불러와 확인해 주세요.");
  return { card, target };
}

/** 잠그기 전에 카드 사용이 붙은 행사만 읽는다(잠그지 않음). 잠근 뒤 lockCardProjects 가 같은지 다시 본다 */
async function peekCardEvent(num: number, conn: Db): Promise<number | null | undefined> {
  const r = await one<{ event_num: number | null }>("SELECT event_num FROM CARD_USED WHERE num = ?", [num], conn);
  return r ? r.event_num : undefined;
}

/**
 * 프로젝트에 붙은 카드 사용이 바뀌면 실행가가 바뀐다. 견적 항목을 고칠 때와 같이 팀장 승인을 푼다(projects.reopenLeaderReview, 결정 「고치면 승인 풀림」).
 * 카드 사용을 붙이고·고치고·옮기고·지우고·돌려보내는 저장이 모두 이것을 부른다. 하나라도 풀었으면 true
 */
async function reopenForCard(nums: (number | null | undefined)[], me: Member, what: string, conn: Db): Promise<boolean> {
  let reopened = false;
  for (const n of [...new Set(nums.map(Number).filter((x) => x > 0))].sort((a, b) => a - b))
    if (await reopenLeaderReview(n, me, `법인카드 ${what}`, conn)) reopened = true;
  return reopened;
}
/**
 * 카드 사용에 딸린 견적 항목: 카드 번호와 함께, 카드가 붙은(그래서 잠근) 프로젝트 안의 것만. 카드의 항목을 읽고·고치고·지우는 곳은 모두 이것으로 고른다.
 * 카드 번호만으로 고르면, 옛 자료가 어긋나 다른 프로젝트에 같은 번호의 항목이 있을 때 잠그지도 승인을 보지도 않은 그 프로젝트의 실행가가 바뀐다.
 * 다른 프로젝트에 남은 항목은 그대로 두고, 그 견적 화면에서 관리팀이 지운다(lineLock.isOrphanCardLine).
 */
const cardLineAt = (num: number, pros: (number | null | undefined)[]) => {
  const at = [...new Set(pros.map(Number).filter((n) => n > 0))];
  return { sql: `card_num = ? AND pro_num IN (${at.length ? at.map(() => "?").join(", ") : "NULL"})`, params: [num, ...at] };
};
/**
 * 카드 사용에 딸린 견적 항목의 지금 모습(프로젝트마다 따로). 저장 앞뒤가 같은 프로젝트는(사용일·메모만 고침, 떼어 낼 항목이 없던 옛 프로젝트) 내용이 바뀌지 않았다.
 * 카드 내역의 칸끼리 견주지 않는다: 항목이 없던 내역은 메모만 고쳐도 항목이 다시 생겨 실행가가 늘고, 옛 자료엔 항목과 카드 금액이 다른 것도 있다
 */
const cardLineState = async (at: ReturnType<typeof cardLineAt>, conn: Db) => {
  const by = new Map<number, string>();
  for (const r of await rows<{ pro_num: number }>(
    `SELECT pro_num, COALESCE(cate1_num, 0) c1, COALESCE(cate2_num, 0) c2, COALESCE(cate1_name, '') n1, COALESCE(cate2_name, '') n2,
            COALESCE(quo_expect, 0) + 0 e, COALESCE(quo_execute, 0) + 0 x, COALESCE(quo_company, '') co FROM QUOTATION_LINE WHERE ${at.sql} ORDER BY num`, at.params, conn))
    by.set(Number(r.pro_num), (by.get(Number(r.pro_num)) ?? "") + JSON.stringify(r));
  return by;
};

/** 카드 사용에 딸린 견적 항목 지우기. 돌려주는 값: 지운 것이 있는지. 없으면 실행가가 그대로라 팀장 승인을 풀지 않는다 */
const dropCardLines = async (num: number, proNum: number | null, conn: Db) => {
  const at = cardLineAt(num, [proNum]);
  return (await exec(`DELETE FROM QUOTATION_LINE WHERE ${at.sql}`, at.params, conn)).affectedRows > 0;
};

/** alsoDo: 같은 트랜잭션에서 할 일(변경 기록, 동시-16). 받는 것은 새 내역 번호들과 팀장 승인을 풀었는지 */
export async function insertCardUses(v: CardUseInput, items: CardItem[], me: Member, alsoDo?: (c: PoolConnection, ids: number[], reopened: boolean) => Promise<unknown>) {
  const writerId = me.neo_id;
  const general = v.gubun !== "";
  const now = nowKst();
  return tx(async (conn) => {
    const { target } = general ? {} : await lockCardProjects([v.event_num], conn, { target: { num: v.event_num, me } });
    const ev = cardEventOf(target);
    // 분류·카드는 잠그는 차례의 맨 끝(참조 자료)에 잡는다
    const c = general ? NO_CATE : await resolveCategory(v.cate1, v.cate2, v.cate1_text, v.cate2_text, conn);
    await holdCard(v.card_gbn, conn);
    const ids: number[] = [];
    for (const it of items) {
      const r = await exec(
        `INSERT INTO CARD_USED (cate1_num, cate1_name, cate1_align, cate2_num, cate2_name, cate2_align, neo_team, neo_subteam,
           card_gbn, gubun, writer, writeID, event_num, event_tit, event_date, used_name, used_date, used_reason, used_remark,
           used_money, app_date)
         VALUES (?,?,?,?,?,?,?,?,?,?, ?,?,?,?,?,?,?,?,?,?,?)`,
        [
          general ? null : v.cate1, c.cate1_name, c.cate1_align, general ? null : v.cate2, c.cate2_name, c.cate2_align, teamOfSubteam(v.neo_subteam), v.neo_subteam, v.card_gbn,
          v.gubun, v.writer, writerId, v.event_num, ev.event_tit, ev.event_date, it.used_name, it.used_date, it.reason, it.remark, it.money, now,
        ],
        conn,
      );
      ids.push(r.insertId);
      if (general) continue; // 일반관리비·접대비는 프로젝트 견적 줄을 만들지 않는다
      await insertCardLine(r.insertId, writerId, v, c, it.money, conn);
    }
    const reopened = !general && (await reopenForCard([v.event_num], me, "사용 추가", conn));
    if (alsoDo) await alsoDo(conn, ids, reopened);
    return ids;
  });
}

/** 카드 사용에 딸린 견적 항목 한 줄 (견적가 0, 실행가 = 사용 금액) */
const insertCardLine = (cardUseNum: number, writerId: string | null, v: CardUseInput, c: { cate1_name: string | null; cate2_name: string | null }, money: number, conn: Db) =>
  exec(
    `INSERT INTO QUOTATION_LINE (writeID, pro_num, cate1_num, cate2_num, cate1_name, cate2_name, quo_price, quo_soo, quo_day,
       quo_expect, quo_execute, quo_benefit, card_num, quo_company, quo_remark, pay_status, app_date)
     VALUES (?,?,?,?,?,?, 0,0,0,0, ?, ?, ?, ?, '카드사용', ?, ?)`,
    [writerId, v.event_num, v.cate1, v.cate2, c.cate1_name, c.cate2_name, money, cardLineBenefit(money), cardUseNum, v.card_gbn, LINE_STATUS.card, nowKst()],
    conn,
  );

/** 카드 사용 줄의 매출이익: 단가·수량·일수 0(견적가 0)에 실행가 = 사용 금액. 계산은 줄 금액 규칙 rules.lineAmounts 하나 */
const cardLineBenefit = (money: number) => lineAmounts({ price: 0, qty: 0, days: 0, execute: money }).benefit;

/**
 * seen: 화면을 열 때의 지문(verOf(c, CARD_VER)). 잠근 뒤 지금 내용과 같을 때만 저장하고, 저장 전 행을 돌려준다 (fresh.checkSeen)
 * alsoDo: 같은 트랜잭션에서 할 일(변경 기록, 동시-16). before 는 잠근 뒤 읽은 저장 전 모습
 */
export async function updateCardUse(num: number, seen: string, v: CardUseInput, it: CardItem, me?: Member, alsoDo?: (c: PoolConnection, before: CardUse, reopened: boolean) => Promise<unknown>): Promise<CardUse> {
  const general = v.gubun !== "";
  // READ COMMITTED: 줄 표를 card_num 으로 고치는 UPDATE 가 다른 프로젝트의 줄 추가·줄 저장까지 막지 않게(deleteCardUse 도 같다)
  return tx(async (conn) => {
    const peek = await peekCardEvent(num, conn);
    if (peek === undefined) throw new FormError("그사이 삭제된 내역입니다.");
    const lockCard = async () => {
      const r = await one<CardUse>("SELECT * FROM CARD_USED WHERE num = ? FOR UPDATE", [num], conn);
      if (!r) throw new FormError("그사이 삭제된 내역입니다.");
      return r;
    };
    // me 가 없으면(관리 쪽 호출) 같은 차례로 잠그되 등록자 검사만 건너뛴다
    const { card, target } = await lockCardProjects([peek, general ? null : v.event_num], conn, {
      target: { num: general ? null : v.event_num, me },
      owner: { me, lockCard },
    });
    const old = card!;
    // 고칠 수 있는 내역인지(lockCardProjects) 본 뒤에 지문을 본다(fresh.lockFresh 의 open 과 같은 차례)
    checkSeen(seen, old, CARD_VER);
    const ev = cardEventOf(target);
    const c = general ? NO_CATE : await resolveCategory(v.cate1, v.cate2, v.cate1_text, v.cate2_text, conn, { cate1: old.cate1_num, cate2: old.cate2_num });
    await holdCard(v.card_gbn, conn, old.card_gbn);
    await exec(
      `UPDATE CARD_USED SET cate1_num=?, cate1_name=?, cate1_align=?, cate2_num=?, cate2_name=?, cate2_align=?, neo_team=?, neo_subteam=?,
         card_gbn=?, writer=?, event_num=?, event_tit=?, event_date=?, used_name=?, used_date=?, used_reason=?, used_remark=?,
         used_money=? WHERE num = ?`,
      [
        general ? null : v.cate1, c.cate1_name, c.cate1_align, general ? null : v.cate2, c.cate2_name, c.cate2_align, teamOfSubteam(v.neo_subteam), v.neo_subteam, v.card_gbn, v.writer,
        v.event_num, ev.event_tit, ev.event_date, it.used_name, it.used_date, it.reason, it.remark, it.money, num,
      ],
      conn,
    );
    let reopened = false;
    if (!general) {
      const at = cardLineAt(num, [old.event_num, v.event_num]);
      const was = await cardLineState(at, conn);
      // 행사에 붙은 카드 사용은 늘 견적 항목 하나와 짝이다. 「내 행사 아님」으로 떼면서 지운 항목은 새 프로젝트에 다시 만든다
      const line = await one<{ num: number }>(`SELECT num FROM QUOTATION_LINE WHERE ${at.sql} ORDER BY num LIMIT 1`, at.params, conn);
      if (line) {
        await exec(
          `UPDATE QUOTATION_LINE SET pro_num=?, cate1_num=?, cate2_num=?, cate1_name=?, cate2_name=?, quo_price=0, quo_soo=0, quo_day=0,
             quo_expect=0, quo_execute=?, quo_benefit=?, quo_company=?, quo_remark='카드사용', pay_status=? WHERE num = ?`,
          [v.event_num, v.cate1, v.cate2, c.cate1_name, c.cate2_name, it.money, cardLineBenefit(it.money), v.card_gbn, LINE_STATUS.card, line.num],
          conn,
        );
        // 짝은 하나뿐이다: 두 프로젝트에 하나씩 있던 옛 자료면 옮긴 뒤 같은 사용이 두 번 더해지지 않게 나머지를 지운다
        await exec(`DELETE FROM QUOTATION_LINE WHERE ${at.sql} AND num <> ?`, [...at.params, line.num], conn);
      } else await insertCardLine(num, old.writeID, v, c, it.money, conn);
      await exec("DELETE FROM app_card_return WHERE card_use_num = ?", [num], conn);
      // 견적이 정말 바뀐 프로젝트만 팀장 승인을 푼다
      const now = await cardLineState(at, conn);
      if (me) reopened = await reopenForCard([old.event_num, v.event_num].filter((n) => was.get(Number(n)) !== now.get(Number(n))), me, "사용 수정", conn);
    }
    if (alsoDo) await alsoDo(conn, old, reopened);
    return old;
  }, undefined, { readCommitted: true });
}

/**
 * 돌려주는 값: 이번에 지웠으면 true, 그사이 다른 사람이 먼저 지웠으면 false.
 * 두 사람이 같은 내역을 함께 지우면 늦은 쪽은 지운 것이 없으므로 「삭제했습니다」·변경 기록을 남기지 않게 알린다.
 * seen: 지우기 단추가 있던 화면이 보여 준 지문(verOf(c, CARD_VER)). 그사이 다른 프로젝트로 옮겨졌거나 돌려보내졌거나 고쳐졌으면 멈춘다
 * (예전엔 번호만 보내, 옛 화면에서 지우면 다른 프로젝트로 옮겨 간 내역이 지워졌다)
 */
export async function deleteCardUse(num: number, seen: string, me?: Member, alsoDo?: (c: PoolConnection, before: CardUse, reopened: boolean) => Promise<unknown>): Promise<boolean> {
  return tx(async (conn) => {
    const peek = await peekCardEvent(num, conn);
    if (peek === undefined) return false; // 이미 지워짐
    const lockCard = async () => {
      const r = await one<CardUse>("SELECT * FROM CARD_USED WHERE num = ? FOR UPDATE", [num], conn);
      if (!r) throw new FormError("그사이 삭제된 내역입니다.");
      return r;
    };
    const before = (await lockCardProjects([peek], conn, { owner: { me, lockCard } })).card!;
    // 지울 수 있는 내역인지 본 뒤에 지문을 본다. 고치는 저장의 안내(STALE_SAVE)는 「내가 고친 칸을 다시 채웠다」는 말이라 지우기에는 따로 적는다
    if (!sameVer(seen, verOf(before, CARD_VER)))
      throw new FormError("이 화면을 연 뒤에 이 법인카드 사용 내역이 바뀌어 삭제하지 않았습니다. 화면을 새로 불러와 지금 내용과 프로젝트를 확인한 뒤 다시 삭제해 주세요.");
    const cut = await dropCardLines(num, before.event_num, conn);
    await exec("DELETE FROM app_card_return WHERE card_use_num = ?", [num], conn);
    await exec("DELETE FROM CARD_USED WHERE num = ?", [num], conn);
    const reopened = !!me && cut && (await reopenForCard([before.event_num], me, "사용 삭제", conn));
    if (alsoDo) await alsoDo(conn, before, reopened);
    return true;
  }, undefined, { readCommitted: true });
}

export type CardReturn = { pro_num: number; returned_at: string; returned_by: string };
/** 「내 행사 아님」으로 돌아온 내역이면 그 기록 */
export const getCardReturn = (num: number, db: Db = pool()) => one<CardReturn>("SELECT pro_num, returned_at, returned_by FROM app_card_return WHERE card_use_num = ?", [num], db);

/**
 * 「내 행사 아님」: 프로젝트에서 떼고(견적 항목 삭제, 행사 번호 비움) 붙인 사람이 다시 고르도록 표시를 남긴다. 떼기 전 행사명은 내역에 그대로 남는다.
 * proNum: 화면에서 본 프로젝트. 그사이 다른 프로젝트로 옮겨졌거나 이미 떼어졌으면 멈춘다.
 * alsoDo: 같은 트랜잭션에서 할 일(변경 기록). before 는 떼기 전 모습
 */
export async function returnCardUse(num: number, proNum: number, me: Member, alsoDo?: (c: PoolConnection, before: CardUse, reopened: boolean) => Promise<unknown>): Promise<CardUse> {
  return tx(async (conn) => {
    const moved = () => new FormError("그사이 이 프로젝트에서 빠졌거나 삭제된 내역입니다. 화면을 새로 불러와 확인해 주세요.");
    if (Number(await peekCardEvent(num, conn)) !== proNum) throw moved();
    let before: CardUse | undefined;
    await lockCardProjects([proNum], conn, { target: { num: proNum }, owner: { lockCard: async () => {
      before = await one<CardUse>("SELECT * FROM CARD_USED WHERE num = ? FOR UPDATE", [num], conn);
      if (!before || Number(before.event_num) !== proNum) throw moved();
      return before;
    } } });
    const p = await one<CardProject>(`SELECT ${CARD_PROJECT_COLS} FROM fone_project WHERE pro_num = ?`, [proNum], conn);
    if (!canReturnCardUse(me, before!, p ?? null)) throw new FormError("프로젝트 등록자만 관리팀·대표 승인 전까지 「내 행사 아님」으로 돌려보낼 수 있습니다.");
    const cut = await dropCardLines(num, proNum, conn);
    await exec("UPDATE CARD_USED SET event_num = NULL WHERE num = ?", [num], conn);
    await exec("REPLACE INTO app_card_return (card_use_num, pro_num, returned_at, returned_by) VALUES (?, ?, ?, ?)",
      [num, proNum, nowKst(), me.neo_name], conn);
    const reopened = cut && (await reopenForCard([proNum], me, `사용 ${CARD_RETURN}`, conn));
    if (alsoDo) await alsoDo(conn, before!, reopened);
    return before!;
  }, undefined, { readCommitted: true });
}

/** 「사용자」 칸에서 고르는 이름: 로그인할 수 있는 직원 */
export const cardUserNames = async () =>
  (await rows<{ t: string }>(`SELECT DISTINCT ${teamNameSql("M.neo_name")} t FROM fone_member M WHERE ${activeSql("M.")}`)).map((r) => r.t).filter(Boolean).sort((a, b) => a.localeCompare(b, "ko"));
/** 이 사람이 지난번에 등록한 카드번호 (새 등록 양식에 미리 골라 둔다) */
export async function lastCardOf(id: string): Promise<string | null> {
  const mine = idIsSql("writeID", id);
  return (await one<{ g: string | null }>(`SELECT card_gbn g FROM CARD_USED WHERE ${mine.sql} ORDER BY app_date DESC, num DESC LIMIT 1`, mine.params))?.g ?? null;
}

/** 이 프로젝트에 붙어 있는 법인카드 사용 내역 (견적 줄의 card_num 과 맞춰 보고, 삭제 단추의 지문 CARD_VER 을 만든다) */
export async function cardUsesForProject(proNum: number): Promise<Map<number, CardUse>> {
  return new Map((await rows<CardUse>("SELECT * FROM CARD_USED WHERE event_num = ?", [proNum])).map((r) => [Number(r.num), r]));
}

/** 법인카드 검색의 「사용한 팀」 목록: 이 사람이 볼 수 있는 사용 내역에 실제로 있는 팀만 */
export async function cardTeamOptions(me: Member): Promise<string[]> {
  const w = where({}, me);
  const list = await rows<{ t: string | null }>(
    `SELECT DISTINCT ${roleTeamSql("A.neo_subteam")} t FROM CARD_USED A LEFT JOIN fone_project B ON A.event_num = B.pro_num WHERE ${w.sql}`, w.params);
  return list.map((r) => r.t ?? "").filter(Boolean).sort((a, b) => a.localeCompare(b, "ko"));
}

/** 검색의 「연도」 목록: 내가 볼 수 있는 사용 내역에 사용일이 있는 해와 올해. 지금 고른 해(picked)는 없어도 넣는다 */
export async function cardYearOptions(me: Member, thisYear: number, picked?: string): Promise<string[]> {
  const w = where({}, me);
  const list = await rows<{ y: number | string | null }>(
    `SELECT DISTINCT ${yearOfDateSql("A.used_date")} y FROM CARD_USED A LEFT JOIN fone_project B ON A.event_num = B.pro_num WHERE ${w.sql}`, w.params);
  const ok = (y: string) => /^\d{4}$/.test(y) && yearInRange(Number(y));
  return [...new Set([...list.map((r) => String(r.y ?? "")), String(thisYear), picked ?? ""].filter(ok))].sort();
}

/** 검색 칸의 「사용자」·「등록자」 목록: 내가 볼 수 있는 사용 내역에 적힌 이름만 */
export const cardUserOptions = (me: Member) => cardNameOptions(me, "A.used_name");
export const cardWriterOptions = (me: Member) => cardNameOptions(me, "A.writer");
async function cardNameOptions(me: Member, col: "A.used_name" | "A.writer"): Promise<string[]> {
  const w = where({}, me);
  const list = await rows<{ t: string | null }>(
    `SELECT DISTINCT ${teamNameSql(col)} t FROM CARD_USED A LEFT JOIN fone_project B ON A.event_num = B.pro_num WHERE ${w.sql}`, w.params);
  return list.map((r) => r.t ?? "").filter(Boolean).sort((a, b) => a.localeCompare(b, "ko"));
}
