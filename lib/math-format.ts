// 답 표시용 수식 해석. 3/4 → 분수, x^8 · x⁸ → 지수, log_3 · log₃ → 아래 첨자.
// 보여 주기만 하고 채점과는 무관하다.
// (서버 전용 모듈을 import 하지 않음 → 클라이언트·캔버스 공용)

export type MathNode =
  | { k: "text"; v: string }
  | { k: "sup"; c: MathNode[] }
  | { k: "sub"; c: MathNode[] }
  | { k: "frac"; n: MathNode[]; d: MathNode[] };

const SUP_PLAIN: Record<string, string> = {
  "⁰": "0", "¹": "1", "²": "2", "³": "3", "⁴": "4",
  "⁵": "5", "⁶": "6", "⁷": "7", "⁸": "8", "⁹": "9",
  "⁺": "+", "⁻": "-", "⁼": "=", "⁽": "(", "⁾": ")",
  "ᵃ": "a", "ᵇ": "b", "ᶜ": "c", "ᵈ": "d", "ᵉ": "e", "ᶠ": "f", "ᵍ": "g", "ʰ": "h",
  "ⁱ": "i", "ʲ": "j", "ᵏ": "k", "ˡ": "l", "ᵐ": "m", "ⁿ": "n", "ᵒ": "o", "ᵖ": "p",
  "ʳ": "r", "ˢ": "s", "ᵗ": "t", "ᵘ": "u", "ᵛ": "v", "ʷ": "w", "ˣ": "x", "ʸ": "y", "ᶻ": "z",
};
const SUB_DIGITS = "₀₁₂₃₄₅₆₇₈₉";
const SUB_PLAIN: Record<string, string> = {
  ...Object.fromEntries([...SUB_DIGITS].map((c, i) => [c, String(i)])),
  "₊": "+", "₋": "-", "₌": "=", "₍": "(", "₎": ")",
  "ₐ": "a", "ₑ": "e", "ₕ": "h", "ᵢ": "i", "ⱼ": "j", "ₖ": "k", "ₗ": "l", "ₘ": "m", "ₙ": "n",
  "ₒ": "o", "ₚ": "p", "ᵣ": "r", "ₛ": "s", "ₜ": "t", "ᵤ": "u", "ᵥ": "v", "ₓ": "x",
};
const VULGAR: Record<string, string> = {
  "½": "1/2", "⅓": "1/3", "⅔": "2/3", "¼": "1/4", "¾": "3/4",
  "⅕": "1/5", "⅖": "2/5", "⅗": "3/5", "⅘": "4/5", "⅙": "1/6", "⅚": "5/6",
  "⅐": "1/7", "⅛": "1/8", "⅜": "3/8", "⅝": "5/8", "⅞": "7/8", "⅑": "1/9", "⅒": "1/10",
};
/** 분수의 분자·분모가 될 수 있는 글자 (숫자·문자·√·π 등). 나머지(+ - = ≤ , 공백 …)는 경계. */
const OPERAND = /[0-9A-Za-z.√πθαβγδλμσφω∞°′'!]/;

const isSup = (c: string) => c in SUP_PLAIN;
const isSub = (c: string) => c in SUB_PLAIN;

type Item =
  | { k: "atom"; nodes: MathNode[]; inner?: MathNode[]; digits?: boolean }
  | { k: "op"; v: string }
  | { k: "slash" };

/** 짝이 맞는 닫는 괄호 위치 (없으면 -1) */
function closing(s: string, open: number): number {
  let depth = 0;
  for (let i = open; i < s.length; i++) {
    if (s[i] === "(") depth++;
    else if (s[i] === ")" && --depth === 0) return i;
  }
  return -1;
}

function tokenize(s: string): Item[] {
  const items: Item[] = [];
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (c === "(") {
      const j = closing(s, i);
      if (j > 0) {
        const inner = parseMath(s.slice(i + 1, j));
        items.push({ k: "atom", nodes: [{ k: "text", v: "(" }, ...inner, { k: "text", v: ")" }], inner });
        i = j + 1;
        continue;
      }
    }
    if (c === "^") {
      const rest = s.slice(i + 1);
      if (rest[0] === "(") {
        const j = closing(rest, 0);
        if (j > 0) {
          items.push({ k: "atom", nodes: [{ k: "sup", c: parseMath(rest.slice(1, j)) }] });
          i += j + 2;
          continue;
        }
      }
      const m = rest.match(/^-?(?:\d+|[A-Za-z])/);
      if (m) {
        items.push({ k: "atom", nodes: [{ k: "sup", c: [{ k: "text", v: m[0] }] }] });
        i += 1 + m[0].length;
        continue;
      }
    }
    if (c === "_") {
      // log_3 · log_10 · a_n · log_(x+1)
      const rest = s.slice(i + 1);
      if (rest[0] === "(") {
        const j = closing(rest, 0);
        if (j > 0) {
          items.push({ k: "atom", nodes: [{ k: "sub", c: parseMath(rest.slice(1, j)) }] });
          i += j + 2;
          continue;
        }
      }
      const m = rest.match(/^-?(?:\d+|[A-Za-z])/);
      if (m) {
        items.push({ k: "atom", nodes: [{ k: "sub", c: [{ k: "text", v: m[0] }] }] });
        i += 1 + m[0].length;
        continue;
      }
    }
    if (isSup(c) || isSub(c)) {
      const same = isSup(c) ? isSup : isSub;
      const plainOf = isSup(c) ? SUP_PLAIN : SUB_PLAIN;
      let j = i;
      while (j < s.length && same(s[j])) j++;
      const plain = [...s.slice(i, j)].map((x) => plainOf[x]).join("");
      items.push({ k: "atom", nodes: [{ k: isSup(c) ? "sup" : "sub", c: parseMath(plain) }] });
      i = j;
      continue;
    }
    if (c === "/") {
      items.push({ k: "slash" });
      i++;
      continue;
    }
    if (OPERAND.test(c)) {
      let j = i;
      while (j < s.length && OPERAND.test(s[j])) j++;
      const v = s.slice(i, j);
      items.push({ k: "atom", nodes: [{ k: "text", v }], digits: /^\d+(\.\d+)?$/.test(v) });
      i = j;
      continue;
    }
    let j = i + 1;
    while (
      j < s.length &&
      !OPERAND.test(s[j]) &&
      !"(^_/".includes(s[j]) &&
      !isSup(s[j]) &&
      !isSub(s[j])
    )
      j++;
    items.push({ k: "op", v: s.slice(i, j) });
    i = j;
  }
  return items;
}

