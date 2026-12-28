"use client";
import { useState } from "react";

/**
 * 프로젝트 고르기 + 글자로 찾기.
 * 열린 프로젝트가 수십 개라 목록에서 눈으로 찾기 어렵다. 위 칸에 행사명이나 번호를 적으면 맞는 것만 남는다.
 * 띄어쓰기·대소문자는 가리지 않는다. 이미 고른 프로젝트는 찾는 글자와 맞지 않아도 목록에 남긴다.
 * 칸이 둘이라 감싼 이름표(label)는 첫 칸(찾는 칸)에만 붙는다. 저장되는 고르는 칸은 제 이름(label)을 따로 갖는다.
 */
export function ProjectPick({ name, options, defaultValue, required, empty, label = "프로젝트" }: {
  name: string;
  options: { value: string; label: string }[];
  defaultValue: string;
  required?: boolean;
  /** 아무것도 고르지 않았을 때의 첫 줄 */
  empty: string;
  /** 고르는 칸의 이름(화면 읽기용). 한 화면에 둘 이상이면 「발생 프로젝트」처럼 갈라 적는다 */
  label?: string;
}) {
  const [word, setWord] = useState("");
  const [picked, setPicked] = useState(defaultValue);
  const norm = (s: string) => s.replace(/\s+/g, "").toLowerCase();
  const w = norm(word);
  const shown = w ? options.filter((o) => o.value === picked || norm(o.label).includes(w)) : options;
  const hits = w ? shown.filter((o) => norm(o.label).includes(w)).length : options.length;
  return (
    <>
      <input
        type="search"
        value={word}
        onChange={(e) => setWord(e.target.value)}
        // 찾는 칸에서 Enter 를 눌러도 등록이 되어 버리지 않게 한다
        onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }}
        placeholder="행사명이나 번호로 찾기"
        aria-label="행사명이나 번호로 찾기"
        maxLength={100}
      />
      <select name={name} aria-label={label} value={picked} onChange={(e) => setPicked(e.target.value)} required={required}>
        <option value="">{w ? (hits ? `맞는 프로젝트 ${hits}개 중에서 고르기` : "맞는 프로젝트가 없습니다") : empty}</option>
        {shown.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </>
  );
}
