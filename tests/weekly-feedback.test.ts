import test from "node:test";
import assert from "node:assert/strict";
import { weeklyFeedbackText } from "../lib/weekly-feedback";

const A = "중등 공통수학 개념반";
const B = "고1 공수2";

test("특이사항이 없으면 추가 피드백 줄이 없다", () => {
  assert.equal(weeklyFeedbackText([]), "");
  assert.equal(
    weeklyFeedbackText([
      { dateIso: "2026-11-21", subject: A, note: "" },
      { dateIso: "2026-11-22", subject: A, note: "   " },
    ]),
    ""
  );
});

test("한 회차만 적었으면 '추가 피드백 : 내용'", () => {
  assert.equal(
    weeklyFeedbackText([
      { dateIso: "2026-11-21", subject: A, note: "" },
      { dateIso: "2026-11-22", subject: A, note: " 오답 정리를 꼼꼼히 했습니다. " },
    ]),
    "추가 피드백 : 오답 정리를 꼼꼼히 했습니다."
  );
});

test("여러 회차에 적었으면 날짜를 붙여 줄마다 적는다", () => {
  assert.equal(
    weeklyFeedbackText([
      { dateIso: "2026-11-21", subject: A, note: "집중을 잘했습니다." },
      { dateIso: "2026-11-22", subject: A, note: "과제를 다 해 왔습니다." },
    ]),
    "추가 피드백 :\n11/21 집중을 잘했습니다.\n11/22 과제를 다 해 왔습니다."
  );
});

test("여러 반에 적었으면 반 이름도 붙인다", () => {
  assert.equal(
    weeklyFeedbackText([
      { dateIso: "2026-11-21", subject: A, note: "집중을 잘했습니다." },
      { dateIso: "2026-11-21", subject: B, note: "질문을 많이 했습니다." },
    ]),
    `추가 피드백 :\n11/21 ${A} 집중을 잘했습니다.\n11/21 ${B} 질문을 많이 했습니다.`
  );
});

test("추가 피드백을 끈 회차는 내용만 그대로", () => {
  assert.equal(
    weeklyFeedbackText([
      { dateIso: "2026-11-22", subject: A, note: "다음 주 토요일은 보강입니다.", plain: true },
    ]),
    "다음 주 토요일은 보강입니다."
  );
  assert.equal(
    weeklyFeedbackText([
      { dateIso: "2026-11-21", subject: A, note: "보강 안내 1", plain: true },
      { dateIso: "2026-11-22", subject: A, note: "보강 안내 2", plain: true },
    ]),
    "보강 안내 1\n보강 안내 2"
  );
});

test("섞여 있으면 추가 피드백 먼저, 그 아래 문단에 내용만 보낼 글", () => {
  assert.equal(
    weeklyFeedbackText([
      { dateIso: "2026-11-21", subject: A, note: "다음 주 보강입니다.", plain: true },
      { dateIso: "2026-11-22", subject: A, note: "집중을 잘했습니다." },
    ]),
    "추가 피드백 : 집중을 잘했습니다.\n\n다음 주 보강입니다."
  );
});
