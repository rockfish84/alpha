import type { RosterRecord } from "./roster-excel";

export interface ImportRecord extends RosterRecord {
  /** 여러 시트를 올렸을 때 원본 위치를 구분하기 위한 시트 이름 */
  sheet?: string;
}

export interface ImportCandidate {
  key: string;
  name: string;
  phone: string;
  school: string;
  grade: string;
  subjects: string[];
  sources: string[];
  notes: string[];
}

export interface ImportInputError {
  source: string;
  reason: string;
}

const clean = (value: unknown, max = 200) =>
  String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);

export const normalizeRosterName = (value: unknown) =>
  clean(value, 80).replace(/\s/g, "");

export const normalizeRosterPhone = (value: unknown) =>
  String(value ?? "").replace(/\D/g, "").slice(0, 20);

export const rosterIdentityKey = (name: unknown, phone: unknown) =>
  `${normalizeRosterName(name)}\u0000${normalizeRosterPhone(phone)}`;

/**
 * 같은 학생의 학부모 번호는 엑셀 번호로 맞춘다. 숫자가 다를 때만 새 번호(숫자만)를 돌려준다.
 * (표기만 다른 "010-1234-5678" / "01012345678" 은 바꾸지 않는다)
 */
export function rosterPhoneChange(current: unknown, excel: unknown): string | null {
  const next = normalizeRosterPhone(excel);
  return next && normalizeRosterPhone(current) !== next ? next : null;
}

/**
 * 엑셀의 여러 행/시트에 반복된 학생을 이름+학부모 번호로 한 명으로 합친다.
 * 반은 합집합으로 만들고, 서로 다른 학교·학년은 자동으로 덮지 않고 메모에 남긴다.
 * allowedSubjects 를 주면 그 목록(학기의 기존 반)에 없는 반은 오류로 뺀다.
 */
export function consolidateRosterRecords(
  records: ImportRecord[],
  allowedSubjects?: readonly string[]
): {
  candidates: ImportCandidate[];
  errors: ImportInputError[];
} {
  const byKey = new Map<string, ImportCandidate>();
  const errors: ImportInputError[] = [];
  // 기존 반 이름은 공백까지 그대로 저장한다. 고른 이름과 똑같은 반을 먼저 찾고,
  // 없을 때만 공백을 정리한 이름으로 찾는다 (이름이 겹치면 앞쪽 반).
  const exact = allowedSubjects ? new Set(allowedSubjects) : null;
  const allowed = allowedSubjects ? new Map<string, string>() : null;
  for (const subject of allowedSubjects ?? []) {
    const key = clean(subject, 200);
    if (!allowed!.has(key)) allowed!.set(key, subject);
  }

  for (const raw of records.slice(0, 5000)) {
    const line = Number.isFinite(Number(raw?.line)) ? Number(raw.line) : 0;
    const sheet = clean(raw?.sheet, 100);
    const source = [sheet, line ? `${line}행` : ""].filter(Boolean).join(" ") || "위치 미상";
    const name = normalizeRosterName(raw?.name);
    const phone = normalizeRosterPhone(raw?.phone);
    const school = clean(raw?.school, 100).replace(/\s/g, "");
    const grade = clean(raw?.grade, 20).replace(/\s/g, "");
    const rawSubject = clean(raw?.subject, 200);
    const subject = !allowed
      ? rawSubject
      : exact!.has(String(raw?.subject ?? ""))
      ? String(raw.subject)
      : allowed.get(rawSubject) ?? "";

    if (!name) {
      errors.push({ source, reason: "학생 이름이 없습니다." });
      continue;
    }
    if (phone.length < 10) {
      errors.push({ source, reason: `${name}: 학부모 번호를 확인해 주세요.` });
      continue;
    }
    if (!rawSubject) {
      errors.push({ source, reason: `${name}: 반명을 읽지 못했습니다.` });
      continue;
    }
    if (!subject) {
      errors.push({ source, reason: `${name}: '${rawSubject}'은(는) 이 학기의 기존 반이 아닙니다.` });
      continue;
    }

    const key = rosterIdentityKey(name, phone);
    const current = byKey.get(key);
    if (!current) {
      byKey.set(key, {
        key,
        name,
        phone,
        school,
        grade,
        subjects: [subject],
        sources: [source],
        notes: clean(raw?.note, 300) ? [clean(raw.note, 300)] : [],
      });
      continue;
    }

    if (!current.subjects.includes(subject)) current.subjects.push(subject);
    if (!current.sources.includes(source)) current.sources.push(source);
    const rowNote = clean(raw?.note, 300);
    if (rowNote && !current.notes.includes(rowNote)) current.notes.push(rowNote);
    if (!current.school && school) current.school = school;
    else if (school && current.school !== school) {
      const note = `학교 값이 다름: ${current.school} / ${school}`;
      if (!current.notes.includes(note)) current.notes.push(note);
    }
    if (!current.grade && grade) current.grade = grade;
    else if (grade && current.grade !== grade) {
      const note = `학년 값이 다름: ${current.grade} / ${grade}`;
      if (!current.notes.includes(note)) current.notes.push(note);
    }
  }

  if (records.length > 5000) {
    errors.push({ source: "파일", reason: "한 번에 최대 5,000행까지 처리할 수 있습니다." });
  }

  return {
    candidates: [...byKey.values()].sort((a, b) => a.name.localeCompare(b.name, "ko")),
    errors,
  };
}

