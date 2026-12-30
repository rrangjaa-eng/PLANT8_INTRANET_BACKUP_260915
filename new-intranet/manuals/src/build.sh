#!/usr/bin/env bash
# 사용설명서 세 권을 out/ 에 만든다. 사용: bash manuals/src/build.sh
# easy.py 는 차례에 쪽수를 적으므로 두 번 만든다. 첫 번에 나온 PDF 에서 장 제목이 있는 쪽을 찾아 pages.json 에 두고, 둘째 번에 그 쪽수를 쓴다.
set -euo pipefail
cd "$(dirname "$0")"; O=$PWD/out; mkdir -p "$O"; rm -f "$O/pages.json"
export NODE_PATH=${NODE_PATH:-$(npm root -g)}
( python3 gen.py "$O" && node pdf.js "$O" manual-mgmt ) & MGMT=$!
for turn in 1 2; do
  python3 easy.py "$O"; node pdf.js "$O" manual-plan manual-ceo
  python3 - "$O" <<'P'
import json, os, subprocess, sys
O, r = sys.argv[1], {}
for kind, f in (('기획팀용', 'manual-plan'), ('대표용', 'manual-ceo')):
    pages = subprocess.run(['pdftotext', '-layout', f'{O}/{f}.pdf', '-'], capture_output=True, text=True, check=True).stdout.split('\f')
    r[kind] = {i: next(n + 1 for n, t in enumerate(pages) if n and any(l.strip() == h for l in t.split('\n'))) for i, h in json.load(open(f'{O}/{kind}.toc.json'))}
    print(f, len(pages) - 1, r[kind])
if os.path.exists(O + '/pages.json') and json.load(open(O + '/pages.json')) != r:
    sys.exit('차례의 쪽수가 두 번째에 달라졌습니다. 다시 만들어 주세요')
json.dump(r, open(O + '/pages.json', 'w'), ensure_ascii=False)
P
done
wait $MGMT
