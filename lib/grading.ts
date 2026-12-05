// 테스트 답안 키·자동 채점·문항 분석 (서버 전용 모듈을 import 하지 않음 → 클라이언트 공용).

export const DEFAULT_QUESTION_COUNT = 10;
export const MAX_QUESTION_COUNT = 60;
export const MAX_PARTS_PER_QUESTION = 9;
/** 여러 정답을 허용할 때 구분자. (쉼표는 "1,3" 같은 복수 선택 답안이므로 쓰지 않는다) */
export const ANSWER_ALT_SEPARATOR = "|";

export type Difficulty = "최상" | "상" | "중" | "하" | "최하" | "";
export const DIFFICULTIES: Difficulty[] = ["최상", "상", "중", "하", "최하"];

/** 테스트는 항상 100점 만점으로 배점한다. */
export const FULL_SCORE = 100;
/** 한 문항에 허용하는 최대 배점. 서버 정규화 상한과 같다. */
export const MAX_QUESTION_POINTS = 1000;

export interface TestQuestion {
  no: number; // 주 문항 번호 (1부터)
  part: number; // 0 = 부분문제 없음, 1 = (1), 2 = (2) …
  answer: string; // 정답. "|" 로 복수 정답 허용. 문자 답안 가능
  points: number; // 배점
  type: string; // 유형 / 출제 단원 (관리자 입력)
  difficulty: Difficulty;
  choices: number; // 보기 수 (0 = 단답형)
}

/**
 * 배점 입력 초안을 숫자로 읽는다. `5.`은 5로 계산할 수 있지만 입력칸의 문자열은
 * 별도로 유지하며, `.`처럼 아직 숫자가 아닌 값은 null로 돌려준다.
 */
export function parsePointsDraft(raw: unknown): number | null {
  const text = String(raw ?? "")
    .trim()
    .replace(/[,.，．]/g, ".");
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(text)) return null;
  const value = Number(text);
  return Number.isFinite(value) && value >= 0 ? value : null;
}

/** 저장 가능한 배점으로 확정한다 (0~1000, 소수 둘째 자리). */
export function commitPointsDraft(raw: unknown): number {
  const value = parsePointsDraft(raw) ?? 0;
  return Math.round(Math.min(MAX_QUESTION_POINTS, value) * 100) / 100;
}

/** 객관식(보기 선택) 문항인지. choices 0 이면 단답형. */
export function isMultipleChoice(q: { choices: number }): boolean {
  return (q.choices ?? 0) > 0;
}

export const DEFAULT_CHOICES = 5;

/** 문항 표시 이름. 부분문제는 8-(1) 형태. 학생 답안 Map 의 키로도 쓴다. */
export function questionLabel(q: { no: number; part?: number }): string {
  return q.part ? `${q.no}-(${q.part})` : String(q.no);
}

export function blankQuestion(no: number, part = 0): TestQuestion {
  return {
    no,
    part,
    answer: "",
    points: 0,
    type: "",
    difficulty: "",
    choices: DEFAULT_CHOICES,
  };
}

/** 기본 문항 목록 (1..count, 부분문제 없음). 배점은 100점을 균등 배분한다. */
export function buildQuestions(count: number): TestQuestion[] {
  const n = Math.max(1, Math.min(MAX_QUESTION_COUNT, Math.floor(count) || 0));
  return distributePoints(
    Array.from({ length: n }, (_, i) => blankQuestion(i + 1))
  );
}

/**
 * total 을 n 개로 나눈다. 몫은 step 단위로 내림하고, 남는 만큼은 뒤 문항부터 step 씩
 * 더 준다 (시험지는 뒤로 갈수록 어려우므로). 합은 항상 total 과 같다.
 * 예) 100 을 15문항, step 1 → 6×5, 7×10 · 10 을 3개, step 0.1 → 3.3, 3.3, 3.4
 */
