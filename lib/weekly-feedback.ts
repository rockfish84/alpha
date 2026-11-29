// 주간 성적 문자의 "추가 피드백" 줄. 클리닉 현황 '특이사항' 칸에 적은 내용을 학부모 문자에 넣는다.
import { md } from "./constants";

export interface FeedbackNote {
  dateIso: string;
  subject: string;
  note: string;
}

/**
 * 한 회차에만 적었으면 "추가 피드백 : 내용".
 * 여러 회차에 적었으면 어느 날 것인지 날짜(반이 여럿이면 반 이름까지)를 붙여 줄마다 적는다.
 * 적은 내용이 없으면 빈 문자열 (문자에서 줄째로 빠진다).
 */
export function weeklyFeedbackText(notes: readonly FeedbackNote[]): string {
  const list = notes
    .map((n) => ({ ...n, note: n.note.trim() }))
    .filter((n) => n.note);
  if (!list.length) return "";
  if (list.length === 1) return `추가 피드백 : ${list[0].note}`;
  const multiSubject = new Set(list.map((n) => n.subject)).size > 1;
  return [
    "추가 피드백 :",
    ...list.map((n) => `${md(n.dateIso)}${multiSubject ? ` ${n.subject}` : ""} ${n.note}`),
  ].join("\n");
}
