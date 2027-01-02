// PDF 문서 속성에 크로미움이 적는 작성일·수정일을 지운다(사용자 지시 2027-01-02: 설명서와 신규기능 문서에 작성 날짜를 표기하지 않는다).
// 같은 길이의 빈칸으로 바꿔 PDF 안의 위치 표가 어긋나지 않는다. 파일 하나만 지울 때: node manuals/src/no-date.js 파일.pdf …
const fs = require('fs');
const noDate = (f) => fs.writeFileSync(f, Buffer.from(fs.readFileSync(f, 'latin1').replace(/\/(?:CreationDate|ModDate) ?\(D:[^)]*\)/g, (m) => ' '.repeat(m.length)), 'latin1'));
module.exports = noDate;
if (require.main === module) process.argv.slice(2).forEach(noDate);
