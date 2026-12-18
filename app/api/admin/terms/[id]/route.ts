import mongoose, { type ClientSession } from "mongoose";
import { NextResponse } from "next/server";
import { dbConnect } from "@/lib/db";
import {
  Term,
  Enrollment,
  Session,
  TestConfig,
  Bookmark,
  ShareLink,
} from "@/lib/models";
import { requireAdmin } from "@/lib/auth";
import { serializeTerm } from "@/lib/term";
import {
  mergeClinicDates,
  normalizeClinicDates,
  normalizeClinicDatesBySubject,
} from "@/lib/clinic-dates";
import { normalizeClosedSubjects } from "@/lib/subject-status";
import { mergeHwLabelsBySubject, normalizeHwLabelsBySubject } from "@/lib/hw-labels";
import { normalizeTypeOrder } from "@/lib/type-order";
import { FILE_BUCKET } from "@/lib/files";
import { isSchoolExamSubject } from "@/lib/school-exams";
import {
  readSubjectRenames,
  renameInList,
  renameKeys,
  type SubjectRename,
} from "@/lib/subject-rename";

export const dynamic = "force-dynamic";

/** 반 이름을 바꾸는 사이 학기가 바뀐 경우 */
class RenameConflict extends Error {}

/** 이 학기에서 이 반 이름을 쓰는 기록이 있는지 (지운 반의 기록이 남아 있을 수 있다) */
async function subjectNameInUse(termId: unknown, subject: string): Promise<boolean> {
  const files = mongoose.connection.db?.collection(`${FILE_BUCKET}.files`);
  const found = await Promise.all([
    Enrollment.exists({ term: termId, subjects: subject }),
    Session.exists({ term: termId, subject }),
    TestConfig.exists({ term: termId, subject }),
    Bookmark.exists({ term: termId, subject }),
    ShareLink.exists({ term: termId, subject }),
    files?.findOne({ "metadata.term": termId, "metadata.subject": subject }, { projection: { _id: 1 } }),
  ]);
  return found.some(Boolean);
}

/** 이 학기 안에서 반 이름을 쓰는 모든 기록의 이름을 바꾼다. (수정 시각은 그대로 둔다) */
async function renameSubjectRecords(
  termId: unknown,
  renames: readonly SubjectRename[],
  session: ClientSession
) {
  const files = mongoose.connection.db?.collection(`${FILE_BUCKET}.files`);
  if (!files) throw new Error("DB 연결이 준비되지 않았습니다.");
  for (const { from, to } of renames) {
    await Enrollment.updateMany(
      { term: termId, subjects: from },
      { $set: { "subjects.$[s]": to } },
      { arrayFilters: [{ s: from }], session, timestamps: false }
    );
    for (const model of [Session, TestConfig, Bookmark, ShareLink] as any[]) {
      await model.updateMany(
        { term: termId, subject: from },
        { $set: { subject: to } },
        { session, timestamps: false }
      );
    }
    await files.updateMany(
      { "metadata.term": termId, "metadata.subject": from },
      { $set: { "metadata.subject": to } },
      { session }
    );
  }
}

/** 학기에 저장된 반 이름과, 반 이름을 키로 쓰는 설정(날짜·유형 순서·과제 항목 이름)을 바꾼다. */
function renameTermSubjects(term: any, renames: readonly SubjectRename[]) {
  const subjects = (term.subjects ?? []).map(String);
  term.clinicDatesBySubject = new Map(
    Object.entries(renameKeys(normalizeClinicDatesBySubject(term.clinicDatesBySubject, subjects), renames))
  );
  term.set("typeOrderBySubject", renameKeys(normalizeTypeOrder(term.typeOrderBySubject, subjects), renames));
  term.set(
    "hwLabelsBySubject",
    renameKeys(normalizeHwLabelsBySubject(term.hwLabelsBySubject, subjects), renames)
  );
  term.closedSubjects = renameInList((term.closedSubjects ?? []).map(String), renames);
  term.subjects = renameInList(subjects, renames);
}

// PATCH /api/admin/terms/:id -> 이름·기간·과목·날짜·활성 변경
//   renameSubjects: [{ from, to }] — 반 이름 바꾸기. 이 학기의 등록·기록·테스트·파일의 반 이름도
//   한 트랜잭션으로 함께 바꾼다. 나머지 필드(subjects 등)는 바뀐 이름으로 보낸다.
export async function PATCH(
  req: Request,
  { params }: { params: { id: string } }
) {
  const g = await requireAdmin();
  if (!g.ok) return g.res;

  await dbConnect();
  const term = await Term.findById(params.id);
  if (!term) {
    return NextResponse.json({ error: "학기를 찾을 수 없습니다." }, { status: 404 });
  }

  const body = await req.json().catch(() => ({}));

  if (typeof body.name === "string" && body.name !== term.name) {
    const dup = await Term.findOne({ name: body.name }).lean();
    if (dup) {
      return NextResponse.json({ error: "같은 이름의 학기가 있습니다." }, { status: 409 });
    }
  }

  const read = readSubjectRenames(
    body.renameSubjects,
    (term.subjects ?? []).map(String),
    // 학교 성적 입력은 반 이름으로 대상 학생을 고른다 (lib/school-exams.ts)
    (subject) => !!term.schoolExamInput && isSchoolExamSubject(subject)
  );
  if (!read.ok) return NextResponse.json({ error: read.error }, { status: 400 });
  const renames = read.renames;

  if (!renames.length) {
    applyTermPatch(term, body);
    await term.save();
    return NextResponse.json(serializeTerm(term.toObject()));
  }

  for (const { to } of renames) {
    if (await subjectNameInUse(term._id, to)) {
      return NextResponse.json(
        {
          error: `이 학기에 '${to}' 이름으로 남아 있는 기록(지운 반 등)이 있어 그 이름으로 바꿀 수 없습니다.`,
        },
        { status: 409 }
      );
    }
  }

  let saved: any = null;
  const dbSession = await mongoose.startSession();
  try {
    await dbSession.withTransaction(async () => {
      const current = await Term.findById(params.id).session(dbSession);
      if (!current) throw new RenameConflict("학기를 찾을 수 없습니다.");
      const subjects = (current.subjects ?? []).map(String);
      if (renames.some((r) => !subjects.includes(r.from) || subjects.includes(r.to))) {
        throw new RenameConflict("그사이 반 목록이 바뀌었습니다. 새로 고친 뒤 다시 해 주세요.");
      }
      await renameSubjectRecords(current._id, renames, dbSession);
      renameTermSubjects(current, renames);
      applyTermPatch(current, body);
      await current.save({ session: dbSession });
      saved = current.toObject();
    });
  } catch (e: any) {
    // 트랜잭션이라 실패하면 아무것도 바뀌지 않는다.
    return NextResponse.json(
      { error: e?.message || "반 이름을 바꾸지 못했습니다." },
      { status: e instanceof RenameConflict ? 409 : 500 }
    );
  } finally {
    await dbSession.endSession();
  }
  return NextResponse.json(serializeTerm(saved));
}

