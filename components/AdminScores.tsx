"use client";

import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Plus,
  Trash2,
  Save,
  Upload,
  Users,
  KeyRound,
  Eye,
  EyeOff,
  CheckCircle2,
  ScanLine,
  ListOrdered,
  School,
  FileUp,
} from "lucide-react";
import { T, md, pickGradingDate, todayIso, type Student } from "@/lib/constants";
import { api } from "@/lib/api";
import { getClinicDatesForSubject } from "@/lib/clinic-dates";
import { normalizeClosedSubjects, visibleSubjects } from "@/lib/subject-status";
import {
  ANSWER_ALT_SEPARATOR,
  DEFAULT_CHOICES,
  DEFAULT_QUESTION_COUNT,
  MATH_SCRIPT_KEYS,
  MATH_SYMBOLS,
  applyMathShortcuts,
  DIFFICULTIES,
  FULL_SCORE,
  MAX_PARTS_PER_QUESTION,
  MAX_QUESTION_COUNT,
  blankQuestion,
  buildQuestions,
  commitPointsDraft,
  distributePoints,
  gradeAnswers,
  isMultipleChoice,
  parsePointsDraft,
  pointsGap,
  questionLabel,
  sortQuestions,
  totalPoints,
  withCommonExcluded,
  type AnswerMap,
  type Difficulty,
  type PointsStyle,
  type TestQuestion,
} from "@/lib/grading";
import {
  FILE_KIND_LABEL,
  formatFileSize,
  type FileKind,
  type FileMeta,
  type QuestionRegion,
} from "@/lib/analysis-types";
import { hasMath, parseMath } from "@/lib/math-format";
import { Btn, Card, Empty, LazyInput, Modal, Pill, SectionTitle, inputBase, lbl } from "./ui";
import { RANK_NOTE_MAX_LENGTH, classStats, type RankEntry } from "@/lib/rank";
import { MathText } from "./MathText";
import { RegionMarker } from "./RegionMarker";
import { AnswerKeyImportModal } from "./AnswerKeyImport";
import { COMMON_MATH_UNITS } from "@/lib/type-order";

interface RosterRow {
  studentId: string;
  name: string;
  grade: string;
  status: string;
  attendance: string;
  attended: boolean;
  answers: AnswerMap;
  excluded?: string[];
  /** 전원 제외 문항 중 이 학생은 푼 문항 */
  included?: string[];
  score: number | null;
  pct: number | null;
  manualScore: number | null;
  auto: boolean;
  rankExcluded?: boolean;
  rankExcludedReason?: string;
}

/** 이 회차 등수에서만 빼는 학생 (점수·반 통계·성적 문자는 그대로) + 등수 자리에 쓸 사유 */
type RankEx = { on: boolean; reason: string };
const NO_RANK_EX: RankEx = { on: false, reason: "" };

interface PaperData {
  subject: string;
  date: string;
  maxScore: number;
  detail: string;
  additionalMessage: string;
  questions: TestQuestion[];
  /** 반 전체가 안 푸는 문항 */
  excludedQuestions?: string[];
  answersPublished: boolean;
  questionRegions: QuestionRegion[];
}

const cellBase: React.CSSProperties = {
  ...inputBase,
  padding: "6px 8px",
  fontSize: 13.5,
  textAlign: "center",
  borderRadius: 8,
};

const th: React.CSSProperties = {
  padding: "8px 10px",
  fontSize: 12,
  fontWeight: 800,
  color: T.sub,
  borderBottom: `1px solid ${T.line}`,
  whiteSpace: "nowrap",
  background: "#F6F8FB",
};

