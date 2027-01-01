# 설명서 세 권이 함께 쓰는 것: 화면 그림 자르기와, 지금 어디에 입력하고 결재하는지 알리는 문장
import os, sys
import numpy as np
from PIL import Image

SHOTS = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'cap', 'shots')
OUT = sys.argv[1]
os.makedirs(os.path.join(OUT, 'img'), exist_ok=True)
used = {}

# 이 말은 여기에만 적고 세 권의 첫 쪽과 자주 묻는 질문이 함께 쓴다(화면의 말은 src/lib/siteNotesText.ts TRIAL_NOTE·TRIAL_STOP)
WHERE = '전환 전까지는 입력과 결재를 예전 인트라넷에서 합니다. <b>전환을 예약한 뒤에는 끝날 때까지 두 인트라넷 모두 입력과 결재를 멈춥니다.</b> 그때는 화면 위 안내도 바뀝니다.'


def quiet(im, at, wide=False):
    """자를 자리(0~1)에서 가장 가까운 빈 줄(wide 면 빈 칸). 화면이 조금 길어지거나 짧아져도 글자나 표의 칸이 반만 잘리지 않게 한다"""
    if at in (0, 1):
        return int(im.size[0 if wide else 1] * at)
    g = np.asarray(im.convert('L')).astype(int)
    g = g.T if wide else g
    y, H = int(len(g) * at), len(g)
    span = H // 25 if wide else H // 8
    edges = (np.abs(np.diff(g, axis=1)) > 6).sum(axis=1)
    lo, hi = max(0, y - span), min(H, y + span)
    # 가로는 상자 테두리와 일주일 칸의 세로줄(16)만 지나는 줄, 세로는 그 둘레에서 가장 빈 칸(표의 가로줄은 어느 칸에나 있다)
    ok = edges <= (edges[lo:hi].min() + 4 if wide else 20)
    runs, start = [], None
    for i in range(lo, hi):
        if ok[i] and start is None:
            start = i
        if start is not None and (not ok[i] or i == hi - 1):
            if i - start >= 12:
                runs.append((start + i) // 2)
            start = None
    if not runs:
        raise SystemExit('자를 빈 줄이 없습니다: %s' % at)
    return min(runs, key=lambda r: abs(r - y))


def img(name, crop=None, key=None):
    key = key or name
    if key not in used:
        im = Image.open(os.path.join(SHOTS, name + '.png')).convert('RGB')
        if crop:
            l, t, r, b = crop
            im = im.crop((0, quiet(im, t), im.size[0], quiet(im, b)))
            im = im.crop((quiet(im, l, True), 0, quiet(im, r, True), im.size[1]))
        if im.size[0] > 1500:
            im = im.resize((1500, round(im.size[1] * 1500 / im.size[0])), Image.LANCZOS)
        im.save(os.path.join(OUT, 'img', key + '.png'), optimize=True)
        used[key] = im.size
    return key, used[key]