/** 새 학생 아이디의 기본값. 기존 운영 방식인 이름+학교를 유지한다. */
export function rosterUsernameBase(candidate: Pick<ImportCandidate, "name" | "school" | "phone">) {
  const raw = `${candidate.name}${candidate.school}`.replace(/\s/g, "");
  return (raw || `${candidate.name}${candidate.phone.slice(-4)}`).slice(0, 36);
}

export function nextRosterUsername(base: string, taken: Set<string>): string {
  const safeBase = base.slice(0, 36) || "student";
  let value = safeBase;
  let suffix = 2;
  while (taken.has(value)) {
    const tail = String(suffix++);
    value = `${safeBase.slice(0, 40 - tail.length)}${tail}`;
  }
  taken.add(value);
  return value;
}

/** 엑셀에서 한 반으로 묶인 학생들. 반명을 못 읽은 행은 시트별로 따로 묶는다. */
export interface RosterSubjectGroup {
  key: string;
  /** 엑셀에 적힌 반 이름 (없으면 빈 문자열) */
  subject: string;
  sheet: string;
  students: number;
}

/** 엑셀 행이 속한 묶음. 반명이 없으면 시트 이름으로 나눈다. */
export function rosterGroupKey(record: Pick<ImportRecord, "subject" | "sheet">): string {
  const subject = clean(record?.subject, 200);
  return subject || `\u0001${clean(record?.sheet, 100)}`;
}

/** 엑셀 행들을 엑셀 반 이름별로 묶는다. 처음 나온 순서를 유지한다. */
export function rosterSubjectGroups(records: ImportRecord[]): RosterSubjectGroup[] {
  const groups = new Map<string, RosterSubjectGroup & { keys: Set<string> }>();
  for (const record of records) {
    const key = rosterGroupKey(record);
    const group = groups.get(key) ?? {
      key,
      subject: clean(record?.subject, 200),
      sheet: clean(record?.sheet, 100),
      students: 0,
      keys: new Set<string>(),
    };
    group.keys.add(rosterIdentityKey(record?.name, record?.phone));
    groups.set(key, group);
  }
  return [...groups.values()].map(({ keys, ...group }) => ({ ...group, students: keys.size }));
}

/**
 * 묶음 → 선택한 기존 반으로 바꾼다. 선택하지 않았거나 목록에 없는 반의 행은 뺀다.
 */
export function applyRosterSubjectMap(
  records: ImportRecord[],
  mapping: Record<string, string>,
  subjects: readonly string[]
): ImportRecord[] {
  const allowed = new Set(subjects);
  return records.flatMap((record) => {
    const chosen = mapping[rosterGroupKey(record)];
    return chosen && allowed.has(chosen) ? [{ ...record, subject: chosen }] : [];
  });
}

/* ------------------------------ 명단 맞추기 ------------------------------
 * 엑셀을 올리면 이 학기 명단을 엑셀과 맞춘다. 단, 엑셀이 다루는 반(엑셀 묶음을 고른
 * 기존 반)만 맞추고, 엑셀에 없는 반의 학생은 건드리지 않는다.
 *   이월   이 학기 재원 + 엑셀에도 있음 (엑셀이 다루는 반은 엑셀대로 바뀐다)
 *   추가   새 계정 / 기존 계정의 이 학기 첫 등록 / 이 학기 퇴원했다가 다시 등록
 *   퇴원   이 학기 재원인데 엑셀에 없음 (엑셀이 다루지 않는 반을 더 들으면 그 반만 남긴다)
 */

/** 이 학기의 지금 등록 상태 */
export interface RosterEnrollmentState {
  studentId: string;
  status: "재원" | "퇴원";
  subjects: string[];
}

/** 엑셀 학생 한 명. studentId 가 null 이면 새 계정을 만든다. */
export interface RosterSyncEntry {
  key: string;
  studentId: string | null;
  /** 엑셀에서 고른 반 (이 학기의 기존 반) */
  subjects: string[];
}

