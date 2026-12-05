import test from "node:test";
import assert from "node:assert/strict";
import {
  ANSWER_KEY_COLUMNS,
  ANSWER_KEY_EXAMPLE_CSV,
  ANSWER_KEY_EXAMPLE_FILENAME,
  ANSWER_KEY_PROMPT,
  UNIT_ORDER_FILENAME,
  UNIT_ORDER_TEXT,
  answerKeyDiff,
  answerKeyQuestions,
  decodeAnswerKeyFile,
  parseAnswerKeyRows,
  parseAnswerKeyText,
  tidyAnswer,
} from "../lib/answer-key-import";
import { isAnswerCorrect, questionLabel, totalPoints, type TestQuestion } from "../lib/grading";
import { COMMON_MATH_UNITS } from "../lib/type-order";

const HEAD = ANSWER_KEY_COLUMNS.join(",");
const labels = (text: string) => parseAnswerKeyText(text).rows.map(questionLabel);

test("예시 정답표는 경고 없이 그대로 읽힌다", () => {
  const r = parseAnswerKeyText(ANSWER_KEY_EXAMPLE_CSV);
  assert.deepEqual(r.issues, []);
  assert.deepEqual(r.rows.map(questionLabel), ["1", "2", "3", "4", "5", "6", "7", "8", "9-(1)", "9-(2)", "10"]);
  const byLabel = Object.fromEntries(r.rows.map((row) => [questionLabel(row), row]));
  assert.equal(byLabel["1"].choices, 5);
  assert.equal(byLabel["6"].answer, "2x(x^2+3y^2)");
  assert.equal(byLabel["6"].choices, 0);
  assert.equal(byLabel["8"].answer, "-2, 1, 3");
  assert.equal(byLabel["9-(1)"].answer, "-1≤x≤3");
  assert.equal(byLabel["10"].type, "이차방정식과 이차함수");
  // 배점 칸이 비어 있으면 자동 배분 대상
  assert.equal(r.pointsSum, null);
  for (const row of r.rows) assert.ok(COMMON_MATH_UNITS.includes(row.type), row.type);
});

test("따옴표 없이 쉼표가 든 정답도 정답 칸으로 다시 붙이고, 끝의 빈 칸은 버린다", () => {
  const r = parseAnswerKeyText(
    `${HEAD}\n6,31, 35, 43,인수분해,단답형,\n1,3,다항식의 연산,객관식,,\n2,4,인수분해,,,`
  );
  assert.deepEqual(r.issues.filter((i) => i.level === "error"), []);
  const [one, two, six] = r.rows;
  assert.deepEqual([one.answer, one.type, one.choices], ["3", "다항식의 연산", 5]);
  // 형태·배점이 비어도 유형 칸으로 제자리를 찾는다
  assert.deepEqual([two.answer, two.type], ["4", "인수분해"]);
  assert.deepEqual([six.type, six.choices], ["인수분해", 0]);
  assert.ok(isAnswerCorrect("31, 35, 43", six.answer));
});

test("AI 답변의 설명 글과 코드 블록 표시는 건너뛴다", () => {
  const text = [
    "네, 정답표입니다. 문번, 정답, 유형 순서로 정리했어요.",
    "```csv",
    HEAD,
    "1,③,인수분해,객관식,",
    "2,\\frac{3}{4},인수분해,단답형,",
    "```",
    "필요하면 말씀해 주세요.",
  ].join("\n");
  const r = parseAnswerKeyText(text);
  assert.deepEqual(r.issues, []);
  assert.deepEqual(
    r.rows.map((row) => row.answer),
    ["3", "3/4"]
  );
});

test("웹 표를 복사한 TSV 와 마크다운 표도 읽는다", () => {
  const tsv = parseAnswerKeyText(
    "문번\t정답\t유형\t형태\t배점\n1\t2\t복소수\t객관식\t3.5\n2\t1, 2\t복소수\t단답형\t96.5"
  );
  assert.deepEqual(tsv.issues, []);
  assert.deepEqual(tsv.rows.map((r) => r.answer), ["2", "1, 2"]);
  assert.equal(tsv.pointsSum, 100);

  const md = parseAnswerKeyText(
    "| 문번 | 정답 | 유형 | 형태 |\n|---|---|:---:|---|\n| 1 | 1/2\\|0.5 | 이차방정식 | 단답형 |\n| 2 | ➂ | 이차방정식 | 객관식 |"
  );
  assert.deepEqual(md.issues, []);
  assert.deepEqual(md.rows.map((r) => r.answer), ["1/2|0.5", "3"]);
});

