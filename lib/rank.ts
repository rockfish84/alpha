// 회차 등수·반 평균·최고점 — "순위 제외" 학생 처리 (서버 전용 모듈을 import 하지 않음 → 클라이언트 공용).
// 순위 제외 학생(예: 일찍 가서 테스트를 적게 봄)은 성적 문자·점수 분포·문항별 정답률에는 그대로 들어가고,
// 등수와 반 평균·최고점에서는 빠진다. 자기 등수가 없고, 다른 학생의 등수·"N명" 에도 세지 않는다.

/** 순위 제외 사유 최대 길이 (성적 카드 한 줄·문자 한 줄에 들어갈 만큼) */
export const RANK_NOTE_MAX_LENGTH = 60;

/** 관리자가 적은 사유 → 저장할 값 (줄바꿈·연속 공백 정리, 길이 제한) */
export function normalizeRankNote(value: unknown): string {
  return String(value ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, RANK_NOTE_MAX_LENGTH);
}

export interface RankEntry {
  /** 100점 환산 점수 */
  pct: number;
  /** 순위 제외 학생인지 */
  excluded?: boolean;
}

/**
 * 그 회차의 내 등수와 순위 대상 인원.
 * 같은 점수는 같은 등수. 미응시(pct null)거나 순위 제외면 rank 는 null.
 */
export function rankAmong(
  mine: { pct: number | null | undefined; excluded?: boolean },
  all: RankEntry[]
): { rank: number | null; total: number } {
  const pool = all.filter((e) => !e.excluded).map((e) => e.pct);
  const my = mine.pct;
  const rank =
    my == null || mine.excluded ? null : pool.filter((p) => p > my).length + 1;
  return { rank, total: pool.length };
}

/**
 * 반 평균·최고·최저 (100점 환산). 순위 제외 학생은 빼고 계산한다.
 * 계산할 학생이 없으면 (모두 순위 제외) null.
 */
export function classStats(all: RankEntry[]): {
  avg: number | null;
  best: number | null;
  worst: number | null;
} {
  const pool = all.filter((e) => !e.excluded).map((e) => e.pct);
  if (!pool.length) return { avg: null, best: null, worst: null };
  return {
    avg: Math.round(pool.reduce((a, p) => a + p, 0) / pool.length),
    best: Math.max(...pool),
    worst: Math.min(...pool),
  };
}

/** 등수 자리에 대신 보여 줄 문구 — "순위 제외 · 일찍 가서 테스트를 적게 봄" */
export function rankExcludedLabel(reason: string | null | undefined): string {
  const r = (reason ?? "").trim();
  return r ? `순위 제외 · ${r}` : "순위 제외";
}
