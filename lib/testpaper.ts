// 회차 테스트(답안 키) 조회·저장·자동 채점 (서버 전용).
import { Session, TestConfig } from "./models";
import { isoDate, toDate } from "./date";
import {
  FULL_SCORE,
  gradeAnswers,
  normalizeExcluded,
  normalizeQuestions,
  totalPoints,
  withCommonExcluded,
  type AnswerMap,
  type TestQuestion,
} from "./grading";
import { normalizeRegions } from "./regions";
import type { QuestionRegion } from "./analysis-types";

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

export interface ClientTestPaper {
  subject: string;
  date: string;
  maxScore: number;
  detail: string;
  additionalMessage: string;
  questions: TestQuestion[];
  /** 반 전체가 안 푸는 문항 (모든 학생 만점에서 빠짐) */
  excludedQuestions: string[];
  answersPublished: boolean;
  /** 기출 회차 — 유형별 강약점 집계에서 제외 */
  pastExam: boolean;
  /** 어느 학교 기출인지 (표시용) */
  pastExamSchool: string;
  questionRegions: QuestionRegion[];
}

export function serializeTestPaper(doc: any): ClientTestPaper {
  const questions = normalizeQuestions(doc?.questions ?? []);
  return {
    subject: (doc?.subject ?? "") as string,
    date: doc?.date ? isoDate(doc.date) : "",
    maxScore: (doc?.maxScore ?? 10) as number,
    detail: (doc?.detail ?? "") as string,
    additionalMessage: (doc?.additionalMessage ?? "") as string,
    questions,
    excludedQuestions: normalizeExcluded(doc?.excludedQuestions, questions),
    answersPublished: doc?.answersPublished !== false,
    pastExam: !!doc?.pastExam,
    pastExamSchool: (doc?.pastExamSchool ?? "") as string,
    questionRegions: normalizeRegions(doc?.questionRegions ?? []),
  };
}

/** 그 학기의 회차별 답안 키 맵 { "YYYY-MM-DD|과목": ClientTestPaper }. */
export async function buildPaperMap(
  termId: string,
  filter: { subject?: string; date?: string } = {}
): Promise<Record<string, ClientTestPaper>> {
  const query: Record<string, any> = { term: termId };
  if (filter.subject) query.subject = filter.subject;
  if (filter.date) query.date = toDate(filter.date);
  const docs = await TestConfig.find(query).lean();
  const map: Record<string, ClientTestPaper> = {};
  for (const d of docs) {
    const paper = serializeTestPaper(d);
    if (!paper.questions.length) continue;
    map[`${paper.date}|${paper.subject}`] = paper;
  }
  return map;
}

/**
 * 답안 키나 반 전체 제외 문항이 바뀌면 그 회차에 답안이 입력된 모든 학생을 다시 채점한다.
 * 답안이 없는 학생(= 미응시/수동 입력 회차)의 기존 점수는 건드리지 않는다.
 */
export async function regradeTest(
  termId: string,
  subject: string,
  dateIso: string,
  questions: TestQuestion[],
  commonExcluded: string[] = []
): Promise<number> {
  const docs = await Session.find({
    term: termId,
    subject,
    date: toDate(dateIso),
  }).lean();

  const ops = [];
  for (const d of docs) {
    const answers = toAnswerMap((d as any).testAnswers);
    if (!Object.keys(answers).length) continue;
    const { score } = gradeAnswers(
      questions,
      answers,
      withCommonExcluded(
        commonExcluded,
        toExcludedList((d as any).testExcluded),
        toExcludedList((d as any).testIncluded)
      )
    );
    ops.push({
      updateOne: {
        filter: { _id: d._id },
        update: {
          $set: {
            testScore: score,
            testAuto: true,
            testScale100: true,
            testMaxOverride: null,
          },
        },
      },
    });
  }
  if (ops.length) await Session.bulkWrite(ops as any);
  return ops.length;
}

