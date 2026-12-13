import test from "node:test";
import assert from "node:assert/strict";
import {
  buildSubjectStats,
  type StatsConfigInput,
  type StatsSessionInput,
  type StatsStudentInput,
} from "../lib/class-stats";
import { summarizeClass, summarizeStudent } from "../lib/class-stats-types";
import type { TestQuestion } from "../lib/grading";

const Q = (no: number, answer: string, type: string, choices = 5): TestQuestion => ({
  no,
  part: 0,
  answer,
  points: 25,
  type,
  difficulty: "",
  choices,
});
// 4문항 × 25점 (4번은 단답형)
const KEY = [Q(1, "1", "인수분해"), Q(2, "2", "인수분해"), Q(3, "3", "복소수"), Q(4, "7", "복소수", 0)];
const ALL_RIGHT = { "1": "1", "2": "2", "3": "3", "4": "7" };

const stu = (id: string, extra: Partial<StatsStudentInput> = {}): StatsStudentInput => ({
  id,
  name: id,
  school: "",
  grade: "고1",
  status: "재원",
  enrolled: true,
  ...extra,
});
const row = (student: string, date: string, extra: Partial<StatsSessionInput> = {}): StatsSessionInput => ({
  student,
  date,
  submitted: true,
  attendance: "출석",
  ...extra,
});

function build(
  configs: StatsConfigInput[],
  sessions: StatsSessionInput[],
  students: StatsStudentInput[] = ["A", "B", "C", "D"].map((id) => stu(id))
) {
  return buildSubjectStats({
    subject: "대수",
    hwLabels: ["교재", "부교재"],
    configs,
    sessions,
    students,
  });
}

const D1 = "2026-09-05";
const keyed = (date: string, extra: Partial<StatsConfigInput> = {}): StatsConfigInput => ({
  date,
  questions: KEY,
  maxScore: 100,
  ...extra,
});

test("회차 평균·중앙값·최고·최저는 순위 제외 학생을 빼고, 분포·응시 인원에는 넣는다", () => {
  const stats = build(
    [keyed(D1)],
    [
      row("A", D1, { testAnswers: ALL_RIGHT }), // 100
      row("B", D1, { testAnswers: { "1": "1", "2": "2", "3": "9", "4": "5" } }), // 50
      row("C", D1, {
        testAnswers: { "1": "1", "2": "9", "3": "9", "4": "9" }, // 25
        rankExcluded: true,
        rankExcludedReason: " 일찍 감 ",
      }),
    ]
  );
  const [r] = stats.rounds;
  assert.equal(r.participants, 3);
  assert.deepEqual([r.avg, r.median, r.best, r.worst], [75, 75, 100, 50]);
  assert.deepEqual(r.distribution, [1, 0, 1, 0, 1]);

  const [A, B, C, D] = stats.students;
  assert.deepEqual([A.rounds[0]?.pct, A.rounds[0]?.rank, A.rounds[0]?.rankTotal], [100, 1, 2]);
  assert.deepEqual([B.rounds[0]?.pct, B.rounds[0]?.rank], [50, 2]);
  assert.equal(C.rounds[0]?.pct, 25);
  assert.equal(C.rounds[0]?.rank, null);
  assert.equal(C.rounds[0]?.rankExcludedReason, "일찍 감");
  assert.equal(D.rounds[0], null); // 그날 기록 없음
});

test("점수만 입력한 회차는 학생별 만점까지 반영해 100점으로 환산한다", () => {
  const D2 = "2026-09-12";
  const stats = build(
    [
      { date: D2, maxScore: 100 },
      keyed("2026-12-19"), // 기록이 없는 날은 회차로 세지 않는다
    ],
    [
      row("A", D2, { testScore: 80 }),
      row("B", D2, { testScore: 45, testMaxOverride: 50 }), // 90
      row("C", D2, { attendance: "결석" }),
      row("D", D2, { testScore: 60 }),
    ]
  );
  assert.equal(stats.rounds.length, 1);
  const [r] = stats.rounds;
  assert.equal(r.hasKey, false);
  assert.deepEqual([r.avg, r.median, r.best, r.worst, r.participants], [77, 80, 90, 60, 3]);
  assert.deepEqual(r.distribution, [1, 1, 1, 0, 0]);
  const [A, B, C, D] = stats.students.map((s) => s.rounds[0]);
  assert.deepEqual([B?.pct, B?.score, B?.rank], [90, 45, 1]);
  assert.deepEqual([A?.rank, D?.rank, D?.rankTotal], [2, 3, 3]);
  assert.deepEqual([C?.pct, C?.rank, C?.attendance], [null, null, "결석"]);
});

test("답안 키가 있는 회차에서는 답안 없이 점수만 있는 기록을 응시로 치지 않는다 (학생 화면과 같음)", () => {
  const stats = build(
    [keyed(D1)],
    [row("A", D1, { testAnswers: ALL_RIGHT }), row("B", D1, { testScore: 70 })]
  );
  assert.equal(stats.rounds[0].participants, 1);
  assert.equal(stats.students[1].rounds[0]?.pct, null);
});