/** 요청 내용을 학기 문서에 반영한다 (저장은 부르는 쪽에서). 학기 이름 중복은 미리 확인한다. */
function applyTermPatch(term: any, body: any) {
  if (typeof body.name === "string") term.name = body.name;
  if (typeof body.startDate === "string") term.startDate = body.startDate;
  // 학년도 — 학기 사이에 학년을 몇 칸 올릴지 정하는 기준
  if (body.year !== undefined) {
    const year = Math.floor(Number(body.year));
    term.year = Number.isFinite(year) && year > 1900 && year < 2200 ? year : 0;
  }
  if (typeof body.endDate === "string") term.endDate = body.endDate;
  if (Array.isArray(body.subjects)) term.subjects = body.subjects;
  if (body.clinicDatesBySubject !== undefined) {
    const clinicDatesBySubject = normalizeClinicDatesBySubject(
      body.clinicDatesBySubject,
      term.subjects
    );
    term.clinicDatesBySubject = new Map(Object.entries(clinicDatesBySubject));
    // 과목별 일정이 있으면 공통 날짜는 항상 그 union으로부터 파생한다.
    term.clinicDates = mergeClinicDates(clinicDatesBySubject);
  } else {
    const clinicDatesBySubject = normalizeClinicDatesBySubject(
      term.clinicDatesBySubject,
      term.subjects
    );
    if (Array.isArray(body.subjects)) {
      // 반을 제거한 경우 사라진 반의 일정도 함께 제거한다.
      term.clinicDatesBySubject = new Map(
        Object.entries(clinicDatesBySubject)
      );
    }
    if (Object.keys(clinicDatesBySubject).length) {
      // 구형 화면이 clinicDates만 보내더라도 과목별 일정과 union이 어긋나지 않게 한다.
      term.clinicDates = mergeClinicDates(clinicDatesBySubject);
    } else if (Array.isArray(body.clinicDates)) {
      term.clinicDates = normalizeClinicDates(body.clinicDates);
    }
  }

  // 반별 종료. 학기가 진행중이어도 끝난 반만 먼저 닫을 수 있다.
  if (body.closedSubjects !== undefined) {
    term.closedSubjects = normalizeClosedSubjects(
      body.closedSubjects,
      term.subjects
    );
  } else if (Array.isArray(body.subjects)) {
    // 반이 사라졌으면 그 반의 종료 표시도 함께 정리한다.
    term.closedSubjects = normalizeClosedSubjects(
      term.closedSubjects,
      term.subjects
    );
  }

  // 반별 과제 항목 이름. 다른 필드와 달리 통째로 바꾸지 않고 보낸 반만 고친다
  // (기본 이름으로 보내면 지운다). 여러 기기에서 서로 다른 반을 고쳐도 덮어쓰지 않는다.
  // 반이 사라졌으면 그 반의 이름도 함께 정리한다.
  if (body.hwLabelsBySubject !== undefined || Array.isArray(body.subjects)) {
    term.set(
      "hwLabelsBySubject",
      mergeHwLabelsBySubject(term.hwLabelsBySubject, body.hwLabelsBySubject, term.subjects)
    );
  }

  // 진행 학기는 서로 배타적이지 않다. 학기별로 시작/종료한다.
  if (typeof body.active === "boolean") term.active = body.active;
}

// DELETE /api/admin/terms/:id -> 학기 + 소속 등록·세션·테스트설정 삭제
export async function DELETE(
  _req: Request,
  { params }: { params: { id: string } }
) {
  const g = await requireAdmin();
  if (!g.ok) return g.res;

  await dbConnect();
  const term = await Term.findById(params.id);
  if (!term) {
    return NextResponse.json({ error: "학기를 찾을 수 없습니다." }, { status: 404 });
  }

  await Promise.all([
    Enrollment.deleteMany({ term: term._id }),
    Session.deleteMany({ term: term._id }),
    TestConfig.deleteMany({ term: term._id }),
  ]);
  await term.deleteOne();

  // 진행 학기가 하나도 남지 않은 경우에만 가장 최신 학기를 진행 상태로 둔다.
  if (term.active) {
    const hasAnotherActive = await Term.exists({ active: true });
    if (!hasAnotherActive) {
      const next = await Term.findOne().sort({ order: -1, createdAt: -1 });
      if (next) {
        next.active = true;
        await next.save();
      }
    }
  }
  return NextResponse.json({ ok: true });
}
