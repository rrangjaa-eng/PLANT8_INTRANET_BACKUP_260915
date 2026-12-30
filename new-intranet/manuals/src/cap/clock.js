// 그림 찍을 때만 쓰는 시계. 앱을 `NODE_OPTIONS="--require <이 파일>" MANUAL_CLOCK=<파일> npm start` 로 켜면, 그 파일에 적힌 날(예: 2026-12-31)을 오늘로 본다.
// 가짜 자료의 날짜가 정해져 있어, 다른 날에 찍어도 같은 그림이 나오게 한다. 파일이 비었거나 없으면 실제 오늘이다. DB 의 시각은 바꾸지 않는다.
const fs = require('fs');
const FILE = process.env.MANUAL_CLOCK, Real = Date, DAY = 86400000;
if (FILE && !Real.manualClock) {
  const real = Real.now.bind(Real);
  const day = ms => Math.floor((ms + 9 * 3600000) / DAY); // 한국 날짜
  let shift = 0, read = 0;
  const now = () => {
    const t = real();
    if (t - read > 200) { read = t; let s = ''; try { s = fs.readFileSync(FILE, 'utf8').trim(); } catch {} shift = s ? (Real.parse(s + 'T00:00:00Z') / DAY - day(t)) * DAY : 0; }
    return t + shift;
  };
  globalThis.Date = class Date extends Real { constructor(...a) { if (a.length) super(...a); else super(now()); } static now() { return now(); } };
  Object.assign(globalThis.Date, { parse: Real.parse, UTC: Real.UTC, manualClock: true }); // Next 는 Date 에 바로 달린 함수만 옮겨 쓴다
}
