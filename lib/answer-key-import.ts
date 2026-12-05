// 정답표 불러오기 — 다른 AI가 시험지와 함께 만든 정답표(CSV·엑셀·붙여 넣은 표)를 답안 키로 읽는다.
// 머리글 이름으로 칸을 찾고, 정답 속 쉼표·LaTeX·③ 같은 흔한 어긋남은 고쳐서 읽는다.
// 난이도는 선생님이 표에서 직접 고르므로 정답표에서 읽지 않는다.
// (서버 전용 모듈을 import 하지 않음 → 클라이언트 공용)

import {
  DEFAULT_CHOICES,
  FULL_SCORE,
  MAX_QUESTION_COUNT,
  MAX_QUESTION_POINTS,
  acceptedAnswers,
  distributePoints,
  gradableQuestions,
  isMultipleChoice,
  questionLabel,
  sortQuestions,
  splitInSteps,
  type Difficulty,
  type PointsStyle,
  type TestQuestion,
} from "./grading";
import { COMMON_MATH_UNITS, MAX_TYPE_LENGTH } from "./type-order";

/** 정답표 머리글. 예시 파일은 이 순서로 쓰고, 읽을 때는 이름으로 칸을 찾는다. */
export const ANSWER_KEY_COLUMNS = ["문번", "정답", "유형", "형태", "배점"] as const;

/** 답안 키 정답 길이 상한 (normalizeQuestions 와 같다) */
const MAX_ANSWER_LENGTH = 120;

export interface AnswerKeyRow {
  no: number;
  part: number;
  answer: string;
  type: string;
  choices: number;
  /** 정답표에 적힌 배점 (없으면 null) */
  points: number | null;
}

export interface AnswerKeyIssue {
  /** error = 그 줄을 뺐다, warn = 넣었지만 확인이 필요하다 */
  level: "error" | "warn";
  message: string;
  /** 그 문항 이야기일 때 문항 이름 (8-(1)) */
  label?: string;
  /** 문번을 못 읽은 줄일 때 표의 몇 번째 줄인지 */
  line?: number;
}

export interface AnswerKeyImport {
  rows: AnswerKeyRow[];
  issues: AnswerKeyIssue[];
  /** 모든 문항에 배점이 적혀 있으면 그 합, 하나라도 비었으면 null */
  pointsSum: number | null;
}

export interface AnswerKeyParseOptions {
  /**
   * 이 반에서 쓰던 유형(단원 순서·지난 회차). 띄어쓰기만 다르면 이 이름으로 맞추고,
   * 처음 보는 유형은 알려 준다.
   */
  knownTypes?: readonly string[];
  /** 칸이 넘칠 때(따옴표 없이 쉼표가 든 정답) 다시 붙일 구분자 */
  joiner?: string;
}

/* ============================== 칸 찾기 ============================== */
type Field = "no" | "answer" | "type" | "form" | "points" | "choices";
type Columns = Partial<Record<Field, number>>;

/**
 * 머리글 이름 → 칸. 위 규칙부터 맞춰 본다. 어디에도 안 맞는 칸(난이도 등)은 읽지 않는다.
 * ("문제 형태"는 형태, "문제 유형"은 유형, "정답 번호"는 정답, "문번·번호·문항"은 문번)
 */
const HEADER_RULES: [Field, RegExp][] = [
  ["form", /형태|객관|단답|form|kind/],
  ["choices", /보기|선지|choices?$|options?$/],
  ["type", /유형|단원|type|unit|topic|chapter/],
  ["points", /배점|점수|points?$|score/],
  ["answer", /정답|답|answer|^ans$/],
  ["no", /번|문항|문제|^no\.?$|^number$|^#$|^q$/],
];

/** 머리글이 없을 때 읽는 순서 (= ANSWER_KEY_COLUMNS) */
const DEFAULT_COLUMNS: Columns = { no: 0, answer: 1, type: 2, form: 3, points: 4 };

function mapHeader(cells: string[]): Columns {
  const cols: Columns = {};
  cells.forEach((cell, i) => {
    const key = cell.replace(/\s+/g, "").toLowerCase();
    if (!key) return;
    const rule = HEADER_RULES.find(([, re]) => re.test(key));
    if (rule && cols[rule[0]] == null) cols[rule[0]] = i;
  });
  return cols;
}

const isHeader = (cols: Columns) => cols.no != null && cols.answer != null;

/* ============================== 글 → 표 ============================== */
type Delim = "," | "\t" | "|";

/** CSV·TSV → 행 목록. 큰따옴표로 감싼 칸(쉼표·줄바꿈 포함)과 "" 이스케이프를 지원한다. */
function parseDelimited(text: string, delim: "," | "\t"): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  // 칸의 첫 글자 자리인지 (앞 공백 뒤에 오는 따옴표도 감싼 칸으로 본다)
  let fresh = true;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = false;
    } else if (c === '"' && fresh) {
      quoted = true;
      fresh = false;
      cell = "";
    } else if (c === delim || c === "\n") {
      row.push(cell);
      cell = "";
      fresh = true;
      if (c === "\n") {
        rows.push(row);
        row = [];
      }
    } else {
      if (c !== " ") fresh = false;
      cell += c;
    }
  }
  row.push(cell);
  rows.push(row);
  return rows.map((r) => r.map((s) => s.trim()));
}

