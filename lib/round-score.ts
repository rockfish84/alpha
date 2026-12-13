// 한 회차(날짜·반)의 응시자 점수. 학생 화면 분석(lib/analysis.ts)과 관리자 성적 통계
// (lib/class-stats.ts)가 같은 규칙으로 점수를 내도록 한곳에 둔다. 서버 전용 모듈을 import 하지 않는다.
import {
  FULL_SCORE,
  gradeAnswers,
  normalizeExcluded,
  normalizeQuestions,
  withCommonExcluded,
  type AnswerMap,
  type GradeResult,
  type TestQuestion,
} from "./grading";

/** Mongoose 배열 / lean 결과 → 제외 문항 label 목록. */
export function toExcludedList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((v) => String(v ?? "")).filter(Boolean);
}

/** Mongoose Map / lean 결과 / 일반 객체를 모두 답안 객체로 정규화. */
export function toAnswerMap(value: unknown): AnswerMap {
  if (!value) return {};
  const entries =
    value instanceof Map
      ? [...value.entries()]
      : typeof value === "object"
      ? Object.entries(value as Record<string, unknown>)
      : [];
  const out: AnswerMap = {};
  for (const [k, v] of entries) {
    if (typeof k !== "string" || k.startsWith("$")) continue;
    const s = String(v ?? "");
    if (s !== "") out[k] = s;
  }
  return out;
}

export function pctOf(score: number, max: number): number {
  if (!max) return 0;
  return Math.round((score / max) * 100);
}

/** 회차 설정(TestConfig)에서 채점에 쓰는 값 */
export interface RoundSetup {
  questions: TestQuestion[];
  /**
   * 정답이 하나라도 들어간 답안 키가 있는지. 정답을 아직 채우지 않은 문항 설정(유형·배점만
   * 등록한 상태)은 답안 키로 치지 않는다 — 이런 회차는 관리자가 점수만 직접 넣는다.
   */
  hasKey: boolean;
  /** 학생·학부모에게 공개된 회차인지 (설정이 없으면 공개) */
  published: boolean;
  /** 반 전체가 안 푸는 문항 — 모든 학생 만점에서 빠지고 문항별 분석에도 내지 않는다 */
  commonExcluded: string[];
  /** 100점 환산 기준 만점 */
  paperMax: number;
}

export function readRoundSetup(config: any): RoundSetup {
  const questions = normalizeQuestions(config?.questions ?? []);
  const hasKey = questions.some((q) => q.answer.trim() !== "");
  return {
    questions,
    hasKey,
    published: !config || config.answersPublished !== false,
    commonExcluded: normalizeExcluded(config?.excludedQuestions, questions),
    paperMax: hasKey ? FULL_SCORE : (config?.maxScore ?? FULL_SCORE) || FULL_SCORE,
  };
}

/** 채점에 필요한 세션 필드 */
export interface RoundRowLike {
  testScore?: number | null;
  testMaxOverride?: number | null;
  testAnswers?: unknown;
  testExcluded?: unknown;
  testIncluded?: unknown;
}

export interface ScoredRow<R> {
  row: R;
  score: number;
  /** 100점 환산 점수 (정수) */
  pct: number;
  answers: AnswerMap;
  /** 그 학생이 안 푸는 문항 (반 전체 제외 포함, 문항별 통계에서 분모에도 빠진다) */
  skip: Set<string>;
  /** 답안 키로 채점한 결과 (점수만 입력한 회차는 없음) */
  grade: GradeResult | null;
}

/** 응시자: 답안 키가 있으면 답안을 입력한 학생, 없으면 점수를 입력한 학생 */
export function scoreRound<R extends RoundRowLike>(
  rows: readonly R[],
  setup: RoundSetup
): ScoredRow<R>[] {
  const { questions, hasKey, commonExcluded, paperMax } = setup;
  const scored: ScoredRow<R>[] = [];
  for (const row of rows) {
    const answers = toAnswerMap(row.testAnswers);
    const skip = new Set(
      withCommonExcluded(
        commonExcluded,
        toExcludedList(row.testExcluded),
        toExcludedList(row.testIncluded)
      )
    );
    if (hasKey && Object.keys(answers).length) {
      const grade = gradeAnswers(questions, answers, [...skip]);
      scored.push({ row, score: grade.score, pct: grade.pct, answers, skip, grade });
    } else if (!hasKey && row.testScore != null) {
      const max = row.testMaxOverride ?? paperMax;
      scored.push({
        row,
        score: Number(row.testScore),
        pct: pctOf(Number(row.testScore), max || 1),
        answers: {},
        skip,
        grade: null,
      });
    }
  }
  return scored;
}