/**
 * 한 학생의 답안을 저장하고 즉시 채점한다. `excluded`(그 학생만 안 푸는 문항)와
 * `included`(반 전체 제외 문항 중 그 학생은 푼 문항)는 그대로 저장하고, 채점할 때는
 * 반 전체 제외 문항(`commonExcluded`)과 합친다.
 */
export async function saveAndGrade(
  termId: string,
  studentId: string,
  subject: string,
  dateIso: string,
  answers: AnswerMap,
  questions: TestQuestion[],
  excluded: string[] = [],
  commonExcluded: string[] = [],
  included: string[] = []
) {
  const result = gradeAnswers(
    questions,
    answers,
    withCommonExcluded(commonExcluded, excluded, included)
  );
  const hasAnswers = Object.keys(answers).length > 0;
  const set: Record<string, any> = hasAnswers
    ? {
        testAnswers: answers,
        testExcluded: excluded,
        testIncluded: included,
        testScore: result.score,
        testAuto: true,
        testScale100: true,
        testMaxOverride: null,
      }
    : // 답안을 모두 지우면 자동 채점 점수도 함께 비운다. (제외 문항 표시는 남겨 둔다)
      {
        testAnswers: {},
        testExcluded: excluded,
        testIncluded: included,
        testScore: null,
        testAuto: false,
        testScale100: false,
      };

  await Session.findOneAndUpdate(
    { term: termId, student: studentId, subject, date: toDate(dateIso) },
    { $set: set },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
  return result;
}

/** 답안 키를 저장한다. 만점은 배점 합으로 자동 계산되고, 저장 즉시 재채점한다. */
export async function saveQuestions(
  termId: string,
  subject: string,
  dateIso: string,
  rawQuestions: unknown,
  extra: {
    answersPublished?: boolean;
    pastExam?: boolean;
    pastExamSchool?: string;
  } = {}
) {
  const questions = normalizeQuestions(rawQuestions);
  const set: Record<string, any> = { questions };
  // 배점이 100 으로 딱 안 떨어져도(예: 100/9) 만점은 항상 100점이다.
  if (questions.length && totalPoints(questions) > 0) set.maxScore = FULL_SCORE;
  if (typeof extra.answersPublished === "boolean") {
    set.answersPublished = extra.answersPublished;
  }
  if (typeof extra.pastExam === "boolean") set.pastExam = extra.pastExam;
  if (typeof extra.pastExamSchool === "string") {
    set.pastExamSchool = extra.pastExamSchool.trim().slice(0, 60);
  }

  const doc = await TestConfig.findOneAndUpdate(
    { term: termId, subject, date: toDate(dateIso) },
    { $set: set },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  ).lean();

  // 지운 문항의 반 전체 제외 표시는 함께 지운다 (나중에 같은 번호를 새로 만들면 막혀 있지 않게)
  const stored = toExcludedList(doc?.excludedQuestions);
  const common = normalizeExcluded(stored, questions);
  if (doc && common.length !== stored.length) {
    await TestConfig.updateOne({ _id: doc._id }, { $set: { excludedQuestions: common } });
  }

  const regraded = await regradeTest(termId, subject, dateIso, questions, common);
  return { paper: serializeTestPaper(doc), regraded };
}

/**
 * 반 전체가 안 푸는 문항을 저장하고 그 회차를 다시 채점한다. 학생 답안은 지우지 않으므로
 * 제외를 풀면 입력해 둔 답이 그대로 채점된다.
 */
export async function saveCommonExcluded(
  termId: string,
  subject: string,
  dateIso: string,
  raw: unknown
) {
  const config = await TestConfig.findOne({
    term: termId,
    subject,
    date: toDate(dateIso),
  }).lean();
  const questions = normalizeQuestions(config?.questions ?? []);
  if (!config || !questions.length) return null;

  const excludedQuestions = normalizeExcluded(raw, questions);
  const doc = await TestConfig.findOneAndUpdate(
    { _id: config._id },
    { $set: { excludedQuestions } },
    { new: true }
  ).lean();
  const regraded = await regradeTest(termId, subject, dateIso, questions, excludedQuestions);
  return { paper: serializeTestPaper(doc), regraded };
}