/** 마크다운 표 한 줄 → 칸. 칸 속 \| 는 글자 | 로 본다. */
function splitPipeRow(line: string): string[] {
  const cells: string[] = [];
  let cell = "";
  for (let i = 0; i < line.length; i++) {
    if (line[i] === "\\" && line[i + 1] === "|") {
      cell += "|";
      i++;
    } else if (line[i] === "|") {
      cells.push(cell);
      cell = "";
    } else cell += line[i];
  }
  cells.push(cell);
  const t = line.trim();
  if (t.startsWith("|")) cells.shift();
  if (t.endsWith("|") && !t.endsWith("\\|")) cells.pop();
  return cells.map((s) => s.trim());
}

const splitRow = (line: string, d: Delim) =>
  d === "|" ? splitPipeRow(line) : parseDelimited(line, d)[0];

/** 머리글(문번·정답) 줄이면 그 구분자 */
function headerDelim(line: string): Delim | null {
  for (const d of ["\t", ",", "|"] as Delim[]) {
    if (line.includes(d) && isHeader(mapHeader(splitRow(line, d)))) return d;
  }
  return null;
}

/**
 * 붙여 넣은 글 → 표. 머리글 줄을 찾아 구분자를 정하고 그 앞의 설명 글은 버린다.
 * 머리글이 없으면 첫 줄의 구분자로 읽는다.
 */
function splitText(text: string): { rows: string[][]; delim: Delim } {
  const lines = text.split("\n");
  const table = (from: number, d: Delim) => {
    const rest = lines.slice(from);
    return { rows: d === "|" ? rest.map(splitPipeRow) : parseDelimited(rest.join("\n"), d), delim: d };
  };
  for (let i = 0; i < Math.min(lines.length, 40); i++) {
    const d = headerDelim(lines[i]);
    if (!d) continue;
    // "문번, 정답 … 순서로 정리했습니다" 같은 설명 바로 뒤에 진짜 머리글이 오면 그쪽을 쓴다
    const next = lines.slice(i + 1).find((l) => l.trim());
    if (next && headerDelim(next)) continue;
    return table(i, d);
  }
  const first = lines.find((l) => l.trim())?.trim() ?? "";
  return table(0, first.startsWith("|") ? "|" : first.includes("\t") ? "\t" : ",");
}

/** JSON 정답표 → 표 (객체 배열이면 키를 머리글로) */
function jsonRows(value: unknown): unknown[][] | null {
  const list = Array.isArray(value)
    ? value
    : value && typeof value === "object"
    ? (Object.values(value).find(Array.isArray) as unknown[] | undefined)
    : undefined;
  if (!list?.length) return null;
  if (list.every(Array.isArray)) return list as unknown[][];
  // 객체마다 키 이름이 달라도(no / 문번) 같은 칸으로 모은다
  const objects = list.filter(
    (o): o is Record<string, unknown> => !!o && typeof o === "object" && !Array.isArray(o)
  );
  const fields = Object.keys(JSON_HEADER) as Field[];
  return [
    fields.map((f) => JSON_HEADER[f]),
    ...objects.map((o) => {
      const keys = Object.keys(o);
      const cols = mapHeader(keys);
      return fields.map((f) => (cols[f] == null ? "" : o[keys[cols[f]!]]));
    }),
  ];
}

const JSON_HEADER: Record<Field, string> = {
  no: "문번",
  answer: "정답",
  type: "유형",
  form: "형태",
  points: "배점",
  choices: "보기 수",
};

function cellText(v: unknown): string {
  if (v == null) return "";
  if (Array.isArray(v)) return v.map(cellText).join(",");
  return String(v).trim();
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/* ============================== 칸 값 읽기 ============================== */
// 동그라미 숫자: ①~⑨ 와 시험지 PDF에 자주 쓰이는 ➀ ❶ ➊ 계열
const CIRCLED = "①-⑨❶-❾➀-➈➊-➒";
const CIRCLED_G = new RegExp(`[${CIRCLED}]`, "g");
const ONLY_CIRCLED = new RegExp(`^[${CIRCLED}\\s,]+$`);

function circledDigit(c: string): string {
  const code = c.codePointAt(0) ?? 0;
  for (const start of [0x2460, 0x2776, 0x2780, 0x278a]) {
    if (code >= start && code <= start + 8) return String(code - start + 1);
  }
  return c;
}

type Label = { no: number; part: number; sub: boolean };

/** 문번 칸 → 번호. 1 · 1번 · 8-(1) · 8(1) · 8-1 · 8① · 서답형 1 · Q3 */
function parseLabel(raw: string): Label | null {
  let s = raw.replace(/\s+/g, "").replace(/^(?:no\.?|q|문항|문제)/i, "");
  const sub = /^(?:서답형|서술형|서답|서술|주관식|단답형)/.exec(s);
  if (sub) s = s.slice(sub[0].length);
  s = s.replace(CIRCLED_G, (c) => `(${circledDigit(c)})`);
  const m = /^(\d{1,3})(?:번|\.)?(?:[-–—_.]?\((\d)\)|[-–—_.](\d))?(?:번|\.|\))?$/.exec(s);
  if (!m) return null;
  return { no: Number(m[1]), part: Number(m[2] ?? m[3] ?? 0), sub: !!sub };
}