export function splitInSteps(total: number, n: number, step: number): number[] {
  if (n <= 0) return [];
  const units = Math.round(total / step);
  const base = Math.floor(units / n);
  const extra = units - base * n;
  return Array.from(
    { length: n },
    (_, i) => Math.round((base + (i >= n - extra ? 1 : 0)) * step * 100) / 100
  );
}

/**
 * 100점 만점 기준으로 배점을 자동 배분한다.
 * 주 문항은 정수 배점(남는 점수는 뒤 문항에 1점씩), 부분문제는 그 몫을 소수점 한 자리까지
 * 나눠 갖는다. 소수점 배점은 최대한 만들지 않는다.
 * 예) 15문항 → 1~5번 6점, 6~15번 7점. 10점 문항의 부분문제 3개 → 3.3, 3.3, 3.4.
 */
/**
 * integer: 정수 배점 (기본). naesin: 고등 내신 기출식 — 소수점 한 자리, 뒤 문항일수록 높고
 * 서답형(단답형)은 객관식보다 높다.
 */
export type PointsStyle = "integer" | "naesin";

/**
 * 내신식 주 문항 몫. 객관식은 순서대로 가중치 1.0→1.6, 서답형은 1.6→2.2 로 두고
 * 100점을 0.1점 단위로 나눈다 (남는 0.1점은 소수 부분이 큰 문항부터 → 순서가 뒤집히지 않는다).
 * 예) 객관식 20 + 서답형 5 → 객관식 2.8~4.5점, 서답형 4.5~6.2점.
 */
function naesinShares(total: number, subjective: boolean[]): number[] {
  const n = subjective.length;
  const ramp = (i: number, count: number) => (count > 1 ? i / (count - 1) : 0);
  const objCount = subjective.filter((s) => !s).length;
  const subCount = n - objCount;
  let oi = 0;
  let si = 0;
  const weights = subjective.map((s) =>
    s ? 1.6 + 0.6 * ramp(si++, subCount) : 1 + 0.6 * ramp(oi++, objCount)
  );
  const sum = weights.reduce((a, w) => a + w, 0);
  const units = Math.round(total * 10);
  const raw = weights.map((w) => (units * w) / sum);
  const floors = raw.map(Math.floor);
  let left = units - floors.reduce((a, f) => a + f, 0);
  const order = raw
    .map((r, i) => ({ i, frac: r - floors[i] }))
    .sort((a, b) => b.frac - a.frac || b.i - a.i);
  for (const { i } of order) {
    if (left <= 0) break;
    floors[i] += 1;
    left -= 1;
  }
  return floors.map((f) => f / 10);
}

export function distributePoints(
  questions: TestQuestion[],
  opts: { total?: number; style?: PointsStyle } = {}
): TestQuestion[] {
  const total = opts.total ?? FULL_SCORE;
  const sorted = sortQuestions(questions);
  const nos = [...new Set(sorted.map((q) => q.no))];
  if (!nos.length) return sorted;

  // 서답형 = 채점 대상(부분문제가 있으면 부분문제)이 모두 단답형인 문항
  const subjective = nos.map((no) => {
    const group = sorted.filter((q) => q.no === no);
    const graded = group.some((q) => q.part) ? group.filter((q) => q.part) : group;
    return graded.every((q) => !isMultipleChoice(q));
  });
  const mainShares =
    opts.style === "naesin"
      ? naesinShares(total, subjective)
      : splitInSteps(total, nos.length, 1);
  const out: TestQuestion[] = [];

  nos.forEach((no, i) => {
    const group = sorted.filter((q) => q.no === no);
    const parts = group.filter((q) => q.part);
    const share = mainShares[i];
    if (!parts.length) {
      out.push(...group.map((q) => ({ ...q, points: share })));
      return;
    }
    // 부분문제가 있으면 주 문항 행은 채점 대상이 아니므로 0점으로 둔다.
    const partShares = splitInSteps(share, parts.length, 0.1);
    let pi = 0;
    for (const q of group) {
      out.push(q.part ? { ...q, points: partShares[pi++] } : { ...q, points: 0 });
    }
  });

  return sortQuestions(out);
}

