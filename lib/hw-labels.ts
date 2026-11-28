// 반별 과제 항목 이름. 과제 칸은 두 개(hwDone · hwSsen)로 고정이고, 이름만 수업마다
// 다르게 붙인다 (예: "교재 / 부교재", "프린트 / 쎈"). 클라이언트·서버 공용.

/** [첫째 칸(hwDone), 둘째 칸(hwSsen)] */
export type HwLabels = [string, string];
export type HwLabelsBySubject = Record<string, HwLabels>;

export const DEFAULT_HW_LABELS: HwLabels = ["교재", "부교재"];
export const HW_LABEL_MAX_LENGTH = 20;

function entries(value: unknown): [string, unknown][] {
  if (value instanceof Map) return [...value.entries()];
  if (!value || typeof value !== "object" || Array.isArray(value)) return [];
  return Object.entries(value as Record<string, unknown>);
}

/** 한 반의 항목 이름 정규화. 비어 있는 칸은 기본 이름으로 채운다. */
export function normalizeHwLabels(value: unknown): HwLabels {
  const arr = Array.isArray(value) ? value : [];
  return DEFAULT_HW_LABELS.map((fallback, i) => {
    const raw = arr[i];
    const name = typeof raw === "string" ? raw.trim().slice(0, HW_LABEL_MAX_LENGTH) : "";
    return name || fallback;
  }) as HwLabels;
}

export const sameHwLabels = (a: HwLabels, b: HwLabels) => a[0] === b[0] && a[1] === b[1];

export const isDefaultHwLabels = (labels: HwLabels) => sameHwLabels(labels, DEFAULT_HW_LABELS);

/** 학기에 저장할 반별 이름. 기본 이름 그대로인 반과 학기에 없는 반은 뺀다. */
export function normalizeHwLabelsBySubject(
  value: unknown,
  subjects?: readonly string[]
): HwLabelsBySubject {
  const allowed = subjects ? new Set(subjects) : null;
  const out: HwLabelsBySubject = {};
  for (const [rawSubject, rawLabels] of entries(value)) {
    const subject = rawSubject.trim();
    if (!subject || (allowed && !allowed.has(subject))) continue;
    const labels = normalizeHwLabels(rawLabels);
    if (!isDefaultHwLabels(labels)) out[subject] = labels;
  }
  return out;
}

/**
 * 저장된 반별 이름에 patch 에 담긴 반만 덮어쓴다. patch 에 없는 반은 그대로 두고,
 * 기본 이름(또는 빈 칸)으로 보낸 반은 지운다. 한 반만 고치는 화면이 다른 기기에서 바꾼
 * 다른 반 이름을 옛 값으로 덮어쓰지 않게 하려는 것이다.
 */
export function mergeHwLabelsBySubject(
  current: unknown,
  patch: unknown,
  subjects?: readonly string[]
): HwLabelsBySubject {
  const allowed = subjects ? new Set(subjects) : null;
  const out = normalizeHwLabelsBySubject(current, subjects);
  for (const [rawSubject, rawLabels] of entries(patch)) {
    const subject = rawSubject.trim();
    if (!subject || (allowed && !allowed.has(subject))) continue;
    const labels = normalizeHwLabels(rawLabels);
    if (isDefaultHwLabels(labels)) delete out[subject];
    else out[subject] = labels;
  }
  return out;
}

/** 이 반의 과제 항목 이름 (설정이 없으면 기본 이름). */
export function hwLabelsFor(
  bySubject: Record<string, readonly string[]> | null | undefined,
  subject: string
): HwLabels {
  return normalizeHwLabels(bySubject?.[subject]);
}