/** 괄호 하나로만 된 분자·분모는 괄호를 뗀다 ((n+1)/2 → 분자 n+1) */
function operandNodes(atoms: Item[]): MathNode[] {
  if (atoms.length === 1 && atoms[0].k === "atom" && atoms[0].inner) return atoms[0].inner;
  return atoms.flatMap((a) => (a.k === "atom" ? a.nodes : []));
}

function merge(nodes: MathNode[]): MathNode[] {
  const out: MathNode[] = [];
  for (const n of nodes) {
    const last = out[out.length - 1];
    if (n.k === "text" && last?.k === "text") last.v += n.v;
    else out.push(n.k === "text" ? { ...n } : n);
  }
  return out;
}

/**
 * 답 문자열 → 표시용 노드.
 *  - 3/4, -12/5, (n+1)/2, √3/2, 1/x, 1/(x+1) → 분수 (괄호 하나로 된 분자·분모는 괄호를 뗀다)
 *  - 3/4x 처럼 숫자 분모 뒤에 문자가 붙으면 (3/4)x 로 본다
 *  - x^8, x^-1, x^(n+1), x⁸ → 지수
 *  - log_3, log_10, a_n, a_(n+1), log₃, aₙ₊₁ → 아래 첨자
 *  - ³⁄₄, ½ 같은 유니코드 분수도 분수로 보여 준다
 */
export function parseMath(input: string): MathNode[] {
  const s = String(input ?? "")
    .replace(/[½⅓⅔¼¾⅕⅖⅗⅘⅙⅚⅐⅛⅜⅝⅞⅑⅒]/g, (c) => VULGAR[c])
    .replace(/([⁰¹²³⁴⁵⁶⁷⁸⁹]*)⁄([₀-₉]*)/g, (_, n: string, d: string) =>
      `${[...n].map((x) => SUP_PLAIN[x]).join("")}/${[...d].map((x) => SUB_DIGITS.indexOf(x)).join("")}`
    );
  const items = tokenize(s);
  const out: Item[] = [];
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (it.k !== "slash") {
      out.push(it);
      continue;
    }
    // 분자: 바로 앞에 붙어 있는 피연산자들
    let start = out.length;
    while (start > 0 && out[start - 1].k === "atom") start--;
    const num = out.slice(start);
    // 분모: 바로 뒤에 붙어 있는 피연산자들. 숫자로 시작하면 숫자까지만 (3/4x → (3/4)x)
    const den: Item[] = [];
    let j = i + 1;
    while (j < items.length && items[j].k === "atom") {
      den.push(items[j]);
      j++;
    }
    let tail: Item[] = [];
    const first = den[0];
    const isSupAtom = (a: Item) => a.k === "atom" && a.nodes.length === 1 && a.nodes[0].k === "sup";
    if (first?.k === "atom" && first.nodes.length === 1 && first.nodes[0].k === "text" && !first.inner) {
      const m = first.nodes[0].v.match(/^(\d+(?:\.\d+)?)([^\d.].*)$/);
      if (m) {
        tail = [{ k: "atom", nodes: [{ k: "text", v: m[2] }] }, ...den.slice(1)];
        den.splice(0, den.length, { k: "atom", nodes: [{ k: "text", v: m[1] }], digits: true });
      } else if (first.digits) {
        // 1/2^3 의 지수는 분모에 남기고, 1/2(x+1) 의 괄호는 분수 밖으로
        let keep = 1;
        while (keep < den.length && isSupAtom(den[keep])) keep++;
        tail = den.splice(keep);
      }
    }
    if (!num.length || !den.length) {
      out.push({ k: "op", v: "/" });
      continue;
    }
    out.splice(start);
    out.push({ k: "atom", nodes: [{ k: "frac", n: merge(operandNodes(num)), d: merge(operandNodes(den)) }] });
    out.push(...tail);
    i = j - 1;
  }
  return merge(out.flatMap((it): MathNode[] => (it.k === "atom" ? it.nodes : it.k === "op" ? [{ k: "text", v: it.v }] : [])));
}

/** 분수·지수가 들어 있어 글자 그대로와 다르게 보이는지 */
export function hasMath(nodes: MathNode[]): boolean {
  return nodes.some((n) => n.k !== "text");
}

/** 노드 → 한 줄 글자 (분수 모양을 못 그리는 곳에서 쓴다) */
export function mathToPlain(nodes: MathNode[]): string {
  return nodes
    .map((n) =>
      n.k === "text"
        ? n.v
        : n.k === "sup"
        ? `^${mathToPlain(n.c)}`
        : n.k === "sub"
        ? `_${mathToPlain(n.c)}`
        : `${mathToPlain(n.n)}/${mathToPlain(n.d)}`
    )
    .join("");
}
