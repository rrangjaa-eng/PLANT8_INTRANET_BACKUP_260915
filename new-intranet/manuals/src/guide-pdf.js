// 「신규기능」 안내 문서 PDF 만들기. 사용: node manuals/src/guide-pdf.js reserve|leave → manuals/new-<이름>.pdf
const { chromium } = require('playwright'); const path = require('path'); const noDate = require('./no-date');
const TITLES = { reserve: '신규기능_리저브', leave: '신규기능_연차' };
const name = process.argv[2];
if (!TITLES[name]) { console.error(`이름을 적어 주세요: ${Object.keys(TITLES).join(' | ')}`); process.exit(1); }
// 글꼴이 없으면 크로미움이 말없이 중국어 글꼴로 바꿔 그린다. 다른 컴퓨터에서 다시 만들어도 같은 모양이 나오게 멈춘다
if (!/NotoSansCJK/.test(require('child_process').execSync('fc-match "Noto Sans CJK KR"').toString())) { console.error('글꼴 Noto Sans CJK KR 이 없습니다: apt-get install fonts-noto-cjk'); process.exit(1); }
(async () => { const b = await chromium.launch(); const p = await b.newPage();
  await p.goto('file://' + path.join(__dirname, name, 'index.html')); await p.evaluate(() => document.fonts.ready); await p.emulateMedia({ media: 'print', colorScheme: 'light' });
  await p.pdf({ path: path.join(__dirname, `../new-${name}.pdf`), printBackground: true, preferCSSPageSize: true, displayHeaderFooter: true, headerTemplate: '<span></span>',
    footerTemplate: `<div style="width:100%;font-size:8px;color:#777;padding:0 15mm;display:flex;justify-content:space-between;font-family:'Noto Sans CJK KR'"><span>PLANT8 인트라넷 수정본 · ${TITLES[name]}</span><span><span class="pageNumber"></span> / <span class="totalPages"></span></span></div>` });
  noDate(path.join(__dirname, `../new-${name}.pdf`)); await b.close(); })();
