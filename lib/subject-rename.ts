// 반 이름 바꾸기. (서버·클라이언트 공용)
//
// 반 이름은 등록(Enrollment.subjects)·클리닉 기록(Session)·테스트(TestConfig)·별표·공유 링크·
// 시험지 파일과 문자열로 연결되어 있다. 그래서 이름을 바꿀 때는 이 학기 안의 그 모든 곳을
// 한꺼번에 바꾼다 (app/api/admin/terms/[id]). 여기에는 DB 없이 검사·변환만 둔다.

export interface SubjectRename {
  from: string;
  to: string;
}

export const SUBJECT_NAME_MAX_LENGTH = 60;

/** 반 이름으로 쓸 수 없으면 그 이유. 반별 설정(Map)의 키로 쓰여서 점(.)과 $ 시작은 안 된다. */
export function subjectNameProblem(name: string): string | null {
  if (!name) return "반 이름을 입력해 주세요.";
  if (name.length > SUBJECT_NAME_MAX_LENGTH) {
    return `반 이름은 ${SUBJECT_NAME_MAX_LENGTH}자까지 쓸 수 있습니다.`;
  }
  if (name.includes(".") || name.startsWith("$")) {
    return "반 이름에는 점(.)을 쓸 수 없고 $로 시작할 수 없습니다.";
  }
  return null;
}

/**
 * 요청의 renameSubjects 를 검사한다.
 *   from: 이 학기에 저장된 반 (한 번씩만)
 *   to:   새 이름. 저장된 다른 반 이름은 안 된다 (기록이 섞이거나, 맞바꾸기가 되므로)
 * locked(from) 이 참인 반은 바꿀 수 없다 (예: 학교 성적 입력에 이름이 고정된 반).
 */
export function readSubjectRenames(
  value: unknown,
  saved: readonly string[],
  locked?: (subject: string) => boolean
): { ok: true; renames: SubjectRename[] } | { ok: false; error: string } {
  if (value == null) return { ok: true, renames: [] };
  if (!Array.isArray(value)) return { ok: false, error: "반 이름 변경 형식이 올바르지 않습니다." };

  const savedSet = new Set(saved);
  const froms = new Set<string>();
  const tos = new Set<string>();
  const renames: SubjectRename[] = [];
  for (const item of value) {
    const from = typeof item?.from === "string" ? item.from : "";
    const to = typeof item?.to === "string" ? item.to.trim() : "";
    if (!savedSet.has(from)) {
      return { ok: false, error: `'${from}' 반을 이 학기에서 찾을 수 없습니다. 새로 고친 뒤 다시 해 주세요.` };
    }
    if (from === to) continue;
    const problem = subjectNameProblem(to);
    if (problem) return { ok: false, error: problem };
    if (locked?.(from)) {
      return { ok: false, error: `'${from}' 반은 학교 성적 입력에 쓰는 반이라 이름을 바꿀 수 없습니다.` };
    }
    if (froms.has(from)) return { ok: false, error: `'${from}' 반 이름을 두 번 바꾸려고 했습니다.` };
    if (savedSet.has(to)) {
      return {
        ok: false,
        error: `'${to}'은(는) 이 학기에 저장된 다른 반 이름입니다. 다른 이름을 써 주세요.`,
      };
    }
    if (tos.has(to)) return { ok: false, error: `두 반을 같은 이름 '${to}'(으)로 바꿀 수 없습니다.` };
    froms.add(from);
    tos.add(to);
    renames.push({ from, to });
  }
  return { ok: true, renames };
}

/** 반 목록의 이름을 바꾼다. */
export function renameInList(list: readonly string[], renames: readonly SubjectRename[]): string[] {
  const map = new Map(renames.map((r) => [r.from, r.to]));
  return list.map((subject) => map.get(subject) ?? subject);
}

/** 반 이름을 키로 쓰는 설정(날짜·유형 순서·과제 항목 이름)의 키를 바꾼다. */
export function renameKeys<T>(
  value: Record<string, T>,
  renames: readonly SubjectRename[]
): Record<string, T> {
  const map = new Map(renames.map((r) => [r.from, r.to]));
  const out: Record<string, T> = {};
  for (const [subject, item] of Object.entries(value)) out[map.get(subject) ?? subject] = item;
  return out;
}
