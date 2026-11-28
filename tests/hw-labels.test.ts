import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_HW_LABELS,
  HW_LABEL_MAX_LENGTH,
  hwLabelsFor,
  mergeHwLabelsBySubject,
  normalizeHwLabels,
  normalizeHwLabelsBySubject,
} from "../lib/hw-labels";
import { splitWidths } from "../lib/score-card";

test("기본 과제 항목 이름은 교재 / 부교재", () => {
  assert.deepEqual(DEFAULT_HW_LABELS, ["교재", "부교재"]);
  assert.deepEqual(normalizeHwLabels(undefined), ["교재", "부교재"]);
});

test("빈 칸·공백·문자열이 아닌 값은 기본 이름으로 채운다", () => {
  assert.deepEqual(normalizeHwLabels([" 프린트 ", ""]), ["프린트", "부교재"]);
  assert.deepEqual(normalizeHwLabels(["   ", "쎈"]), ["교재", "쎈"]);
  assert.deepEqual(normalizeHwLabels([3, null]), ["교재", "부교재"]);
  assert.deepEqual(normalizeHwLabels("프린트"), ["교재", "부교재"]);
});

test("너무 긴 이름은 자른다", () => {
  const long = "가".repeat(HW_LABEL_MAX_LENGTH + 5);
  assert.equal(normalizeHwLabels([long, "쎈"])[0].length, HW_LABEL_MAX_LENGTH);
});

test("반별 이름: 기본 이름 그대로인 반과 학기에 없는 반은 뺀다", () => {
  assert.deepEqual(
    normalizeHwLabelsBySubject(
      {
        "고1 공수2": ["프린트", "쎈"],
        "고2 확통": ["교재", "부교재"],
        "고2 미적분": ["", ""],
        "없는 반": ["A", "B"],
      },
      ["고1 공수2", "고2 확통", "고2 미적분"]
    ),
    { "고1 공수2": ["프린트", "쎈"] }
  );
});

test("Mongoose Map 도 그대로 읽는다", () => {
  const map = new Map<string, string[]>([["고1 공수2", ["RPM", ""]]]);
  assert.deepEqual(normalizeHwLabelsBySubject(map), { "고1 공수2": ["RPM", "부교재"] });
});

test("설정이 없는 반은 기본 이름", () => {
  const by = { "고1 공수2": ["프린트", "쎈"] };
  assert.deepEqual(hwLabelsFor(by, "고1 공수2"), ["프린트", "쎈"]);
  assert.deepEqual(hwLabelsFor(by, "고2 확통"), ["교재", "부교재"]);
  assert.deepEqual(hwLabelsFor(undefined, "고2 확통"), ["교재", "부교재"]);
});

test("한 반만 보내면 저장된 다른 반 이름은 그대로 둔다", () => {
  const saved = new Map<string, string[]>([["고2 확통", ["RPM", "쎈"]]]);
  assert.deepEqual(
    mergeHwLabelsBySubject(saved, { "고1 공수2": ["프린트", "개념원리"] }, ["고1 공수2", "고2 확통"]),
    { "고2 확통": ["RPM", "쎈"], "고1 공수2": ["프린트", "개념원리"] }
  );
});

test("기본 이름이나 빈 칸으로 보내면 그 반 설정을 지운다", () => {
  const saved = { "고1 공수2": ["프린트", "쎈"], "고2 확통": ["RPM", "쎈"] };
  assert.deepEqual(
    mergeHwLabelsBySubject(saved, { "고1 공수2": ["", " "] }, ["고1 공수2", "고2 확통"]),
    { "고2 확통": ["RPM", "쎈"] }
  );
  assert.deepEqual(
    mergeHwLabelsBySubject(saved, { "고2 확통": ["교재", "부교재"] }, ["고1 공수2", "고2 확통"]),
    { "고1 공수2": ["프린트", "쎈"] }
  );
});

test("patch 가 없으면 학기에서 빠진 반만 정리한다", () => {
  const saved = { "고1 공수2": ["프린트", "쎈"], "없어진 반": ["A", "B"] };
  assert.deepEqual(mergeHwLabelsBySubject(saved, undefined, ["고1 공수2"]), {
    "고1 공수2": ["프린트", "쎈"],
  });
  // 학기에 없는 반 이름은 받지 않는다
  assert.deepEqual(mergeHwLabelsBySubject({}, { "없는 반": ["A", "B"] }, ["고1 공수2"]), {});
});

test("성적 카드 과제 줄: 다 들어가면 제 폭, 넘치면 짧은 이름이 남긴 폭을 긴 이름에 준다", () => {
  assert.deepEqual(splitWidths([50, 80], 268), [50, 80]);
  assert.deepEqual(splitWidths([50, 300], 268), [50, 218]);
  assert.deepEqual(splitWidths([300, 60], 268), [208, 60]);
  assert.deepEqual(splitWidths([200, 200], 268), [134, 134]);
  assert.deepEqual(splitWidths([400], 268), [268]);
});