test("사이트 표와 같은 머리글 이름(유형 (출제 단원) · 문제 형태)도 알아본다", () => {
  const r = parseAnswerKeyText(
    "번호,배점,정답,유형 (출제 단원),문제 형태\n1,5,4,인수분해,객관식\n2,95,36,인수분해,단답형"
  );
  assert.deepEqual(r.issues, []);
  assert.deepEqual(
    r.rows.map((x) => [x.answer, x.type, x.choices, x.points]),
    [
      ["4", "인수분해", 5, 5],
      ["36", "인수분해", 0, 95],
    ]
  );
});

test("정답표에 난이도 칸이 있어도 읽지 않는다 (난이도는 직접 입력)", () => {
  const r = parseAnswerKeyText(
    "문번,정답,난이도,유형,형태,배점\n1,3,최하,다항식의 연산,객관식,\n6,2x(x^2+3y^2),중,인수분해,단답형,"
  );
  assert.deepEqual(r.issues, []);
  assert.deepEqual(r.rows.map((x) => [x.answer, x.type, x.choices]), [
    ["3", "다항식의 연산", 5],
    ["2x(x^2+3y^2)", "인수분해", 0],
  ]);
  const qs = answerKeyQuestions(r, { useFilePoints: false, style: "integer" });
  assert.deepEqual(qs.map((q) => q.difficulty), ["", ""]);
});

test("다시 불러와도 지금 표에 입력해 둔 난이도는 같은 문번에 남는다", () => {
  const current: TestQuestion[] = [
    { no: 1, part: 0, answer: "2", points: 30, type: "", difficulty: "하", choices: 5 },
    { no: 2, part: 0, answer: "", points: 30, type: "", difficulty: "상", choices: 0 },
    { no: 3, part: 1, answer: "", points: 20, type: "", difficulty: "최상", choices: 0 },
    { no: 3, part: 2, answer: "", points: 20, type: "", difficulty: "최상", choices: 0 },
  ];
  const r = parseAnswerKeyText(`${HEAD}\n1,3,함수,객관식,\n2-(1),1,함수,단답형,\n2-(2),2,함수,단답형,\n3,5,함수,단답형,\n4,7,함수,단답형,`);
  const qs = answerKeyQuestions(r, { useFilePoints: false, style: "integer", keepDifficultyFrom: current });
  assert.deepEqual(
    qs.map((q) => [questionLabel(q), q.answer, q.difficulty]),
    [
      ["1", "3", "하"],
      // 부분문제로 나뉘면 큰 번호의 난이도, 합쳐지면 부분문제의 난이도
      ["2-(1)", "1", "상"],
      ["2-(2)", "2", "상"],
      ["3", "5", "최상"],
      // 새로 생긴 문항은 비워 둔다
      ["4", "7", ""],
    ]
  );
});

test("JSON 정답표는 객체마다 키 이름이 달라도 읽는다", () => {
  const r = parseAnswerKeyText(
    '```json\n[{"no":1,"answer":3,"unit":"인수분해","form":"객관식"},' +
      '{"문번":"2","정답":"x^{2}+1","유형":"인수분해","형태":"단답형"}]\n```'
  );
  assert.deepEqual(r.issues, []);
  assert.deepEqual(
    r.rows.map((x) => [questionLabel(x), x.answer, x.choices]),
    [
      ["1", "3", 5],
      ["2", "x^2+1", 0],
    ]
  );
});

test("객관식 정답은 보기 번호 숫자로 맞추고, 보기 값이면 알려 준다", () => {
  const r = parseAnswerKeyText(
    `${HEAD}\n1,③,명제,객관식,\n2,➃번,명제,객관식,\n3,"②, ④",명제,객관식,\n4,-6,명제,객관식,\n5,4,명제,4지선다,`
  );
  assert.deepEqual(r.rows.map((x) => x.answer), ["3", "4", "2,4", "-6", "4"]);
  assert.equal(r.rows[4].choices, 4);
  const warns = r.issues.filter((i) => i.level === "warn");
  assert.equal(warns.length, 1);
  assert.equal(warns[0].label, "4");
  assert.match(warns[0].message, /보기 번호/);
});

