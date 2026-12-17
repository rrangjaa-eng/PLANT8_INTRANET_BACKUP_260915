/**
 * 예전 서버가 올린 덤프를 Cloud SQL 「가져오기」로 실행하기 전에 거르는 곳 (다른 분야 빈틈 S-01).
 *
 * 왜: 덤프는 예전 서버(EC2)가 업로드 열쇠로 올린 SQL 글이고, 가져오기는 그 글을 그대로 실행한다.
 * 예전 서버를 믿는 범위는 「예전 인트라넷 표의 자료」까지다. 예전 서버가 뚫리거나 손을 타도
 * 새 인트라넷 표(app_…)·다른 DB·계정·권한을 바꿀 수 없어야 한다.
 *
 * 규칙: mysqldump 가 내는 모양만 받는다. 하나라도 다르면 덤프 전체를 거절한다(12-17 결정: 그 회차 통째로 멈춤).
 *   - 기본 설정(SET, 세션 값만), CREATE DATABASE·USE(덤프의 원래 DB 이름만, to 로 바꿔 쓴다)
 *   - 표마다 DROP TABLE IF EXISTS / CREATE TABLE / LOCK TABLES … WRITE / ALTER TABLE … DISABLE·ENABLE KEYS / INSERT INTO … VALUES / UNLOCK TABLES
 *   - 표 이름은 DB 이름 없이 하나만(`a`.`b` 금지), app_ 로 시작하면 안 된다(새 인트라넷 표)
 *   - INSERT 의 값은 글자·숫자·NULL·16진수만(값 자리에 SELECT 같은 식이 오면 거절)
 *   - CREATE TABLE 은 InnoDB·MyISAM 만, 다른 표를 가리키는 말(SELECT·REFERENCES·LIKE·UNION 등) 금지
 *   - 트리거·루틴·이벤트·뷰(DELIMITER, /*!50003 …, /*!50001 …), GRANT·UPDATE·DELETE 등 그 밖의 문장은 모두 거절
 * 돌려주는 글은 문장만 다시 이어 붙인 것이다(주석은 뺀다). 자료 줄의 바이트는 그대로다(latin1 로 읽고 쓰므로).
 */

import { isAppTable } from "../src/lib/legacyTables";

export class DumpRejected extends Error {}

type Piece = { raw: string; skel: string };

/** 문장 나누기. 글자·식별자·주석 안의 ; 는 문장 끝이 아니다. skel 은 글자 값을 '?' 로 바꾼 모양이다 */
export function splitDump(sql: string): Piece[] {
  const out: Piece[] = [];
  let raw = "";
  let skel = "";
  let i = 0;
  const n = sql.length;
  let from = 0; // raw 에 아직 옮기지 않은 시작
  const flush = (to: number) => {
    raw += sql.slice(from, to);
    skel += sql.slice(from, to);
    from = to;
  };
  while (i < n) {
    const ch = sql[i];
    if (ch === "'" || ch === '"') {
      flush(i);
      let j = i + 1;
      for (;;) {
        if (j >= n) throw new DumpRejected("덤프 끝에서 글자 값이 닫히지 않았습니다");
        const c = sql[j];
        if (c === "\\") j += 2;
        else if (c === ch && sql[j + 1] === ch) j += 2;
        else if (c === ch) break;
        else j++;
      }
      raw += sql.slice(i, j + 1);
      skel += `${ch}?${ch}`;
      i = from = j + 1;
    } else if (ch === "`") {
      let j = i + 1;
      for (;;) {
        if (j >= n) throw new DumpRejected("덤프 끝에서 이름(`)이 닫히지 않았습니다");
        if (sql[j] === "`" && sql[j + 1] === "`") j += 2;
        else if (sql[j] === "`") break;
        else j++;
      }
      i = j + 1; // 이름은 raw·skel 에 그대로 둔다
    } else if (ch === "-" && sql[i + 1] === "-" && (i + 2 >= n || /\s/.test(sql[i + 2]))) {
      flush(i);
      const j = sql.indexOf("\n", i);
      i = from = j < 0 ? n : j + 1;
    } else if (ch === "#") {
      flush(i);
      const j = sql.indexOf("\n", i);
      i = from = j < 0 ? n : j + 1;
    } else if (ch === "/" && sql[i + 1] === "*") {
      const j = sql.indexOf("*/", i + 2);
      if (j < 0) throw new DumpRejected("덤프 끝에서 주석이 닫히지 않았습니다");
      if (sql[i + 2] === "!" || (sql[i + 2] === "M" && sql[i + 3] === "!")) {
        // 조건 주석은 MySQL 이 실행하는 글이다. 통째로 한 덩어리로 두고 checkComment 가 따로 본다
        i = j + 2;
      } else {
        flush(i);
        i = from = j + 2;
      }
    } else if (ch === ";") {
      flush(i);
      if (raw.trim()) out.push({ raw: raw.trim(), skel: skel.trim() });
      raw = skel = "";
      i = from = i + 1;
    } else i++;
  }
  flush(n);
  if (raw.trim()) throw new DumpRejected("덤프가 문장 끝(;) 없이 끝났습니다");
  return out;
}

