#!/bin/bash
# 사용설명서 그림 다시 찍기: 가짜 자료로 처음부터. 준비는 ../README.md.
cd "$(dirname "$0")" || exit 1
export NODE_PATH="${NODE_PATH:-$(npm root -g)}"
(cd ../../.. && npx tsx manuals/src/seed-fake.ts) || exit 1
rm -rf shots log_*.txt; mkdir shots
for s in build1 build2 build3 shots; do
  echo "=== $s"; timeout 900 node $s.js > log_$s.txt 2>&1 || { tail -20 log_$s.txt; echo "멈춤: $s"; exit 1; }
  tail -4 log_$s.txt
done
echo "그림 $(ls shots | wc -l)장"