test("서답형 1, 2 … 는 객관식 다음 번호로 잇고 부분문제도 읽는다", () => {
  const r = parseAnswerKeyText(
    "번호,답,단원,문제 형태\n1,3,명제,객관식\n2,4,명제,객관식\n서답형 1,7,명제,단답형\n서답형 2(1),2,명제,단답형\n서답형 2-(2),$\\sqrt{3}$,명제,단답형"
  );
  assert.deepEqual(r.rows.map(questionLabel), ["1", "2", "3", "4-(1)", "4-(2)"]);
  assert.equal(r.rows[4].answer, "√3");
  assert.ok(r.issues.some((i) => /서답형 번호/.test(i.message)));
  // 이미 이어진 번호(서답형 19)는 그대로 둔다
  assert.deepEqual(labels("문번,정답\n18,3\n서답형 19,5"), ["18", "19"]);
});

test("부분문제가 있는 큰 번호 줄은 빼고, 그 줄의 배점은 부분문제에 나눠 준다", () => {
  const r = parseAnswerKeyText(`${HEAD}\n1,3,함수,객관식,93\n2,,함수,단답형,7\n2-(1),1,,,\n2-(2),2,,,`);
  assert.deepEqual(r.issues, []);
  assert.deepEqual(r.rows.map(questionLabel), ["1", "2-(1)", "2-(2)"]);
  // 빈 칸은 큰 번호 줄의 값을 물려받는다
  assert.deepEqual(r.rows.slice(1).map((x) => [x.type, x.choices, x.points]), [
    ["함수", 0, 3.5],
    ["함수", 0, 3.5],
  ]);
  assert.equal(r.pointsSum, 100);
});

test("LaTeX · sqrt() 표기를 사이트에서 치는 모양으로 바꾼다", () => {
  const cases: [string, string][] = [
    ["\\frac{3}{4}", "3/4"],
    ["\\dfrac{n+1}{2}", "(n+1)/2"],
    ["\\frac{-1}{2}", "-1/2"],
    ["\\frac{\\sqrt{3}}{2}", "√3/2"],
    ["$2\\sqrt{3}$", "2√3"],
    ["\\sqrt{x+1}", "√(x+1)"],
    ["x^{2}+1", "x^2+1"],
    ["x^{n+1}", "x^(n+1)"],
    ["-1 \\le x \\leq 3", "-1 ≤ x ≤ 3"],
    ["a \\neq b", "a ≠ b"],
    ["30^\\circ", "30°"],
    ["\\left(1, 2\\right)", "(1, 2)"],
    ["\\{1, 2\\}", "{1, 2}"],
    ["sqrt(3)", "√3"],
    ["2sqrt(x+1)", "2√(x+1)"],
    ["a<=b", "a≤b"],
    ["\\log_{3} 20", "log_3 20"],
    ["\\log_{2}(x+1)", "log_2(x+1)"],
    ["a_{n+1}", "a_(n+1)"],
  ];
  for (const [raw, want] of cases) assert.equal(tidyAnswer(raw), want, raw);
  // 학생이 키보드로 친 답과 같은 답으로 채점된다
  assert.ok(isAnswerCorrect("2√3", tidyAnswer("$2\\sqrt{3}$")));
  assert.ok(isAnswerCorrect("-1≤x≤3", tidyAnswer("-1 \\le x \\le 3")));
  assert.ok(isAnswerCorrect("log₃20", tidyAnswer("$\\log_{3}20$")));
});

