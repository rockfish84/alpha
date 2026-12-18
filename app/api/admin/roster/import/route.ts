import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { requireAdmin } from "@/lib/auth";
import { dbConnect } from "@/lib/db";
import { Enrollment, Student, Term } from "@/lib/models";
import { ensureParent } from "@/lib/parents";
import {
  consolidateRosterRecords,
  nextRosterUsername,
  normalizeRosterName,
  normalizeRosterPhone,
  planRosterSync,
  rosterIdentityKey,
  rosterUsernameBase,
  type ImportCandidate,
  type ImportInputError,
  type ImportRecord,
  type RosterSyncKind,
} from "@/lib/roster-import";
import { resolveTerm } from "@/lib/term";

export const dynamic = "force-dynamic";

/** 엑셀 학생과 같은 사람일 수 있는 기존 계정 (관리자가 고른다) */
type AccountOption = {
  studentId: string;
  username: string;
  school: string;
  phone: string;
  /** 가장 최근 등록 (예: "2026 2학기 · 고1 · 고1 공수2") */
  lastEnrollment: string;
};

type PlanRow = {
  /** 엑셀 학생: 이름+번호 key, 명단에만 있는 학생: "id:<studentId>" */
  key: string;
  fromExcel: boolean;
  kind: RosterSyncKind | "choose";
  name: string;
  phone: string;
  school: string;
  grade: string;
  studentId?: string;
  username: string;
  before: string[];
  after: string[];
  changed: boolean;
  sources: string[];
  notes: string[];
  /** kind = choose: 고를 수 있는 기존 계정 */
  options?: AccountOption[];
  /** kind = choose: '다른 학생 → 새 계정'도 고를 수 있는지 */
  allowNew?: boolean;
};

type SyncPlan = {
  termName: string;
  rows: PlanRow[];
  errors: ImportInputError[];
  /** 엑셀이 다루는 반 */
  covered: string[];
  /** 엑셀이 다루지 않아 그대로 두는 반과 재원 인원 */
  untouched: { subject: string; students: number }[];
  withdraw: boolean;
  summary: {
    total: number;
    carry: number;
    carryChanged: number;
    added: number;
    newAccounts: number;
    enroll: number;
    returned: number;
    withdraw: number;
    drop: number;
    keep: number;
    choose: number;
    errors: number;
  };
  /** 미리보기와 반영 사이에 명단이 바뀌었는지 확인하는 값 */
  signature: string;
};

/** 엑셀에 이름은 있지만 이번에 반영하지 않는 학생 (같은 이름의 재원생을 퇴원시키지 않는다) */
type HeldName = { name: string; why: "unread" | "skipped" | "pending" };

const HELD_REASON: Record<HeldName["why"], string> = {
  unread: "엑셀에서 읽지 못한 행에 같은 이름이 있어 퇴원 보류",
  skipped: "'가져오지 않음'으로 고른 엑셀 반에 같은 이름이 있어 퇴원 보류",
  pending: "반을 아직 고르지 않은 엑셀 반에 같은 이름이 있어 퇴원 보류",
};

function readHeld(value: unknown): HeldName[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 5000).flatMap((item: any) => {
    const name = normalizeRosterName(item?.name);
    const why = item?.why;
    return name && (why === "unread" || why === "skipped" || why === "pending")
      ? [{ name, why }]
      : [];
  });
}

function readLinks(value: unknown): Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const out: Record<string, string> = {};
  for (const [key, link] of Object.entries(value as Record<string, unknown>).slice(0, 5000)) {
    if (typeof link === "string" && (link === "new" || /^[0-9a-f]{24}$/.test(link))) {
      out[key] = link;
    }
  }
  return out;
}

