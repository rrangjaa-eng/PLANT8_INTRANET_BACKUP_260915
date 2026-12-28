/**
 * 로그인 기록에 남기는 기기 이름(불편-34). 계정을 함께 쓰거나 공용 PC에 켜 둔 로그인을 가려 볼 만큼만 적는다: 「아이폰 · Safari」.
 * 브라우저가 보낸 글자(user-agent)를 그대로 남기지 않는다(누구나 아무 글자나 넣어 보낼 수 있고, 판 번호까지는 필요 없다).
 */
const DEVICES: [RegExp, string][] = [
  [/iPhone|iPod/i, "아이폰"],
  [/iPad/i, "아이패드"],
  [/Android.+Mobile/i, "안드로이드 휴대폰"],
  [/Android/i, "안드로이드 태블릿"],
  [/Windows/i, "윈도우 PC"],
  [/Macintosh|Mac OS X/i, "맥"],
  [/CrOS/i, "크롬북"],
  [/Linux/i, "리눅스 PC"],
];
// 앞에 있는 것부터 본다: 엣지·웨일·삼성 인터넷도 Chrome 을, 크롬도 Safari 를 함께 적어 보낸다
const BROWSERS: [RegExp, string][] = [
  [/KAKAOTALK/i, "카카오톡"],
  [/NAVER\(inapp/i, "네이버 앱"],
  [/Whale\//i, "웨일"],
  [/SamsungBrowser\//i, "삼성 인터넷"],
  [/Edg(e|A|iOS)?\//i, "엣지"],
  [/OPR\/|Opera/i, "오페라"],
  [/Firefox\/|FxiOS\//i, "파이어폭스"],
  [/Chrome\/|CriOS\//i, "크롬"],
  [/Safari\//i, "사파리"],
];
const find = (list: [RegExp, string][], ua: string) => list.find(([re]) => re.test(ua))?.[1];

export function deviceName(ua: string | null | undefined): string {
  const s = (ua ?? "").slice(0, 1000);
  return [find(DEVICES, s), find(BROWSERS, s)].filter(Boolean).join(" · ") || "알 수 없는 기기";
}
