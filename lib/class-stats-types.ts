// 관리자 성적 통계 API 응답 타입과 화면용 요약 계산 (클라이언트 공용 — 서버 전용 모듈을 import 하지 않는다).
import type { HwLabels } from "./hw-labels";

export type AttendanceMark = "출석" | "지각" | "결석" | "";

/** 한 회차(날짜)의 반 전체 결과 */
export interface StatsRound {
  date: string;
  /** 답안 키로 자동 채점한 회차 (아니면 점수만 입력한 회차) */
  hasKey: boolean;
  /** 학생·학부모에게 공개된 회차 */
  published: boolean;
  /** 기출 회차 */
  pastExam: boolean;
  pastExamSchool: string;
  /** 응시 인원 (순위 제외 학생 포함) */
  participants: number;
  /** 평균·중앙값·최고·최저 — 순위 제외 학생은 빼고 계산 (학생 화면과 같다). 응시자가 없으면 null */
  avg: number | null;
  median: number | null;
  best: number | null;
  worst: number | null;
  /** 점수 분포 (SCORE_BUCKETS 순서, 응시자 전원) */
  distribution: number[];
  /** 출결별 학생 수 (기록이 없어도 다니는 학생은 테스트·과제로 판단해 센다) */
  present: number;
  late: number;
  absent: number;
  /** 과제 완료율 (두 칸, 입력된 칸만) 0~100. 입력이 없으면 null */
  hwRate: number | null;
}

/** 한 학생의 한 회차 기록 */
export interface StatsStudentRound {
  /** 100점 환산 점수. 미응시면 null */
  pct: number | null;
  /** 채점 점수 (소수 둘째 자리까지) */
  score: number | null;
  rank: number | null;
  /** 등수를 매긴 인원 */
  rankTotal: number;
  rankExcluded: boolean;
  rankExcludedReason: string;
  /**
   * 출결 — 테스트를 봤거나 과제 검사를 받았으면 출석 (지각은 기록대로). 기록도 테스트·과제도 없으면
   * 그날 반이 테스트·과제를 했을 때 결석 ("" = 판단할 근거 없음)
   */
  attendance: AttendanceMark;
  hwDone: number | null;
  hwSsen: number | null;
  /** 클리닉 현황 특이사항 */
  note: string;
}

export interface StatsStudent {
  id: string;
  name: string;
  school: string;
  grade: string;
  status: "재원" | "퇴원";
  /** 이 학기에 이 반으로 등록되어 있는지 (아니면 기록만 남은 학생) */
  enrolled: boolean;
  /** rounds 와 같은 순서. 기록이 없으면 null (다니는 기간에 반이 테스트·과제를 한 날은 결석 칸) */
  rounds: (StatsStudentRound | null)[];
}

export interface SubjectStats {
  subject: string;
  hwLabels: HwLabels;
  /** 날짜 오름차순 */
  rounds: StatsRound[];
  students: StatsStudent[];
}

/* ============================== 요약 계산 ============================== */
const mean = (xs: number[]) => xs.reduce((a, x) => a + x, 0) / xs.length;

/** 응시자가 한 명이라도 있는 회차 */
export const isTested = (r: StatsRound) => r.participants > 0;

/** 최근 흐름: 최근 이만큼의 회차를 그 이전과 비교한다 */
export const MOMENTUM_RECENT = 3;

export interface StudentSummary {
  /** 응시한 회차 수 */
  taken: number;
  /** 이 학생이 다닌 기간(첫 기록 이후)에 치른 회차 수 */
  held: number;
  avg: number | null;
  /** 응시한 회차들의 반 평균 대비 (점) */
  vsClass: number | null;
  best: number | null;
  /** 가장 최근 응시 회차 */
  latest: { index: number; pct: number } | null;
  /** 최근 점수 - 그 직전 응시 점수 */
  change: number | null;
  /** 평균 등수 — 등수를 매긴 회차들의 등수 평균 (소수 첫째 자리) */
  avgRank: number | null;
  /** 평균 등수의 인원 — 그 회차들의 평균 응시 인원 ("17명 중 8.3등") */
  rankOf: number | null;
  /** 평균 상위 % (등수 ÷ 인원) */
  topPct: number | null;
  /** 가장 최근 등수 */
  lastRank: { rank: number; total: number } | null;
  present: number;
  late: number;
  absent: number;
  hwRate: number | null;
  /**
   * 최근 흐름 — 최근 3회 '반 평균 대비 점수'의 평균에서 그 이전 평균을 뺀 값.
   * 시험마다 난이도가 달라도 반 평균 대비로 비교하므로 흐름만 남는다. 5회 이상 응시해야 계산한다.
   */
  momentum: number | null;
}