export function sortQuestions(qs: TestQuestion[]): TestQuestion[] {
  return [...qs].sort((a, b) => a.no - b.no || a.part - b.part);
}

/** 서버/클라이언트 공용 입력 정규화. 잘못된 항목은 버린다. */
export function normalizeQuestions(raw: unknown): TestQuestion[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: TestQuestion[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const src = item as Record<string, unknown>;
    const no = Math.floor(Number(src.no));
    if (!Number.isFinite(no) || no < 1 || no > MAX_QUESTION_COUNT) continue;
    const partRaw = Math.floor(Number(src.part ?? 0));
    const part =
      Number.isFinite(partRaw) && partRaw > 0
        ? Math.min(MAX_PARTS_PER_QUESTION, partRaw)
        : 0;
    const key = `${no}-${part}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const pointsRaw = Number(src.points);
    const choicesRaw = Math.floor(Number(src.choices));
    const difficulty = String(src.difficulty ?? "") as Difficulty;
    out.push({
      no,
      part,
      answer: String(src.answer ?? "").slice(0, 120),
      points:
        Number.isFinite(pointsRaw) && pointsRaw >= 0
          ? Math.round(Math.min(MAX_QUESTION_POINTS, pointsRaw) * 100) / 100
          : 1,
      type: String(src.type ?? "").slice(0, 60),
      difficulty: DIFFICULTIES.includes(difficulty) ? difficulty : "",
      choices:
        Number.isFinite(choicesRaw) && choicesRaw >= 0
          ? Math.min(9, choicesRaw)
          : DEFAULT_CHOICES,
    });
  }
  return sortQuestions(out);
}

/** 문항에 부분문제가 있으면 부분문제만 채점 대상. (8 과 8-(1) 이 같이 있으면 8 은 무시) */
export function gradableQuestions(questions: TestQuestion[]): TestQuestion[] {
  const hasParts = new Set<number>();
  for (const q of questions) if (q.part) hasParts.add(q.no);
  return sortQuestions(questions).filter((q) => q.part || !hasParts.has(q.no));
}

export function totalPoints(questions: TestQuestion[]): number {
  const sum = gradableQuestions(questions).reduce((a, q) => a + (q.points || 0), 0);
  return Math.round(sum * 100) / 100;
}

/** 배점 합 - 100. 0 이면 합산 100점. (+ 는 초과, - 는 부족) */
export function pointsGap(questions: TestQuestion[]): number {
  return Math.round((totalPoints(questions) - FULL_SCORE) * 100) / 100;
}

const FULLWIDTH_OFFSET = 0xfee0;

/* ---------- 위첨자(지수) · 아래 첨자 · 분수 글자 ---------- */
/** 지수로 쓸 수 있는 위첨자. (q 는 위첨자 글자가 없다) */
const SUPERSCRIPT: Record<string, string> = {
  "0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴",
  "5": "⁵", "6": "⁶", "7": "⁷", "8": "⁸", "9": "⁹",
  "+": "⁺", "-": "⁻",
  a: "ᵃ", b: "ᵇ", c: "ᶜ", d: "ᵈ", e: "ᵉ", f: "ᶠ", g: "ᵍ", h: "ʰ", i: "ⁱ",
  j: "ʲ", k: "ᵏ", l: "ˡ", m: "ᵐ", n: "ⁿ", o: "ᵒ", p: "ᵖ", r: "ʳ", s: "ˢ",
  t: "ᵗ", u: "ᵘ", v: "ᵛ", w: "ʷ", x: "ˣ", y: "ʸ", z: "ᶻ",
};
/** 아래 첨자(log₃ 의 밑, aₙ 의 첨자). 유니코드에 아래 첨자가 있는 글자만 (b·c·d … 는 없다) */
const SUBSCRIPT: Record<string, string> = {
  "0": "₀", "1": "₁", "2": "₂", "3": "₃", "4": "₄",
  "5": "₅", "6": "₆", "7": "₇", "8": "₈", "9": "₉",
  "+": "₊", "-": "₋",
  a: "ₐ", e: "ₑ", h: "ₕ", i: "ᵢ", j: "ⱼ", k: "ₖ", l: "ₗ", m: "ₘ", n: "ₙ",
  o: "ₒ", p: "ₚ", r: "ᵣ", s: "ₛ", t: "ₜ", u: "ᵤ", v: "ᵥ", x: "ₓ",
};
const SUPERSCRIPT_DIGITS = "⁰¹²³⁴⁵⁶⁷⁸⁹";
const SUBSCRIPT_DIGITS = "₀₁₂₃₄₅₆₇₈₉";
/** 유니코드 분수 빗금 (³⁄₄). 이렇게 저장된 답도 3/4 와 같은 답으로 본다. */
const FRACTION_SLASH = "⁄";
const PLAIN_OF: Record<string, string> = {
  ...Object.fromEntries(Object.entries(SUPERSCRIPT).map(([k, v]) => [v, k])),
  ...Object.fromEntries(Object.entries(SUBSCRIPT).map(([k, v]) => [v, k])),
  "⁽": "(", "⁾": ")", "⁼": "=", "₍": "(", "₎": ")", "₌": "=",
};
const SUPERSCRIPT_CHARS = Object.values(SUPERSCRIPT).join("") + "⁽⁾⁼";
const SUBSCRIPT_CHARS = Object.values(SUBSCRIPT).join("") + "₍₎₌";
const VULGAR_FRACTIONS: Record<string, string> = {
  "½": "1/2", "⅓": "1/3", "⅔": "2/3", "¼": "1/4", "¾": "3/4",
  "⅕": "1/5", "⅖": "2/5", "⅗": "3/5", "⅘": "4/5", "⅙": "1/6", "⅚": "5/6",
  "⅐": "1/7", "⅛": "1/8", "⅜": "3/8", "⅝": "5/8", "⅞": "7/8", "⅑": "1/9", "⅒": "1/10",
};
const toPlain = (s: string) => [...s].map((c) => PLAIN_OF[c] ?? c).join("");
const isDigit = (c: string | undefined) => !!c && c >= "0" && c <= "9";

/** 한 글자·정수 첨자는 그대로, 여러 글자면 괄호로 묶는다 (2ⁿ⁺¹ → 2^(n+1), aₙ₊₁ → a_(n+1)) */
function scriptGroup(plain: string): string {
  const simple = /^-?(\d+|[a-z])$/i.test(plain) || /^\(.*\)$/.test(plain);
  return simple ? plain : `(${plain})`;
}

/**
 * 위첨자·아래 첨자·분수 글자를 보통 표기로 펼친다. x⁸ → x^8, 2ⁿ⁺¹ → 2^(n+1),
 * log₃ → log_3, ³⁄₄ → 3/4. 직접 친 x^8, log_3, 3/4 와 같은 답으로 보기 위해서다.
 */
function expandScripts(text: string): string {
  const supRun = new RegExp(`[${SUPERSCRIPT_CHARS}]+`, "g");
  const subRun = new RegExp(`[${SUBSCRIPT_CHARS}]+`, "g");
  return text
    .replace(/[½⅓⅔¼¾⅕⅖⅗⅘⅙⅚⅐⅛⅜⅝⅞⅑⅒]/g, (c) => VULGAR_FRACTIONS[c])
    .replace(
      new RegExp(`([${SUPERSCRIPT_DIGITS}]*)${FRACTION_SLASH}([${SUBSCRIPT_DIGITS}]*)`, "g"),
      (_, num: string, den: string) => `${toPlain(num)}/${toPlain(den)}`
    )
    .replace(subRun, (run) => `_${scriptGroup(toPlain(run))}`)
    .replace(supRun, (run) => `^${scriptGroup(toPlain(run))}`);
}

/**
 * 수식 기호는 입력 방식이 여러 가지라(≤ / <=) 비교 전에 한 가지 모양으로 맞춘다.
 * 답안 키와 학생 답안 모두 같은 규칙을 거치므로 어느 쪽으로 써도 같은 답으로 본다.
 */
const MATH_ALIASES: [RegExp, string][] = [
  [/[≤⩽]/g, "<="],
  [/[≥⩾]/g, ">="],
  [/[≠]/g, "!="],
  [/[−–—]/g, "-"],
  [/[×·]/g, "*"],
  [/[÷]/g, "/"],
  [/[∞]/g, "inf"],
  [/[√]/g, "sqrt"],
  [/[π]/g, "pi"],
  [/[°]/g, "deg"],
  [/[⇔↔]/g, "<->"],
  [/[⇒→]/g, "->"],
];

/** 답안 비교용 정규화: 공백 제거 · 소문자 · 전각→반각 · 수식 기호·지수·분수 표기 통일. */
export function normalizeAnswer(value: unknown): string {
  if (value == null) return "";
  let out = String(value)
    .replace(/[！-～]/g, (c) =>
      String.fromCharCode(c.charCodeAt(0) - FULLWIDTH_OFFSET)
    )
    .replace(/[①②③④⑤⑥⑦⑧⑨]/g, (c) => String("①②③④⑤⑥⑦⑧⑨".indexOf(c) + 1));
  out = expandScripts(out);
  for (const [pattern, replacement] of MATH_ALIASES) {
    out = out.replace(pattern, replacement);
  }
  return out
    .replace(/\s+/g, "")
    .replace(/[､、]/g, ",")
    .replace(/[.,]+$/, "")
    .toLowerCase()
    .replace(/\^{2,}/g, "^")
    // x^(-1) · x^(10) 처럼 괄호가 필요 없는 지수는 괄호를 뗀다 (x⁻¹ 과 같은 답)
    .replace(/\^\((-?(?:\d+|[a-z]))\)/g, "^$1")
    // 아래 첨자는 표시만 다를 뿐이라 _ 를 떼고 본다
    // (log₃(20) = log_3(20) = log3(20), a₁ = a_1 = a1, aₙ₊₁ = a_(n+1))
    .replace(/_+\((-?(?:\d+|[a-z]))\)/g, "$1")
    .replace(/_+/g, "");
}

/* ============================== 수식 입력 도우미 ============================== */
/** 답 입력칸 위에 두는 기호 팔레트 */
export const MATH_SYMBOLS: { group: string; items: string[] }[] = [
  { group: "부등호·연산", items: ["≤", "≥", "≠", "±", "√", "²", "³", "×", "÷", "∞"] },
  { group: "집합·기타", items: ["⊂", "⊆", "∈", "∉", "∪", "∩", "∅", "π", "°", "→"] },
];

/** 지수·아래 첨자·분수 버튼. ^ · _ · / 를 넣고, 이어 치는 글자가 위첨자·아래 첨자·분모가 된다. */
export const MATH_SCRIPT_KEYS: { label: string; insert: string; title: string }[] = [
  { label: "xⁿ", insert: "^", title: "지수: 누른 뒤 숫자·문자를 치세요 (x → x⁸)" },
  { label: "xₙ", insert: "_", title: "아래 첨자: 누른 뒤 숫자·문자를 치세요 (log → log₃, a → aₙ)" },
  { label: "a/b", insert: "/", title: "분수: 3/4 처럼 / 로 쓰면 칸을 벗어날 때 분수 모양으로 보입니다" },
];

/** 키보드로 빠르게 치는 약어 → 기호 (긴 것부터 검사). 지수·분수는 applyMathShortcuts 가 따로 처리한다. */
export const MATH_SHORTCUTS: [string, string][] = [
  ["<->", "⇔"],
  ["<=", "≤"],
  [">=", "≥"],
  ["!=", "≠"],
  ["/=", "≠"],
  ["+-", "±"],
  ["->", "→"],
  ["sqrt", "√"],
  ["inf", "∞"],
  ["pi", "π"],
  ["deg", "°"],
];

/**
 * 커서 바로 앞에서 방금 친 글자를 보고 지수 · 아래 첨자 모양으로 바꾼다.
 *  - x^8 → x⁸, 이어 치는 숫자도 지수 (x^10 → x¹⁰, x^-1 → x⁻¹, x^-n → x⁻ⁿ)
 *  - 2^(n+1) → 2ⁿ⁺¹ (괄호를 닫는 순간. 위첨자로 못 쓰는 글자가 있으면 그대로)
 *  - log_3 → log₃, 이어 치는 숫자도 첨자 (log_10 → log₁₀), a_(n+1) → aₙ₊₁
 *    (아래 첨자로 못 쓰는 글자는 log_b 처럼 그대로 두고, 보여 줄 때 아래 첨자로 그린다)
 * 분수는 3/4 그대로 두고, 보여 줄 때 쌓인 분수로 그린다 (lib/math-format).
 */
function applyScriptShortcut(head: string): string | null {
  const typed = head[head.length - 1];
  const prev = head[head.length - 2];
  const body = head.slice(0, -1);

  // 2^(n+1) · a_(n+1) : 괄호를 닫으면 안쪽을 통째로 위첨자 · 아래 첨자로
  if (typed === ")") {
    for (const [mark, map] of [
      ["^", SUPERSCRIPT],
      ["_", SUBSCRIPT],
    ] as const) {
      const m = head.match(new RegExp(`\\${mark}\\(([^()]+)\\)$`));
      if (m && [...m[1]].every((c) => map[c])) {
        const script = [...m[1]].map((c) => map[c]).join("");
        return head.slice(0, head.length - m[0].length) + script;
      }
    }
  }
  // 아래 첨자 이어 쓰기: log₁ 다음 숫자 → log₁₀ (숫자로만 된 첨자일 때만. logₓ₊₁ 뒤의 5 는 진수)
  const subTail = body.match(new RegExp(`[${SUBSCRIPT_CHARS}]+$`))?.[0] ?? "";
  if (isDigit(typed) && subTail && [...subTail].every((c) => SUBSCRIPT_DIGITS.includes(c))) {
    return body + SUBSCRIPT[typed];
  }
  // 아래 첨자 시작: _ 다음 숫자·문자 한 글자 (log_3 → log₃, a_n → aₙ)
  if (prev === "_" && SUBSCRIPT[typed] && /[0-9a-z]/.test(typed)) {
    return body.slice(0, -1) + SUBSCRIPT[typed];
  }
  // 지수 이어 쓰기: x¹ 다음 숫자 → x¹⁰, x⁻ 다음 숫자·문자 → x⁻¹, x⁻ⁿ
  if (
    SUPERSCRIPT[typed] &&
    typed !== "+" &&
    typed !== "-" &&
    (SUPERSCRIPT_DIGITS.includes(prev ?? "_")
      ? isDigit(typed)
      : prev === SUPERSCRIPT["-"])
  ) {
    return body + SUPERSCRIPT[typed];
  }
  // 지수 시작: ^ 다음 한 글자 (숫자·문자·-)
  if (prev === "^" && SUPERSCRIPT[typed] && typed !== "+") {
    return body.slice(0, -1) + SUPERSCRIPT[typed];
  }
  return null;
}

/**
 * 입력 중인 문자열에서 커서 바로 앞의 약어를 기호로 바꾼다.
 * (예: "0<=a" → "0≤a", "x^8" → "x⁸")
 * 커서 앞부분만 검사하므로 커서 뒤 글자는 건드리지 않는다.
 * 한 글자씩 칠 때 부르는 함수라, 지우거나 붙여 넣을 때는 부르지 않는 게 맞다.
 */
export function applyMathShortcuts(
  value: string,
  caret?: number
): { value: string; caret: number } {
  const pos = caret == null ? value.length : caret;
  const head = value.slice(0, pos);
  const tail = value.slice(pos);
  const script = head ? applyScriptShortcut(head) : null;
  if (script != null && script !== head) {
    return { value: script + tail, caret: script.length };
  }
  for (const [from, to] of MATH_SHORTCUTS) {
    if (head.endsWith(from)) {
      const next = head.slice(0, head.length - from.length) + to;
      return { value: next + tail, caret: next.length };
    }
  }
  return { value, caret: pos };
}

/** 정답 키를 허용 답안 목록으로. */
export function acceptedAnswers(key: string): string[] {
  return String(key ?? "")
    .split(ANSWER_ALT_SEPARATOR)
    .map(normalizeAnswer)
    .filter((s) => s !== "");
}

export function isAnswerCorrect(given: unknown, key: string): boolean {
  const g = normalizeAnswer(given);
  if (!g) return false;
  const accepted = acceptedAnswers(key);
  if (!accepted.length) return false;
  return accepted.includes(g);
}

export type AnswerMap = Record<string, string>;

export interface QuestionResult {
  label: string;
  no: number;
  part: number;
  given: string;
  answered: boolean;
  correct: boolean;
  points: number;
  earned: number;
}

/** O 정답 · X 오답 · △ 부분정답 · - 미제출 · / 이 학생은 안 푸는 문항(제외) */
export type MarkSymbol = "O" | "X" | "△" | "-" | "/";

export interface GradeResult {
  score: number;
  max: number;
  pct: number;
  answeredCount: number;
  results: QuestionResult[];
  /** 주 문항 번호별 채점표 (부분문제가 섞이면 △) */
  marks: Record<number, MarkSymbol>;
  /** 이 학생이 풀지 않는 문항 (점수 계산에서 빠진 문항 label) */
  excluded: string[];
}

/**
 * 답안 키 + 학생 답안 → 점수·문항별 정오·채점표.
 *
 * `excluded` 는 그 학생이 아예 풀지 않는 문항이다(미제출과 다르다). 제외된 문항은
 * 만점에서 빠지고, 남은 문항으로 100점을 다시 나눈다. 예를 들어 10문항 중 2문항이
 * 빠지면 남은 8문항이 각 12.5점이 된다.
 */
export function gradeAnswers(
  questions: TestQuestion[],
  answers: AnswerMap | null | undefined,
  excluded?: readonly string[] | null
): GradeResult {
  const skip = new Set(excluded ?? []);
  const all = gradableQuestions(questions);
  const list = skip.size ? all.filter((q) => !skip.has(questionLabel(q))) : all;
  const map = answers ?? {};
  const results: QuestionResult[] = list.map((q) => {
    const label = questionLabel(q);
    const given = String(map[label] ?? "");
    const answered = normalizeAnswer(given) !== "";
    const correct = isAnswerCorrect(given, q.answer);
    return {
      label,
      no: q.no,
      part: q.part,
      given,
      answered,
      correct,
      points: q.points || 0,
      earned: correct ? q.points || 0 : 0,
    };
  });

  const byNo = new Map<number, QuestionResult[]>();
  for (const r of results) {
    const arr = byNo.get(r.no) ?? [];
    arr.push(r);
    byNo.set(r.no, arr);
  }
  const marks: Record<number, MarkSymbol> = {};
  // 부분문제까지 통째로 빠진 문항은 "/" (이 학생은 안 푸는 문항)
  if (skip.size) {
    const kept = new Set(list.map((q) => q.no));
    for (const q of all) if (!kept.has(q.no)) marks[q.no] = "/";
  }
  for (const [no, arr] of byNo) {
    const answered = arr.filter((r) => r.answered).length;
    const correct = arr.filter((r) => r.correct).length;
    if (!answered && !correct) marks[no] = "-";
    else if (correct === arr.length) marks[no] = "O";
    else if (correct === 0) marks[no] = "X";
    else marks[no] = "△";
  }

  // 배점이 100 으로 딱 안 떨어져도(예: 100/9) 점수는 비율로 계산해
  // 항상 100점 만점이 되게 한다. 만점이면 정확히 100점.
  const earned = results.reduce((a, r) => a + r.earned, 0);
  // 제외된 문항은 만점에서도 빠진다 → 남은 문항으로 100점을 다시 나눈 셈이 된다.
  const rawMax = Math.round(list.reduce((a, q) => a + (q.points || 0), 0) * 100) / 100;
  const score =
    rawMax > 0 ? Math.round((earned / rawMax) * FULL_SCORE * 100) / 100 : 0;
  const max = FULL_SCORE;
  return {
    score,
    max,
    pct: Math.round(score),
    answeredCount: results.filter((r) => r.answered).length,
    results,
    marks,
    excluded: [...skip],
  };
}

/** 제외 문항 목록 정규화 (그 회차에 실제로 있는 문항 label 만 남긴다). */
export function normalizeExcluded(
  raw: unknown,
  questions: TestQuestion[]
): string[] {
  if (!Array.isArray(raw)) return [];
  const allowed = new Set(gradableQuestions(questions).map(questionLabel));
  const out = new Set<string>();
  for (const v of raw) {
    const label = String(v ?? "");
    if (allowed.has(label)) out.add(label);
  }
  return [...out];
}

/**
 * 그 학생이 실제로 안 푸는 문항 = 반 전체 제외(회차 공통) 중 그 학생이 푼 문항(`included`)을
 * 뺀 것 + 그 학생만 제외. 학생별 목록은 따로 저장해 두므로, 공통 제외를 풀면 학생별 표시는
 * 그대로 돌아온다.
 */
export function withCommonExcluded(
  common: readonly string[] | null | undefined,
  own: readonly string[] | null | undefined,
  included?: readonly string[] | null
): string[] {
  if (!common?.length) return [...(own ?? [])];
  const takes = new Set(included ?? []);
  return [...new Set([...common.filter((l) => !takes.has(l)), ...(own ?? [])])];
}

/** 학생 답안 Map 정규화 (문항 키에 해당하는 값만, 길이 제한). */
export function normalizeAnswerMap(
  raw: unknown,
  questions: TestQuestion[]
): AnswerMap {
  const allowed = new Set(gradableQuestions(questions).map(questionLabel));
  const out: AnswerMap = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!allowed.has(k)) continue;
    const value = String(v ?? "").trim().slice(0, 120);
    if (value !== "") out[k] = value;
  }
  return out;
}

/** 답안이 하나라도 있는지 (있어야 응시자로 집계). */
export function hasAnyAnswer(answers: AnswerMap | null | undefined): boolean {
  if (!answers) return false;
  return Object.values(answers).some((v) => normalizeAnswer(v) !== "");
}

/* ============================== 점수 분포 ============================== */
export interface ScoreBucket {
  label: string;
  min: number;
  max: number;
}
export const SCORE_BUCKETS: ScoreBucket[] = [
  { label: "90~100", min: 90, max: 100 },
  { label: "70~89", min: 70, max: 89 },
  { label: "50~69", min: 50, max: 69 },
  { label: "30~49", min: 30, max: 49 },
  { label: "0~29", min: 0, max: 29 },
];

export function bucketIndex(pct: number): number {
  const p = Math.max(0, Math.min(100, Math.round(pct)));
  const i = SCORE_BUCKETS.findIndex((b) => p >= b.min && p <= b.max);
  return i < 0 ? SCORE_BUCKETS.length - 1 : i;
}

export function buildDistribution(pcts: number[]): number[] {
  const counts = SCORE_BUCKETS.map(() => 0);
  for (const p of pcts) counts[bucketIndex(p)] += 1;
  return counts;
}