async function makePlan(
  term: any,
  records: ImportRecord[],
  opts: { links: Record<string, string>; withdraw: boolean; held: HeldName[] }
): Promise<SyncPlan> {
  const termSubjects = ((term.subjects ?? []) as unknown[]).map(String);
  // 반은 이 학기에 이미 있는 반만 받는다. 엑셀 반명은 화면에서 기존 반으로 골라 바꿔 보낸다.
  const consolidated = consolidateRosterRecords(records, termSubjects);
  const candidates = consolidated.candidates;
  const covered = termSubjects.filter((s) => candidates.some((c) => c.subjects.includes(s)));

  // 퇴원 여부나 현재 학기 등록 여부와 관계없이 Student 전체에서 찾는다.
  // 그래야 쉬었다 돌아온 학생도 기존 계정을 그대로 쓴다.
  const students = await Student.find({})
    .select({ _id: 1, name: 1, phone: 1, username: 1, school: 1 })
    .lean();
  const studentById = new Map<string, any>();
  const byIdentity = new Map<string, any[]>();
  const byName = new Map<string, any[]>();
  const takenUsernames = new Set<string>();
  for (const student of students) {
    studentById.set(String(student._id), student);
    takenUsernames.add(String(student.username ?? ""));
    const key = rosterIdentityKey(student.name, student.phone);
    byIdentity.set(key, [...(byIdentity.get(key) ?? []), student]);
    const name = normalizeRosterName(student.name);
    byName.set(name, [...(byName.get(name) ?? []), student]);
  }

  // 엑셀 학생 → 계정. 이름+번호가 딱 하나와 맞으면 그 계정이다.
  // 이름만 같은 계정이 있으면 (번호가 바뀌었을 수 있다) 관리자가 같은 학생인지 고른다.
  const claimed = new Map<string, string>();
  for (const candidate of candidates) {
    const exact = byIdentity.get(candidate.key) ?? [];
    if (exact.length === 1) claimed.set(String(exact[0]._id), candidate.key);
  }
  const resolved = new Map<string, string | null>();
  const choosing: { candidate: ImportCandidate; pool: any[]; allowNew: boolean }[] = [];
  for (const candidate of candidates) {
    const exact = byIdentity.get(candidate.key) ?? [];
    if (exact.length === 1) {
      resolved.set(candidate.key, String(exact[0]._id));
      continue;
    }
    // 이름+번호가 같은 계정이 여럿이면 그중에서, 없으면 이름만 같은 계정 중에서 고른다.
    const allowNew = exact.length === 0;
    const pool = (exact.length ? exact : byName.get(candidate.name) ?? []).filter(
      (student) => !claimed.has(String(student._id))
    );
    if (!pool.length && allowNew) {
      resolved.set(candidate.key, null);
      continue;
    }
    const link = opts.links[candidate.key];
    if (link === "new" && allowNew) {
      resolved.set(candidate.key, null);
      continue;
    }
    if (link && pool.some((student) => String(student._id) === link)) {
      claimed.set(link, candidate.key);
      resolved.set(candidate.key, link);
      continue;
    }
    choosing.push({ candidate, pool, allowNew });
  }

  const enrollments = await Enrollment.find({ term: term._id })
    .select({ student: 1, subjects: 1, status: 1, grade: 1 })
    .lean();
  const enrollmentOf = new Map(enrollments.map((e) => [String(e.student), e]));

  // 퇴원시키지 않을 학생: 엑셀에서 반영하지 않는 행에 같은 이름이 있거나,
  // 엑셀의 동명이인과 같은 사람인지 아직 고르지 않은 학생.
  const keep = new Map<string, string>();
  const heldByName = new Map<string, string>();
  for (const item of opts.held) {
    if (!heldByName.has(item.name)) heldByName.set(item.name, HELD_REASON[item.why]);
  }
  for (const enrollment of enrollments) {
    const student = studentById.get(String(enrollment.student));
    const reason = student && heldByName.get(normalizeRosterName(student.name));
    if (reason) keep.set(String(enrollment.student), reason);
  }
  for (const { candidate, pool } of choosing) {
    for (const student of pool) {
      keep.set(
        String(student._id),
        `엑셀의 ${candidate.name}(${candidate.phone}) 학생과 같은 사람인지 고를 때까지 퇴원 보류`
      );
    }
  }

  const entries = candidates
    .filter((candidate) => resolved.has(candidate.key))
    .map((candidate) => ({
      key: candidate.key,
      studentId: resolved.get(candidate.key) ?? null,
      subjects: candidate.subjects,
    }));
  const actions = planRosterSync({
    entries,
    enrollments: enrollments.map((e) => ({
      studentId: String(e.student),
      status: e.status === "퇴원" ? "퇴원" : "재원",
      subjects: (e.subjects ?? []).map(String),
    })),
    covered,
    withdraw: opts.withdraw,
    keep,
  });

  // 같은 학생 고르기·기존 계정 등록에 보여 줄 '가장 최근 등록'
  const infoIds = new Set<string>();
  for (const action of actions) {
    if (action.kind === "enroll" && action.studentId) infoIds.add(action.studentId);
  }
  for (const { pool } of choosing) for (const student of pool) infoIds.add(String(student._id));
  const lastEnrollment = new Map<string, string>();
  if (infoIds.size) {
    const [history, terms] = await Promise.all([
      Enrollment.find({ student: { $in: [...infoIds] }, term: { $ne: term._id } })
        .select({ student: 1, term: 1, grade: 1, subjects: 1, status: 1 })
        .lean(),
      Term.find({}).select({ name: 1, order: 1 }).lean(),
    ]);
    const termOf = new Map(terms.map((t) => [String(t._id), t]));
    const latest = new Map<string, { order: number; text: string }>();
    for (const e of history) {
      const t = termOf.get(String(e.term));
      if (!t) continue;
      const order = Number(t.order ?? 0);
      const text = [
        t.name,
        e.grade,
        (e.subjects ?? []).join(", "),
        e.status === "퇴원" ? "퇴원" : "",
      ]
        .filter(Boolean)
        .join(" · ");
      const id = String(e.student);
      const prev = latest.get(id);
      if (!prev || order > prev.order) latest.set(id, { order, text });
    }
    for (const [id, value] of latest) lastEnrollment.set(id, value.text);
  }

  const candidateOf = new Map(candidates.map((c) => [c.key, c]));
  const rows: PlanRow[] = [];
  for (const action of actions) {
    if (action.key) {
      const candidate = candidateOf.get(action.key)!;
      const student = action.studentId ? studentById.get(action.studentId) : null;
      const notes = [...candidate.notes];
      if (action.kind === "enroll") {
        const last = lastEnrollment.get(action.studentId!);
        notes.unshift(last ? `지난 등록: ${last}` : "이 학기 처음 등록");
      }
      if (action.kind === "return") {
        notes.unshift(`이 학기 퇴원했던 학생 (당시 반: ${action.before.join(", ") || "없음"})`);
      }
      if (student && normalizeRosterPhone(student.phone) !== candidate.phone) {
        notes.push(`계정의 학부모 번호 ${student.phone || "없음"} (바꾸지 않음)`);
      }
      rows.push({
        key: candidate.key,
        fromExcel: true,
        kind: action.kind,
        name: candidate.name,
        phone: candidate.phone,
        school: candidate.school,
        grade: candidate.grade,
        studentId: action.studentId ?? undefined,
        username: student
          ? String(student.username)
          : nextRosterUsername(rosterUsernameBase(candidate), takenUsernames),
        before: action.before,
        after: action.after,
        changed: action.changed,
        sources: candidate.sources,
        notes,
      });
      continue;
    }
    const student = studentById.get(action.studentId!);
    const enrollment = enrollmentOf.get(action.studentId!);
    const notes: string[] = [];
    if (action.kind === "keep" && action.reason) notes.push(action.reason);
    if (action.kind === "drop") {
      notes.push(`엑셀에 없음 · ${action.after.join(", ")}은(는) 계속`);
    }
    if (action.kind === "withdraw") notes.push("엑셀에 없음");
    rows.push({
      key: `id:${action.studentId}`,
      fromExcel: false,
      kind: action.kind,
      name: String(student?.name ?? "(계정 없음)"),
      phone: String(student?.phone ?? ""),
      school: String(student?.school ?? ""),
      grade: String(enrollment?.grade ?? ""),
      studentId: action.studentId ?? undefined,
      username: String(student?.username ?? ""),
      before: action.before,
      after: action.after,
      changed: action.changed,
      sources: [],
      notes,
    });
  }
  for (const { candidate, pool, allowNew } of choosing) {
    rows.push({
      key: candidate.key,
      fromExcel: true,
      kind: "choose",
      name: candidate.name,
      phone: candidate.phone,
      school: candidate.school,
      grade: candidate.grade,
      username: "",
      before: [],
      after: candidate.subjects,
      changed: false,
      sources: candidate.sources,
      notes: [
        ...candidate.notes,
        allowNew
          ? "학부모 번호가 다른 같은 이름의 기존 계정이 있습니다. 같은 학생인지 골라 주세요."
          : "이름·학부모 번호가 같은 기존 계정이 여럿입니다. 어느 계정인지 골라 주세요.",
      ],
      options: pool.map((student) => ({
        studentId: String(student._id),
        username: String(student.username ?? ""),
        school: String(student.school ?? ""),
        phone: String(student.phone ?? ""),
        lastEnrollment: lastEnrollment.get(String(student._id)) ?? "",
      })),
      allowNew,
    });
  }

  const count = (kind: PlanRow["kind"]) => rows.filter((row) => row.kind === kind).length;
  const coveredSet = new Set(covered);
  const untouched = termSubjects
    .filter((subject) => !coveredSet.has(subject))
    .map((subject) => ({
      subject,
      students: enrollments.filter(
        (e) => e.status !== "퇴원" && (e.subjects ?? []).map(String).includes(subject)
      ).length,
    }));

  const signature = createHash("sha256")
    .update(
      JSON.stringify([
        String(term._id),
        opts.withdraw,
        covered,
        rows
          .map((row) =>
            [row.kind, row.studentId ?? row.key, row.username, row.grade, row.after.join("\u0001")].join(
              "\u0000"
            )
          )
          .sort(),
      ])
    )
    .digest("hex")
    .slice(0, 24);

  return {
    termName: String(term.name ?? ""),
    rows,
    errors: consolidated.errors,
    covered,
    untouched,
    withdraw: opts.withdraw,
    summary: {
      total: candidates.length,
      carry: count("carry"),
      carryChanged: rows.filter((row) => row.kind === "carry" && row.changed).length,
      added: count("new") + count("enroll") + count("return"),
      newAccounts: count("new"),
      enroll: count("enroll"),
      returned: count("return"),
      withdraw: count("withdraw"),
      drop: count("drop"),
      keep: count("keep"),
      choose: count("choose"),
      errors: consolidated.errors.length,
    },
    signature,
  };
}