export function summarizeStudent(stats: SubjectStats, student: StatsStudent): StudentSummary {
  const first = student.rounds.findIndex((r) => r != null);
  let last = -1;
  student.rounds.forEach((r, i) => {
    if (r) last = i;
  });
  // 재원생은 앞으로 볼 회차까지, 그만둔 학생은 마지막 기록까지만 센다
  const until = student.status === "재원" && student.enrolled ? stats.rounds.length - 1 : last;
  const held =
    first < 0
      ? 0
      : stats.rounds.filter((r, i) => isTested(r) && i >= first && i <= until).length;

  const taken: { index: number; pct: number; avg: number | null; rank: number | null; total: number }[] = [];
  let present = 0;
  let late = 0;
  let absent = 0;
  const hw: number[] = [];
  student.rounds.forEach((r, i) => {
    if (!r) return;
    if (r.attendance === "출석") present += 1;
    else if (r.attendance === "지각") late += 1;
    else if (r.attendance === "결석") absent += 1;
    for (const v of [r.hwDone, r.hwSsen]) if (v != null) hw.push(v);
    if (r.pct != null) {
      taken.push({ index: i, pct: r.pct, avg: stats.rounds[i].avg, rank: r.rank, total: r.rankTotal });
    }
  });

  const pcts = taken.map((t) => t.pct);
  const relative = taken.filter((t) => t.avg != null).map((t) => t.pct - (t.avg as number));
  const ranked = taken.filter((t) => t.rank != null && t.total > 0);
  const lastTaken = taken[taken.length - 1];
  const prevTaken = taken[taken.length - 2];
  const lastRanked = ranked[ranked.length - 1];

  // 비교할 '그 이전'이 한 회뿐이면 우연에 좌우되므로 두 회 이상일 때만 낸다
  let momentum: number | null = null;
  if (relative.length >= MOMENTUM_RECENT + 2) {
    const recent = relative.slice(-MOMENTUM_RECENT);
    const before = relative.slice(0, -MOMENTUM_RECENT);
    momentum = Math.round(mean(recent) - mean(before));
  }

  return {
    taken: taken.length,
    held: Math.max(held, taken.length),
    avg: pcts.length ? Math.round(mean(pcts)) : null,
    vsClass: relative.length ? Math.round(mean(relative)) : null,
    best: pcts.length ? Math.max(...pcts) : null,
    latest: lastTaken ? { index: lastTaken.index, pct: lastTaken.pct } : null,
    change: lastTaken && prevTaken ? lastTaken.pct - prevTaken.pct : null,
    avgRank: ranked.length ? Math.round(mean(ranked.map((t) => t.rank as number)) * 10) / 10 : null,
    rankOf: ranked.length ? Math.round(mean(ranked.map((t) => t.total))) : null,
    topPct: ranked.length
      ? Math.round(mean(ranked.map((t) => ((t.rank as number) / t.total) * 100)))
      : null,
    lastRank: lastRanked ? { rank: lastRanked.rank as number, total: lastRanked.total } : null,
    present,
    late,
    absent,
    hwRate: hw.length ? Math.round(mean(hw) * 100) : null,
    momentum,
  };
}

export interface ClassSummary {
  /** 테스트를 치른 회차 수 */
  tested: number;
  /** 회차 평균들의 평균 */
  avg: number | null;
  latest: StatsRound | null;
  previous: StatsRound | null;
  /** 최근 회차 평균 - 직전 회차 평균 */
  change: number | null;
  /** 재원생의 응시율 평균 (응시 ÷ 다닌 기간의 회차) */
  participation: number | null;
  /** (출석 + 지각) ÷ 출결 기록 */
  attendanceRate: number | null;
  late: number;
  absent: number;
  /** 과제 완료율 [전체, 첫째 칸, 둘째 칸] */
  hwRate: [number | null, number | null, number | null];
  /** 재원생 수 */
  active: number;
}

export function summarizeClass(stats: SubjectStats): ClassSummary {
  const tested = stats.rounds.filter((r) => isTested(r) && r.avg != null);
  const latest = tested[tested.length - 1] ?? null;
  const previous = tested[tested.length - 2] ?? null;
  const active = stats.students.filter((s) => s.status === "재원" && s.enrolled);
  const rates = active
    .map((s) => summarizeStudent(stats, s))
    .filter((x) => x.held > 0)
    .map((x) => x.taken / x.held);

  let present = 0;
  let late = 0;
  let absent = 0;
  for (const r of stats.rounds) {
    present += r.present;
    late += r.late;
    absent += r.absent;
  }
  const marked = present + late + absent;

  const slots: number[][] = [[], []];
  for (const s of stats.students) {
    for (const r of s.rounds) {
      if (!r) continue;
      if (r.hwDone != null) slots[0].push(r.hwDone);
      if (r.hwSsen != null) slots[1].push(r.hwSsen);
    }
  }
  const pct = (xs: number[]) => (xs.length ? Math.round(mean(xs) * 100) : null);

  return {
    tested: tested.length,
    avg: tested.length ? Math.round(mean(tested.map((r) => r.avg as number))) : null,
    latest,
    previous,
    change:
      latest?.avg != null && previous?.avg != null ? latest.avg - previous.avg : null,
    participation: rates.length ? Math.round(mean(rates) * 100) : null,
    attendanceRate: marked ? Math.round(((present + late) / marked) * 100) : null,
    late,
    absent,
    hwRate: [pct([...slots[0], ...slots[1]]), pct(slots[0]), pct(slots[1])],
    active: active.length,
  };
}
