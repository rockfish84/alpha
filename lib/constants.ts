// 클라이언트/서버 공용 상수 & 타입 (서버 전용 모듈을 import 하지 않음).
import type { SchoolExamResult } from "./school-exams";

/* ============================== THEME ============================== */
export const T = {
  bg: "#EDF0F5",
  surface: "#FFFFFF",
  ink: "#17233B",
  sub: "#586580",
  line: "#DEE4EE",
  primary: "#2C4A82",
  primarySoft: "#E6ECF7",
  accent: "#DFA02E",
  ok: "#2E9E6B",
  okSoft: "#E5F4EC",
  warn: "#CF8A2A",
  warnSoft: "#FAF0DE",
  bad: "#D2543F",
  badSoft: "#FBE7E2",
  muted: "#93A0B4",
};

export const FONT =
  "'Pretendard','Apple SD Gothic Neo','Malgun Gothic','Noto Sans KR',-apple-system,sans-serif";

/* ============================== FORM OPTIONS ============================== */
export const SOURCE_OPTS = [
  "교재",
  "쎈",
  "학교 프린트",
  "과제문제 재설명(지난 회차)",
  "개인 교재(수특 등)",
  "없음",
];

export const QTYPE_OPTS = [
  "설명을 들었으나 재설명이 필요함",
  "풀어보았지만 답에 도달하지 못함",
  "접근법이 떠오르지 않아 시도하지 못함",
  "풀었지만 다른 해법이 있는지 궁금함",
  "개념이 부족한 것 같음",
];

/* ============================== HELPERS ============================== */
export const md = (iso: string): string => {
  const [, m, d] = iso.split("-");
  return `${+m}/${+d}`;
};

export const attTone: Record<string, "ok" | "warn" | "bad"> = {
  출석: "ok",
  지각: "warn",
  결석: "bad",
};

