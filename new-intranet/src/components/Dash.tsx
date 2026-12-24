/**
 * 빈 값은 모든 칸에서 같은 「-」로(균형-03·16·24). 어떤 칸은 빈칸, 어떤 칸은 「-」나 「.」라 표가 들쭉날쭉했다.
 * 예전 인트라넷에서 가져온 자료는 빈칸 대신 「.」「-」를 적어 둔 것이 많아 그것도 빈 값으로 본다(저장된 값은 그대로 둔다).
 */
export const isBlank = (s: string | null | undefined) => /^[\s.\-]*$/.test(s ?? "");
export const orDash = (s: string | null | undefined) => (isBlank(s) ? <span className="empty-dash">-</span> : s);
