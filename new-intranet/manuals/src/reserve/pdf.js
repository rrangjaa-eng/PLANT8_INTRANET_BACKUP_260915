// 「신규기능_리저브현황」 PDF 만들기. 사용: node manuals/src/reserve/pdf.js
const { chromium } = require('playwright'); const path = require('path');
(async () => { const b = await chromium.launch(); const p = await b.newPage();
  await p.goto('file://' + path.join(__dirname, 'index.html')); await p.emulateMedia({ media: 'print', colorScheme: 'light' });
  await p.pdf({ path: path.join(__dirname, '../../new-reserve.pdf'), printBackground: true, preferCSSPageSize: true, displayHeaderFooter: true, headerTemplate: '<span></span>',
    footerTemplate: `<div style="width:100%;font-size:8px;color:#777;padding:0 15mm;display:flex;justify-content:space-between;font-family:'Noto Sans CJK KR'"><span>PLANT8 인트라넷 수정본 · 신규기능_리저브현황</span><span><span class="pageNumber"></span> / <span class="totalPages"></span></span></div>` });
  await b.close(); })();
