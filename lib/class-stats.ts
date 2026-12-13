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

/** 학생이 제출했거나 관리자가 직접 기록한 출결 */
function recordedAttendance(s: StatsSessionInput): AttendanceMark {
  if (!s.submitted && !s.attnAdmin) return "";
  const a = s.attendance ?? "";
  return a === "출석" || a === "지각" || a === "결석" ? a : "";
}

/**
 * 출결 — 학원은 '테스트를 봤거나 과제 검사를 받았으면 출석'으로 본다.
 * 지각은 기록대로 두고, 테스트·과제가 있으면 (결석으로 적혀 있어도) 출석, 없으면 기록대로.
 * 기록도 없으면 그날 반이 테스트나 과제 검사를 했을 때만 결석으로 본다.
 */
function resolveAttendance(
  recorded: AttendanceMark,
  attended: boolean,
  roundActive: boolean
): AttendanceMark {
  if (recorded === "지각") return "지각";
  if (attended) return "출석";
  if (recorded) return recorded;
  return roundActive ? "결석" : "";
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
  // 반이 테스트나 과제 검사를 한 회차 (기록이 없는 학생을 결석으로 셀 수 있는 날)
  const active: boolean[] = [];
  const rankTotals: number[] = [];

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

    const hw: number[] = [];
    for (const row of rows) {
      for (const v of [row.hwDone, row.hwSsen]) if (v != null) hw.push(Number(v));
    }
    const roundActive = scored.length > 0 || hw.length > 0;
    const scoredRows = new Set(scored.map((s) => s.row));
    const attendanceOf = (row: StatsSessionInput) =>
      resolveAttendance(
        recordedAttendance(row),
        scoredRows.has(row) || row.hwDone != null || row.hwSsen != null,
        roundActive
      );
    let present = 0;
    let late = 0;
    let absent = 0;
    for (const row of rows) {
      const a = attendanceOf(row);
      if (a === "출석") present += 1;
      else if (a === "지각") late += 1;
      else if (a === "결석") absent += 1;
    }
    active.push(roundActive);
    rankTotals.push(entries.filter((e) => !e.excluded).length);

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

  // 다니는 기간(첫 기록부터, 그만둔 학생은 마지막 기록까지)에 반이 테스트·과제를 한 날인데
  // 아무 기록이 없으면 결석이다 (테스트도 과제도 없었으므로).
  const students: StatsStudent[] = input.students.map((s) => {
    const list = studentRounds.get(s.id) ?? [];
    const first = list.findIndex((r) => r != null);
    let last = -1;
    list.forEach((r, i) => {
      if (r) last = i;
    });
    const until = s.status === "재원" && s.enrolled ? list.length - 1 : last;
    if (first >= 0) {
      for (let i = first; i <= until; i++) {
        if (list[i] || !active[i]) continue;
        list[i] = {
          pct: null,
          score: null,
          rank: null,
          rankTotal: rankTotals[i],
          rankExcluded: false,
          rankExcludedReason: "",
          attendance: "결석",
          hwDone: null,
          hwSsen: null,
          note: "",
        };
        rounds[i].absent += 1;
      }
    }
    return { ...s, rounds: list };
  });

  return { subject: input.subject, hwLabels: input.hwLabels, rounds, students };
}