// POST /api/admin/roster/import — 엑셀 명단과 이 학기 명단을 맞춘다.
//   commit=false: DB 변경 없이 이월·추가·퇴원 미리보기
//   commit=true:  같은 계산을 다시 해 미리보기와 같을 때만(signature) 반영
//   records[].subject 는 이 학기의 기존 반이어야 한다. 새 반은 만들지 않는다.
//   links:    { [엑셀 학생 key]: 기존 학생 id | "new" } — 같은 이름 계정이 있을 때 고른 값
//   withdraw: 엑셀이 다루는 반에서 엑셀에 없는 재원생을 퇴원 처리할지 (기본 true)
//   held:     [{ name, why }] — 엑셀에 이름은 있지만 이번에 반영하지 않는 행 (퇴원 보류)
export async function POST(req: Request) {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.res;

  const body = await req.json().catch(() => ({}));
  if (!body.term || !Array.isArray(body.records) || body.records.length === 0) {
    return NextResponse.json(
      { error: "학기와 엑셀 명단이 필요합니다." },
      { status: 400 }
    );
  }
  if (body.records.length > 5000) {
    return NextResponse.json(
      { error: "한 번에 최대 5,000행까지 올릴 수 있습니다." },
      { status: 400 }
    );
  }

  await dbConnect();
  const term = await resolveTerm(body.term);
  if (!term) {
    return NextResponse.json({ error: "학기를 찾을 수 없습니다." }, { status: 400 });
  }
  if (!(term.subjects ?? []).length) {
    return NextResponse.json(
      { error: "이 학기에 등록된 반이 없습니다. 학기 설정에서 반을 먼저 추가해 주세요." },
      { status: 400 }
    );
  }

  const opts = {
    links: readLinks(body.links),
    withdraw: body.withdraw !== false,
    held: readHeld(body.held),
  };
  const plan = await makePlan(term, body.records as ImportRecord[], opts);
  if (!body.commit) return NextResponse.json(plan);

  if (plan.summary.choose) {
    return NextResponse.json(
      { error: `같은 이름의 기존 계정이 있는 ${plan.summary.choose}명을 먼저 골라 주세요.` },
      { status: 400 }
    );
  }
  if (body.signature !== plan.signature) {
    return NextResponse.json(
      { error: "그사이 명단이 바뀌었습니다. 새로 고친 미리보기를 확인하고 다시 반영해 주세요." },
      { status: 409 }
    );
  }

  const excelRows = plan.rows.filter(
    (row) =>
      row.fromExcel &&
      (row.kind === "carry" || row.kind === "new" || row.kind === "enroll" || row.kind === "return")
  );
  const leaving = plan.rows.filter((row) => row.kind === "withdraw" || row.kind === "drop");
  if (!excelRows.length && !leaving.length) {
    return NextResponse.json(
      { error: "반영할 학생이 없습니다. 오류 내용을 확인해 주세요." },
      { status: 400 }
    );
  }

  // bcrypt 계산은 DB 변경 전에 끝내 두어 중간 실패 가능성을 줄인다.
  const passwordHashes = new Map<string, string>();
  await Promise.all(
    excelRows
      .filter((row) => row.kind === "new")
      .map(async (row) => passwordHashes.set(row.key, await bcrypt.hash(row.phone, 10)))
  );

  const result = {
    createdStudents: 0,
    enrolled: 0,
    returned: 0,
    carried: 0,
    moved: 0,
    withdrawn: 0,
    dropped: 0,
  };

  // 엑셀 학생 먼저, 퇴원은 맨 끝에 한다. 중간에 끊기면 같은 파일을 다시 올려 마저 맞추면 된다.
  for (const row of excelRows) {
    let student: any;
    if (row.kind === "new") {
      student = await Student.create({
        name: normalizeRosterName(row.name),
        username: row.username,
        password: passwordHashes.get(row.key),
        phone: normalizeRosterPhone(row.phone),
        school: String(row.school ?? ""),
      });
      result.createdStudents++;
    } else {
      student = await Student.findById(row.studentId);
      if (!student) throw new Error(`${row.name} 학생 계정이 처리 중 사라졌습니다.`);
    }

    // 기존 학생의 이름·학교·번호·비밀번호는 건드리지 않는다. 이 학기 등록만 맞춘다.
    const set: Record<string, unknown> = { subjects: row.after, status: "재원" };
    if (row.grade) set.grade = row.grade;
    await Enrollment.updateOne(
      { term: term._id, student: student._id },
      { $set: set },
      { upsert: true }
    );
    if (row.kind === "new" || row.kind === "enroll") result.enrolled++;
    if (row.kind === "return") result.returned++;
    if (row.kind === "carry") {
      result.carried++;
      if (row.changed) result.moved++;
    }
    await ensureParent(student);
  }

  for (const row of leaving) {
    if (row.kind === "withdraw") {
      // 반은 남겨 둔다 (지난 기록·통계에서 어느 반이었는지 보이도록)
      const r = await Enrollment.updateOne(
        { term: term._id, student: row.studentId, status: "재원" },
        { $set: { status: "퇴원" } }
      );
      result.withdrawn += r.modifiedCount;
    } else {
      const r = await Enrollment.updateOne(
        { term: term._id, student: row.studentId, status: "재원" },
        { $set: { subjects: row.after } }
      );
      result.dropped += r.modifiedCount;
    }
  }

  return NextResponse.json({
    ok: true,
    ...result,
    kept: plan.summary.keep,
    skipped: plan.summary.errors,
  });
}