/** 형태 칸 → 보기 수 (객관식 5, "4지선다"·"객관식(4)"는 4 / 단답형 0). 비면 undefined, 알 수 없으면 null. */
function parseForm(raw: string): number | null | undefined {
  const key = raw.replace(/\s+/g, "").toLowerCase();
  if (!key) return undefined;
  if (/객관|선다|선택형|^객$|^mc$|multiple|choice/.test(key)) {
    const n = /([2-9])지|\(([2-9])\)|보기([2-9])/.exec(key);
    return n ? Number(n[1] ?? n[2] ?? n[3]) : DEFAULT_CHOICES;
  }
  if (/단답|주관|서답|서술|논술|^단$|^주$|short|subjective|open/.test(key)) return 0;
  return null;
}

/** 배점 칸 → 숫자 ("3.5점", "[3.5점]" 도 읽는다). 비면 undefined, 숫자가 아니면 null. */
function parsePoints(raw: string): number | null | undefined {
  const s = raw.replace(/[\s[\]()]/g, "").replace(/점$/, "");
  if (!s) return undefined;
  if (!/^\d+(?:\.\d+)?$/.test(s)) return null;
  const v = Number(s);
  return v <= MAX_QUESTION_POINTS ? round2(v) : null;
}

/** LaTeX 기호 → 사이트에서 쓰는 글자 (위에서부터 바꾼다) */
const LATEX_WORDS: [RegExp, string][] = [
  [/\\(?:text|mathrm|mathbf|operatorname)\s*\{([^{}]*)\}/g, "$1"],
  [/\^\s*\{?\s*\\circ\s*\}?/g, "°"],
  [/\\(?:left|right)(?![a-zA-Z])/g, ""],
  [/\\(log|ln|sin|cos|tan)(?![a-zA-Z])/g, "$1"],
  [/\\(?:leqslant|leq|le)(?![a-zA-Z])/g, "≤"],
  [/\\(?:geqslant|geq|ge)(?![a-zA-Z])/g, "≥"],
  [/\\(?:neq|ne)(?![a-zA-Z])/g, "≠"],
  [/\\pm(?![a-zA-Z])/g, "±"],
  [/\\times(?![a-zA-Z])/g, "×"],
  [/\\cdot(?![a-zA-Z])/g, "·"],
  [/\\div(?![a-zA-Z])/g, "÷"],
  [/\\infty(?![a-zA-Z])/g, "∞"],
  [/\\pi(?![a-zA-Z])/g, "π"],
  [/\\theta(?![a-zA-Z])/g, "θ"],
  [/\\alpha(?![a-zA-Z])/g, "α"],
  [/\\beta(?![a-zA-Z])/g, "β"],
  [/\\notin(?![a-zA-Z])/g, "∉"],
  [/\\in(?![a-zA-Z])/g, "∈"],
  [/\\subseteq(?![a-zA-Z])/g, "⊆"],
  [/\\subset(?![a-zA-Z])/g, "⊂"],
  [/\\cup(?![a-zA-Z])/g, "∪"],
  [/\\cap(?![a-zA-Z])/g, "∩"],
  [/\\(?:emptyset|varnothing)(?![a-zA-Z])/g, "∅"],
  [/\\([{}])/g, "$1"],
  [/\\[,;:! ]/g, ""],
];

/** 분수·근호·지수의 한 덩어리. 여러 글자로 된 식이면 괄호로 묶는다 ((n+1)/2, √(x+1)) */
function group(s: string): string {
  const t = s.trim();
  return /^-?[0-9A-Za-z.√πθαβ°]+$/.test(t) ? t : `(${t})`;
}

/**
 * 정답 표기 다듬기: LaTeX(\frac{3}{4}, \sqrt{2}, x^{2}, \log_{3}, \le)와 sqrt(2) 를 사이트에서 치는
 * 모양(3/4, √2, x^2, log_3, ≤)으로 바꾼다. 채점은 원래 표기가 달라도 같은 답으로 보지만,
 * LaTeX 는 그대로 두면 학생 답과 맞지 않는다.
 */
