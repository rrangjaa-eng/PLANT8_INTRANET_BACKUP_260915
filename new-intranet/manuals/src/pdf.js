// out/ 의 HTML 세 권을 PDF 로 만든다. 여백은 권마다 @page 가 정한다. 이름을 주면 그 권만 만든다(build.sh)
const { chromium } = require('playwright'); const path = require('path'); const noDate = require('./no-date');
const BOOKS = [['manual-plan', '기획팀용'], ['manual-ceo', '대표용'], ['manual-mgmt', '관리팀용']];
(async () => { const dir = path.resolve(process.argv[2]), only = process.argv.slice(3); const b = await chromium.launch();
  await Promise.all(BOOKS.filter(([f]) => !only.length || only.includes(f)).map(async ([f, name]) => {
    const p = await b.newPage();
    await p.goto('file://' + path.join(dir, f + '.html')); await p.emulateMedia({ media: 'print' });
    await p.pdf({ path: path.join(dir, f + '.pdf'), format: 'A4', printBackground: true, preferCSSPageSize: true, displayHeaderFooter: true, headerTemplate: '<span></span>', outline: true, tagged: true,
      footerTemplate: `<div style="width:100%;font-size:8px;color:#777;padding:0 ${f === 'manual-mgmt' ? 15 : 20}mm;display:flex;justify-content:space-between;font-family:'Noto Sans CJK KR'"><span>PLANT8 인트라넷 수정본 사용설명서 · ${name}</span><span><span class="pageNumber"></span> / <span class="totalPages"></span></span></div>` });
    noDate(path.join(dir, f + '.pdf'));
  })); await b.close(); })();
