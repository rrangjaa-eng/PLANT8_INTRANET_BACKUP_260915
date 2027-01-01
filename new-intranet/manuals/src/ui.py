# 설명서가 실제 화면의 요소(단추·상태 표시·표·안내 띠)를 그대로 쓰게 src/app/globals.css 를 읽어 준다.
# 값을 옮겨 적으면 화면이 바뀔 때 설명서만 옛 모양으로 남으므로, 설명서를 만들 때마다 여기서 읽는다.
# 단추와 상태 표시의 클래스도 화면이 쓰는 것과 같다. tests/manual-src.test.ts 가 화면 코드에 있는 이름인지 본다.
# PC 화면에 맞는 @media 만 남긴다. @page 는 설명서가 따로 정한다(style.css).
import os, re

APP = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../src/app')


# 화면의 단추 가운데 보통 단추(.btn)가 아닌 것. 여기 없는 이름은 보통 단추다
PRIMARY = '검색|저장|등록|일괄 저장|입력한 항목 모두 등록|저장하고 승인요청|그룹페이먼트|요청|실행가·페이먼트 등록|업체 등록|프로젝트 등록|직원 등록|클라이언트 등록|사용 등록|일정 추가|계산서 등록|PO별 리저브 등록|공지 저장|페이먼트 저장|프로젝트 목록으로|메뉴 열기|로그인 하기'.split('|')
KIND = {**{t: 'btn primary' for t in PRIMARY}, '항목 추가': 'btn primary add', '조정 항목 추가': 'btn primary add', '승인': 'btn approve', '대표 승인': 'btn approve',
        '반려': 'btn danger', '대표 반려': 'btn danger', '취소': 'btn danger', '첨부 2': 'fv-open'}
TOP = ('로그아웃', '크게 보기')  # 위 띠의 단추는 테두리가 없는 글자다


# 목록 표 안에 있는 단추. 화면에서는 마우스를 올리기 전까지 글자만 표시되어, 문장에서는 「 」로 묶는다(모양은 아래 system_css 가 화면의 규칙에서 읽는다)
CELL = ('견적', '완료보고서', '복사', '사용 중지', '다시 사용', '요청', '실행가·페이먼트 등록')


def B(t, kind=None):
    """화면의 단추. 같은 이름이 화면마다 모양이 다르면 kind 로 그 화면의 것을 준다(예: 통합 검색의 「검색」은 보통 단추, 표 안의 글자 단추는 'cell')"""
    if t in TOP:
        return '<b>%s</b>' % t
    if kind != 'cell' and (kind or t not in CELL):
        return '<span class="%s">%s</span>' % (kind or KIND.get(t, 'btn'), t)
    return '「<span class="in-cell">%s</span>」' % t


def chip(kind, t):
    return '<span class="chip %s">%s</span>' % (kind, t)


CHIP = {**{t: 'yes' for t in ['예전 인트라넷 입력 없음', '승인', '완료']}, **{t: 'no' for t in ['대기', '미승인', '요청 전']}, **{t: 'info' for t in ['이월', '공통', 'PO 없음']},
        **{t: 'bad' for t in ['돌지 않음', '멈춘 것 같음', '예전 인트라넷 입력 있음']}, **{t: 'danger' for t in ['반려', '팀장 없음']},
        **{t: 'warn' for t in ['반영 전', '승인 뒤 추가']}}
GAP = ['실행가와 다름', '실행가 바뀜', '등록 계좌와 다름', '예금주 다름', '업체명 없음']
SIGN = {'계좌 바뀜': 'sub signs', '반려 뒤 바뀜': 'sub signs', '확인 필요': 'sub error'}  # 목록의 업체 이름 아래(PayCells), 업체 목록의 예금주 아래
PAY = {'페이먼트등록': 'btn small pay', '임시저장': 'btn small primary pay', '법카사용': 'btn small primary pay', '팀장승인요청중': 'btn small primary pay wait',
       **{t: 'btn small primary pay ok' for t in ['팀장승인', '관리팀승인', '대표승인']}, **{t: 'btn small primary pay bad' for t in ['팀장반려', '관리팀반려', '대표반려']}}


