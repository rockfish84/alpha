import test from "node:test";
import assert from "node:assert/strict";
import {
  readSubjectRenames,
  renameInList,
  renameKeys,
  subjectNameProblem,
} from "../lib/subject-rename";

const saved = ["미적분 개념", "대수 개념반", "고1 공수2"];

test("반 이름 변경: 저장된 반을 새 이름으로 바꾼다 (앞뒤 공백은 뗀다)", () => {
  const r = readSubjectRenames([{ from: "미적분 개념", to: " 미적분1 개념 " }], saved);
  assert.deepEqual(r, { ok: true, renames: [{ from: "미적분 개념", to: "미적분1 개념" }] });
  // 이름이 그대로면 바꿀 것이 없다
  assert.deepEqual(readSubjectRenames([{ from: "대수 개념반", to: "대수 개념반" }], saved), {
    ok: true,
    renames: [],
  });
  assert.deepEqual(readSubjectRenames(undefined, saved), { ok: true, renames: [] });
});

test("반 이름 변경: 없는 반·다른 반 이름·맞바꾸기·같은 이름 둘은 막는다", () => {
  assert.equal(readSubjectRenames([{ from: "없는 반", to: "새 반" }], saved).ok, false);
  assert.equal(readSubjectRenames([{ from: "미적분 개념", to: "대수 개념반" }], saved).ok, false);
  assert.equal(
    readSubjectRenames(
      [
        { from: "미적분 개념", to: "대수 개념반" },
        { from: "대수 개념반", to: "미적분 개념" },
      ],
      saved
    ).ok,
    false
  );
  assert.equal(
    readSubjectRenames(
      [
        { from: "미적분 개념", to: "새 반" },
        { from: "대수 개념반", to: "새 반" },
      ],
      saved
    ).ok,
    false
  );
  assert.equal(readSubjectRenames([{ from: "미적분 개념", to: "" }], saved).ok, false);
  assert.equal(readSubjectRenames("x", saved).ok, false);
});

test("반 이름 변경: 이름이 고정된 반(학교 성적 입력)은 바꾸지 않는다", () => {
  const r = readSubjectRenames([{ from: "고1 공수2", to: "고1 공통수학2" }], saved, (s) => s === "고1 공수2");
  assert.equal(r.ok, false);
});

test("반 이름에는 점과 $ 시작을 쓸 수 없다 (반별 설정의 키라서)", () => {
  assert.equal(subjectNameProblem("미적분1 개념"), null);
  assert.notEqual(subjectNameProblem("미적분 1.5"), null);
  assert.notEqual(subjectNameProblem("$반"), null);
  assert.notEqual(subjectNameProblem("가".repeat(61)), null);
});

test("반 목록과 반별 설정의 키를 함께 바꾼다", () => {
  const renames = [{ from: "미적분 개념", to: "미적분1 개념" }];
  assert.deepEqual(renameInList(saved, renames), ["미적분1 개념", "대수 개념반", "고1 공수2"]);
  assert.deepEqual(
    renameKeys({ "미적분 개념": ["2026-12-20"], "대수 개념반": ["2026-12-26"] }, renames),
    { "미적분1 개념": ["2026-12-20"], "대수 개념반": ["2026-12-26"] }
  );
});