/** 브라우저 로컬 타임존 기준 오늘 날짜 "YYYY-MM-DD". */
export function todayIso(): string {
  const n = new Date();
  return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, "0")}-${String(
    n.getDate()
  ).padStart(2, "0")}`;
}

/** 날짜 목록에서 기본 선택 날짜: 오늘이 있으면 오늘, 없으면 가장 가까운 다가오는 날, 다 지났으면 마지막 날. */
export function pickDefaultDate(dates: string[]): string {
  if (!dates.length) return "";
  const sorted = [...dates].sort();
  const t = todayIso();
  if (sorted.includes(t)) return t;
  const upcoming = sorted.filter((d) => d >= t);
  return upcoming.length ? upcoming[0] : sorted[sorted.length - 1];
}

/** 채점·성적 입력용 기본 날짜: 오늘 포함 지난 회차 중 가장 최근, 없으면 가장 이른 날. */
export function pickGradingDate(dates: string[]): string {
  if (!dates.length) return "";
  const sorted = [...dates].sort();
  const t = todayIso();
  const past = sorted.filter((d) => d <= t);
  return past.length ? past[past.length - 1] : sorted[0];
}

/* ============================== CLIENT TYPES ============================== */
export interface Student {
  id: string; // student 계정 id
  enrollmentId?: string; // 이 학기 등록 id (roster 수정/삭제용)
  name: string;
  username: string;
  phone?: string; // 문자 수신번호 (학부모 번호) — 비밀번호와 별개
  school?: string; // 재학 중인 학교
  parentUsername?: string; // 학원이 발급한 학부모 아이디 (user001 …)
  parentPassword?: string; // 학원이 발급한 학부모 비밀번호 (관리자 화면 전용)
  parentNoticeSentAt?: string; // 학부모 계정 안내를 보낸 시각 (ISO, 안 보냈으면 빈 문자열)
  parentNoticeUnknown?: boolean; // 전송 기록을 남기기 전의 계정이라 보냈는지 알 수 없음
  grade: string;
  status: "재원" | "퇴원";
  subjects: string[];
  schoolExamResults?: SchoolExamResult[];
}

export interface TermInfo {
  id: string;
  name: string;
  active: boolean;
  schoolExamInput?: boolean;
  clinicDates: string[];
  clinicDatesBySubject?: Record<string, string[]>;
  subjects: string[];
  closedSubjects?: string[]; // 종료 처리된 반 (학기는 진행중이어도 이 반만 종료)
  typeOrderBySubject?: Record<string, string[]>; // 반별 유형(출제 단원) 순서
  hwLabelsBySubject?: Record<string, string[]>; // 반별 과제 항목 이름 (없으면 교재/부교재)
  grade?: string; // 학생 포털: 이 학기 내 학년
  startDate?: string;
  endDate?: string;
  /** 학년도 (진급 계산 기준). 비우면 이름·시작일에서 읽는다 */
  year?: number;
  order?: number;
  schoolExamResults?: SchoolExamResult[]; // 학생이 추가한 1학기 학교 과목별 성적
}

export interface ClinicSession {
  id: string;
  studentId: string;
  subject: string;
  date: string; // YYYY-MM-DD
  submitted: boolean;
  attnAdmin: boolean; // 관리자가 직접 출석을 기록했는지 (학생 미제출이어도 출석 표시)
  attendance: "출석" | "지각" | "결석";
  lateTime: string;
  absentReason: string;
  sources: string[];
  sourcesEtc: string;
  qNumbers: string;
  qTypes: string[];
  qTypesEtc: string;
  request: string;
  hwDone: number | null; // 과제 첫째 칸 1(O) / 0.5(△) / 0(X) / null(미입력)
  hwSsen: number | null; // 과제 둘째 칸 1(O) / 0.5(△) / 0(X) / null(미입력)
  testScore: number | null;
  testMaxOverride: number | null; // 이 학생만 다른 만점 (없으면 반 기본값)
  testDetail: string; // 테스트 문항 (예: 3,6,9번)
  testAuto: boolean; // 점수가 답안 자동 채점 결과인지
  testScale100: boolean; // 점수가 100점 환산 값인지
  rankExcluded: boolean; // 이 회차 등수·반 평균·최고점에서 제외 (성적 문자·분포는 그대로)
  rankExcludedReason: string; // 등수 자리에 보여 줄 사유 (예: 일찍 가서 테스트를 적게 봄)
  solved: string;
  adminNote: string; // 비고 / 특이사항
  adminNotePlain: boolean; // true 면 주간 문자에 특이사항을 "추가 피드백 :" 없이 내용만 넣는다
  max: number | null; // 유효 만점 (override > 반 설정 > 10)
}

export interface Me {
  role: "student" | "admin" | "parent";
  id: string;
  name: string; // 학부모 계정도 자녀 이름으로 표시
  username?: string;
  studentId?: string;
  studentName?: string;
  school?: string; // 학교 (테스트 성적 화면 머리말)
  terms?: TermInfo[]; // 학생·학부모: 등록된 학기들 (최신순)
}

/** 학부모는 조회만 가능하다. */
export const isViewerOnly = (role: Me["role"]) => role === "parent";

export interface Stats {
  hwRate: number;
  testAvg: number;
  submittedCnt: number;
  attendedCnt: number;
  hwFullCnt: number; // 과제 완료(O)
  hwHalfCnt: number; // 과제 부분(△)
  hwMissCnt: number; // 과제 미수행(X)
  testRows: { date: string; pct: number; raw: number; max: number }[];
}

/** 학생 입력용 빈 세션 폼 초기값. */
export function blankSession(
  studentId: string,
  date: string,
  subject: string
): ClinicSession {
  return {
    id: "",
    studentId,
    subject,
    date,
    submitted: false,
    attnAdmin: false,
    attendance: "출석",
    lateTime: "",
    absentReason: "",
    sources: [],
    sourcesEtc: "",
    qNumbers: "",
    qTypes: [],
    qTypesEtc: "",
    request: "",
    hwDone: null,
    hwSsen: null,
    testScore: null,
    testMaxOverride: null,
    testDetail: "",
    testAuto: false,
    testScale100: true,
    rankExcluded: false,
    rankExcludedReason: "",
    solved: "",
    adminNote: "",
    adminNotePlain: false,
    max: null,
  };
}
