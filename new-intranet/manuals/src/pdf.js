const { chromium } = require('playwright'); const path = require('path');
(async () => { const dir = process.argv[2]; const b = await chromium.launch(); const p = await b.newPage();
  for (const [f, name] of [['manual-plan', '기획팀용'], ['manual-ceo', '대표용'], ['manual-mgmt', '관리팀용']]) {
    await p.goto('file://' + path.join(dir, f + '.html')); await p.emulateMedia({ media: 'print' });
    await p.pdf({ path: path.join(dir, f + '.pdf'), format: 'A4', printBackground: true, preferCSSPageSize: true, displayHeaderFooter: true, headerTemplate: '<span></span>',
      footerTemplate: `<div style="width:100%;font-size:8px;color:#777;padding:0 15mm;display:flex;justify-content:space-between;font-family:'Noto Sans CJK KR'"><span>PLANT8 인트라넷 수정본 사용설명서 · ${name}</span><span><span class="pageNumber"></span> / <span class="totalPages"></span></span></div>` });
  } await b.close(); })();