export function tidyAnswer(raw: string): string {
  let s = String(raw ?? "")
    .trim()
    .replace(/^["“”]+|["“”]+$/g, "")
    .replace(/\$/g, "");
  for (const [re, to] of LATEX_WORDS) s = s.replace(re, to);
  // 안쪽 덩어리부터 풀리도록 몇 번 반복한다 (\frac{\sqrt{3}}{2} → √3/2)
  for (let i = 0; i < 6; i++) {
    const next = s
      .replace(/\\[dt]?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, (_, a: string, b: string) => `${group(a)}/${group(b)}`)
      .replace(/\\sqrt\s*\{([^{}]*)\}/g, (_, a: string) => `√${group(a)}`)
      .replace(/\^\s*\{([^{}]*)\}/g, (_, a: string) => `^${group(a)}`)
      .replace(/_\s*\{([^{}]*)\}/g, (_, a: string) => `_${group(a)}`);
    if (next === s) break;
    s = next;
  }
  return s
    .replace(/sqrt\s*\(([^()]*)\)/gi, (_, a: string) => `√${group(a)}`)
    .replace(/sqrt\s*(?=[0-9a-z])/gi, "√")
    .replace(/<=/g, "≤")
    .replace(/>=/g, "≥")
    .replace(/!=/g, "≠")
    .trim();
}

/** 객관식 정답 → 보기 번호 숫자 (③ → 3, "3번" → 3, "②, ④" → 2,4) */
function tidyChoiceAnswer(s: string): string {
  return s.replace(CIRCLED_G, circledDigit).replace(/[번\s()]/g, "").replace(/[、，]/g, ",");
}

const isChoiceAnswer = (answer: string, choices: number) =>
  answer
    .split(/[,|]/)
    .every((p) => /^\d$/.test(p) && Number(p) >= 1 && Number(p) <= choices);

/* ============================== 넘치는 칸 고치기 ============================== */
/** 유형·형태·배점 칸이 제자리 값처럼 보이는 정도 (맞으면 +1, 엉뚱하면 -1) */
function fitScore(row: string[], cols: Columns): number {
  let score = 0;
  const check = (f: Field, ok: (v: string) => boolean) => {
    const at = cols[f];
    const v = at == null ? "" : row[at] ?? "";
    if (v) score += ok(v) ? 1 : -1;
  };
  check("no", (v) => parseLabel(v) != null);
  // 단원 이름은 형태 낱말이나 숫자가 아니다
  check("type", (v) => parseForm(v) == null && parsePoints(v) == null);
  check("form", (v) => parseForm(v) != null);
  check("points", (v) => parsePoints(v) != null);
  check("choices", (v) => /^\d$/.test(v));
  return score;
}

/**
 * 칸이 머리글보다 많은 줄 (예: 따옴표 없이 쓴 6,31, 35, 43,인수분해,…). 넘친 칸을 정답 칸에 다시
 * 붙이거나 끝의 빈 칸을 버려 보고, 유형·형태·배점 칸이 가장 잘 맞는 쪽을 고른다.
 */
function fitRow(cells: string[], width: number, cols: Columns, joiner: string): string[] {
  const at = cols.answer ?? 1;
  let best: string[] | null = null;
  let bestScore = -Infinity;
  for (let k = cells.length - width; k >= 0; k--) {
    const merged = [...cells.slice(0, at), cells.slice(at, at + k + 1).join(joiner), ...cells.slice(at + k + 1)];
    if (merged.slice(width).some(Boolean)) continue;
    const row = merged.slice(0, width);
    const score = fitScore(row, cols);
    if (score > bestScore) {
      best = row;
      bestScore = score;
    }
  }
  return best ?? cells;
}

/* ============================== 정답표 읽기 ============================== */
interface Draft extends Label {
  /** 표의 몇 번째 줄인지 (머리글 = 1) */
  line: number;
  answer: string;
  type: string;
  form: string;
  points: string;
  choices: string;
}