test("배점: 모두 있고 합이 100이면 그대로 쓰고, 아니면 회차 방식으로 100점 배분", () => {
  const full = parseAnswerKeyText(`${HEAD}\n1,1,함수,객관식,[3.5점]\n2,2,함수,객관식,96.5점`);
  assert.equal(full.pointsSum, 100);
  const kept = answerKeyQuestions(full, { useFilePoints: true, style: "integer" });
  assert.deepEqual(kept.map((q) => q.points), [3.5, 96.5]);
  const auto = answerKeyQuestions(full, { useFilePoints: false, style: "integer" });
  assert.deepEqual(auto.map((q) => q.points), [50, 50]);

  const partial = parseAnswerKeyText(`${HEAD}\n1,1,함수,객관식,4\n2,2,함수,단답형,`);
  assert.equal(partial.pointsSum, null);
  assert.ok(partial.issues.some((i) => /일부 문항/.test(i.message)));
  // 정답표 배점을 쓰겠다고 해도 빈 배점이 있으면 자동 배분 (내신식은 서답형이 더 높다)
  const naesin = answerKeyQuestions(partial, { useFilePoints: true, style: "naesin" });
  assert.equal(totalPoints(naesin), 100);
  assert.ok(naesin[1].points > naesin[0].points);

  const off = parseAnswerKeyText(`${HEAD}\n1,1,함수,객관식,3\n2,2,함수,객관식,4`);
  assert.equal(off.pointsSum, 7);
  assert.ok(off.issues.some((i) => /합이 7점/.test(i.message)));
});

test("문번을 못 읽은 줄 · 중복 · 범위 밖 번호는 빼고 줄 번호로 알려 준다", () => {
  const r = parseAnswerKeyText(
    `${HEAD}\n1,3,함수,객관식,\n1,5,함수,객관식,\n70,1,함수,객관식,\n가,1,함수,객관식,\n,2,함수,객관식,\n합계,,,,100\n※ 8번은 부분문제입니다`
  );
  assert.deepEqual(r.rows.map((x) => x.answer), ["3"]);
  const errors = r.issues.filter((i) => i.level === "error");
  assert.deepEqual(
    errors.map((e) => e.line),
    [3, 4, 5, 6]
  );
  assert.ok(errors.every((e) => e.label === undefined));
});

test("머리글이 없으면 기본 순서로 읽고 알려 준다", () => {
  const r = parseAnswerKeyText("1,3,다항식의 연산,객관식,\n2,5,인수분해,단답형,");
  assert.deepEqual(r.rows.map((x) => [x.answer, x.type, x.choices]), [
    ["3", "다항식의 연산", 5],
    ["5", "인수분해", 0],
  ]);
  assert.equal(r.issues.length, 1);
  assert.match(r.issues[0].message, /머리글/);
});

test("형태 칸이 없으면 동그라미 숫자 정답만 객관식으로 둔다", () => {
  const r = parseAnswerKeyText("문번,정답\n1,④\n2,4");
  assert.deepEqual(r.rows.map((x) => [x.answer, x.choices]), [
    ["4", 5],
    ["4", 0],
  ]);
  assert.ok(r.issues.some((i) => /형태 칸이 없어/.test(i.message)));
});

test("이 반에서 쓰던 유형은 띄어쓰기를 맞추고, 처음 보는 유형은 한 번에 알려 준다", () => {
  const r = parseAnswerKeyText(
    `${HEAD}\n1,3,다항식의연산,객관식,\n2,4,나머지정리,객관식,\n3,1,나머지정리,객관식,`,
    { knownTypes: COMMON_MATH_UNITS }
  );
  assert.deepEqual(r.rows.map((x) => x.type), ["다항식의 연산", "나머지정리", "나머지정리"]);
  assert.equal(r.issues.length, 1);
  assert.match(r.issues[0].message, /나머지정리/);
});

test("엑셀에서 읽은 행(숫자 칸, 제목 줄)도 그대로 읽는다", () => {
  const r = parseAnswerKeyRows([
    ["유성고 2학년 정답표"],
    ["문번", "정답", "유형", "형태", "배점"],
    [1, 2, "함수의 극한", "객관식", 50],
    [2, "1/3", "함수의 극한", "단답형", 50],
  ]);
  assert.deepEqual(r.issues, []);
  assert.deepEqual(r.rows.map((x) => [x.answer, x.points]), [
    ["2", 50],
    ["1/3", 50],
  ]);
});

