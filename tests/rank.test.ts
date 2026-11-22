import test from "node:test";
import assert from "node:assert/strict";
import {
  RANK_NOTE_MAX_LENGTH,
  classStats,
  normalizeRankNote,
  rankAmong,
  rankExcludedLabel,
} from "../lib/rank";

const cls = [
  { pct: 95 },
  { pct: 80 },
  { pct: 80 },
  { pct: 100, excluded: true }, // 일찍 가서 적게 본 학생 (남은 문항으로 100점 환산)
  { pct: 40 },
];

test("같은 점수는 같은 등수, 인원은 순위 대상만 센다", () => {
  assert.deepEqual(rankAmong({ pct: 95 }, cls), { rank: 1, total: 4 });
  assert.deepEqual(rankAmong({ pct: 80 }, cls), { rank: 2, total: 4 });
  assert.deepEqual(rankAmong({ pct: 40 }, cls), { rank: 4, total: 4 });
});

test("순위 제외 학생은 남의 등수를 밀어내지 않는다", () => {
  // 제외 학생(100점)이 섞여 있어도 95점이 1등
  assert.equal(rankAmong({ pct: 95 }, cls).rank, 1);
});

test("순위 제외 학생은 자기 등수가 없다", () => {
  assert.deepEqual(rankAmong({ pct: 100, excluded: true }, cls), {
    rank: null,
    total: 4,
  });
});

test("미응시는 등수가 없다", () => {
  assert.equal(rankAmong({ pct: null }, cls).rank, null);
  assert.equal(rankAmong({ pct: undefined }, cls).rank, null);
});

test("제외 학생이 없으면 예전 계산과 같다", () => {
  const all = [{ pct: 70 }, { pct: 90 }, { pct: 70 }];
  assert.deepEqual(rankAmong({ pct: 70 }, all), { rank: 2, total: 3 });
});

test("모두 순위 제외면 인원 0", () => {
  assert.deepEqual(
    rankAmong({ pct: 50, excluded: true }, [{ pct: 50, excluded: true }]),
    { rank: null, total: 0 }
  );
});

test("사유는 줄바꿈·공백을 정리하고 길이를 자른다", () => {
  assert.equal(normalizeRankNote("  일찍 가서\n테스트를   적게 봄 "), "일찍 가서 테스트를 적게 봄");
  assert.equal(normalizeRankNote(null), "");
  assert.equal(normalizeRankNote(undefined), "");
  assert.equal(normalizeRankNote("가".repeat(100)).length, RANK_NOTE_MAX_LENGTH);
});

test("등수 자리 문구", () => {
  assert.equal(rankExcludedLabel("일찍 가서 테스트를 적게 봄"), "순위 제외 · 일찍 가서 테스트를 적게 봄");
  assert.equal(rankExcludedLabel(""), "순위 제외");
  assert.equal(rankExcludedLabel("  "), "순위 제외");
  assert.equal(rankExcludedLabel(undefined), "순위 제외");
});

test("반 평균·최고·최저는 순위 제외 학생을 빼고 계산한다", () => {
  // cls: 95, 80, 80, (100 제외), 40 → 평균 73.75 → 74, 최고 95, 최저 40
  assert.deepEqual(classStats(cls), { avg: 74, best: 95, worst: 40 });
});

test("모두 순위 제외면 반 평균·최고는 없다", () => {
  assert.deepEqual(classStats([{ pct: 60, excluded: true }]), {
    avg: null,
    best: null,
    worst: null,
  });
  assert.deepEqual(classStats([]), { avg: null, best: null, worst: null });
});