def mark(t):
    """화면이 그 글자에 쓰는 상태 표시. 모르는 글자면 멈춘다(짐작으로 모양을 정하지 않는다)"""
    if t in PAY:  # 실행가·페이먼트 등록 표의 「페이먼트」 칸
        return '<span class="lines-tbl"><span class="%s">%s</span></span>' % (PAY[t], t)
    if t == '조정':
        return '<span class="adjust-tag">조정</span>'
    if t in SIGN:
        return '<span class="%s">%s</span>' % (SIGN[t], t)
    if t in GAP:  # 표의 금액·업체 아래
        return '<span class="sub gap">%s</span>' % t
    return chip(CHIP[t], t)


def table(head, rows, cls=''):
    """화면의 표(.tbl-wrap). 글은 왼쪽(l), num 이면 뒤쪽 칸은 금액 칸(n)"""
    num = 2 if 'numr' in cls else len(head) - 1 if 'num3' in cls else 99
    k = lambda i: 'n' if i >= num else 'l'
    return ('<div class="tbl-wrap %s"><table><thead><tr>%s</tr></thead><tbody>%s</tbody></table></div>' % (cls, ''.join('<th class="%s">%s</th>' % (k(i), h) for i, h in enumerate(head)),
            ''.join('<tr>' + ''.join('<td class="%s">%s</td>' % (k(i), c) for i, c in enumerate(r)) + '</tr>' for r in rows)))


PC = 1440  # 설명서의 그림을 찍는 창 폭. 화면 규칙(@media)도 이 폭의 PC 화면 것만 남긴다


def _pc(query):
    """PC 화면에 맞는 @media 인가. 종이용(단추를 감춘다)과 휴대폰용은 아니다"""
    for q in query.split(','):
        if 'print' in q or 'reduce' in q or 'coarse' in q:
            continue
        if all(PC <= int(n) if k == 'max' else PC >= int(n) for k, n in re.findall(r'(max|min)-width:\s*(\d+)px', q)):
            return True
    return False


def _blocks(css, head, keep):
    """head 로 시작하는 묶음을 닫는 괄호까지 찾아, keep 이 참이면 속만 남기고 아니면 뺀다"""
    out, i = [], 0
    for m in re.finditer(head, css):
        if m.start() < i:
            continue
        depth, j = 1, m.end()
        while depth:
            depth += {'{': 1, '}': -1}.get(css[j], 0)
            j += 1
        out += [css[i:m.start()], css[m.end():j - 1] if keep(m.group(1)) else '']
        i = j
    return ''.join(out) + css[i:]


def system_css():
    css = re.sub(r'/\*.*?\*/', '', open(os.path.join(APP, 'globals.css'), encoding='utf8').read(), flags=re.S)
    css = _blocks(_blocks(css, r'@media([^{]*)\{', _pc), r'@page([^{]*)\{', lambda q: False)
    # 표 안 단추의 규칙(td .btn…)을 문장 속 단추에도 준다. 규칙이 없어지면 멈춘다
    blue = re.search(r'\ntd \.btn\.primary[^{]*\{([^}]*)\}', css)
    flat = re.search(r'\.m-cards tbody tr[^{]*td[^{]*\.btn:not\([^{]*\{( background: transparent[^}]*)\}', css)
    css += '\n.in-cell.in-cell.in-cell .btn.primary {%s}\n.in-cell.in-cell.in-cell.in-cell .btn {%s padding: 0; margin: 0; }' % (blue.group(1), flat.group(1))
    fonts = open(os.path.join(APP, 'fonts/pretendard.css'), encoding='utf8').read()
    here = os.path.realpath(os.path.join(APP, 'fonts'))
    return re.sub(r'url\((["\']?)\./', lambda m: 'url(%sfile://%s/' % (m.group(1), here), fonts) + '\n' + css


if __name__ == '__main__':
    print(system_css())