export type RosterSyncKind =
  | "carry" // 이월
  | "new" // 추가 · 새 계정
  | "enroll" // 추가 · 기존 계정이 이 학기에 처음 등록
  | "return" // 추가 · 이 학기에 퇴원했다가 다시 등록
  | "withdraw" // 퇴원
  | "drop" // 엑셀이 다루는 반에서만 빠지고 다른 반은 계속 (재원 유지)
  | "keep"; // 엑셀에 없지만 그대로 둔다 (퇴원 처리를 껐거나, 보류)

export interface RosterSyncAction {
  kind: RosterSyncKind;
  /** 엑셀 학생이면 그 key, 명단에만 있는 학생이면 없음 */
  key?: string;
  studentId: string | null;
  /** 지금 이 학기 반 (퇴원 상태면 퇴원 당시 반) */
  before: string[];
  /** 반영 후 반 */
  after: string[];
  /** 반영 후 상태 */
  status: "재원" | "퇴원";
  /** 이월 학생의 반이 바뀌는지 */
  changed: boolean;
  /** keep 의 이유 */
  reason?: string;
}

const sameSubjects = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((s) => b.includes(s));

/**
 * 이월 학생의 반. 엑셀이 다루지 않는 반은 그대로 두고, 다루는 반은 엑셀대로 바꾼다.
 * 원래 순서를 지키고 새 반은 뒤에 붙인다.
 */
export function mergeCoveredSubjects(
  before: readonly string[],
  wanted: readonly string[],
  covered: ReadonlySet<string>
): string[] {
  const after = before.filter((s) => !covered.has(s) || wanted.includes(s));
  for (const s of wanted) if (!after.includes(s)) after.push(s);
  return [...new Set(after)];
}

/**
 * 엑셀 학생 목록과 이 학기 등록 상태를 비교해 학생마다 할 일을 정한다. (DB 변경 없음)
 * keep 에 든 학생(studentId → 이유)은 엑셀에 없어도 퇴원시키지 않는다.
 */
export function planRosterSync(input: {
  entries: readonly RosterSyncEntry[];
  enrollments: readonly RosterEnrollmentState[];
  covered: readonly string[];
  /** 엑셀에 없는 학생을 퇴원 처리할지 */
  withdraw: boolean;
  keep?: ReadonlyMap<string, string>;
}): RosterSyncAction[] {
  const covered = new Set(input.covered);
  const byStudent = new Map(input.enrollments.map((e) => [e.studentId, e]));
  const inExcel = new Set<string>();
  const actions: RosterSyncAction[] = [];

  for (const entry of input.entries) {
    const wanted = [...new Set(entry.subjects)];
    if (!entry.studentId) {
      actions.push({
        kind: "new",
        key: entry.key,
        studentId: null,
        before: [],
        after: wanted,
        status: "재원",
        changed: true,
      });
      continue;
    }
    inExcel.add(entry.studentId);
    const current = byStudent.get(entry.studentId);
    if (!current) {
      actions.push({
        kind: "enroll",
        key: entry.key,
        studentId: entry.studentId,
        before: [],
        after: wanted,
        status: "재원",
        changed: true,
      });
    } else if (current.status !== "재원") {
      // 퇴원했던 반은 되살리지 않는다. 엑셀에서 고른 반으로만 다시 등록한다.
      actions.push({
        kind: "return",
        key: entry.key,
        studentId: entry.studentId,
        before: [...current.subjects],
        after: wanted,
        status: "재원",
        changed: true,
      });
    } else {
      const after = mergeCoveredSubjects(current.subjects, wanted, covered);
      actions.push({
        kind: "carry",
        key: entry.key,
        studentId: entry.studentId,
        before: [...current.subjects],
        after,
        status: "재원",
        changed: !sameSubjects(current.subjects, after),
      });
    }
  }

  for (const current of input.enrollments) {
    if (current.status !== "재원" || inExcel.has(current.studentId)) continue;
    // 엑셀이 다루는 반을 듣지 않는 학생은 이 엑셀과 상관없다.
    if (!current.subjects.some((s) => covered.has(s))) continue;
    const before = [...current.subjects];
    const reason = input.keep?.get(current.studentId);
    if (!input.withdraw || reason) {
      actions.push({
        kind: "keep",
        studentId: current.studentId,
        before,
        after: before,
        status: "재원",
        changed: false,
        reason: reason ?? "퇴원 처리 안 함",
      });
      continue;
    }
    const rest = before.filter((s) => !covered.has(s));
    actions.push(
      rest.length
        ? {
            kind: "drop",
            studentId: current.studentId,
            before,
            after: rest,
            status: "재원",
            changed: true,
          }
        : {
            // 퇴원생도 어느 반이었는지는 남겨 둔다 (지난 기록·통계용)
            kind: "withdraw",
            studentId: current.studentId,
            before,
            after: before,
            status: "퇴원",
            changed: true,
          }
    );
  }

  return actions;
}