test("기출·비공개 회차도 관리자 통계에 들어간다 (학생 화면은 비공개 회차를 숨긴다)", () => {
  const D2 = "2026-09-12";
  const D3 = "2026-09-19";
  const stats = build(
    [
      keyed(D1),
      keyed(D2, { pastExam: true, pastExamSchool: " 유성고 " }),
      keyed(D3, { answersPublished: false }),
    ],
    [
      row("A", D1, { testAnswers: ALL_RIGHT }),
      row("A", D2, { testAnswers: ALL_RIGHT }),
      row("B", D2, { testAnswers: { "1": "1", "2": "2" } }),
      row("A", D3, { testAnswers: { "1": "1", "2": "9", "3": "9", "4": "9" } }),
    ]
  );
  const [r1, r2, r3] = stats.rounds;
  assert.deepEqual([r1.published, r1.pastExam, r1.pastExamSchool], [true, false, ""]);
  assert.deepEqual([r2.pastExam, r2.pastExamSchool, r2.avg, r2.participants], [true, "유성고", 75, 2]);
  assert.deepEqual([r3.published, r3.participants, r3.avg], [false, 1, 25]);
  assert.deepEqual(
    stats.students[0].rounds.map((r) => r?.pct),
    [100, 100, 25]
  );
});

test("반 전체 제외 문항은 푼다고 표시한 학생만 채점에 넣는다", () => {
  const A_WRONG4 = { "1": "1", "2": "2", "3": "3", "4": "9" }; // 4번만 틀림
  const sessions = (included: string[]) => [
    row("A", D1, { testAnswers: A_WRONG4, testIncluded: included }),
    row("B", D1, { testAnswers: { "1": "1", "2": "2", "3": "9", "4": "7" } }),
    row("D", D1, { testAnswers: { "1": "1" } }),
  ];
  const config = keyed(D1, { excludedQuestions: ["4"] });
  // A 는 4번을 풀었다고 표시 → 4번까지 채점 (75/100)
  const took = build([config], sessions(["4"])).students;
  assert.deepEqual([took[0], took[1], took[3]].map((s) => s.rounds[0]?.pct), [75, 67, 33]);
  // 표시가 없으면 4번은 모두에게서 빠진다 → A 는 남은 3문항 만점
  const skipped = build([config], sessions([])).students;
  assert.equal(skipped[0].rounds[0]?.pct, 100);
  // B 는 4번을 맞혔어도 제외 문항이라 점수에 들어가지 않는다 (50/75)
  assert.equal(skipped[1].rounds[0]?.pct, 67);
});

test("출결은 테스트를 봤거나 과제 검사를 받았으면 출석 (지각은 기록대로), 과제는 입력된 칸만 평균 낸다", () => {
  const stats = build(
    [],
    [
      row("A", D1, { submitted: false, hwDone: 1, hwSsen: 0.5 }), // 기록 없음 + 과제 → 출석
      row("B", D1, { submitted: false, attnAdmin: true, attendance: "지각", hwDone: 0, hwSsen: null }),
      row("C", D1, { submitted: false, attnAdmin: false }), // 기록·테스트·과제 모두 없음 → 결석
      row("D", D1, { submitted: false, testScore: 70 }), // 기록 없음 + 테스트 → 출석
      row("Z", D1, { testScore: 50, attendance: "결석" }), // 결석으로 적혀 있어도 테스트를 봤으면 출석
    ]
  );
  const [r] = stats.rounds;
  assert.deepEqual([r.present, r.late, r.absent], [3, 1, 1]);
  assert.equal(r.hwRate, 50); // (1 + 0.5 + 0) / 3
  assert.equal(r.participants, 2); // 점수만 있는 D·Z (답안 키 없는 회차)
  assert.equal(stats.students.length, 4); // Z 는 계정이 지워진 학생 — 반 통계에만
  assert.deepEqual(
    stats.students.map((x) => x.rounds[0]?.attendance),
    ["출석", "지각", "결석", "출석"]
  );
});

test("기록이 없는 날은 다니는 기간에 반이 테스트·과제를 했을 때만 결석으로 센다", () => {
  const [d1, d2, d3, d4] = ["2026-09-05", "2026-09-12", "2026-09-19", "2026-09-26"];
  const stats = build(
    [d1, d2, d3].map((date) => ({ date, maxScore: 100 })),
    [
      row("A", d1, { testScore: 80 }),
      row("A", d3, { testScore: 90 }), // d2 는 기록 없음 → 결석
      row("B", d1, { testScore: 60 }),
      row("B", d2, { testScore: 70 }),
      row("B", d3, { testScore: 50 }),
      row("C", d3, { testScore: 40 }), // d3 부터 다님 → d1·d2 는 세지 않음
      row("D", d1, { testScore: 30 }), // 퇴원 → d2 부터는 세지 않음
      row("A", d4, { attendance: "출석" }), // 테스트·과제 없이 출결만 받은 날
      row("B", d4, { submitted: false }),
    ],
    [stu("A"), stu("B"), stu("C"), stu("D", { status: "퇴원" })]
  );
  const [A, B, C, D] = stats.students;
  assert.deepEqual(
    A.rounds.map((r) => r?.attendance ?? null),
    ["출석", "결석", "출석", "출석"]
  );
  assert.equal(A.rounds[1]?.pct, null);
  assert.equal(B.rounds[3]?.attendance, ""); // 반이 아무것도 안 한 날은 판단하지 않는다
  assert.deepEqual(
    C.rounds.map((r) => r?.attendance ?? null),
    [null, null, "출석", null]
  );
  assert.deepEqual(
    D.rounds.map((r) => r?.attendance ?? null),
    ["출석", null, null, null]
  );
  assert.deepEqual(
    stats.rounds.map((r) => r.absent),
    [0, 1, 0, 0]
  );
  const a = summarizeStudent(stats, A);
  assert.deepEqual([a.present, a.absent, a.taken, a.held], [3, 1, 2, 3]);
});

