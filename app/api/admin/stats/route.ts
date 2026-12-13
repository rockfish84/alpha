import { NextResponse } from "next/server";
import { dbConnect } from "@/lib/db";
import { Enrollment, Session, Student, TestConfig } from "@/lib/models";
import { requireAdmin } from "@/lib/auth";
import { resolveTerm } from "@/lib/term";
import { isoDate } from "@/lib/date";
import { hwLabelsFor, normalizeHwLabelsBySubject } from "@/lib/hw-labels";
import { buildSubjectStats, type StatsStudentInput } from "@/lib/class-stats";

export const dynamic = "force-dynamic";

/**
 * GET /api/admin/stats?term=ID&subject=반 -> 그 반의 성적 통계
 * (회차별 반 평균·분포, 학생별 점수 추이·등수·출결·과제)
 */
export async function GET(req: Request) {
  const g = await requireAdmin();
  if (!g.ok) return g.res;

  await dbConnect();
  const { searchParams } = new URL(req.url);
  const term = await resolveTerm(searchParams.get("term"));
  const subject = searchParams.get("subject") ?? "";
  if (!term) return NextResponse.json({ error: "학기가 없습니다." }, { status: 400 });
  const subjects = (term.subjects ?? []) as string[];
  if (!subjects.includes(subject)) {
    return NextResponse.json({ error: "이 학기의 수업이 아닙니다." }, { status: 400 });
  }

  const [configs, sessions, enrollments] = await Promise.all([
    TestConfig.find({ term: term._id, subject })
      .select({
        date: 1,
        questions: 1,
        answersPublished: 1,
        excludedQuestions: 1,
        maxScore: 1,
        pastExam: 1,
        pastExamSchool: 1,
      })
      .lean(),
    Session.find({ term: term._id, subject })
      .select({
        student: 1,
        date: 1,
        submitted: 1,
        attnAdmin: 1,
        attendance: 1,
        hwDone: 1,
        hwSsen: 1,
        testScore: 1,
        testMaxOverride: 1,
        testAnswers: 1,
        testExcluded: 1,
        testIncluded: 1,
        rankExcluded: 1,
        rankExcludedReason: 1,
        adminNote: 1,
      })
      .lean(),
    Enrollment.find({ term: term._id }).select({ student: 1, grade: 1, subjects: 1, status: 1 }).lean(),
  ]);

  // 이 반 등록 학생 + 반을 옮겼어도 이 반 기록이 남은 학생
  const enrollmentOf = new Map(enrollments.map((e) => [String(e.student), e]));
  const ids = new Set<string>(sessions.map((s) => String(s.student)));
  for (const e of enrollments) {
    if ((e.subjects ?? []).includes(subject)) ids.add(String(e.student));
  }
  const docs = await Student.find({ _id: { $in: [...ids] } })
    .select({ name: 1, school: 1 })
    .lean();
  const students: StatsStudentInput[] = docs.map((s) => {
    const e = enrollmentOf.get(String(s._id));
    return {
      id: String(s._id),
      name: s.name,
      school: s.school ?? "",
      grade: e?.grade ?? "",
      status: e?.status === "재원" ? "재원" : "퇴원",
      enrolled: !!e && (e.subjects ?? []).includes(subject),
    };
  });

  return NextResponse.json(
    buildSubjectStats({
      subject,
      hwLabels: hwLabelsFor(normalizeHwLabelsBySubject(term.hwLabelsBySubject), subject),
      configs: configs.map((c) => ({ ...c, date: isoDate(c.date) })),
      sessions: sessions.map((s) => ({
        ...s,
        student: String(s.student),
        date: isoDate(s.date),
      })),
      students,
    })
  );
}
