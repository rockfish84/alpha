import test from "node:test";
import assert from "node:assert/strict";
import { hasMath, parseMath, type MathNode } from "../lib/math-format";

/** 구조를 읽기 쉬운 글자로: 분수 [분자|분모], 지수 ^{…}, 아래 첨자 _{…} */
const show = (nodes: MathNode[]): string =>
  nodes
    .map((n) =>
      n.k === "text"
        ? n.v
        : n.k === "sup"
        ? `^{${show(n.c)}}`
        : n.k === "sub"
        ? `_{${show(n.c)}}`
        : `[${show(n.n)}|${show(n.d)}]`
    )
    .join("");
const fmt = (s: string) => show(parseMath(s));

test("숫자·문자 분수는 쌓인 분수로", () => {
  assert.equal(fmt("3/4"), "[3|4]");
  assert.equal(fmt("-12/5"), "-[12|5]");
  assert.equal(fmt("3/4, -12/5"), "[3|4], -[12|5]");
  assert.equal(fmt("1/x"), "[1|x]");
  assert.equal(fmt("√3/2"), "[√3|2]");
  assert.equal(fmt("2x/3"), "[2x|3]");
  assert.equal(fmt("0≤a≤3/4"), "0≤a≤[3|4]");
  assert.equal(fmt("3/4 또는 0.75"), "[3|4] 또는 0.75");
});

test("괄호 하나로 된 분자·분모는 괄호를 뗀다", () => {
  assert.equal(fmt("(n+1)/2"), "[n+1|2]");
  assert.equal(fmt("1/(x+1)"), "[1|x+1]");
});

test("숫자 분모 뒤에 붙은 문자·괄호는 분수 밖 (3/4x = (3/4)x)", () => {
  assert.equal(fmt("3/4x"), "[3|4]x");
  assert.equal(fmt("1/2(x+1)"), "[1|2](x+1)");
  assert.equal(fmt("1/2^3"), "[1|2^{3}]");
  assert.equal(fmt("3/4.5"), "[3|4.5]");
});

test("지수와 유니코드 분수", () => {
  assert.equal(fmt("x^8"), "x^{8}");
  assert.equal(fmt("x⁸"), "x^{8}");
  assert.equal(fmt("2ⁿ⁺¹"), "2^{n+1}");
  assert.equal(fmt("x^(n+1)"), "x^{n+1}");
  assert.equal(fmt("x^2/2"), "[x^{2}|2]");
  assert.equal(fmt("³⁄₄"), "[3|4]");
  assert.equal(fmt("½"), "[1|2]");
});

test("분수·지수가 아니면 글자 그대로", () => {
  for (const s of ["/", "1/", "/2", "(-∞,0)", "1,3", "지수/로그", "3"]) {
    assert.equal(fmt(s), s);
    assert.equal(hasMath(parseMath(s)), false, s);
  }
});

test("아래 첨자: log_3 · log₃ · a_n · a_(n+1)", () => {
  assert.equal(fmt("log_3(20)"), "log_{3}(20)");
  assert.equal(fmt("log₃(20)"), "log_{3}(20)");
  assert.equal(fmt("log_10 100"), "log_{10} 100");
  assert.equal(fmt("log₁₀100"), "log_{10}100");
  assert.equal(fmt("a_n+1"), "a_{n}+1");
  assert.equal(fmt("a_(n+1)"), "a_{n+1}");
  assert.equal(fmt("aₙ₊₁"), "a_{n+1}");
  assert.equal(fmt("log_b a"), "log_{b} a");
  // 분수 · 지수와 함께
  assert.equal(fmt("log_2 3/4"), "log_{2} [3|4]");
  assert.equal(fmt("1/log_3(2)"), "[1|log_{3}(2)]");
  assert.equal(fmt("x_1^2"), "x_{1}^{2}");
  assert.equal(fmt("x₁²"), "x_{1}^{2}");
  assert.equal(hasMath(parseMath("log_3")), true);
  // 밑줄만 있으면 글자 그대로
  assert.equal(fmt("a_"), "a_");
});