/* ---------- 요약 ---------- */
// 6회 모두 점수만 입력. A 50→80 상승, B 70 유지, C 3회차부터 합류, D 2회 뒤 퇴원
const DATES = ["2026-09-05", "2026-09-12", "2026-09-19", "2026-09-26", "2026-10-03", "2026-10-10"];
const SCORES: Record<string, (number | null)[]> = {
  A: [50, 50, 50, 80, 80, 80],
  B: [70, 70, 70, 70, 70, 70],
  C: [null, null, 60, 60, 60, 60],
  D: [40, 40, null, null, null, null],
};
function sixRounds() {
  const sessions: StatsSessionInput[] = [];
  for (const [id, scores] of Object.entries(SCORES)) {
    scores.forEach((s, i) => {
      if (s != null) sessions.push(row(id, DATES[i], { testScore: s }));
    });
  }
  return build(
    DATES.map((date) => ({ date, maxScore: 100 })),
    sessions,
    [stu("A"), stu("B"), stu("C"), stu("D", { status: "퇴원" })]
  );
}

test("학생 요약 — 평균·반 평균 대비·평균 등수·최근 흐름", () => {
  const stats = sixRounds();
  assert.deepEqual(
    stats.rounds.map((r) => r.avg),
    [53, 53, 60, 70, 70, 70]
  );
  const A = summarizeStudent(stats, stats.students[0]);
  assert.deepEqual([A.taken, A.held, A.avg, A.best], [6, 6, 65, 80]);
  assert.equal(A.vsClass, 2); // (-3-3-10+10+10+10)/6
  assert.equal(A.topPct, 56); // 등수 2/3·2/3·3/3·1/3·1/3·1/3
  assert.deepEqual([A.avgRank, A.rankOf], [1.7, 3]); // (2+2+3+1+1+1)/6 = 1.67 → "3명 중 1.7등"
  assert.deepEqual(A.latest, { index: 5, pct: 80 });
  assert.equal(A.change, 0);
  assert.equal(A.momentum, 15); // 최근 3회 +10 vs 이전 -5.33
  assert.deepEqual(A.lastRank, { rank: 1, total: 3 });
  assert.equal(A.present, 6);

  const B = summarizeStudent(stats, stats.students[1]);
  assert.equal(B.vsClass, 7);
  assert.equal(B.momentum, -15); // 최근 0 vs 이전 (17+17+10)/3 = 14.67
  assert.deepEqual([B.avgRank, B.rankOf], [1.5, 3]); // 1·1·1·2·2·2
});

test("학생 요약 — 중간에 들어온 학생과 퇴원생은 다닌 기간의 회차만 센다", () => {
  const stats = sixRounds();
  const C = summarizeStudent(stats, stats.students[2]);
  assert.deepEqual([C.taken, C.held], [4, 4]);
  assert.equal(C.momentum, null); // 5회 미만 응시
  const D = summarizeStudent(stats, stats.students[3]);
  assert.deepEqual([D.taken, D.held], [2, 2]);
});

test("재원생이 최근 회차를 빠지면 응시율에서 빠진 회차로 센다", () => {
  const stats = build(
    DATES.slice(0, 3).map((date) => ({ date, maxScore: 100 })),
    [
      row("A", DATES[0], { testScore: 90 }),
      row("A", DATES[1], { testScore: 80 }),
      row("B", DATES[0], { testScore: 50 }),
      row("B", DATES[1], { testScore: 60 }),
      row("B", DATES[2], { testScore: 70 }),
    ],
    [stu("A"), stu("B")]
  );
  const A = summarizeStudent(stats, stats.students[0]);
  assert.deepEqual([A.taken, A.held, A.change, A.absent], [2, 3, -10, 1]);
});

test("반 요약 — 회차 평균의 평균, 직전 대비, 재원생 응시율", () => {
  const stats = sixRounds();
  const c = summarizeClass(stats);
  assert.equal(c.tested, 6);
  assert.equal(c.avg, 63); // (53+53+60+70+70+70)/6
  assert.equal(c.latest?.date, DATES[5]);
  assert.equal(c.change, 0);
  assert.equal(c.participation, 100); // 퇴원생 D 는 빼고 A·B·C
  assert.equal(c.active, 3);
  assert.equal(c.attendanceRate, 100);
  assert.deepEqual(c.hwRate, [null, null, null]);
});
