/** 결재란 한 칸. at: 찍은 날(「2026.12.29」). 날짜를 아는 승인·요청만 있고, 모르는 옛 승인·반려·요청 전은 빈 글자 */
export type SignCell = { title: string; name: string; state: string; at: string };

/** 도장 안에 한 줄로 들어가는 이름 길이. 더 길면 도장 아래에 적는다 */
const IN_STAMP = 4;

/**
 * 결재란 칸의 내용: 날짜 도장(사용자 결정 12-30 「b도장 줄인 시안」, 지름 약 12mm). 화면 결재 칸과 인쇄본이 같이 쓴다.
 * 도장은 글자로만 그린다(그림 파일 없음): 복사·읽어 주기·흑백 인쇄에서도 상태·날짜·이름이 그대로 읽힌다.
 * 반려는 도장이 없다(12-30 결정): 이름과 「반려됨」 글자.
 */
export function Sign({ s }: { s: SignCell }) {
  if (!s.at) return s.name || s.state ? <>{s.name}<br />{s.state}</> : <>-</>;
  const short = [...s.name].length <= IN_STAMP;
  return (
    <>
      <span className="stamp"><span>{s.state}</span> <b>{s.at.slice(2)}</b> <span>{short ? s.name : ""}</span></span>
      {short ? null : <span className="stamp-name">{s.name}</span>}
    </>
  );
}