/** 반별 유형(출제 단원) 순서 설정. 학생 화면의 "단원 순" 정렬에 쓰인다. */
function TypeOrderModal({
  open,
  termId,
  subject,
  onClose,
}: {
  open: boolean;
  termId: string;
  subject: string;
  onClose: () => void;
}) {
  const [text, setText] = useState("");
  const [used, setUsed] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open || !termId || !subject) return;
    let cancelled = false;
    setLoading(true);
    api
      .get(
        `/api/admin/typeorder?term=${termId}&subject=${encodeURIComponent(subject)}`
      )
      .then((d) => {
        if (cancelled) return;
        const order: string[] = d.order?.length ? d.order : d.used ?? [];
        setText(order.join("\n"));
        setUsed(d.used ?? []);
      })
      .catch(() => {})
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [open, termId, subject]);

  const lines = text
    .split("\n")
    .map((t) => t.trim())
    .filter(Boolean);
  const missing = used.filter((t) => !lines.includes(t));

  const save = async () => {
    setSaving(true);
    try {
      await api.put("/api/admin/typeorder", { term: termId, subject, types: lines });
      onClose();
    } catch (e: any) {
      alert(e.message || "저장에 실패했습니다.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title={`유형(단원) 순서 · ${subject}`} width={560}>
      <div
        style={{
          display: "flex",
          alignItems: "flex-start",
          gap: 10,
          marginBottom: 12,
        }}
      >
        <div style={{ flex: 1, fontSize: 13, color: T.sub, lineHeight: 1.65 }}>
          배우는 순서대로 <b>한 줄에 하나씩</b> 적어 주세요. 학생 화면의{" "}
          <b>유형별 강약점 → 단원 순</b> 정렬에 이 순서가 쓰입니다.
        </div>
        <Btn
          variant="outline"
          size="xs"
          disabled={loading}
          title="공통수학1·2 단원(다항식의 연산 ~ 무리함수)을 배우는 순서대로 채웁니다"
          onClick={() => {
            if (text.trim() && !confirm("지금 목록을 공통수학 단원 순서로 바꿀까요?")) return;
            setText(COMMON_MATH_UNITS.join("\n"));
          }}
        >
          공통수학 단원 넣기
        </Btn>
      </div>
      {loading ? (
        <div style={{ padding: 20, color: T.muted }}>불러오는 중…</div>
      ) : (
        <>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={12}
            style={{ ...inputBase, fontFamily: "inherit", lineHeight: 1.7, resize: "vertical" }}
            placeholder={"다항식의 연산\n나머지정리\n인수분해"}
          />
          {missing.length > 0 && (
            <div style={{ marginTop: 10 }}>
              <div style={{ ...lbl, marginBottom: 6 }}>
                아직 목록에 없는 유형 (누르면 추가)
              </div>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                {missing.map((t) => (
                  <button
                    key={t}
                    onClick={() => setText((v) => (v.trim() ? `${v.trim()}\n${t}` : t))}
                    style={{
                      padding: "5px 10px",
                      borderRadius: 999,
                      border: `1px solid ${T.line}`,
                      background: "#fff",
                      color: T.primary,
                      fontSize: 12.5,
                      fontWeight: 700,
                      cursor: "pointer",
                    }}
                  >
                    + {t}
                  </button>
                ))}
              </div>
            </div>
          )}
          <div
            style={{
              display: "flex",
              gap: 8,
              justifyContent: "flex-end",
              marginTop: 14,
            }}
          >
            <Btn variant="outline" size="sm" onClick={onClose}>
              취소
            </Btn>
            <Btn size="sm" onClick={save} disabled={saving}>
              <Save size={14} /> {saving ? "저장 중…" : "순서 저장"}
            </Btn>
          </div>
        </>
      )}
    </Modal>
  );
}

/* ============================== 수식 입력 ==============================
   답에 ≤, √, ∞ 같은 기호와 지수(x⁸)·분수(³⁄₄)를 쉽게 넣도록 팔레트와 키보드 약어를 제공한다.
   (<= 를 치면 ≤, x^8 을 치면 x⁸ 로 바뀌고, 채점은 두 표기를 같은 답으로 본다) */
type ActiveAnswer = { el: HTMLInputElement; no: number; part: number };

function MathPalette({
  onInsert,
  disabled,
}: {
  onInsert: (symbol: string) => void;
  disabled: boolean;
}) {
  const key: React.CSSProperties = {
    minWidth: 30,
    height: 30,
    borderRadius: 8,
    border: `1px solid ${T.line}`,
    background: "#fff",
    color: T.ink,
    fontSize: 15,
    fontWeight: 700,
    cursor: disabled ? "default" : "pointer",
    opacity: disabled ? 0.45 : 1,
    padding: "0 6px",
  };
  return (
    <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
      <div style={{ display: "flex", gap: 4 }}>
        {MATH_SCRIPT_KEYS.map((k) => (
          <button
            key={k.label}
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onInsert(k.insert)}
            disabled={disabled}
            title={k.title}
            style={{ ...key, fontSize: 13, color: T.primary, borderColor: T.primary }}
          >
            <MathText text={k.label} />
          </button>
        ))}
      </div>
      {MATH_SYMBOLS.map((g) => (
        <div key={g.group} style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
          {g.items.map((sym) => (
            <button
              key={sym}
              type="button"
              // 버튼을 눌러도 입력칸 포커스가 풀리지 않게 한다
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onInsert(sym)}
              disabled={disabled}
              title={`${sym} 넣기`}
              style={key}
            >
              {sym}
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}

type MathInputProps = Omit<React.InputHTMLAttributes<HTMLInputElement>, "value" | "onChange"> & {
  value: string;
  onValueChange: (value: string) => void;
};

/**
 * 답 입력칸 (약어 → 기호 자동 변환). 한 글자씩 칠 때만 바꾸고, 지우거나 붙여 넣을 때는
 * 그대로 둔다. 바뀐 직후 Backspace 를 누르면 친 그대로(x^8)로 되돌린다.
 * 칸을 벗어나 있을 때는 3/4 를 쌓인 분수로, x^8 을 지수로, log_3 을 아래 첨자로 그려 보여 준다.
 */
function MathInput({
  value,
  onValueChange,
  onKeyDown,
  onFocus,
  onBlur,
  readOnly,
  style,
  ...rest
}: MathInputProps) {
  const ref = useRef<HTMLInputElement>(null);
  const caretRef = useRef<number | null>(null);
  // 마지막 자동 변환 (raw: 변환 전 친 그대로)
  const lastRef = useRef<{ raw: string; rawCaret: number; value: string; caret: number } | null>(
    null
  );
  const [focused, setFocused] = useState(false);
  const pretty = useMemo(() => !focused && hasMath(parseMath(value)), [focused, value]);

  useLayoutEffect(() => {
    if (caretRef.current != null && ref.current) {
      ref.current.setSelectionRange(caretRef.current, caretRef.current);
      caretRef.current = null;
    }
  });

  const input = (
    <input
      {...rest}
      ref={ref}
      value={value}
      readOnly={readOnly}
      // 수식 모양을 덮어 그릴 때는 밑의 글자를 숨긴다
      style={pretty ? { ...style, color: "transparent" } : style}
      onFocus={(e) => {
        setFocused(true);
        onFocus?.(e);
      }}
      onBlur={(e) => {
        lastRef.current = null;
        setFocused(false);
        onBlur?.(e);
      }}
      onKeyDown={(e) => {
        const last = lastRef.current;
        const el = e.currentTarget;
        if (
          e.key === "Backspace" &&
          last &&
          !readOnly &&
          el.value === last.value &&
          el.selectionStart === last.caret &&
          el.selectionEnd === last.caret
        ) {
          e.preventDefault();
          lastRef.current = null;
          caretRef.current = last.rawCaret;
          onValueChange(last.raw);
          return;
        }
        onKeyDown?.(e);
      }}
      onChange={(e) => {
        const raw = e.target.value;
        const pos = e.target.selectionStart ?? raw.length;
        const native = e.nativeEvent as InputEvent;
        const typed = native.inputType
          ? native.inputType === "insertText"
          : raw.length === value.length + 1;
        lastRef.current = null;
        if (typed && !native.isComposing) {
          const next = applyMathShortcuts(raw, pos);
          if (next.value !== raw) {
            lastRef.current = { raw, rawCaret: pos, value: next.value, caret: next.caret };
            caretRef.current = next.caret;
            onValueChange(next.value);
            return;
          }
        }
        onValueChange(raw);
      }}
    />
  );

  // 입력칸이 다시 만들어지면 포커스가 풀리므로 감싸는 틀은 늘 그대로 둔다
  return (
    <span style={{ position: "relative", display: "block" }}>
      {input}
      {pretty && (
        <span
          aria-hidden
          style={{
            position: "absolute",
            inset: 0,
            display: "flex",
            alignItems: "center",
            justifyContent: style?.textAlign === "left" ? "flex-start" : "center",
            padding: "0 9px",
            fontSize: style?.fontSize,
            fontWeight: style?.fontWeight,
            color: style?.color ?? T.ink,
            whiteSpace: "nowrap",
            overflow: "hidden",
            pointerEvents: "none",
          }}
        >
          <MathText text={value} />
        </span>
      )}
    </span>
  );
}

/**
 * 배점 입력칸. number 상태에 바로 묶으면 `5.`을 치는 즉시 `5`로 돌아가므로,
 * 포커스 중에는 문자열 초안을 따로 유지한다.
 */
function PointsInput({
  value,
  onChange,
  onKeyDown,
  dataRow,
  dataCol,
}: {
  value: number;
  onChange: (value: number) => void;
  onKeyDown?: (e: React.KeyboardEvent<HTMLInputElement>) => void;
  dataRow?: number;
  dataCol?: number;
}) {
  const [draft, setDraft] = useState(String(value));
  const focused = useRef(false);

  useEffect(() => {
    if (!focused.current) setDraft(String(value));
  }, [value]);

  const finish = () => {
    focused.current = false;
    const committed = commitPointsDraft(draft);
    setDraft(String(committed));
    onChange(committed);
  };

  return (
    <input
      style={cellBase}
      inputMode="decimal"
      data-krow={dataRow}
      data-kcol={dataCol}
      value={draft}
      onFocus={() => {
        focused.current = true;
      }}
      onBlur={finish}
      onKeyDown={onKeyDown}
      onChange={(e) => {
        // 모바일 숫자 키보드의 쉼표와 전각 온점도 일반 온점으로 통일한다.
        const next = e.target.value.replace(/[,.，．]/g, ".");
        // 소수 둘째 자리까지만 받되, "", ".", "5." 같은 입력 중간 상태는 허용한다.
        if (!/^\d*(?:\.\d{0,2})?$/.test(next)) return;
        setDraft(next);
        const parsed = parsePointsDraft(next);
        if (parsed != null) onChange(parsed);
      }}
    />
  );
}

/** 배점 합 안내 문구 (gap = 합 - 100) */
function pointsGapText(gap: number): string {
  const sum = Math.round((FULL_SCORE + gap) * 100) / 100;
  if (gap === 0) return `배점 합 ${sum}점`;
  return `배점 합 ${sum}점 · ${Math.abs(gap)}점 ${gap < 0 ? "부족" : "초과"}`;
}

/** 객관식 / 단답형 선택 토글. */
function ChoiceToggle({
  multiple,
  onChange,
}: {
  multiple: boolean;
  onChange: (multiple: boolean) => void;
}) {
  const item = (active: boolean): React.CSSProperties => ({
    padding: "5px 9px",
    borderRadius: 7,
    border: "none",
    cursor: "pointer",
    fontSize: 12.5,
    fontWeight: 700,
    fontFamily: "inherit",
    color: active ? T.primary : T.sub,
    background: active ? "#fff" : "transparent",
    boxShadow: active ? "0 1px 3px rgba(0,0,0,.08)" : "none",
  });
  return (
    <div
      style={{
        display: "inline-flex",
        background: "#E7ECF3",
        borderRadius: 9,
        padding: 2,
        gap: 2,
      }}
    >
      <button style={item(multiple)} onClick={() => onChange(true)}>
        객관식
      </button>
      <button style={item(!multiple)} onClick={() => onChange(false)}>
        단답형
      </button>
    </div>
  );
}

/* ============================== 답안 키 편집 ============================== */
function AnswerKeyEditor({
  questions,
  setQuestions,
  dirty,
  saving,
  onSave,
  published,
  setPublished,
  pastExam,
  setPastExam,
  pastExamSchool,
  setPastExamSchool,
  onOpenTypeOrder,
  onOpenImport,
}: {
  questions: TestQuestion[];
  setQuestions: (next: TestQuestion[]) => void;
  dirty: boolean;
  saving: boolean;
  onSave: () => void;
  published: boolean;
  setPublished: (v: boolean) => void;
  pastExam: boolean;
  setPastExam: (v: boolean) => void;
  pastExamSchool: string;
  setPastExamSchool: (v: string) => void;
  onOpenTypeOrder: () => void;
  onOpenImport: () => void;
}) {
  // 기출 회차는 내신식(소수점 한 자리), 그 외는 정수 배점
  const pointsStyle: PointsStyle = pastExam ? "naesin" : "integer";
  const distribute = (qs: TestQuestion[]) => distributePoints(qs, { style: pointsStyle });

  // 주 문항 번호 목록 (1..n)
  const mainNos = useMemo(
    () => [...new Set(questions.map((q) => q.no))].sort((a, b) => a - b),
    [questions]
  );
  const [addDraft, setAddDraft] = useState("");
  const [countDraft, setCountDraft] = useState(String(mainNos.length || DEFAULT_QUESTION_COUNT));
  useEffect(() => {
    setCountDraft(String(mainNos.length || DEFAULT_QUESTION_COUNT));
  }, [mainNos.length]);

  // 문번이 1,2,3… 로 이어지지 않는 회차 (예: 4, 7, 10번만 푼 날)
  const isSparse = mainNos.some((no, i) => no !== i + 1);

  /** 1~N번으로 다시 구성 (지금 문번 구성이 띄엄띄엄이면 한 번 확인) */
  const applyCount = (raw: string) => {
    const n = Math.max(1, Math.min(MAX_QUESTION_COUNT, Math.floor(Number(raw) || 0)));
    // 값을 그대로 두고 포커스만 빠진 경우엔 아무것도 하지 않는다
    // (4·7·10번처럼 골라 둔 구성이 실수로 지워지지 않도록)
    if (n === mainNos.length) {
      setCountDraft(String(mainNos.length));
      return;
    }
    if (
      isSparse &&
      !confirm(
        `문번을 1~${n}번으로 다시 만들까요?\n지금 구성(${mainNos.join(", ")}번)은 사라집니다.`
      )
    ) {
      setCountDraft(String(mainNos.length));
      return;
    }
    const kept = questions.filter((q) => q.no <= n);
    const existing = new Set(kept.map((q) => q.no));
    const added: TestQuestion[] = [];
    for (let i = 1; i <= n; i++) if (!existing.has(i)) added.push(blankQuestion(i));
    setQuestions(distribute([...kept, ...added]));
  };

  /** 문항 추가. 번호를 적으면 그 번호로, 비워 두면 마지막 번호 다음으로. */
  const addQuestion = (raw?: string) => {
    const typed = Math.floor(Number(raw ?? addDraft));
    const no =
      Number.isFinite(typed) && typed >= 1
        ? typed
        : (mainNos[mainNos.length - 1] ?? 0) + 1;
    if (no < 1 || no > MAX_QUESTION_COUNT) return;
    if (mainNos.includes(no)) {
      alert(`${no}번 문항은 이미 있습니다.`);
      return;
    }
    setQuestions(distribute([...questions, blankQuestion(no)]));
    setAddDraft("");
  };

  /** 지운 번호 (다시 넣기 쉽도록 표시) */
  const missingNos = (() => {
    const last = mainNos[mainNos.length - 1] ?? 0;
    const has = new Set(mainNos);
    return Array.from({ length: last }, (_, i) => i + 1).filter((n) => !has.has(n));
  })();

  /** 그 문번 전체 삭제 (부분문제까지). 남은 문항으로 배점을 다시 나눈다. */
  const removeQuestion = (no: number) => {
    if (mainNos.length <= 1) return;
    setQuestions(distribute(questions.filter((q) => q.no !== no)));
  };

  const patch = (no: number, part: number, p: Partial<TestQuestion>) =>
    setQuestions(
      questions.map((q) => (q.no === no && q.part === part ? { ...q, ...p } : q))
    );

  /** 부분문제 추가: 처음 누르면 (1)(2) 로 나뉘고, 이후에는 한 개씩 늘어난다. */
  const addPart = (no: number) => {
    const parts = questions.filter((q) => q.no === no && q.part);
    if (!parts.length) {
      const base = questions.find((q) => q.no === no && !q.part);
      const seed = base ?? blankQuestion(no);
      setQuestions(
        distribute([
          ...questions.filter((q) => q.no !== no),
          { ...seed, part: 1 },
          { ...seed, part: 2, answer: "" },
        ])
      );
      return;
    }
    const nextPart = Math.max(...parts.map((q) => q.part)) + 1;
    if (nextPart > MAX_PARTS_PER_QUESTION) return;
    const seed = parts[0];
    setQuestions(
      distribute([...questions, { ...seed, part: nextPart, answer: "" }])
    );
  };

  /** 부분문제 삭제. 하나만 남으면 다시 일반 문항으로 되돌린다. */
  const removePart = (no: number, part: number) => {
    const rest = questions.filter((q) => !(q.no === no && q.part === part));
    const parts = rest.filter((q) => q.no === no && q.part);
    if (parts.length === 1) {
      setQuestions(
        distribute(
          rest.map((q) =>
            q.no === no && q.part === parts[0].part ? { ...q, part: 0 } : q
          )
        )
      );
      return;
    }
    setQuestions(distribute(rest));
  };

  const redistribute = () => setQuestions(distribute(questions));
  const setAllChoices = (choices: number) =>
    setQuestions(questions.map((q) => ({ ...q, choices })));

  // 마지막으로 누른 답 입력칸 (기호 팔레트가 여기에 넣는다)
  const activeAnswer = useRef<ActiveAnswer | null>(null);
  const [activeLabel, setActiveLabel] = useState("");

  const insertSymbol = (symbol: string) => {
    const active = activeAnswer.current;
    if (!active) return;
    const { el, no, part } = active;
    const start = el.selectionStart ?? el.value.length;
    const end = el.selectionEnd ?? start;
    // 분수 버튼(/)은 키보드로 친 것과 똑같이 분자를 위첨자로 바꾼다
    const { value: next, caret } = applyMathShortcuts(
      el.value.slice(0, start) + symbol + el.value.slice(end),
      start + symbol.length
    );
    patch(no, part, { answer: next });
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(caret, caret);
    });
  };

  const rows = sortQuestions(questions);

  /**
   * 난이도는 시험지에서 늘 오름차순이라, 한 문항을 고르면 그 아래 문항까지 같이 맞춘다.
   * (1번을 "하"로 하면 전부 "하", 이어서 6번을 "중"으로 하면 6번부터 끝까지 "중")
   */
  const setDifficultyFrom = (index: number, difficulty: Difficulty) => {
    const targets = new Set(
      rows.slice(index).map((q) => `${q.no}-${q.part}`)
    );
    setQuestions(
      questions.map((q) =>
        targets.has(`${q.no}-${q.part}`) ? { ...q, difficulty } : q
      )
    );
  };

  /** 한 시험지는 유형이 같은 경우가 많아, 첫 문항 유형으로 전부 맞춘다. */
  const unifyTypes = () => {
    const first = rows[0]?.type ?? "";
    if (!first.trim()) {
      alert("먼저 1번 문항의 유형(출제 단원)을 적어 주세요.");
      return;
    }
    setQuestions(questions.map((q) => ({ ...q, type: first })));
  };

  // 답안 키 표 안에서 방향키로 칸을 옮긴다 (0 정답 · 1 배점 · 2 유형 · 3 난이도)
  const keyGridRef = useRef<HTMLTableSectionElement>(null);
  const KEY_LAST_COL = 3;
  const focusKeyCell = (row: number, col: number) => {
    const el = keyGridRef.current?.querySelector<HTMLInputElement | HTMLSelectElement>(
      `[data-krow="${row}"][data-kcol="${col}"]`
    );
    if (!el) return;
    el.focus();
    if (el instanceof HTMLInputElement) el.select();
  };
  const onKeyNav = (
    e: React.KeyboardEvent<HTMLInputElement | HTMLSelectElement>,
    row: number,
    col: number
  ) => {
    const el = e.currentTarget;
    const isText = el instanceof HTMLInputElement;
    const atEnd = !isText || (el.selectionStart ?? 0) === el.value.length;
    const atStart = !isText || (el.selectionStart ?? 0) === 0;
    const lastRow = rows.length - 1;
    if (e.key === "Enter" || e.key === "ArrowDown") {
      e.preventDefault();
      focusKeyCell(Math.min(lastRow, row + 1), col);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      focusKeyCell(Math.max(0, row - 1), col);
    } else if (e.key === "ArrowRight" && atEnd) {
      e.preventDefault();
      if (col < KEY_LAST_COL) focusKeyCell(row, col + 1);
      else if (row < lastRow) focusKeyCell(row + 1, 0);
    } else if (e.key === "ArrowLeft" && atStart) {
      e.preventDefault();
      if (col > 0) focusKeyCell(row, col - 1);
      else if (row > 0) focusKeyCell(row - 1, KEY_LAST_COL);
    }
  };
  // 배점 합이 100 이 아니어도 만점은 항상 100점 (점수는 비율로 계산) — 그래도 합은 100 으로 맞춘다
  const hasPoints = totalPoints(questions) > 0;
  const gap = pointsGap(questions);

  const checkTotal = () => {
    if (!hasPoints) {
      alert("배점을 먼저 입력해 주세요.");
      return;
    }
    if (gap === 0) {
      alert(`${pointsGapText(gap)} — 합산 100점이 맞습니다.`);
      return;
    }
    if (
      confirm(
        `${pointsGapText(gap)}입니다.\n\n${pastExam ? "내신식" : "균등"} 배분으로 다시 맞출까요?\n(직접 바꾼 배점은 사라집니다. 직접 고치려면 취소하세요)`
      )
    ) {
      redistribute();
    }
  };
  const hasParts = (no: number) => questions.some((q) => q.no === no && q.part);
  const partsPoints = (no: number) =>
    Math.round(
      questions
        .filter((q) => q.no === no && q.part)
        .reduce((a, q) => a + (q.points || 0), 0) * 100
    ) / 100;

  return (
    <Card style={{ padding: 16, marginBottom: 16 }}>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 10,
          flexWrap: "wrap",
          marginBottom: 14,
        }}
      >
        <KeyRound size={17} color={T.primary} />
        <span style={{ fontSize: 15.5, fontWeight: 800, color: T.ink }}>
          그날의 테스트 답안 (정답)
        </span>
        <Pill tone={!hasPoints || gap !== 0 ? "warn" : "ok"}>
          {!hasPoints ? "배점을 입력해주세요" : `${pointsGapText(gap)}${gap === 0 ? " ✓" : ""}`}
        </Pill>
        {dirty && <Pill tone="warn">저장 안 됨</Pill>}
        <div style={{ flex: 1 }} />
        <Btn
          variant="outline"
          size="sm"
          onClick={onOpenImport}
          title="다른 AI가 시험지와 함께 만든 정답표(CSV·엑셀)로 아래 표를 한 번에 채웁니다"
          style={{ borderColor: T.primary, color: T.primary }}
        >
          <FileUp size={14} />
          정답표 불러오기
        </Btn>
        <Btn variant="outline" size="sm" onClick={onOpenTypeOrder} title="유형(단원) 순서 설정">
          <ListOrdered size={14} />
          단원 순서
        </Btn>
        <Btn
          variant="outline"
          size="sm"
          onClick={() => {
            const next = !pastExam;
            setPastExam(next);
            if (
              confirm(
                next
                  ? "배점도 내신 기출식으로 다시 배분할까요?\n(소수점 한 자리, 뒤 문항일수록 높고 서답형은 객관식보다 높게)"
                  : "배점을 정수로 다시 배분할까요?"
              )
            ) {
              setQuestions(distributePoints(questions, { style: next ? "naesin" : "integer" }));
            }
          }}
          title="이 테스트가 특정 학교 기출이면 켜세요. 유형별 강약점 집계에서 빠지고, 오답 노트에서는 유형 그대로 분류됩니다. 배점은 내신식(소수점 한 자리)으로 배분됩니다."
          style={pastExam ? { borderColor: T.accent, color: T.accent } : undefined}
        >
          <School size={14} />
          {pastExam ? "기출 회차" : "기출 아님"}
        </Btn>
        {pastExam && (
          <input
            style={{ ...inputBase, width: 190, height: 32, fontSize: 13 }}
            value={pastExamSchool}
            placeholder="어느 학교 기출인가요"
            title="학생 화면에 '둔산여고 기출' 처럼 표시됩니다."
            maxLength={60}
            onChange={(e) => setPastExamSchool(e.target.value)}
          />
        )}
        <Btn
          variant="outline"
          size="sm"
          onClick={() => setPublished(!published)}
          title="학생·학부모 화면에 이 회차 분석을 공개할지"
        >
          {published ? <Eye size={14} /> : <EyeOff size={14} />}
          {published ? "공개 중" : "비공개"}
        </Btn>
        <Btn size="sm" onClick={onSave} disabled={saving}>
          <Save size={14} />
          {saving ? "저장 중…" : "답안 저장 · 재채점"}
        </Btn>
      </div>

      <div
        style={{
          display: "flex",
          gap: 14,
          flexWrap: "wrap",
          alignItems: "flex-end",
          marginBottom: 12,
        }}
      >
        <div style={{ width: 110 }}>
          <div style={lbl}>문항 수</div>
          <input
            style={{ ...inputBase, textAlign: "center" }}
            inputMode="numeric"
            title="1~N번으로 만듭니다. 특정 번호만 쓰려면 아래 표에서 문항을 지우세요."
            value={countDraft}
            onChange={(e) => setCountDraft(e.target.value)}
            onBlur={() => applyCount(countDraft)}
            onKeyDown={(e) => {
              if (e.key === "Enter") (e.target as HTMLInputElement).blur();
            }}
          />
        </div>
        <div style={{ flex: "0 0 auto" }}>
          <div style={lbl}>문항 추가</div>
          <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
            <input
              style={{ ...inputBase, width: 64, textAlign: "center", padding: "8px 6px" }}
              inputMode="numeric"
              placeholder="번호"
              title="넣을 문번 (비워 두면 마지막 번호 다음)"
              value={addDraft}
              onChange={(e) => setAddDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") addQuestion();
              }}
            />
            <Btn variant="outline" size="sm" onClick={() => addQuestion()}>
              <Plus size={14} />
              추가
            </Btn>
          </div>
        </div>
        <div style={{ flex: "0 0 auto" }}>
          <div style={lbl}>배점 · 문제 형태 일괄</div>
          <div style={{ display: "flex", gap: 6, flexWrap: "nowrap" }}>
            <Btn variant="outline" size="sm" onClick={redistribute}>
              {pastExam ? "100점 내신식 배분" : "100점 균등 배분"}
            </Btn>
            <Btn
              variant="outline"
              size="sm"
              onClick={checkTotal}
              title="배점을 모두 더해 100점인지 확인합니다"
              style={hasPoints && gap !== 0 ? { borderColor: T.warn, color: T.warn } : undefined}
            >
              <CheckCircle2 size={14} />
              합산 100 확인
            </Btn>
            <Btn
              variant="outline"
              size="sm"
              onClick={() => setAllChoices(DEFAULT_CHOICES)}
            >
              전체 객관식
            </Btn>
            <Btn variant="outline" size="sm" onClick={() => setAllChoices(0)}>
              전체 단답형
            </Btn>
            <Btn
              variant="outline"
              size="sm"
              onClick={unifyTypes}
              title="모든 문항의 유형(출제 단원)을 1번 문항과 같게 맞춥니다"
            >
              1번 문항과 유형 통일
            </Btn>
          </div>
        </div>
        <div style={{ fontSize: 12.5, color: T.sub, lineHeight: 1.6, flex: 1, minWidth: 240 }}>
          배점은 <b>정수</b>로 자동 배분되고 남는 점수는 <b>뒤 문항부터 1점씩</b> 더 갑니다
          (15문항 → 1~5번 6점, 6~15번 7점). 부분문제는 그 문항 몫을 <b>소수점 한 자리</b>까지
          나눠 가집니다 (10점 → 3.3 · 3.3 · 3.4). <b>기출 회차</b>는 내신처럼 소수점 한 자리로,
          뒤 문항일수록 높고 서답형(단답형)은 객관식보다 높게 배분됩니다. 배점을 직접 고쳤다면{" "}
          <b>합산 100 확인</b>으로 합계를 확인하세요.
          <br />
          정답은 <b>문자·문자열</b>도 됩니다. 복수 정답은 <b>|</b> 로 구분하세요 (예: <b>3|③</b>).
          <br />
          다른 AI가 시험지와 함께 만든 <b>정답표(CSV·엑셀)</b>는 위 <b>정답표 불러오기</b>로 정답 ·
          유형 · 형태를 한 번에 채울 수 있습니다 (난이도는 직접 고르고, 다시 불러와도 남습니다).
          <br />
          그날 푼 문항만 채점하려면 표에서 <b>N번 삭제</b>로 빼면 됩니다 (예: 4·7·10번만 남기기).
          <br />
          학교 기출을 그대로 푼 날은 위 <b>기출 회차</b>를 켜고 <b>학교 이름</b>을 적으세요
          (예: 둔산여고, 대전고 2024 1학기 중간). 학생 화면에 <b>둔산여고 기출</b>로 표시되고,
          유형별 강약점 집계에서는 빠집니다. 오답 노트에서는 유형 칸에 적은 이름으로 묶입니다.
          <br />
          표 안에서는 <b>↑ ↓ ← →</b> 로 칸을 옮길 수 있고, <b>난이도</b>를 고르면 그 아래 문항까지
          같은 난이도로 맞춰집니다 (난이도는 오름차순).
        </div>
      </div>

      {/* 수식 기호 입력 도우미 */}
      <div
        style={{
          display: "flex",
          gap: 12,
          alignItems: "center",
          flexWrap: "wrap",
          padding: "10px 12px",
          background: "#F6F8FB",
          borderRadius: 10,
          marginBottom: 12,
        }}
      >
        <span style={{ fontSize: 12.5, fontWeight: 800, color: T.sub, whiteSpace: "nowrap" }}>
          수식 기호
          {activeLabel && (
            <span style={{ color: T.primary }}> · {activeLabel}번에 입력</span>
          )}
        </span>
        <MathPalette onInsert={insertSymbol} disabled={!activeLabel} />
        <div style={{ flexBasis: "100%", fontSize: 11.5, color: T.muted, lineHeight: 1.7 }}>
          <b style={{ color: T.sub }}>키보드로 입력</b> · 지수{" "}
          <b style={{ color: T.ink }}>x^8 → x⁸</b> · x^10 → x¹⁰ · x^-1 → x⁻¹ · 2^(n+1) → 2ⁿ⁺¹ ·
          아래 첨자 <b style={{ color: T.ink }}>log_3(20) → log₃(20)</b> · log_10 → log₁₀ ·
          a_(n+1) → aₙ₊₁ · 분수는 <b style={{ color: T.ink }}>3/4</b>, (n+1)/2, 1/x 처럼 쓰면 칸을
          벗어날 때 분수 모양으로 보입니다 ·{" "}
          {"<= ≤ · >= ≥ · != ≠ · +- ± · sqrt √ · inf ∞ · pi π"}
          <br />
          지수·아래 첨자로 바뀐 직후 <b style={{ color: T.ink }}>Backspace</b> 를 누르면 친
          그대로(x^8) 되돌아갑니다. 밑 바로 뒤에 숫자가 오면 log_2 8 처럼 띄우거나 log_2(8) 처럼
          괄호로 쓰세요. 어느 표기로 써도 채점은 같은 답으로 봅니다 (log₃(20) = log_3(20)).
        </div>
      </div>

      {isSparse && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 10,
            flexWrap: "wrap",
            fontSize: 12.5,
            fontWeight: 700,
            color: T.primary,
            background: T.primarySoft,
            borderRadius: 9,
            padding: "8px 11px",
            marginBottom: 10,
          }}
        >
          <span>
            이 회차 문번: {mainNos.join(", ")}번 ({mainNos.length}문항)
          </span>
          {missingNos.length > 0 && (
            <span
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 5,
                flexWrap: "wrap",
                color: T.sub,
                fontWeight: 600,
              }}
            >
              빠진 번호
              {missingNos.map((n) => (
                <button
                  key={n}
                  onClick={() => addQuestion(String(n))}
                  title={`${n}번 문항 다시 넣기`}
                  style={{
                    padding: "2px 9px",
                    borderRadius: 999,
                    border: `1px solid ${T.line}`,
                    background: "#fff",
                    color: T.primary,
                    fontSize: 12,
                    fontWeight: 800,
                    cursor: "pointer",
                  }}
                >
                  +{n}
                </button>
              ))}
            </span>
          )}
        </div>
      )}

      <div style={{ overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 760 }}>
          <thead>
            <tr>
              {[
                "문번",
                "정답",
                "배점",
                "유형 (출제 단원)",
                "난이도",
                "문제 형태",
                "",
              ].map((h) => (
                <th key={h} style={th}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody ref={keyGridRef}>
            {rows.map((q, rowIndex) => {
              const label = questionLabel(q);
              const isFirstOfNo =
                rows.findIndex((x) => x.no === q.no) === rows.indexOf(q);
              return (
                <tr key={label} style={{ borderBottom: `1px solid ${T.line}` }}>
                  <td
                    style={{
                      padding: "6px 10px",
                      fontWeight: 800,
                      color: q.part ? T.sub : T.ink,
                      fontSize: 13.5,
                      whiteSpace: "nowrap",
                    }}
                  >
                    {label}
                  </td>
                  <td style={{ padding: "6px 8px", minWidth: 190 }}>
                    <MathInput
                      style={{ ...cellBase, fontWeight: 700, textAlign: "left" }}
                      value={q.answer}
                      placeholder="정답"
                      data-krow={rowIndex}
                      data-kcol={0}
                      onKeyDown={(e) => onKeyNav(e, rowIndex, 0)}
                      onFocus={(e) => {
                        activeAnswer.current = { el: e.currentTarget, no: q.no, part: q.part };
                        setActiveLabel(label);
                      }}
                      onValueChange={(v) => patch(q.no, q.part, { answer: v })}
                    />
                  </td>
                  <td style={{ padding: "6px 8px", width: 80 }}>
                    {hasParts(q.no) && !q.part ? (
                      <div
                        style={{ ...cellBase, background: "#F6F8FB", color: T.muted }}
                        title="부분문제 배점의 합으로 계산됩니다."
                      >
                        {partsPoints(q.no)}
                      </div>
                    ) : (
                      <PointsInput
                        value={q.points}
                        dataRow={rowIndex}
                        dataCol={1}
                        onKeyDown={(e) => onKeyNav(e, rowIndex, 1)}
                        onChange={(points) => patch(q.no, q.part, { points })}
                      />
                    )}
                  </td>
                  <td style={{ padding: "6px 8px", minWidth: 150 }}>
                    <input
                      style={{ ...cellBase, textAlign: "left" }}
                      value={q.type}
                      placeholder="예: 삼각함수 그래프"
                      data-krow={rowIndex}
                      data-kcol={2}
                      onKeyDown={(e) => onKeyNav(e, rowIndex, 2)}
                      onChange={(e) => patch(q.no, q.part, { type: e.target.value })}
                    />
                  </td>
                  <td style={{ padding: "6px 8px", width: 90 }}>
                    <select
                      style={{ ...cellBase, padding: "6px" }}
                      value={q.difficulty}
                      data-krow={rowIndex}
                      data-kcol={3}
                      title="이 문항부터 아래 문항까지 같은 난이도로 맞춰집니다"
                      onKeyDown={(e) => onKeyNav(e, rowIndex, 3)}
                      onChange={(e) =>
                        setDifficultyFrom(rowIndex, e.target.value as Difficulty)
                      }
                    >
                      <option value="">-</option>
                      {DIFFICULTIES.map((d) => (
                        <option key={d} value={d}>
                          {d}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td style={{ padding: "6px 8px", width: 190 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                      <ChoiceToggle
                        multiple={isMultipleChoice(q)}
                        onChange={(multiple) =>
                          patch(q.no, q.part, {
                            choices: multiple ? DEFAULT_CHOICES : 0,
                          })
                        }
                      />
                      {isMultipleChoice(q) && (
                        <input
                          style={{ ...cellBase, width: 54 }}
                          inputMode="numeric"
                          title="보기 수"
                          value={String(q.choices)}
                          onChange={(e) =>
                            patch(q.no, q.part, {
                              choices: Math.max(
                                1,
                                Math.min(9, Number(e.target.value) || 1)
                              ),
                            })
                          }
                        />
                      )}
                    </div>
                  </td>
                  <td style={{ padding: "6px 8px", whiteSpace: "nowrap" }}>
                    {isFirstOfNo && (
                      <>
                        <Btn variant="ghost" size="xs" onClick={() => addPart(q.no)}>
                          <Plus size={13} />
                          부분문제
                        </Btn>
                        <Btn
                          variant="ghost"
                          size="xs"
                          disabled={mainNos.length <= 1}
                          onClick={() => removeQuestion(q.no)}
                          title={`${q.no}번 문항 삭제 (안 푼 문항일 때)`}
                        >
                          <Trash2 size={13} />
                          {q.no}번 삭제
                        </Btn>
                      </>
                    )}
                    {!!q.part && (
                      <Btn
                        variant="ghost"
                        size="xs"
                        onClick={() => removePart(q.no, q.part)}
                        title="이 부분문제 삭제"
                      >
                        <Trash2 size={13} />
                      </Btn>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

/* ============================== 파일 (시험지·답지) ============================== */
const isPdf = (f: { filename?: string; contentType?: string; name?: string }) =>
  (f.contentType ?? "").includes("pdf") ||
  /\.pdf$/i.test(f.filename ?? f.name ?? "");

/** 파일 종류 → 문항 위치의 종류 (답지는 해설지로 취급). */
const regionKindOf = (kind: FileKind): "paper" | "solution" =>
  kind === "answer" ? "solution" : "paper";

function TestFiles({
  termId,
  subject,
  date,
  files,
  regions,
  questionNos,
  onChanged,
}: {
  termId: string;
  subject: string;
  date: string;
  files: FileMeta[];
  regions: QuestionRegion[];
  questionNos: number[];
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState<FileKind | null>(null);
  const [marking, setMarking] = useState<FileMeta | null>(null);
  const [note, setNote] = useState("");

  const openMarker = (meta: FileMeta) => {
    if (!questionNos.length) {
      setNote("답안(정답)을 먼저 저장하면 문항 위치를 잡을 수 있습니다.");
      return;
    }
    setMarking(meta);
  };

  const upload = async (kind: FileKind, file: File) => {
    setBusy(kind);
    // 무료 DB 용량을 아끼기 위해 큰 파일은 미리 알려 준다.
    setNote(
      file.size > 3 * 1024 * 1024
        ? `파일이 ${formatFileSize(file.size)} 입니다. 저장 공간을 아끼려면 PDF를 조금 낮은 해상도로 내보내 올리는 것을 권합니다.`
        : ""
    );
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("term", termId);
      fd.append("subject", subject);
      fd.append("date", date);
      fd.append("kind", kind);
      const res = await fetch("/api/admin/files", { method: "POST", body: fd });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || "업로드에 실패했습니다.");
      onChanged();
      // PDF면 업로드 직후 문항 위치를 잡는 화면을 띄운다.
      if (kind !== "etc" && isPdf(file) && questionNos.length) {
        setMarking(data as FileMeta);
      }
    } catch (e: any) {
      alert(e.message || "업로드에 실패했습니다.");
    } finally {
      setBusy(null);
    }
  };

  const regionCount = (fileId: string) =>
    new Set(regions.filter((r) => r.fileId === fileId).map((r) => r.no)).size;

  const remove = async (id: string) => {
    if (!confirm("이 파일을 삭제할까요?")) return;
    try {
      await api.del(`/api/admin/files?id=${id}`);
      onChanged();
    } catch (e: any) {
      alert(e.message || "삭제에 실패했습니다.");
    }
  };

  return (
    <Card style={{ padding: 16, marginBottom: 16 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 12 }}>
        <Upload size={17} color={T.primary} />
        <span style={{ fontSize: 15.5, fontWeight: 800, color: T.ink }}>
          시험지 · 답지 업로드
        </span>
        <span style={{ fontSize: 12.5, color: T.muted }}>
          PDF·이미지·HWP · 20MB 이하 · 학생/학부모가 다운로드합니다
        </span>
        <div style={{ flex: 1 }} />
        <span style={{ fontSize: 12, color: T.muted, whiteSpace: "nowrap" }}>
          이 회차 자료 {formatFileSize(files.reduce((a, f) => a + f.size, 0))}
        </span>
      </div>
      <div style={{ fontSize: 12.5, color: T.sub, marginBottom: 10, lineHeight: 1.6 }}>
        PDF로 올리면 <b>문항 위치</b>를 자동으로 잡아 드립니다(확인 화면에서 수정 가능).
        그러면 학생 오답 노트에서 틀린 문항의 <b>문제</b>와 <b>답·해설</b>만 잘라서 볼 수
        있어요. 원본 PDF만 저장하고 위치는 좌표로만 기록해 용량을 거의 쓰지 않습니다.
      </div>

      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginBottom: 12 }}>
        {(["paper", "answer", "etc"] as FileKind[]).map((kind) => (
          <label key={kind} style={{ display: "inline-flex" }}>
            <input
              type="file"
              style={{ display: "none" }}
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f) upload(kind, f);
              }}
            />
            <span
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                padding: "8px 14px",
                borderRadius: 10,
                border: `1px solid ${T.line}`,
                background: "#fff",
                color: T.ink,
                fontSize: 13.5,
                fontWeight: 700,
                cursor: "pointer",
              }}
            >
              <Upload size={14} />
              {busy === kind ? "업로드 중…" : `${FILE_KIND_LABEL[kind]} 올리기`}
            </span>
          </label>
        ))}
      </div>

      {note && (
        <div
          style={{
            fontSize: 12.5,
            fontWeight: 600,
            color: T.primary,
            background: T.primarySoft,
            borderRadius: 9,
            padding: "8px 11px",
            marginBottom: 10,
          }}
        >
          {note}
        </div>
      )}

      <RegionMarker
        open={!!marking}
        file={marking}
        termId={termId}
        subject={subject}
        date={date}
        questionNos={questionNos}
        onClose={() => setMarking(null)}
        onSaved={(n) => {
          setNote(`문항 ${n}개 위치를 저장했습니다.`);
          onChanged();
        }}
      />

      {files.length === 0 ? (
        <div style={{ fontSize: 13, color: T.muted }}>업로드된 파일이 없습니다.</div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          {files.map((f) => (
            <div
              key={f.id}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 10,
                padding: "8px 12px",
                border: `1px solid ${T.line}`,
                borderRadius: 10,
                fontSize: 13.5,
              }}
            >
              <Pill tone={f.kind === "answer" ? "ok" : "primary"}>
                {FILE_KIND_LABEL[f.kind]}
              </Pill>
              <a
                href={`/api/files/${f.id}`}
                target="_blank"
                rel="noreferrer"
                style={{ color: T.ink, fontWeight: 600, textDecoration: "none", flex: 1 }}
              >
                {f.filename}
              </a>
              <span style={{ color: T.muted, fontSize: 12.5 }}>
                {formatFileSize(f.size)}
              </span>
              {f.kind !== "etc" && isPdf(f) && (
                <>
                  <span
                    style={{
                      fontSize: 12,
                      fontWeight: 700,
                      color: regionCount(f.id) ? T.ok : T.muted,
                      whiteSpace: "nowrap",
                    }}
                    title="문항별 위치를 잡아두면 학생 오답 노트에서 그 문항만 잘라 볼 수 있습니다."
                  >
                    {regionCount(f.id) ? `문항 ${regionCount(f.id)}개` : "위치 없음"}
                  </span>
                  <Btn
                    variant="ghost"
                    size="xs"
                    onClick={() => openMarker(f)}
                    title="문항 위치 잡기"
                  >
                    <ScanLine size={13} />
                  </Btn>
                </>
              )}
              <Btn variant="ghost" size="xs" onClick={() => remove(f.id)}>
                <Trash2 size={13} />
              </Btn>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

/* ============================== 학생 답안 입력 ============================== */
/** 답이 길면 잘려 보이지 않도록 문항별 칸 너비를 답 길이에 맞춘다. */
const CELL_MIN = 48;
const CELL_MAX = 200;
function cellWidthOf(texts: (string | undefined)[]): number {
  const longest = Math.max(0, ...texts.map((t) => (t ?? "").length));
  return Math.round(Math.min(CELL_MAX, Math.max(CELL_MIN, longest * 9 + 22)));
}

function AnswerGrid({
  questions,
  roster,
  answers,
  excluded,
  commonExcluded,
  included,
  setAnswer,
  toggleExcluded,
  toggleCommonExcluded,
  toggleIncluded,
  rankEx,
  setRankEx,
  autoAdvance,
}: {
  questions: TestQuestion[];
  roster: RosterRow[];
  answers: Record<string, AnswerMap>;
  excluded: Record<string, string[]>;
  /** 반 전체가 안 푸는 문항 (모든 학생 칸이 막힌다) */
  commonExcluded: string[];
  /** 전원 제외 문항 중 그 학생은 푼 문항 (그 학생 칸만 열린다) */
  included: Record<string, string[]>;
  setAnswer: (studentId: string, label: string, value: string) => void;
  toggleExcluded: (studentId: string, label: string) => void;
  toggleCommonExcluded: (label: string) => void;
  toggleIncluded: (studentId: string, label: string) => void;
  rankEx: Record<string, RankEx>;
  setRankEx: (studentId: string, change: Partial<RankEx>) => void;
  autoAdvance: boolean;
}) {
  const gridRef = useRef<HTMLTableSectionElement>(null);

  // 문항별 칸 너비 (정답 + 학생들이 쓴 답 중 가장 긴 것 기준)
  const widths = useMemo(() => {
    const map: Record<string, number> = {};
    for (const q of questions) {
      const label = questionLabel(q);
      map[label] = cellWidthOf([
        q.answer,
        ...roster.map((stu) => answers[stu.studentId]?.[label]),
      ]);
    }
    return map;
  }, [questions, roster, answers]);

  const focusCell = (row: number, col: number) => {
    const el = gridRef.current?.querySelector<HTMLInputElement>(
      `input[data-row="${row}"][data-col="${col}"]`
    );
    if (el) {
      el.focus();
      el.select();
    }
  };

  const commonSet = useMemo(() => new Set(commonExcluded), [commonExcluded]);
  /** 반 전체가 안 푸는 문항으로 막아 둔 열인지 */
  const isCommonOff = (col: number) =>
    !!questions[col] && commonSet.has(questionLabel(questions[col]));

  /** 막아 둔 칸인지 (반 전체 제외인데 그 학생이 안 푼 문항, 또는 그 학생만 안 푸는 문항) */
  const isOff = (row: number, col: number) => {
    if (!roster[row] || !questions[col]) return false;
    const id = roster[row].studentId;
    const label = questionLabel(questions[col]);
    if (isCommonOff(col) && !(included[id] ?? []).includes(label)) return true;
    return (excluded[id] ?? []).includes(label);
  };

  /**
   * 막아 둔 칸은 건너뛰며 한 방향으로 이동한다.
   * 그 방향에 들어갈 수 있는 칸이 없으면 제자리에 남는다.
   */
  const moveFocus = (row: number, col: number, dRow: number, dCol: number) => {
    let r = row + dRow;
    let c = col + dCol;
    while (r >= 0 && r < roster.length && c >= 0 && c < questions.length) {
      if (!isOff(r, c)) {
        focusCell(r, c);
        return true;
      }
      r += dRow;
      c += dCol;
    }
    return false;
  };

  /** 그 문항에서 답을 넣을 수 있는 첫 학생으로 (Enter 로 다음 문항에 넘어갈 때) */
  const focusColumnTop = (col: number) => {
    for (let r = 0; r < roster.length; r++) {
      if (!isOff(r, col)) {
        focusCell(r, col);
        return true;
      }
    }
    return false;
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>, row: number, col: number) => {
    const last = questions.length - 1;
    const mod = e.ctrlKey || e.metaKey;

    // Ctrl/⌘ + Enter : 이 칸에 정답을 그대로 채운다 (복수 정답이면 첫 번째)
    if (mod && e.key === "Enter") {
      e.preventDefault();
      const q = questions[col];
      // 안 푸는 문항으로 표시한 칸에는 답을 넣지 않는다
      if (isOff(row, col)) return;
      const key = (q?.answer ?? "").split(ANSWER_ALT_SEPARATOR)[0].trim();
      if (key) {
        setAnswer(roster[row].studentId, questionLabel(q), key);
        requestAnimationFrame(() => moveFocus(row, col, 0, 1));
      }
      return;
    }
    // Ctrl/⌘ + \ : 이 학생이 안 푸는 문항으로 표시 / 해제 (미제출과 다르다).
    // 전원 제외한 문항에서는 반대로 그 문항을 푼 학생 칸만 열고 닫는다.
    if (mod && (e.key === "\\" || e.code === "Backslash" || e.key === "₩")) {
      e.preventDefault();
      const id = roster[row].studentId;
      const label = questionLabel(questions[col]);
      if (isCommonOff(col)) {
        const opening = !(included[id] ?? []).includes(label);
        toggleIncluded(id, label);
        // 열면 그 칸에 바로 답을 넣고, 다시 막으면 다음 문항으로 넘어간다
        requestAnimationFrame(() =>
          opening ? focusCell(row, col) : moveFocus(row, col, 0, 1)
        );
        return;
      }
      toggleExcluded(id, label);
      // 표시하고 나면 바로 다음 문항으로 넘어간다 (연달아 표시하기 쉽게)
      requestAnimationFrame(() => moveFocus(row, col, 0, 1));
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      // Enter = 다음 학생 (같은 문항). 마지막 학생이면 다음 문항 첫 학생.
      if (!moveFocus(row, col, 1, 0) && col < last) focusColumnTop(col + 1);
      return;
    }
    // 방향키는 막아 둔 칸을 건너뛴다.
    if (e.key === "ArrowDown") {
      e.preventDefault();
      moveFocus(row, col, 1, 0);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      moveFocus(row, col, -1, 0);
    } else if (e.key === "ArrowRight" && (e.target as HTMLInputElement).selectionStart ===
      (e.target as HTMLInputElement).value.length) {
      e.preventDefault();
      moveFocus(row, col, 0, 1);
    } else if (e.key === "ArrowLeft" && (e.target as HTMLInputElement).selectionStart === 0) {
      e.preventDefault();
      moveFocus(row, col, 0, -1);
    }
  };

  return (
    <div style={{ overflowX: "auto" }}>
      <table style={{ borderCollapse: "collapse", fontSize: 13.5 }}>
        <thead>
          <tr>
            <th style={{ ...th, position: "sticky", left: 0, zIndex: 2, textAlign: "left" }}>
              이름
            </th>
            {questions.map((q) => {
              const label = questionLabel(q);
              return (
                <th
                  key={label}
                  style={{
                    ...th,
                    minWidth: widths[label] + 6,
                    maxWidth: CELL_MAX + 20,
                    background: commonSet.has(label) ? "#E4E8EF" : th.background,
                  }}
                >
                  {label}
                  <div
                    title={q.answer}
                    style={{
                      fontSize: 10.5,
                      fontWeight: 600,
                      color: T.muted,
                      whiteSpace: "normal",
                      wordBreak: "break-word",
                      lineHeight: 1.35,
                    }}
                  >
                    {q.answer ? <MathText text={q.answer} /> : "-"}
                  </div>
                </th>
              );
            })}
            <th style={{ ...th, minWidth: 82 }}>점수</th>
            <th
              style={{ ...th, minWidth: 96, textAlign: "left" }}
              title="성적 문자와 점수 분포는 그대로 두고, 등수와 반 평균·최고점에서 뺍니다. 등수 자리에 사유가 표시됩니다."
            >
              순위 제외 · 사유
            </th>
          </tr>
          {/* 반 전체가 안 푸는 문항 — 체크하면 그 열의 모든 학생 칸이 막힌다 */}
          <tr>
            <th
              style={{
                ...th,
                position: "sticky",
                left: 0,
                zIndex: 2,
                textAlign: "left",
                padding: "5px 10px",
                fontSize: 11.5,
              }}
              title="체크한 문항은 모든 학생이 안 푸는 문항이 됩니다. 전원 만점에서 빠지고 바로 다시 채점됩니다."
            >
              전원 제외
            </th>
            {questions.map((q) => {
              const label = questionLabel(q);
              const on = commonSet.has(label);
              return (
                <th
                  key={label}
                  style={{
                    ...th,
                    padding: "5px 6px",
                    textAlign: "center",
                    background: on ? "#E4E8EF" : th.background,
                  }}
                >
                  <input
                    type="checkbox"
                    checked={on}
                    onChange={() => toggleCommonExcluded(label)}
                    title={
                      on
                        ? `${label}번 전원 제외 풀기 (입력해 둔 답이 다시 채점됩니다)`
                        : `${label}번을 모든 학생이 안 푸는 문항으로 막기`
                    }
                    style={{ width: 15, height: 15, cursor: "pointer", margin: 0 }}
                  />
                </th>
              );
            })}
            <th style={th} />
            <th style={th} />
          </tr>
        </thead>
        <tbody ref={gridRef}>
          {roster.map((stu, row) => {
            const mine = answers[stu.studentId] ?? {};
            const skip = excluded[stu.studentId] ?? [];
            const takes = included[stu.studentId] ?? [];
            const graded = gradeAnswers(
              questions,
              mine,
              withCommonExcluded(commonExcluded, skip, takes)
            );
            const answered = Object.values(mine).some((v) => v.trim() !== "");
            const ex = rankEx[stu.studentId] ?? NO_RANK_EX;
            return (
              <tr key={stu.studentId} style={{ borderBottom: `1px solid ${T.line}` }}>
                <td
                  style={{
                    padding: "4px 10px",
                    fontWeight: 700,
                    color: T.ink,
                    whiteSpace: "nowrap",
                    position: "sticky",
                    left: 0,
                    background: "#fff",
                    borderRight: `1px solid ${T.line}`,
                    zIndex: 1,
                  }}
                >
                  {stu.name}
                  {stu.attendance === "결석" && (
                    <span style={{ color: T.bad, fontSize: 11.5, marginLeft: 6 }}>결석</span>
                  )}
                  {stu.status === "퇴원" && (
                    <span style={{ color: T.muted, fontSize: 11.5, marginLeft: 6 }}>퇴원</span>
                  )}
                  {ex.on && (
                    <span
                      title={ex.reason ? `순위 제외 · ${ex.reason}` : "순위 제외"}
                      style={{ color: T.warn, fontSize: 11.5, marginLeft: 6 }}
                    >
                      순위 제외
                    </span>
                  )}
                </td>
                {questions.map((q, col) => {
                  const label = questionLabel(q);
                  // 전원 제외 열이어도 그 학생이 푼 문항이면 열어 둔다
                  const commonCol = commonSet.has(label);
                  const commonOff = commonCol && !takes.includes(label);
                  const off = commonOff || skip.includes(label);
                  const value = mine[label] ?? "";
                  const filled = !off && value.trim() !== "";
                  const correct = graded.results.find((r) => r.label === label)?.correct;
                  return (
                    <td key={label} style={{ padding: 3 }}>
                      <MathInput
                        data-row={row}
                        data-col={col}
                        value={off ? "/" : value}
                        readOnly={off}
                        onFocus={(e) => e.currentTarget.select()}
                        onKeyDown={(e) => onKeyDown(e, row, col)}
                        onValueChange={(v) => {
                          setAnswer(stu.studentId, label, v);
                          // 객관식 한 자리 답은 입력 즉시 다음 문항으로 이동
                          if (
                            autoAdvance &&
                            q.choices > 0 &&
                            v.length === 1 &&
                            /[1-9]/.test(v) &&
                            col < questions.length - 1
                          ) {
                            requestAnimationFrame(() => moveFocus(row, col, 0, 1));
                          }
                        }}
                        title={
                          commonOff
                            ? "모든 학생이 안 푸는 문항 · 이 학생이 풀었으면 Ctrl+\\ 로 이 칸만 열기"
                            : off
                            ? "이 학생은 안 푸는 문항 (Ctrl+\\ 로 해제) · 만점에서 빠집니다"
                            : commonCol
                            ? `전원 제외 문항이지만 이 학생은 풂 (Ctrl+\\ 로 다시 막기)${value ? ` · ${value}` : ""}`
                            : value
                        }
                        style={{
                          ...cellBase,
                          width: widths[label] ?? CELL_MIN,
                          fontWeight: 700,
                          background: off
                            ? "#EEF1F6"
                            : !filled
                            ? commonCol
                              ? T.primarySoft
                              : "#fff"
                            : correct
                            ? T.okSoft
                            : T.badSoft,
                          color: off ? T.muted : !filled ? T.ink : correct ? T.ok : T.bad,
                          borderColor: off
                            ? T.line
                            : filled
                            ? correct
                              ? T.ok
                              : T.bad
                            : T.line,
                          borderStyle: off ? "dashed" : "solid",
                          cursor: off ? "not-allowed" : "text",
                        }}
                      />
                    </td>
                  );
                })}
                <td
                  style={{
                    padding: "4px 10px",
                    textAlign: "center",
                    fontWeight: 800,
                    color: answered ? T.primary : T.muted,
                    whiteSpace: "nowrap",
                  }}
                >
                  {answered ? (
                    <>
                      {graded.score}
                      <span style={{ color: T.muted, fontWeight: 500 }}>
                        {" "}
                        / {graded.max}
                      </span>
                      {graded.results.length < questions.length && (
                        <div style={{ fontSize: 10.5, fontWeight: 600, color: T.muted }}>
                          {graded.results.length}문항 기준
                        </div>
                      )}
                    </>
                  ) : (
                    "—"
                  )}
                </td>
                <td style={{ padding: "4px 10px", whiteSpace: "nowrap" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <label
                      title="성적 문자는 그대로, 등수와 반 평균·최고점에서 뺍니다"
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 5,
                        fontSize: 12.5,
                        fontWeight: 700,
                        color: ex.on ? T.warn : T.muted,
                        cursor: "pointer",
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={ex.on}
                        onChange={(e) => setRankEx(stu.studentId, { on: e.target.checked })}
                      />
                      제외
                    </label>
                    {ex.on && (
                      <LazyInput
                        value={ex.reason}
                        placeholder="사유 (예: 일찍 가서 테스트를 적게 봄)"
                        title={`등수 자리에 "순위 제외 · 사유" 로 표시됩니다 (최대 ${RANK_NOTE_MAX_LENGTH}자)`}
                        maxLength={RANK_NOTE_MAX_LENGTH}
                        onCommit={(v) => setRankEx(stu.studentId, { reason: v })}
                        style={{ ...inputBase, width: 240, padding: "5px 8px", fontSize: 12.5 }}
                      />
                    )}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/* ============================== 메인 ============================== */
export function AdminScores({
  termId,
  students,
  subjects,
  closedSubjects,
  clinicDates,
  clinicDatesBySubject,
  initialSubject,
  initialDate,
  onSelection,
}: {
  termId: string;
  students: Student[];
  subjects: string[];
  closedSubjects?: string[];
  clinicDates: string[];
  clinicDatesBySubject?: Record<string, string[]>;
  initialSubject: string;
  initialDate: string;
  onSelection?: (subject: string, date: string) => void;
}) {
  const [showClosed, setShowClosed] = useState(false);
  const closedList = useMemo(
    () => normalizeClosedSubjects(closedSubjects, subjects),
    [closedSubjects, subjects]
  );
  const pickable = useMemo(
    () => visibleSubjects({ subjects, closedSubjects }, showClosed),
    [subjects, closedSubjects, showClosed]
  );
  const [subject, setSubject] = useState(
    () => (pickable.includes(initialSubject) ? initialSubject : pickable[0]) ?? ""
  );
  useEffect(() => {
    setSubject((cur) => (pickable.includes(cur) ? cur : pickable[0] ?? ""));
  }, [pickable]);

  const subjectDates = useMemo(
    () => getClinicDatesForSubject({ clinicDates, clinicDatesBySubject }, subject),
    [clinicDates, clinicDatesBySubject, subject]
  );
  // 다른 탭에서 보던 날짜를 이어받되, 아직 수업하지 않은 날이면 채점할 지난 회차로.
  const startDate = (dates: string[]) =>
    dates.includes(initialDate) && initialDate <= todayIso()
      ? initialDate
      : pickGradingDate(dates);
  const [date, setDate] = useState(() => startDate(subjectDates));
  useEffect(() => {
    setDate((cur) => (subjectDates.includes(cur) ? cur : pickGradingDate(subjectDates)));
  }, [subjectDates]);
  useEffect(() => {
    if (subject && date) onSelection?.(subject, date);
  }, [subject, date, onSelection]);

  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState("");
  const [paper, setPaper] = useState<PaperData | null>(null);
  const [questions, setQuestions] = useState<TestQuestion[]>([]);
  const [published, setPublished] = useState(true);
  const [pastExam, setPastExam] = useState(false);
  const [pastExamSchool, setPastExamSchool] = useState("");
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [roster, setRoster] = useState<RosterRow[]>([]);
  const [files, setFiles] = useState<FileMeta[]>([]);
  const [answers, setAnswers] = useState<Record<string, AnswerMap>>({});
  // 학생별 "안 푸는 문항" (미제출과 다르다 → 만점에서 빠진다)
  const [excluded, setExcluded] = useState<Record<string, string[]>>({});
  // 전원 제외 문항 중 그 학생은 푼 문항 (Ctrl+\ 로 그 학생 칸만 연다)
  const [included, setIncluded] = useState<Record<string, string[]>>({});
  // 반 전체가 안 푸는 문항 (회차 설정에 저장 — 모든 학생 칸이 막힌다)
  const [commonExcluded, setCommonExcludedState] = useState<string[]>([]);
  const commonRef = useRef(commonExcluded);
  const setCommonExcluded = useCallback((next: string[]) => {
    commonRef.current = next;
    setCommonExcludedState(next);
  }, []);
  // 학생별 "순위 제외" + 사유 (성적 문자는 그대로, 등수와 반 평균·최고점에서 빠진다)
  const [rankEx, setRankExMap] = useState<Record<string, RankEx>>({});
  const [showQuit, setShowQuit] = useState(false);
  const [autoAdvance, setAutoAdvance] = useState(true);
  const [savedAt, setSavedAt] = useState(0);
  const [typeOrderOpen, setTypeOrderOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);

  // silent=true 면 화면을 "불러오는 중"으로 바꾸지 않고 조용히 갱신한다.
  // (파일 업로드 후 새로고침할 때 열려 있는 모달이 닫히지 않도록)
  const load = useCallback(
    async (silent = false) => {
      if (!termId || !subject || !date) {
        setPaper(null);
        setRoster([]);
        setFiles([]);
        return;
      }
      if (!silent) setLoading(true);
      setErr("");
      try {
        const d = await api.get(
          `/api/admin/testpaper?term=${termId}&subject=${encodeURIComponent(
            subject
          )}&date=${date}`
        );
        setPaper(d.paper);
        setCommonExcluded(d.paper.excludedQuestions ?? []);
        setFiles(d.files ?? []);
        setRoster(d.roster ?? []);
        const map: Record<string, AnswerMap> = {};
        const skips: Record<string, string[]> = {};
        const takes: Record<string, string[]> = {};
        const ranks: Record<string, RankEx> = {};
        for (const r of d.roster ?? []) {
          map[r.studentId] = { ...r.answers };
          skips[r.studentId] = [...(r.excluded ?? [])];
          takes[r.studentId] = [...(r.included ?? [])];
          ranks[r.studentId] = {
            on: !!r.rankExcluded,
            reason: r.rankExcludedReason ?? "",
          };
        }
        setAnswers(map);
        setExcluded(skips);
        setIncluded(takes);
        setRankExMap(ranks);
        if (!silent) {
          setQuestions(
            d.paper.questions.length
              ? d.paper.questions
              : buildQuestions(DEFAULT_QUESTION_COUNT)
          );
          setPublished(d.paper.answersPublished !== false);
          setPastExam(!!d.paper.pastExam);
          setPastExamSchool(d.paper.pastExamSchool ?? "");
          setDirty(false);
        }
      } catch (e: any) {
        setErr(e.message || "불러오지 못했습니다.");
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [termId, subject, date, setCommonExcluded]
  );

  useEffect(() => {
    load();
  }, [load]);

  const saveKey = async () => {
    const gap = pointsGap(questions);
    if (
      totalPoints(questions) > 0 &&
      gap !== 0 &&
      !confirm(
        `${pointsGapText(gap)}입니다. 합산이 100점이 아닙니다.\n` +
          "(점수는 비율로 환산돼 100점 만점으로 계산됩니다)\n\n그래도 저장할까요?"
      )
    ) {
      return;
    }
    setSaving(true);
    try {
      const d = await api.put("/api/admin/testpaper", {
        term: termId,
        subject,
        date,
        questions,
        answersPublished: published,
        pastExam,
        pastExamSchool,
      });
      setPaper(d.paper);
      setQuestions(d.paper.questions);
      setDirty(false);
      setSavedAt(Date.now());
      await load();
    } catch (e: any) {
      alert(e.message || "저장에 실패했습니다.");
    } finally {
      setSaving(false);
    }
  };

  // 학생 답안: 입력하면 그 학생 행만 디바운스 저장
  const pending = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const answersRef = useRef(answers);
  answersRef.current = answers;
  const excludedRef = useRef(excluded);
  excludedRef.current = excluded;
  const includedRef = useRef(included);
  includedRef.current = included;

  const flushStudent = useCallback(
    async (studentId: string) => {
      try {
        const res = await api.put("/api/admin/answers", {
          term: termId,
          subject,
          date,
          studentId,
          answers: answersRef.current[studentId] ?? {},
          excluded: excludedRef.current[studentId] ?? [],
          included: includedRef.current[studentId] ?? [],
        });
        setRoster((prev) =>
          prev.map((r) =>
            r.studentId === studentId
              ? { ...r, score: res.score, pct: res.pct, auto: true }
              : r
          )
        );
        setSavedAt(Date.now());
      } catch (e: any) {
        alert(e.message || "답안 저장에 실패했습니다.");
      }
    },
    [termId, subject, date]
  );

  /** 그 학생 행만 잠시 뒤에 저장한다 (연달아 입력해도 한 번만 저장). */
  const queueSave = useCallback(
    (studentId: string) => {
      const timers = pending.current;
      const prevTimer = timers.get(studentId);
      if (prevTimer) clearTimeout(prevTimer);
      timers.set(
        studentId,
        setTimeout(() => {
          timers.delete(studentId);
          flushStudent(studentId);
        }, 700)
      );
    },
    [flushStudent]
  );

  const setAnswer = useCallback(
    (studentId: string, label: string, value: string) => {
      setAnswers((prev) => ({
        ...prev,
        [studentId]: { ...(prev[studentId] ?? {}), [label]: value },
      }));
      queueSave(studentId);
    },
    [queueSave]
  );

  /** 이 학생이 안 푸는 문항으로 표시 / 해제. 표시하면 그 칸의 답안은 지운다. */
  const toggleExcluded = useCallback(
    (studentId: string, label: string) => {
      setExcluded((prev) => {
        const cur = prev[studentId] ?? [];
        const next = cur.includes(label)
          ? cur.filter((l) => l !== label)
          : [...cur, label];
        return { ...prev, [studentId]: next };
      });
      setAnswers((prev) => {
        const mine = prev[studentId] ?? {};
        if (!mine[label]) return prev;
        const next = { ...mine };
        delete next[label];
        return { ...prev, [studentId]: next };
      });
      queueSave(studentId);
    },
    [queueSave]
  );

  /**
   * 전원 제외 문항을 이 학생만 열기 / 다시 막기 (그 문항을 푼 학생). 그 학생만 안 푸는
   * 표시가 같은 문항에 남아 있으면 지운다 — 열었는데 계속 막혀 보이지 않도록.
   */
  const toggleIncluded = useCallback(
    (studentId: string, label: string) => {
      setIncluded((prev) => {
        const cur = prev[studentId] ?? [];
        const next = cur.includes(label) ? cur.filter((l) => l !== label) : [...cur, label];
        return { ...prev, [studentId]: next };
      });
      setExcluded((prev) => {
        const cur = prev[studentId] ?? [];
        if (!cur.includes(label)) return prev;
        return { ...prev, [studentId]: cur.filter((l) => l !== label) };
      });
      queueSave(studentId);
    },
    [queueSave]
  );

  /**
   * 반 전체가 안 푸는 문항으로 막기 / 풀기. 바로 저장하고 그 회차 전원을 다시 채점한다.
   * 입력해 둔 답은 지우지 않으므로, 풀면 그대로 다시 채점된다. 실패하면 화면을 되돌린다.
   */
  const toggleCommonExcluded = useCallback(
    async (label: string) => {
      const prev = commonRef.current;
      const next = prev.includes(label)
        ? prev.filter((l) => l !== label)
        : [...prev, label];
      setCommonExcluded(next);
      try {
        const d = await api.patch("/api/admin/testpaper", {
          term: termId,
          subject,
          date,
          excludedQuestions: next,
        });
        if (commonRef.current === next) setCommonExcluded(d.paper.excludedQuestions ?? []);
        setSavedAt(Date.now());
      } catch (e: any) {
        if (commonRef.current === next) setCommonExcluded(prev);
        alert(e.message || "전원 제외 저장에 실패했습니다.");
      }
    },
    [termId, subject, date, setCommonExcluded]
  );

  useEffect(
    () => () => {
      pending.current.forEach((t) => clearTimeout(t));
    },
    []
  );

  /** 순위 제외 표시·사유를 바로 저장한다. 실패하면 화면 값을 되돌린다. */
  const rankExRef = useRef(rankEx);
  rankExRef.current = rankEx;
  const setRankEx = useCallback(
    async (studentId: string, change: Partial<RankEx>) => {
      const prev = rankExRef.current[studentId] ?? NO_RANK_EX;
      const next = { ...prev, ...change };
      rankExRef.current = { ...rankExRef.current, [studentId]: next };
      setRankExMap((m) => ({ ...m, [studentId]: next }));
      try {
        const doc = await api.patch("/api/admin/sessions", {
          term: termId,
          studentId,
          subject,
          date,
          patch: { rankExcluded: next.on, rankExcludedReason: next.reason },
        });
        // 서버에서 다듬은 사유(공백 정리·길이 제한)로 맞춘다
        if (doc && rankExRef.current[studentId] === next) {
          const saved = { on: !!doc.rankExcluded, reason: doc.rankExcludedReason ?? "" };
          rankExRef.current = { ...rankExRef.current, [studentId]: saved };
          setRankExMap((m) => ({ ...m, [studentId]: saved }));
        }
        setSavedAt(Date.now());
      } catch (e: any) {
        if (rankExRef.current[studentId] === next) {
          rankExRef.current = { ...rankExRef.current, [studentId]: prev };
          setRankExMap((m) => ({ ...m, [studentId]: prev }));
        }
        alert(e.message || "순위 제외 저장에 실패했습니다.");
      }
    },
    [termId, subject, date]
  );

  const visibleRoster = useMemo(
    () => roster.filter((r) => showQuit || r.status !== "퇴원"),
    [roster, showQuit]
  );

  // 주 문항 번호 (부분문제는 한 문항으로 묶는다)
  const mainQuestionNos = useMemo(
    () => [...new Set((paper?.questions ?? []).map((q) => q.no))].sort((a, b) => a - b),
    [paper?.questions]
  );

  const gradable = useMemo(() => {
    const hasParts = new Set(questions.filter((q) => q.part).map((q) => q.no));
    return sortQuestions(questions).filter((q) => q.part || !hasParts.has(q.no));
  }, [questions]);

  // 반 요약 (지금 화면 값 기준). 평균·최고는 순위 제외 학생을 빼고 계산한다.
  const summary = useMemo(() => {
    const entries: RankEntry[] = [];
    for (const r of visibleRoster) {
      const mine = answers[r.studentId] ?? {};
      if (!Object.values(mine).some((v) => v.trim() !== "")) continue;
      entries.push({
        pct: gradeAnswers(
          questions,
          mine,
          withCommonExcluded(
            commonExcluded,
            excluded[r.studentId] ?? [],
            included[r.studentId] ?? []
          )
        ).pct,
        excluded: !!rankEx[r.studentId]?.on,
      });
    }
    if (!entries.length) return null;
    const stats = classStats(entries);
    return {
      n: entries.length,
      avg: stats.avg,
      best: stats.best,
      rankExcluded: entries.filter((e) => e.excluded).length,
    };
  }, [visibleRoster, answers, excluded, commonExcluded, included, questions, rankEx]);

  const hasKey = (paper?.questions.length ?? 0) > 0;

  return (
    <div>
      <SectionTitle>성적 입력</SectionTitle>

      <Card style={{ padding: 14, marginBottom: 16 }}>
        <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "flex-end" }}>
          <div style={{ minWidth: 170 }}>
            <div style={lbl}>반 (수업)</div>
            <select
              style={inputBase}
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
            >
              {pickable.length ? (
                pickable.map((s) => (
                  <option key={s} value={s}>
                    {closedList.includes(s) ? `${s} (종료)` : s}
                  </option>
                ))
              ) : (
                <option value="">진행 중인 수업 없음</option>
              )}
            </select>
          </div>
          <div style={{ minWidth: 140 }}>
            <div style={lbl}>클리닉 날짜</div>
            <select
              style={inputBase}
              value={date}
              disabled={!subjectDates.length}
              onChange={(e) => setDate(e.target.value)}
            >
              {subjectDates.length ? (
                subjectDates.map((d) => (
                  <option key={d} value={d}>
                    {md(d)}
                  </option>
                ))
              ) : (
                <option value="">등록된 날짜 없음</option>
              )}
            </select>
          </div>
          <label
            style={{
              display: "flex",
              alignItems: "center",
              gap: 6,
              fontSize: 13.5,
              color: T.sub,
              marginBottom: 10,
              cursor: "pointer",
            }}
          >
            <input type="checkbox" checked={showQuit} onChange={(e) => setShowQuit(e.target.checked)} />
            퇴원생
          </label>
          {closedList.length > 0 && (
            <label
              style={{
                display: "flex",
                alignItems: "center",
                gap: 6,
                fontSize: 13.5,
                color: T.sub,
                marginBottom: 10,
                cursor: "pointer",
              }}
            >
              <input
                type="checkbox"
                checked={showClosed}
                onChange={(e) => setShowClosed(e.target.checked)}
              />
              종료 수업
            </label>
          )}
          <div style={{ flex: 1 }} />
          {savedAt > 0 && (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 5,
                fontSize: 12.5,
                color: T.ok,
                fontWeight: 700,
                marginBottom: 10,
              }}
            >
              <CheckCircle2 size={14} /> 저장됨
            </div>
          )}
        </div>
      </Card>

      {err && <div style={{ color: T.bad, marginBottom: 12 }}>{err}</div>}

      {!subject || !date ? (
        <Card style={{ padding: 8 }}>
          <Empty icon={<Users size={28} />} text="반과 클리닉 날짜를 선택해주세요" />
        </Card>
      ) : loading ? (
        <div style={{ padding: 30, color: T.muted }}>불러오는 중…</div>
      ) : (
        <>
          <AnswerKeyEditor
            questions={questions}
            setQuestions={(next) => {
              setQuestions(next);
              setDirty(true);
            }}
            dirty={dirty}
            saving={saving}
            onSave={saveKey}
            published={published}
            pastExam={pastExam}
            setPastExam={(v) => {
              setPastExam(v);
              setDirty(true);
            }}
            pastExamSchool={pastExamSchool}
            setPastExamSchool={(v) => {
              setPastExamSchool(v);
              setDirty(true);
            }}
            setPublished={(v) => {
              setPublished(v);
              setDirty(true);
            }}
            onOpenTypeOrder={() => setTypeOrderOpen(true)}
            onOpenImport={() => setImportOpen(true)}
          />

          <AnswerKeyImportModal
            open={importOpen}
            onClose={() => setImportOpen(false)}
            termId={termId}
            subject={subject}
            date={date}
            pointsStyle={pastExam ? "naesin" : "integer"}
            current={questions}
            answeredCount={
              roster.filter((r) =>
                Object.values(answers[r.studentId] ?? {}).some((v) => String(v ?? "").trim())
              ).length
            }
            onApply={(next) => {
              setQuestions(next);
              setDirty(true);
            }}
          />

          <TypeOrderModal
            open={typeOrderOpen}
            termId={termId}
            subject={subject}
            onClose={() => setTypeOrderOpen(false)}
          />

          <TestFiles
            termId={termId}
            subject={subject}
            date={date}
            files={files}
            regions={paper?.questionRegions ?? []}
            questionNos={mainQuestionNos}
            onChanged={() => load(true)}
          />

          <Card style={{ padding: 16 }}>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 10,
                flexWrap: "wrap",
                marginBottom: 12,
              }}
            >
              <Users size={17} color={T.primary} />
              <span style={{ fontSize: 15.5, fontWeight: 800, color: T.ink }}>
                학생별 답안 입력
              </span>
              {summary && (
                <>
                  <Pill tone="primary">응시 {summary.n}명</Pill>
                  <Pill tone="muted">
                    평균 {summary.avg == null ? "—" : `${summary.avg}점`}
                  </Pill>
                  <Pill tone="ok">최고 {summary.best == null ? "—" : `${summary.best}점`}</Pill>
                  {summary.rankExcluded > 0 && (
                    <Pill tone="warn">순위 제외 {summary.rankExcluded}명</Pill>
                  )}
                </>
              )}
              <div style={{ flex: 1 }} />
              <label
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 6,
                  fontSize: 13,
                  color: T.sub,
                  cursor: "pointer",
                }}
              >
                <input
                  type="checkbox"
                  checked={autoAdvance}
                  onChange={(e) => setAutoAdvance(e.target.checked)}
                />
                객관식 자동 이동
              </label>
            </div>

            {!hasKey ? (
              <div
                style={{
                  padding: "14px 16px",
                  background: T.warnSoft,
                  color: T.warn,
                  borderRadius: 10,
                  fontSize: 13.5,
                  fontWeight: 600,
                }}
              >
                먼저 위에서 <b>답안(정답)을 저장</b>하면 학생 답안을 입력할 수 있습니다.
              </div>
            ) : dirty ? (
              <div
                style={{
                  padding: "14px 16px",
                  background: T.warnSoft,
                  color: T.warn,
                  borderRadius: 10,
                  fontSize: 13.5,
                  fontWeight: 600,
                }}
              >
                답안 키가 수정되었습니다. <b>답안 저장 · 재채점</b>을 눌러 반영한 뒤 입력하세요.
              </div>
            ) : visibleRoster.length === 0 ? (
              <Empty icon={<Users size={28} />} text="이 반에 등록된 학생이 없습니다" />
            ) : (
              <>
                <div style={{ fontSize: 12.5, color: T.sub, marginBottom: 10, lineHeight: 1.6 }}>
                  <b>Enter</b> 다음 학생 · <b>← →</b> 문항 이동 · <b>↑ ↓</b> 학생 이동 ·
                  <b> Ctrl+Enter</b> 정답 채우기 · <b>Ctrl+\</b> 안 푸는 문항 표시/해제 ·
                  지수 <b>x^8 → x⁸</b> · 아래 첨자 <b>log_3 → log₃</b> (바로 Backspace 로 되돌리기) ·
                  분수 <b>3/4</b> 는 칸을 벗어나면 분수 모양
                  <div style={{ marginTop: 2 }}>
                    입력하면 자동 저장되고 점수가 바로 채점됩니다. 미응시 학생은 비워 두고,
                    <b> 그 학생만 안 푸는 문항</b>은 Ctrl+\ 로 표시하면 만점에서 빠져
                    나머지 문항으로 100점을 다시 나눕니다.
                  </div>
                  <div style={{ marginTop: 2 }}>
                    <b>모든 학생이 안 푸는 문항</b>은 문항 번호 아래 <b>전원 제외</b>를 체크하면 그 열이
                    한 번에 막히고 전원 다시 채점됩니다. 그 문항을 <b>푼 학생</b>만 막힌 칸을 클릭하고
                    Ctrl+\ 를 누르면 그 학생 칸이 열려 채점에 들어갑니다 (다시 누르면 막힘). 입력해 둔
                    답은 남아 있어서, 체크를 풀면 그대로 채점됩니다.
                  </div>
                  <div style={{ marginTop: 2 }}>
                    <b>순위 제외</b>를 체크하면 그 학생은 성적 문자는 그대로 받고 등수와 반 평균·최고점에서
                    빠집니다 (다른 학생 등수·인원에도 안 셈). 적은 사유는 등수 자리와 문자의 점수 옆에
                    표시됩니다.
                  </div>
                </div>
                <AnswerGrid
                  questions={gradable}
                  roster={visibleRoster}
                  answers={answers}
                  excluded={excluded}
                  commonExcluded={commonExcluded}
                  included={included}
                  setAnswer={setAnswer}
                  toggleExcluded={toggleExcluded}
                  toggleCommonExcluded={toggleCommonExcluded}
                  toggleIncluded={toggleIncluded}
                  rankEx={rankEx}
                  setRankEx={setRankEx}
                  autoAdvance={autoAdvance}
                />
              </>
            )}
          </Card>
        </>
      )}
    </div>
  );
}
