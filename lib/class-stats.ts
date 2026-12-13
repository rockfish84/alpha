// 관리자 성적 통계 — 한 반의 회차별·학생별 집계. DB 를 읽지 않는 순수 계산이라
// 라우트(app/api/admin/stats)가 문서를 읽어 넘긴다. 점수는 학생 화면과 같은 규칙(lib/round-score.ts).
import { buildDistribution } from "./grading";
import { classStats, rankAmong } from "./rank";
import { readRoundSetup, scoreRound } from "./round-score";
import type { HwLabels } from "./hw-labels";
import type {
  AttendanceMark,
  StatsRound,
  StatsStudent,
  StatsStudentRound,
  SubjectStats,
} from "./class-stats-types";

/** 세션 문서 (date 는 "YYYY-MM-DD", student 는 id 문자열) */
export interface StatsSessionInput {
  student: string;
  date: string;
  submitted?: boolean;
  attnAdmin?: boolean;
  attendance?: string;
  hwDone?: number | null;
  hwSsen?: number | null;
  testScore?: number | null;
  testMaxOverride?: number | null;
  testAnswers?: unknown;
  testExcluded?: unknown;
  testIncluded?: unknown;
  rankExcluded?: boolean;
  rankExcludedReason?: string;
  adminNote?: string;
}

/** 회차 설정 문서 (date 는 "YYYY-MM-DD") */
export interface StatsConfigInput {
  date: string;
  questions?: unknown;
  answersPublished?: boolean;
  excludedQuestions?: unknown;
  maxScore?: number;
  pastExam?: boolean;
  pastExamSchool?: string;
}

export interface StatsStudentInput {
  id: string;
  name: string;
  school: string;
  grade: string;
  status: "재원" | "퇴원";
  enrolled: boolean;
}

function attendanceOf(s: StatsSessionInput): AttendanceMark {
  if (!s.submitted && !s.attnAdmin) return "";
  const a = s.attendance ?? "";
  return a === "출석" || a === "지각" || a === "결석" ? a : "";
}

function median(values: number[]): number | null {
  if (!values.length) return null;
  const xs = [...values].sort((a, b) => a - b);
  const mid = Math.floor(xs.length / 2);
  return xs.length % 2 ? xs[mid] : Math.round((xs[mid - 1] + xs[mid]) / 2);
}

export function buildSubjectStats(input: {
  subject: string;
  hwLabels: HwLabels;
  configs: StatsConfigInput[];
  sessions: StatsSessionInput[];
  students: StatsStudentInput[];
}): SubjectStats {
  const configByDate = new Map(input.configs.map((c) => [c.date, c]));
  const rowsByDate = new Map<string, StatsSessionInput[]>();
  for (const s of input.sessions) {
    rowsByDate.set(s.date, [...(rowsByDate.get(s.date) ?? []), s]);
  }
  // 기록이 하나라도 있는 날만 회차로 센다 (앞으로 올 클리닉 날짜는 빠진다)
  const dates = [...rowsByDate.keys()].sort();

  const rounds: StatsRound[] = [];
  const studentRounds = new Map<string, (StatsStudentRound | null)[]>(
    input.students.map((s) => [s.id, dates.map(() => null)])
  );

  dates.forEach((date, ri) => {
    const rows = rowsByDate.get(date) ?? [];
    const config = configByDate.get(date);
    const setup = readRoundSetup(config);
    const scored = scoreRound(rows, setup);
    // 순위 제외 학생은 등수·평균·최고·최저에서 빠지고, 분포에는 들어간다 (학생 화면과 같다)
    const entries = scored.map((s) => ({ pct: s.pct, excluded: !!s.row.rankExcluded }));
    const pool = entries.filter((e) => !e.excluded).map((e) => e.pct);
    const { avg, best, worst } = classStats(entries);
    const pastExam = !!config?.pastExam;

    let present = 0;
    let late = 0;
    let absent = 0;
    const hw: number[] = [];
    for (const row of rows) {
      const a = attendanceOf(row);
      if (a === "출석") present += 1;
      else if (a === "지각") late += 1;
      else if (a === "결석") absent += 1;
      for (const v of [row.hwDone, row.hwSsen]) if (v != null) hw.push(Number(v));
    }

    rounds.push({
      date,
      hasKey: setup.hasKey,
      published: setup.published,
      pastExam,
      pastExamSchool: pastExam ? String(config?.pastExamSchool ?? "").trim() : "",
      participants: scored.length,
      avg,
      median: median(pool),
      best,
      worst,
      distribution: buildDistribution(scored.map((s) => s.pct)),
      present,
      late,
      absent,
      hwRate: hw.length ? Math.round((hw.reduce((a, v) => a + v, 0) / hw.length) * 100) : null,
    });

    const scoredBy = new Map(scored.map((s) => [String(s.row.student), s]));
    for (const row of rows) {
      const list = studentRounds.get(String(row.student));
      if (!list) continue; // 계정이 지워진 학생 기록은 반 통계에만 들어간다
      const mine = scoredBy.get(String(row.student));
      const excluded = !!row.rankExcluded;
      const { rank, total } = rankAmong({ pct: mine?.pct ?? null, excluded }, entries);
      list[ri] = {
        pct: mine ? mine.pct : null,
        score: mine ? Math.round(mine.score * 100) / 100 : null,
        rank: mine ? rank : null,
        rankTotal: total,
        rankExcluded: excluded,
        rankExcludedReason: excluded ? (row.rankExcludedReason ?? "").trim() : "",
        attendance: attendanceOf(row),
        hwDone: row.hwDone ?? null,
        hwSsen: row.hwSsen ?? null,
        note: (row.adminNote ?? "").trim(),
      };
    }
  });

  const students: StatsStudent[] = input.students.map((s) => ({
    ...s,
    rounds: studentRounds.get(s.id) ?? [],
  }));

  return { subject: input.subject, hwLabels: input.hwLabels, rounds, students };
}