/** 표(행 목록) → 정답표. 엑셀은 행을 그대로, 글은 parseAnswerKeyText 를 거쳐 들어온다. */
export function parseAnswerKeyRows(
  input: readonly unknown[][],
  opts: AnswerKeyParseOptions = {}
): AnswerKeyImport {
  const issues: AnswerKeyIssue[] = [];
  const warn = (message: string, label?: string) => issues.push({ level: "warn", message, label });
  const table = input.map((r) => (Array.isArray(r) ? r.map(cellText) : []));

  const h = table.findIndex((r, i) => i < 40 && isHeader(mapHeader(r)));
  const cols = h >= 0 ? mapHeader(table[h]) : DEFAULT_COLUMNS;
  let width: number = ANSWER_KEY_COLUMNS.length;
  if (h < 0) {
    warn(`머리글(문번·정답) 줄이 없어 ${ANSWER_KEY_COLUMNS.join(", ")} 순서로 읽었습니다.`);
  } else {
    width = table[h].reduce<number>((last, c, i) => (c ? i + 1 : last), 0);
    if (cols.type == null) warn("유형 칸이 없어 유형은 비워 둡니다.");
    if (cols.form == null) warn("형태 칸이 없어 정답이 ①~⑨면 객관식, 아니면 단답형으로 두었습니다.");
  }

  // 1) 줄 → 초안
  const drafts: Draft[] = [];
  for (let i = h + 1; i < table.length; i++) {
    let cells = table[i];
    // 빈 줄 · 마크다운 구분 줄(|---|---|)
    if (cells.every((c) => !c || /^:?-{2,}:?$/.test(c))) continue;
    if (cells.length > width) cells = fitRow(cells, width, cols, opts.joiner ?? ",");
    const get = (f: Field) => {
      const at = cols[f];
      return at == null ? "" : cells[at] ?? "";
    };
    const noText = get("no");
    const label = parseLabel(noText);
    if (!label) {
      // 설명 한 줄(칸 하나)과 합계 줄은 조용히 넘기고, 표처럼 생긴 줄만 알려 준다
      if (cells.filter(Boolean).length >= 2 && !/^(?:합계|총점|총계|계|total|sum)$/i.test(noText)) {
        issues.push({
          level: "error",
          line: i + 1 - Math.max(h, 0),
          message: noText
            ? `문번 '${noText}'을(를) 읽지 못해 이 줄은 뺐습니다.`
            : "문번이 비어 있어 이 줄은 뺐습니다.",
        });
      }
      continue;
    }
    drafts.push({
      ...label,
      line: i + 1 - Math.max(h, 0),
      answer: get("answer"),
      type: get("type"),
      form: get("form"),
      points: get("points"),
      choices: get("choices"),
    });
  }

  // 2) "서답형 1, 2 …" 는 객관식 다음 번호로 잇는다 (이미 이어진 번호면 그대로)
  const subs = drafts.filter((d) => d.sub);
  if (subs.length) {
    const offset = Math.max(0, ...drafts.slice(0, drafts.indexOf(subs[0])).map((d) => d.no));
    if (offset && Math.min(...subs.map((d) => d.no)) <= offset) {
      for (const d of subs) d.no += offset;
      warn(`서답형 번호를 객관식 다음 번호(${offset + 1}번~)로 이었습니다.`);
    }
  }

  // 3) 범위 · 중복
  const seen = new Set<string>();
  const kept: Draft[] = [];
  for (const d of drafts) {
    const label = questionLabel(d);
    // 빠진 줄 이야기라 문항 이름 대신 줄 번호로 알려 준다 (남은 같은 번호 줄과 헷갈리지 않게)
    if (d.no < 1 || d.no > MAX_QUESTION_COUNT) {
      issues.push({ level: "error", line: d.line, message: `${label}번 — 문번은 1~${MAX_QUESTION_COUNT}번까지만 쓸 수 있어 이 줄은 뺐습니다.` });
    } else if (seen.has(label)) {
      issues.push({ level: "error", line: d.line, message: `${label}번이 앞에도 있어 이 줄은 뺐습니다.` });
    } else {
      seen.add(label);
      kept.push(d);
    }
  }

  // 4) 부분문제가 있는 문항의 큰 번호 줄은 채점하지 않으므로 빼고, 빈 칸의 기본값으로만 쓴다
  const partNos = new Set(kept.filter((d) => d.part).map((d) => d.no));
  const mains = new Map<number, Draft>();
  for (const d of kept) if (!d.part && partNos.has(d.no)) mains.set(d.no, d);
  const graded = kept.filter((d) => d.part || !partNos.has(d.no));

  const known = opts.knownTypes ?? [];
  const squash = (s: string) => s.replace(/\s+/g, "");
  const unknownTypes = new Set<string>();

  const rows: AnswerKeyRow[] = graded.map((d) => {
    const main = d.part ? mains.get(d.no) : undefined;
    const inherit = (k: "type" | "form" | "choices") => d[k] || main?.[k] || "";
    const label = questionLabel(d);

    // 형태 → 보기 수 (0 = 단답형)
    const formText = inherit("form");
    let choices = parseForm(formText);
    if (choices == null) {
      const guess = ONLY_CIRCLED.test(d.answer) ? DEFAULT_CHOICES : 0;
      const name = guess ? "객관식" : "단답형";
      if (choices === null) warn(`형태 '${formText}'을(를) 알 수 없어 ${name}으로 두었습니다.`, label);
      else if (cols.form != null) warn(`형태가 비어 있어 ${name}으로 두었습니다.`, label);
      choices = guess;
    }
    const choiceCount = Number(inherit("choices"));
    if (choices > 0 && Number.isInteger(choiceCount) && choiceCount >= 2 && choiceCount <= 9) {
      choices = choiceCount;
    }

    // 정답
    let answer = tidyAnswer(d.answer);
    if (choices > 0) answer = tidyChoiceAnswer(answer);
    if (answer.length > MAX_ANSWER_LENGTH) {
      answer = answer.slice(0, MAX_ANSWER_LENGTH);
      warn(`정답이 너무 길어 앞 ${MAX_ANSWER_LENGTH}자만 넣었습니다.`, label);
    }
    if (!answer) warn("정답이 비어 있습니다.", label);
    else if (choices > 0 && !isChoiceAnswer(answer, choices)) {
      warn(`객관식인데 정답 '${answer}'이(가) 보기 번호(1~${choices})가 아닙니다.`, label);
    } else if (answer.includes("\\")) {
      warn(`정답에 LaTeX 기호가 남아 있습니다: ${answer}`, label);
    }

    // 유형 (띄어쓰기만 다르면 이 반에서 쓰던 이름으로)
    let type = inherit("type").replace(/\s+/g, " ").trim().slice(0, MAX_TYPE_LENGTH);
    if (type && known.length && !known.includes(type)) {
      const same = known.find((k) => squash(k) === squash(type));
      if (same) type = same;
      else unknownTypes.add(type);
    }

    // 배점
    const points = parsePoints(d.points);
    if (points === null) warn(`배점 '${d.points}'을(를) 숫자로 읽지 못했습니다.`, label);

    return { no: d.no, part: d.part, answer, type, choices, points: points ?? null };
  });
  rows.sort((a, b) => a.no - b.no || a.part - b.part);

  // 부분문제 배점이 비었고 큰 번호 줄에만 배점이 있으면 소수점 한 자리로 나눠 준다 (7 → 3.5, 3.5)
  for (const [no, main] of mains) {
    const total = parsePoints(main.points);
    const parts = rows.filter((r) => r.no === no);
    if (total != null && parts.some((r) => r.points == null)) {
      splitInSteps(total, parts.length, 0.1).forEach((p, i) => (parts[i].points = p));
    }
  }

  const withPoints = rows.filter((r) => r.points != null).length;
  const pointsSum =
    rows.length && withPoints === rows.length
      ? round2(rows.reduce((a, r) => a + (r.points ?? 0), 0))
      : null;
  if (withPoints && withPoints < rows.length) {
    warn("배점이 일부 문항에만 있어 배점은 100점 자동 배분으로 채웁니다.");
  } else if (pointsSum != null && pointsSum !== FULL_SCORE) {
    warn(`정답표 배점의 합이 ${pointsSum}점입니다 (100점이 아님).`);
  }
  if (unknownTypes.size) {
    warn(`단원 순서·지난 회차에 없던 유형: ${[...unknownTypes].join(", ")} — 이름이 맞는지 확인하세요.`);
  }
  if (!rows.length) {
    issues.push({ level: "error", message: "읽은 문항이 없습니다. 머리글(문번, 정답 …)과 내용을 확인해 주세요." });
  }
  // 뺀 줄(오류)을 줄 번호 순으로 먼저, 확인할 점(경고)은 그 뒤에 나온 순서대로
  issues.sort((a, b) =>
    a.level === b.level ? (a.line ?? 0) - (b.line ?? 0) : a.level === "error" ? -1 : 1
  );
  return { rows, issues, pointsSum };
}