const IDENT = "`(?:[^`]|``)+`";
const tableOf = (quoted: string) => quoted.slice(1, -1).replace(/``/g, "`");
function checkTable(quoted: string) {
  const name = tableOf(quoted);
  if (isAppTable(name)) throw new DumpRejected(`새 인트라넷 표(${name})를 건드리는 문장이 있습니다`);
}

/**
 * SET 문장 하나(조건 주석 안 또는 밖). 세션 값만, mysqldump 가 쓰는 변수와 값만 받는다.
 * 값까지 보는 까닭: SQL_MODE='NO_BACKSLASH_ESCAPES'·'ANSI_QUOTES' 나 SET NAMES gbk 같은 값은 뒤 문장의 글자 값이 어디서 끝나는지를 바꿔,
 * 여기서 글자로 본 것을 MySQL 이 명령으로 실행하게 만들 수 있다.
 */
const SAFE_CHARSET = /^(?:utf8mb4|utf8mb3|utf8|latin1|binary)$/i;
const SET_LITERAL: Record<string, (v: string) => boolean> = {
  TIME_ZONE: (v) => /^'[+-]\d{2}:\d{2}'$/.test(v) || v === "'SYSTEM'",
  UNIQUE_CHECKS: (v) => /^[01]$/.test(v),
  FOREIGN_KEY_CHECKS: (v) => /^[01]$/.test(v),
  SQL_NOTES: (v) => /^[01]$/.test(v),
  NOTE_VERBOSITY: (v) => /^[01]$/.test(v),
  SQL_MODE: (v) => v === "'NO_AUTO_VALUE_ON_ZERO'" || v === "''",
  CHARACTER_SET_CLIENT: (v) => SAFE_CHARSET.test(v),
};
export function setOk(stmt: string): boolean {
  const m = stmt.trim().match(/^SET\s+([\s\S]+)$/i);
  if (!m) return false;
  const items = m[1].split(",").map((x) => x.trim());
  return items.every((it) => {
    let x = it.match(/^NAMES\s+([A-Za-z0-9_]+)(?:\s+COLLATE\s+([A-Za-z0-9_]+))?$/i);
    if (x) return SAFE_CHARSET.test(x[1]) && (!x[2] || x[2].toLowerCase().startsWith(x[1].toLowerCase()));
    x = it.match(/^@([A-Za-z_]+)\s*=\s*@@([A-Za-z_]+)$/); // @OLD_X=@@X, @saved_cs_client = @@character_set_client
    if (x) return true;
    x = it.match(/^([A-Za-z_]+)\s*=\s*@([A-Za-z_]+)$/); // X=@OLD_X (되돌리기만)
    if (x) return x[2].toUpperCase() === `OLD_${x[1].toUpperCase()}` || (x[1].toUpperCase() === "CHARACTER_SET_CLIENT" && x[2] === "saved_cs_client");
    x = it.match(/^([A-Za-z_]+)\s*=\s*('[^'\\]*'|[A-Za-z0-9_]+)$/);
    if (x) return !!SET_LITERAL[x[1].toUpperCase()]?.(x[2]);
    return false;
  });
}
const VERSION = "/\\*M?!\\d+";

/** 조건 주석 /*!NNNNN … *\/ 하나. 받는 모양만 */
function checkComment(c: string) {
  if (/^\/\*M!999999\\- enable the sandbox mode \*\/$/.test(c)) return; // MariaDB 덤프 첫 줄
  const m = c.match(/^\/\*M?!\d+\s*([\s\S]*?)\s*\*\/$/);
  if (!m) throw new DumpRejected(`받지 않는 주석이 있습니다: ${c.slice(0, 40)}`);
  const body = m[1];
  if (setOk(body)) return;
  const keys = body.match(new RegExp(`^ALTER TABLE (${IDENT}) (?:DISABLE|ENABLE) KEYS$`));
  if (keys) return checkTable(keys[1]);
  if (/^IF NOT EXISTS$/i.test(body)) return;
  if (/^DEFAULT CHARACTER SET [A-Za-z0-9_]+(?: COLLATE [A-Za-z0-9_]+)?$/i.test(body)) return;
  if (/^DEFAULT ENCRYPTION='[NY]'$/i.test(body)) return;
  throw new DumpRejected(`받지 않는 주석이 있습니다: ${c.slice(0, 40)}`);
}

// INSERT 값 자리에 올 수 있는 낱말: 글자('?'), 숫자, NULL, 16진수, 글자 묶음 표시
const VALUE_TOKENS = /^(?:\s+|,|\(|\)|'\?'|"\?"|NULL|-?\d+(?:\.\d+)?(?:[eE][-+]?\d+)?|0x[0-9A-Fa-f]*|_binary|_utf8mb4|_latin1)+$/i;
const CREATE_BAD = /\b(?:SELECT|REFERENCES|FOREIGN|LIKE|UNION|INSERT_METHOD|CONNECTION|DATA\s+DIRECTORY|INDEX\s+DIRECTORY|TABLESPACE)\b/i;

/**
 * 덤프를 걸러 DB 이름을 from → to 로 바꾼 글을 돌려준다. 받지 않는 문장이 하나라도 있으면 DumpRejected.
 * 거절 메시지에는 자료 값이 들어가지 않게 문장 앞머리(이름까지)만 적는다.
 */
export function safeDump(sql: string, from: string, to: string): string {
  const pieces = splitDump(sql);
  const out: string[] = [];
  let dbLines = 0;
  for (const { raw, skel } of pieces) {
    const s = skel.replace(/\s+/g, " ");
    const head = s.slice(0, 60);
    // 조건 주석들을 먼저 본다(문장 안 어디에 있든)
    for (const c of skel.match(new RegExp(`${VERSION}[\\s\\S]*?\\*/`, "g")) ?? []) checkComment(c);
    if (!s.replace(new RegExp(`${VERSION}[\\s\\S]*?\\*/`, "g"), "").trim()) {
      // 조건 주석만 있는 문장(SET·ALTER … KEYS). 내용은 위에서 봤다
      out.push(raw);
      continue;
    }
    const db = s.match(new RegExp(`^CREATE DATABASE (?:${VERSION} IF NOT EXISTS ?\\*/ )?(${IDENT})((?: ${VERSION}[^*]*\\*/)*)$`));
    if (db) {
      if (tableOf(db[1]) !== from) throw new DumpRejected(`다른 DB(${tableOf(db[1])})를 만드는 문장이 있습니다`);
      out.push(raw.replace(/`(?:[^`]|``)+`/, `\`${to}\``));
      dbLines++;
      continue;
    }
    const use = s.match(new RegExp(`^USE (${IDENT})$`));
    if (use) {
      if (tableOf(use[1]) !== from) throw new DumpRejected(`다른 DB(${tableOf(use[1])})로 옮기는 문장이 있습니다`);
      out.push(`USE \`${to}\``);
      dbLines++;
      continue;
    }
    if (/^SET /i.test(s) && setOk(raw)) {
      out.push(raw);
      continue;
    }
    let m = s.match(new RegExp(`^DROP TABLE IF EXISTS (${IDENT})$`)) || s.match(new RegExp(`^LOCK TABLES (${IDENT}) WRITE$`));
    if (m) {
      checkTable(m[1]);
      out.push(raw);
      continue;
    }
    if (/^UNLOCK TABLES$/.test(s)) {
      out.push(raw);
      continue;
    }
    m = s.match(new RegExp(`^CREATE TABLE (${IDENT}) \\(([\\s\\S]*)\\)([^()]*)$`));
    if (m) {
      checkTable(m[1]);
      if (CREATE_BAD.test(m[2] + m[3]) || new RegExp(`${IDENT}\\s*\\.`).test(m[2])) throw new DumpRejected(`다른 표를 가리키는 표 정의가 있습니다: ${head}`);
      const engines = m[3].match(/ENGINE\s*=\s*\w+/gi) ?? [];
      if (engines.some((e) => !/=\s*(InnoDB|MyISAM)$/i.test(e))) throw new DumpRejected(`받지 않는 표 저장 방식이 있습니다: ${head}`);
      out.push(raw);
      continue;
    }
    m = s.match(new RegExp(`^INSERT INTO (${IDENT})(?: \\((?:${IDENT})(?:, ?(?:${IDENT}))*\\))? VALUES ([\\s\\S]*)$`));
    if (m) {
      checkTable(m[1]);
      if (!VALUE_TOKENS.test(m[2])) throw new DumpRejected(`자료 줄의 값 자리에 값이 아닌 식이 있습니다: ${head}`);
      out.push(raw);
      continue;
    }
    throw new DumpRejected(`받지 않는 문장이 있습니다: ${head}`);
  }
  if (!dbLines) throw new DumpRejected("덤프에서 DB 이름 줄(CREATE DATABASE·USE)을 찾지 못했습니다");
  return out.join(";\n") + ";\n";
}
