// Parse a mysqldump file into JSON per table: {db, table, columns, rows[]}
const fs = require('fs');
const src = process.argv[2], out = process.argv[3];
const BS = String.fromCharCode(92); // backslash
const SQ = String.fromCharCode(39); // single quote
const txt = fs.readFileSync(src, 'utf8');
const lines = txt.split('\n');
let db = null, tables = {}, cur = null;
const colRe = /^\s+`([^`]+)`\s+/;
for (let i = 0; i < lines.length; i++) {
  const L = lines[i];
  let m;
  if ((m = L.match(/^-- Current Database: `([^`]+)`/))) { db = m[1]; continue; }
  if ((m = L.match(/^CREATE TABLE `([^`]+)`/))) { cur = { db, table: m[1], columns: [], rows: [], done: false }; tables[db + '.' + m[1]] = cur; continue; }
  if (cur && !cur.done) {
    if ((m = L.match(colRe)) && !/^\s+(PRIMARY|UNIQUE|KEY|CONSTRAINT|FULLTEXT)/.test(L)) cur.columns.push(m[1]);
    if (/^\) ENGINE/.test(L)) cur.done = true;
    continue;
  }
  if ((m = L.match(/^INSERT INTO `([^`]+)` VALUES /))) {
    const t = tables[db + '.' + m[1]]; if (!t) continue;
    const s = L.slice(m[0].length);
    let p = 0; const n = s.length;
    while (p < n) {
      while (p < n && s[p] !== '(') p++;
      if (p >= n) break;
      p++;
      const row = [];
      while (p < n) {
        while (s[p] === ' ') p++;
        if (s[p] === SQ) {
          p++; let buf = '';
          while (p < n) {
            const c = s[p];
            if (c === BS) {
              const d = s[p + 1];
              buf += d === 'n' ? '\n' : d === 'r' ? '\r' : d === 't' ? '\t' : d === '0' ? '\0' : d;
              p += 2; continue;
            }
            if (c === SQ) { if (s[p + 1] === SQ) { buf += SQ; p += 2; continue; } p++; break; }
            buf += c; p++;
          }
          row.push(buf);
        } else {
          let e = p; while (e < n && s[e] !== ',' && s[e] !== ')') e++;
          const tok = s.slice(p, e).trim();
          row.push(tok === 'NULL' ? null : (/^-?\d+(\.\d+)?$/.test(tok) ? Number(tok) : tok));
          p = e;
        }
        while (s[p] === ' ') p++;
        if (s[p] === ',') { p++; continue; }
        if (s[p] === ')') { p++; break; }
        break;
      }
      t.rows.push(row);
      while (p < n && s[p] !== '(' && s[p] !== ';') p++;
      if (s[p] === ';') break;
    }
  }
}
const summary = [];
for (const k of Object.keys(tables)) {
  const t = tables[k];
  const objs = t.rows.map(r => { const o = {}; t.columns.forEach((c, i) => o[c] = r[i]); return o; });
  fs.writeFileSync(out + '/' + k + '.json', JSON.stringify({ db: t.db, table: t.table, columns: t.columns, rows: objs }));
  summary.push(`${k.padEnd(50)} cols=${String(t.columns.length).padStart(3)} rows=${String(objs.length).padStart(6)}`);
}
console.log(summary.join('\n'));