/**
 * 붙여 넣은 글 → 정답표. CSV · TSV(웹 표 복사) · 마크다운 표 · JSON 을 읽고,
 * 코드 블록 표시(```)와 표 앞뒤의 설명 글은 건너뛴다.
 */
export function parseAnswerKeyText(text: string, opts: AnswerKeyParseOptions = {}): AnswerKeyImport {
  const clean = String(text ?? "")
    .replace(/^\uFEFF/, "")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .filter((line) => !/^\s*```/.test(line))
    .join("\n");
  const trimmed = clean.trim();
  if (/^[[{]/.test(trimmed)) {
    try {
      const rows = jsonRows(JSON.parse(trimmed));
      if (rows) return parseAnswerKeyRows(rows, opts);
    } catch {
      // JSON 이 아니면 표로 읽는다
    }
  }
  const { rows, delim } = splitText(clean);
  return parseAnswerKeyRows(rows, { ...opts, joiner: delim });
}

/**
 * 정답표 파일 바이트 → 글. UTF-8(BOM 포함)이 기본이고, 엑셀이 한글 CSV 를 저장할 때 쓰는
 * EUC-KR 과 '유니코드 텍스트'(UTF-16)도 읽는다.
 */
export function decodeAnswerKeyFile(data: ArrayBuffer | Uint8Array): string {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("euc-kr").decode(bytes);
  }
}

/**
 * 읽은 정답표 → 답안 키. `useFilePoints` 면 정답표 배점(모든 문항에 있을 때만)을 그대로 쓰고,
 * 아니면 그 회차 방식(정수 / 기출 내신식)으로 100점을 배분한다.
 * 난이도는 정답표에 없으므로 `keepDifficultyFrom`(지금 표)에서 같은 문번의 난이도를 그대로 가져온다.
 * (부분문제로 나뉘거나 합쳐졌으면 같은 큰 번호의 난이도)
 */
export function answerKeyQuestions(
  result: AnswerKeyImport,
  opts: {
    useFilePoints: boolean;
    style: PointsStyle;
    keepDifficultyFrom?: readonly TestQuestion[];
  }
): TestQuestion[] {
  const current = sortQuestions([...(opts.keepDifficultyFrom ?? [])]);
  const byLabel = new Map(current.map((q) => [questionLabel(q), q.difficulty]));
  const byNo = new Map<number, Difficulty>();
  for (const q of current) if (q.difficulty && !byNo.has(q.no)) byNo.set(q.no, q.difficulty);

  const questions: TestQuestion[] = result.rows.map((r) => {
    const label = questionLabel(r);
    return {
      no: r.no,
      part: r.part,
      answer: r.answer,
      points: r.points ?? 0,
      type: r.type,
      difficulty: (byLabel.has(label) ? byLabel.get(label) : byNo.get(r.no)) ?? "",
      choices: r.choices,
    };
  });
  return opts.useFilePoints && result.pointsSum != null
    ? sortQuestions(questions)
    : distributePoints(questions, { style: opts.style });
}

/* ============================== 지금 표와 비교 ============================== */
export interface AnswerKeyFieldChange {
  name: "정답" | "유형" | "형태" | "배점";
  before: string;
  after: string;
}

export interface AnswerKeyDiff {
  label: string;
  /** added = 새로 생기는 문항, removed = 없어지는 문항, changed = 칸이 바뀌는 문항 */
  status: "added" | "removed" | "changed";
  /** 새로 생기거나 없어지는 문항의 정답 */
  answer?: string;
  fields: AnswerKeyFieldChange[];
}

const formName = (q: TestQuestion) => (isMultipleChoice(q) ? `객관식 (${q.choices})` : "단답형");

/** 같은 답으로 채점되는지 (x² 와 x^2 처럼 표기만 다르면 같은 답) */
function sameAnswer(a: string, b: string): boolean {
  const key = (s: string) => [...new Set(acceptedAnswers(s))].sort().join("|");
  return key(a) === key(b);
}

/**
 * 지금 표(before)를 정답표(after)로 바꾸면 달라지는 곳. 채점 대상 문항끼리 문번으로 맞춰
 * 정답 · 유형 · 형태 · 배점을 비교한다. 난이도는 같은 문번에 그대로 남으므로 보지 않는다.
 */
export function answerKeyDiff(
  before: readonly TestQuestion[],
  after: readonly TestQuestion[]
): AnswerKeyDiff[] {
  const old = new Map(gradableQuestions([...before]).map((q) => [questionLabel(q), q]));
  const next = new Map(gradableQuestions([...after]).map((q) => [questionLabel(q), q]));
  const labels = sortQuestions([
    ...old.values(),
    ...[...next.values()].filter((q) => !old.has(questionLabel(q))),
  ]).map(questionLabel);

  const out: AnswerKeyDiff[] = [];
  for (const label of labels) {
    const a = old.get(label);
    const b = next.get(label);
    if (!a || !b) {
      out.push({
        label,
        status: a ? "removed" : "added",
        answer: (a ?? b)?.answer ?? "",
        fields: [],
      });
      continue;
    }
    const fields: AnswerKeyFieldChange[] = [];
    if (!sameAnswer(a.answer, b.answer)) {
      fields.push({ name: "정답", before: a.answer.trim(), after: b.answer.trim() });
    }
    if (a.type.trim() !== b.type.trim()) {
      fields.push({ name: "유형", before: a.type.trim(), after: b.type.trim() });
    }
    if (formName(a) !== formName(b)) {
      fields.push({ name: "형태", before: formName(a), after: formName(b) });
    }
    if (Math.abs((a.points || 0) - (b.points || 0)) >= 0.005) {
      fields.push({ name: "배점", before: String(a.points || 0), after: String(b.points || 0) });
    }
    if (fields.length) out.push({ label, status: "changed", fields });
  }
  return out;
}

/* ============================== 다른 AI 의 파일 저장소 · 지침 ============================== */
export const ANSWER_KEY_EXAMPLE_FILENAME = "정답표_예시.csv";
export const UNIT_ORDER_FILENAME = "공통수학_단원순서.txt";

/** 저장소에 넣어 두는 예시 정답표 (형식 견본) */
export const ANSWER_KEY_EXAMPLE_CSV =
  [
    ANSWER_KEY_COLUMNS.join(","),
    "1,3,다항식의 연산,객관식,",
    "2,5,항등식과 나머지정리,객관식,",
    "3,2,인수분해,객관식,",
    "4,4,복소수,객관식,",
    "5,1,이차방정식,객관식,",
    "6,2x(x^2+3y^2),인수분해,단답형,",
    "7,-1/2|-0.5,이차방정식,단답형,",
    '8,"-2, 1, 3",여러 가지 방정식,단답형,',
    "9-(1),-1≤x≤3,여러 가지 부등식,단답형,",
    "9-(2),3,여러 가지 부등식,단답형,",
    "10,2√3,이차방정식과 이차함수,단답형,",
  ].join("\n") + "\n";

/** 저장소에 넣어 두는 단원 순서. AI 는 이 목록에서 문항마다 단원을 골라 유형 칸에 쓴다. */
export const UNIT_ORDER_TEXT =
  [
    "공통수학 단원 순서 (배우는 순서 · 한 줄에 한 단원 · 정답표 유형 칸에는 이 이름을 그대로 씁니다)",
    "",
    ...COMMON_MATH_UNITS,
  ].join("\n") + "\n";

/** 시험지를 만드는 AI 의 지침(프로젝트 안내)에 넣어 두는 글 */
export const ANSWER_KEY_PROMPT = [
  "[정답표 CSV 함께 만들기 — 시험지를 만들 때마다 항상 적용]",
  "",
  "문제지·해설지를 만들 때마다 '더브코 알파 클리닉' 사이트에 올릴 정답표 CSV 파일을 반드시 하나 더 만들어 주세요. 프로젝트 파일(저장소)에 있는 두 파일을 따릅니다.",
  `- 「${ANSWER_KEY_EXAMPLE_FILENAME}」: 정답표 형식 견본. 머리글·칸 순서·쓰는 방식을 똑같이 맞춥니다.`,
  `- 과목별 단원 순서 파일 (예: 「${UNIT_ORDER_FILENAME}」): 문항마다 어느 단원인지 판별해 이 목록의 단원 이름을 유형 칸에 씁니다.`,
  "",
  "■ 파일",
  "- 이름: 문제지 파일 이름의 '문제지'를 '정답표'로 바꾸고 확장자만 .csv (예: 20261122_03_유성고_고2_수학2_정답표.csv)",
  `- UTF-8 CSV. 첫 줄은 머리글 그대로 → ${ANSWER_KEY_COLUMNS.join(",")}`,
  "- 한 문항에 한 줄씩, 문번 순서대로. 머리글 말고는 설명·빈 줄·합계 줄을 넣지 않습니다.",
  "- 난이도 칸은 만들지 않습니다 (난이도는 선생님이 사이트에서 직접 입력합니다).",
  "- 파일을 만들 수 없는 환경이면 같은 내용을 ```csv 코드 블록 하나에만 담아 주세요.",
  "",
  "■ 칸별 규칙",
  "1) 문번: 시험지 번호 그대로 1부터. 서답형도 번호를 이어 갑니다 (객관식이 18번까지면 서답형 1번 → 19).",
  "   부분문제는 9-(1), 9-(2)처럼 쓰고, 큰 번호(9) 줄은 따로 쓰지 않습니다.",
  "2) 정답: 해설지의 최종 정답과 반드시 같게.",
  "   - 객관식은 보기 번호 숫자 하나만 (③ → 3). 보기에 적힌 값(-6 등)을 쓰지 않습니다.",
  "   - 단답형은 값만 (x=3 → 3). 부등식·식 자체가 답이면 그대로 (-1≤x≤3).",
  "   - 수식은 키보드 글자로: 지수 x^2, 아래 첨자 log_3(20)·a_n, 분수 3/4, 근호 2√3·√(x+1), 부등호 ≤ ≥ ≠, π. LaTeX($, \\frac, \\sqrt)는 쓰지 않습니다.",
  "   - 다른 표기도 정답으로 인정하려면 | 로 구분합니다 (-1/2|-0.5).",
  '   - 정답에 쉼표가 있으면 칸 전체를 큰따옴표로 감쌉니다 ("-2, 1, 3").',
  "   - 증명처럼 한 값으로 쓸 수 없는 답은 비워 둡니다.",
  "3) 유형: 그 시험 과목의 단원 순서 파일에서, 문제를 푸는 데 중심이 되는 개념이 속한 단원 하나를 골라 띄어쓰기까지 그대로 씁니다.",
  "   여러 단원이 섞여도 하나만 씁니다. 저장소에 단원 순서 파일이 없는 과목이면 교과서 중단원 이름을 씁니다.",
  "4) 형태: 객관식 / 단답형 중 하나. 보기에서 고르면 객관식, 답을 직접 쓰면 단답형 (서답형·서술형도 단답형).",
  "5) 배점: 문제지에 [3.5점]처럼 적혀 있으면 숫자만 (3.5). 부분문제는 각자의 배점, 따로 없으면 큰 문항 배점을 나눠 적습니다. 배점이 안 적힌 시험지면 비워 둡니다.",
  "",
  "■ 내기 전에 확인",
  "- 줄 수가 시험지 문항 수(부분문제 포함)와 같고 빠진 번호가 없는지",
  "- 모든 정답이 해설지와 같은지, 객관식 정답이 보기 번호인지",
  "- 유형이 모두 단원 순서 파일의 이름과 글자 하나 다르지 않은지",
].join("\n");
