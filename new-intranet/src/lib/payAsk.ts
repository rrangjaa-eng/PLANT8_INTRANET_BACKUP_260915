/**
 * 페이먼트 단추를 눌렀을 때 묻는 글. 어느 건인지 늘 적는다: 옆 줄을 잘못 누른 것을 알아채게.
 * 앞말(「…페이먼트를」)을 함께 쓰고 뒷말만 바꿔 붙여 「페이먼트를 승인요청을 취소하시겠습니까?」가 되던 것을, 동작마다 온전한 글로 만든다.
 * act: 단추 이름(rules.PAYMENT_ACTION_LABEL)
 */
export const payAsk = (company: string, won: string | number, act: string): string => {
  const what = `${company} ${won}원 페이먼트`;
  return act === "요청 취소" ? `${what}의 승인요청을 취소하시겠습니까?` : act === "삭제" ? `${what}를 삭제하시겠습니까?` : `${what}를 ${act} 하시겠습니까?`;
};