test("파일 글자 코드: UTF-8(BOM) · 엑셀 한글 CSV(EUC-KR) · 유니코드 텍스트(UTF-16)", () => {
  const text = "문번,정답,난이도,유형,형태\n1,3,하,인수분해,객관식\n";
  const utf8 = new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode(text)]);
  assert.equal(decodeAnswerKeyFile(utf8), text);

  // 위 글을 EUC-KR 로 저장한 바이트
  const eucKr = new Uint8Array([
    185, 174, 185, 248, 44, 193, 164, 180, 228, 44, 179, 173, 192, 204, 181, 181, 44, 192, 175,
    199, 252, 44, 199, 252, 197, 194, 10, 49, 44, 51, 44, 199, 207, 44, 192, 206, 188, 246, 186,
    208, 199, 216, 44, 176, 180, 176, 252, 189, 196, 10,
  ]);
  assert.equal(decodeAnswerKeyFile(eucKr), text);

  const tsv = text.replace(/,/g, "\t");
  const utf16 = new Uint8Array(2 + tsv.length * 2);
  utf16.set([0xff, 0xfe]);
  for (let i = 0; i < tsv.length; i++) {
    utf16[2 + i * 2] = tsv.charCodeAt(i) & 0xff;
    utf16[3 + i * 2] = tsv.charCodeAt(i) >> 8;
  }
  const decoded = decodeAnswerKeyFile(utf16.buffer);
  assert.equal(decoded, tsv);
  assert.equal(parseAnswerKeyText(decoded).rows[0].type, "인수분해");
});

test("지침은 저장소의 두 파일을 가리키고, 단원 순서 파일에는 공통수학 단원이 순서대로 있다", () => {
  assert.ok(ANSWER_KEY_PROMPT.includes(ANSWER_KEY_EXAMPLE_FILENAME));
  assert.ok(ANSWER_KEY_PROMPT.includes(UNIT_ORDER_FILENAME));
  assert.ok(ANSWER_KEY_PROMPT.includes(HEAD));
  assert.equal(ANSWER_KEY_EXAMPLE_CSV.split("\n")[0], HEAD);
  // 단원 목록은 지침이 아니라 저장소 파일에 둔다
  assert.ok(!ANSWER_KEY_PROMPT.includes("이차방정식과 이차함수"));
  const units = UNIT_ORDER_TEXT.trim().split("\n").slice(2);
  assert.deepEqual(units, [...COMMON_MATH_UNITS]);
});

test("다시 올릴 때: 지금 표와 달라지는 정답·유형·형태·배점과 생기고 없어지는 문항을 알려 준다", () => {
  const q = (no: number, answer: string, extra: Partial<TestQuestion> = {}): TestQuestion => ({
    no,
    part: 0,
    answer,
    points: 25,
    type: "인수분해",
    difficulty: "중",
    choices: 0,
    ...extra,
  });
  const before = [q(1, "x²+1"), q(2, "4", { choices: 5 }), q(3, "3/4"), q(4, "7")];
  const after = [
    q(1, "x^2+1", { difficulty: "" }), // 표기만 다름 → 같은 답
    q(2, "5", { choices: 5, type: "복소수" }),
    q(3, "3/4", { choices: 5, points: 20 }),
    q(5, "2√3", { points: 30 }),
  ];
  const diff = answerKeyDiff(before, after);
  assert.deepEqual(
    diff.map((d) => [d.label, d.status, d.answer ?? "", d.fields.map((f) => `${f.name}:${f.before}→${f.after}`)]),
    [
      ["2", "changed", "", ["정답:4→5", "유형:인수분해→복소수"]],
      ["3", "changed", "", ["형태:단답형→객관식 (5)", "배점:25→20"]],
      ["4", "removed", "7", []],
      ["5", "added", "2√3", []],
    ]
  );
  // 똑같으면 달라지는 곳이 없다 (난이도는 비교하지 않는다)
  assert.deepEqual(answerKeyDiff(before, before.map((x) => ({ ...x, difficulty: "" as const }))), []);
});

test("다시 올릴 때: 부분문제로 나뉘면 큰 번호는 없어지고 부분문제가 새로 생긴다", () => {
  const base = { points: 50, type: "함수", difficulty: "" as const, choices: 0 };
  const diff = answerKeyDiff(
    [{ no: 1, part: 0, answer: "3", ...base }, { no: 2, part: 0, answer: "5", ...base }],
    [
      { no: 1, part: 0, answer: "3", ...base },
      { no: 2, part: 1, answer: "1", ...base, points: 25 },
      { no: 2, part: 2, answer: "2", ...base, points: 25 },
    ]
  );
  assert.deepEqual(diff.map((d) => [d.label, d.status]), [
    ["2", "removed"],
    ["2-(1)", "added"],
    ["2-(2)", "added"],
  ]);
});
