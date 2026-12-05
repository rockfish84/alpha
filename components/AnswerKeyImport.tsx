"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  ClipboardCopy,
  Download,
  FileUp,
} from "lucide-react";
import { T, md } from "@/lib/constants";
import { api } from "@/lib/api";
import {
  ANSWER_KEY_EXAMPLE_CSV,
  ANSWER_KEY_EXAMPLE_FILENAME,
  ANSWER_KEY_PROMPT,
  UNIT_ORDER_FILENAME,
  UNIT_ORDER_TEXT,
  answerKeyDiff,
  answerKeyQuestions,
  decodeAnswerKeyFile,
  parseAnswerKeyText,
  type AnswerKeyDiff,
} from "@/lib/answer-key-import";
import {
  FULL_SCORE,
  isMultipleChoice,
  questionLabel,
  totalPoints,
  type PointsStyle,
  type TestQuestion,
} from "@/lib/grading";
import { Btn, Modal, Pill, inputBase, lbl } from "./ui";
import { MathText } from "./MathText";

/** 정답표는 몇 KB 라 넉넉히 잡아도 2MB 면 충분하다 (시험지 PDF 를 잘못 올린 경우를 걸러 낸다) */
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const EXCEL_FILE = /\.(xlsx|xlsm|xls)$/i;
const TEXT_FILE = /\.(csv|tsv|txt|json|md)$/i;

const th: React.CSSProperties = {
  padding: "7px 9px",
  fontSize: 12,
  fontWeight: 800,
  color: T.sub,
  borderBottom: `1px solid ${T.line}`,
  whiteSpace: "nowrap",
  background: "#F6F8FB",
  position: "sticky",
  top: 0,
};
const td: React.CSSProperties = { padding: "6px 9px", fontSize: 13, color: T.ink };

const stepTitle: React.CSSProperties = {
  fontSize: 13.5,
  fontWeight: 800,
  color: T.ink,
  marginBottom: 8,
};

/** 글을 파일로 내려받게 한다. 엑셀·메모장에서 열어도 한글이 깨지지 않게 BOM 을 붙인다. */
function downloadText(filename: string, text: string, type: string) {
  const blob = new Blob(["\uFEFF" + text], { type: `${type};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** 확인 칸의 한 줄: "3번 · 정답 4 → 5 · 배점 10 → 9" / "11번 · 새로 생김 (정답 7)" */
function DiffLine({ diff }: { diff: AnswerKeyDiff }) {
  const value = (name: string, v: string) =>
    !v ? <span style={{ color: T.muted }}>(없음)</span> : name === "정답" ? <MathText text={v} /> : v;
  return (
    <div>
      <b>{diff.label}번</b>
      {diff.status === "changed" ? (
        diff.fields.map((f) => (
          <span key={f.name}>
            {" · "}
            {f.name} <span style={{ color: T.sub }}>{value(f.name, f.before)}</span> →{" "}
            <b>{value(f.name, f.after)}</b>
          </span>
        ))
      ) : (
        <span>
          {" · "}
          <b style={{ color: diff.status === "added" ? T.ok : T.bad }}>
            {diff.status === "added" ? "새로 생김" : "없어짐"}
          </b>{" "}
          (정답 {value("정답", diff.answer ?? "")})
        </span>
      )}
    </div>
  );
}

/**
 * 정답표 불러오기. 다른 AI가 시험지와 함께 만든 정답표(CSV·엑셀·붙여 넣은 표)를 읽어
 * 미리 보여 주고, 확인하면 답안 키 표를 통째로 채운다. 저장(재채점)은 원래 화면에서 한다.
 * 난이도는 정답표에서 읽지 않고, 지금 표에 입력해 둔 값을 같은 문번에 남긴다.
 * 이미 채운 답안 키를 바꿀 때는(수정본을 다시 올릴 때) 달라지는 곳을 보여 주고 한 번 더 묻는다.
 */
export function AnswerKeyImportModal({
  open,
  onClose,
  termId,
  subject,
  date,
  pointsStyle,
  current,
  answeredCount,
  onApply,
}: {
  open: boolean;
  onClose: () => void;
  termId: string;
  subject: string;
  date: string;
  /** 정답표에 배점이 없을 때 배분 방식 (기출 회차 = 내신식) */
  pointsStyle: PointsStyle;
  /** 지금 표의 답안 키 (난이도를 남기고, 달라지는 곳을 비교한다) */
  current: TestQuestion[];
  /** 이 회차에 답안이 입력된 학생 수 (답안 키를 저장하면 다시 채점된다) */
  answeredCount: number;
  onApply: (questions: TestQuestion[]) => void;
}) {
  const [text, setText] = useState("");
  const [fileName, setFileName] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [knownTypes, setKnownTypes] = useState<string[]>([]);
  const [useFilePoints, setUseFilePoints] = useState(false);
  const [copied, setCopied] = useState(false);
  const [showPrompt, setShowPrompt] = useState(false);
  // 달라지는 곳을 보여 주고 "정말 올리시겠습니까?"를 묻는 중
  const [confirming, setConfirming] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setText("");
    setFileName("");
    setError("");
    setShowPrompt(false);
    setConfirming(false);
  }, [open]);

  // 이 반에서 쓰던 유형 (단원 순서 + 지난 회차) — 띄어쓰기를 맞추고 처음 보는 유형을 알려 준다
  useEffect(() => {
    if (!open || !termId || !subject) return;
    let cancelled = false;
    api
      .get(`/api/admin/typeorder?term=${termId}&subject=${encodeURIComponent(subject)}`)
      .then((d) => {
        if (!cancelled) setKnownTypes([...(d.order ?? []), ...(d.used ?? [])]);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [open, termId, subject]);

  const result = useMemo(
    () => (text.trim() ? parseAnswerKeyText(text, { knownTypes }) : null),
    [text, knownTypes]
  );
  const pointsSum = result?.pointsSum ?? null;
  // 정답표 배점이 모두 있고 합이 100이면 그 배점을 그대로 쓰는 것을 기본으로
  useEffect(() => {
    setUseFilePoints(pointsSum === FULL_SCORE);
  }, [pointsSum]);

  const questions = useMemo(
    () =>
      result?.rows.length
        ? answerKeyQuestions(result, {
            useFilePoints,
            style: pointsStyle,
            keepDifficultyFrom: current,
          })
        : [],
    [result, useFilePoints, pointsStyle, current]
  );
  const keptDifficulty = questions.filter((q) => q.difficulty).length;
  // 이미 채워 둔 답안 키가 있으면(수정본을 다시 올리는 경우) 달라지는 곳을 비교한다
  const hasKey = current.some((q) => q.answer.trim() || q.type.trim());
  const diff = useMemo(
    () => (hasKey && questions.length ? answerKeyDiff(current, questions) : []),
    [hasKey, current, questions]
  );
  const noChange = hasKey && questions.length > 0 && diff.length === 0;
  // 정답표 내용이 바뀌면 확인을 다시 받는다
  useEffect(() => {
    setConfirming(false);
  }, [questions]);
  const mainCount = new Set(questions.map((q) => q.no)).size;
  const choiceCount = questions.filter(isMultipleChoice).length;
  const issues = result?.issues ?? [];
  const rowTone = useMemo(() => {
    const map: Record<string, "error" | "warn"> = {};
    for (const it of issues) {
      if (it.label && map[it.label] !== "error") map[it.label] = it.level;
    }
    return map;
  }, [issues]);

  const readFile = async (file: File) => {
    setError("");
    if (!EXCEL_FILE.test(file.name) && !TEXT_FILE.test(file.name)) {
      setError("정답표는 CSV · 엑셀(xlsx) · 텍스트 파일만 읽을 수 있습니다.");
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      setError("정답표 파일이 너무 큽니다 (2MB 이하). 시험지 PDF가 아닌 정답표 파일을 올려 주세요.");
      return;
    }
    setBusy(true);
    try {
      const buf = await file.arrayBuffer();
      let content = "";
      if (EXCEL_FILE.test(file.name)) {
        const xlsx = await import("xlsx");
        const book = xlsx.read(buf, { type: "array" });
        // 문항이 읽히는 첫 시트를 쓴다
        const sheets = book.SheetNames.map((name) =>
          xlsx.utils.sheet_to_csv(book.Sheets[name], { blankrows: false })
        );
        content = sheets.find((csv) => parseAnswerKeyText(csv).rows.length) ?? sheets[0] ?? "";
      } else {
        content = decodeAnswerKeyFile(buf);
      }
      if (!content.trim()) throw new Error("파일이 비어 있습니다.");
      setText(content);
      setFileName(file.name);
    } catch (e: any) {
      setError(e.message || "파일을 읽지 못했습니다.");
    } finally {
      setBusy(false);
      // 같은 파일을 다시 골라도 change 이벤트가 나도록 비운다.
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  const copyPrompt = async () => {
    try {
      await navigator.clipboard.writeText(ANSWER_KEY_PROMPT);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setShowPrompt(true);
      alert("복사에 실패했습니다. 펼쳐진 프롬프트를 직접 선택해 복사해 주세요.");
    }
  };

  const commit = () => {
    onApply(questions);
    onClose();
  };

  const apply = () => {
    if (!questions.length || noChange) return;
    if (hasKey) setConfirming(true);
    else commit();
  };

  const styleName = pointsStyle === "naesin" ? "내신식" : "균등";

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`정답표 불러오기 · ${subject}${date ? ` ${md(date)}` : ""}`}
      width={920}
    >
      {/* ① 다른 AI 준비 */}
      <div
        style={{
          background: "#F6F8FB",
          borderRadius: 12,
          padding: "12px 14px",
          marginBottom: 16,
        }}
      >
        <div style={stepTitle}>① 시험지 만드는 AI 준비 (처음 한 번)</div>
        <div style={{ fontSize: 12.5, color: T.sub, lineHeight: 1.65, marginBottom: 10 }}>
          AI 프로젝트의 <b>지침</b>에 프롬프트를 넣고, <b>프로젝트 파일(저장소)</b>에 예시 파일(
          {ANSWER_KEY_EXAMPLE_FILENAME})과 단원 순서 파일({UNIT_ORDER_FILENAME})을 올려 두면, 시험지를
          만들 때마다 정답 · 유형(단원) · 형태가 담긴 정답표 CSV를 함께 만들어 줍니다. 난이도는
          표에 채운 뒤 직접 고릅니다.
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <Btn size="sm" variant={copied ? "soft" : "outline"} onClick={copyPrompt}>
            <ClipboardCopy size={14} />
            {copied ? "복사됨" : "프롬프트 복사"}
          </Btn>
          <Btn
            size="sm"
            variant="outline"
            onClick={() => downloadText(ANSWER_KEY_EXAMPLE_FILENAME, ANSWER_KEY_EXAMPLE_CSV, "text/csv")}
          >
            <Download size={14} />
            예시 파일 받기
          </Btn>
          <Btn
            size="sm"
            variant="outline"
            onClick={() => downloadText(UNIT_ORDER_FILENAME, UNIT_ORDER_TEXT, "text/plain")}
          >
            <Download size={14} />
            단원 순서 파일 받기
          </Btn>
          <Btn size="sm" variant="ghost" onClick={() => setShowPrompt((v) => !v)}>
            {showPrompt ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            프롬프트 {showPrompt ? "접기" : "보기"}
          </Btn>
        </div>
        {showPrompt && (
          <textarea
            readOnly
            value={ANSWER_KEY_PROMPT}
            rows={14}
            onFocus={(e) => e.currentTarget.select()}
            style={{
              ...inputBase,
              marginTop: 10,
              fontSize: 12.5,
              lineHeight: 1.6,
              fontFamily: "inherit",
              resize: "vertical",
            }}
          />
        )}
      </div>

      {/* ② 정답표 올리기 */}
      <div style={stepTitle}>② 정답표 올리기</div>
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          const file = e.dataTransfer.files?.[0];
          if (file) readFile(file);
        }}
        style={{
          display: "flex",
          alignItems: "center",
          gap: 10,
          flexWrap: "wrap",
          padding: "12px 14px",
          border: `1.5px dashed ${dragging ? T.primary : T.line}`,
          background: dragging ? T.primarySoft : "#fff",
          borderRadius: 12,
          marginBottom: 8,
        }}
      >
        <Btn size="sm" onClick={() => inputRef.current?.click()} disabled={busy}>
          <FileUp size={14} />
          {busy ? "읽는 중…" : "파일 선택"}
        </Btn>
        <span style={{ fontSize: 12.5, color: T.sub }}>
          {fileName ? (
            <>
              불러온 파일: <b style={{ color: T.ink }}>{fileName}</b>
            </>
          ) : (
            "CSV · 엑셀 파일을 고르거나 여기에 끌어다 놓으세요."
          )}
        </span>
        <input
          ref={inputRef}
          type="file"
          accept=".csv,.tsv,.txt,.json,.md,.xlsx,.xlsm,.xls"
          style={{ display: "none" }}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) readFile(file);
          }}
        />
      </div>
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={text ? 6 : 4}
        placeholder={
          "또는 AI가 보여 준 정답표(코드 블록 내용)를 그대로 붙여 넣으세요.\n" +
          "문번,정답,유형,형태,배점\n1,3,다항식의 연산,객관식,"
        }
        style={{
          ...inputBase,
          fontSize: 12.5,
          lineHeight: 1.55,
          fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
          resize: "vertical",
          whiteSpace: "pre",
        }}
      />
      {error && (
        <div style={{ color: T.bad, fontSize: 13, fontWeight: 600, marginTop: 8 }}>{error}</div>
      )}

      {/* ③ 미리보기 */}
      {result && (
        <div style={{ marginTop: 16 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 8 }}>
            <span style={{ ...stepTitle, marginBottom: 0 }}>③ 미리보기</span>
            {questions.length > 0 && (
              <>
                <Pill tone="primary">{mainCount}문항</Pill>
                <Pill tone="muted">
                  객관식 {choiceCount} · 단답형 {questions.length - choiceCount}
                </Pill>
                <Pill tone={totalPoints(questions) === FULL_SCORE ? "ok" : "warn"}>
                  배점 합 {totalPoints(questions)}점
                </Pill>
              </>
            )}
            {issues.some((i) => i.level === "error") && (
              <Pill tone="bad">뺀 줄 {issues.filter((i) => i.level === "error").length}</Pill>
            )}
            {issues.some((i) => i.level === "warn") && (
              <Pill tone="warn">확인 {issues.filter((i) => i.level === "warn").length}</Pill>
            )}
          </div>

          {issues.length > 0 && (
            <div
              style={{
                maxHeight: 150,
                overflowY: "auto",
                fontSize: 12.5,
                lineHeight: 1.6,
                background: "#FFFCF5",
                border: `1px solid ${T.warnSoft}`,
                borderRadius: 10,
                padding: "8px 11px",
                marginBottom: 10,
              }}
            >
              {issues.map((it, i) => (
                <div key={i} style={{ color: it.level === "error" ? T.bad : T.warn, fontWeight: 600 }}>
                  {it.label ? `${it.label}번 · ` : it.line ? `${it.line}행 · ` : ""}
                  {it.message}
                </div>
              ))}
            </div>
          )}

          {questions.length > 0 && (
            <>
              <div style={{ display: "flex", gap: 16, flexWrap: "wrap", alignItems: "center", marginBottom: 8 }}>
                <span style={{ ...lbl, marginBottom: 0 }}>배점</span>
                {pointsSum != null ? (
                  <>
                    <label style={radioLabel}>
                      <input
                        type="radio"
                        checked={useFilePoints}
                        onChange={() => setUseFilePoints(true)}
                      />
                      정답표 배점 그대로 (합 {pointsSum}점)
                    </label>
                    <label style={radioLabel}>
                      <input
                        type="radio"
                        checked={!useFilePoints}
                        onChange={() => setUseFilePoints(false)}
                      />
                      100점 {styleName} 배분
                    </label>
                  </>
                ) : (
                  <span style={{ fontSize: 12.5, color: T.sub }}>
                    정답표에 배점이 없어 100점 {styleName} 배분으로 채웁니다.
                  </span>
                )}
              </div>
              <div style={{ fontSize: 12.5, color: T.sub, marginBottom: 8 }}>
                난이도는 불러오지 않습니다 — 표에 채운 뒤 직접 고르세요.
                {keptDifficulty > 0 &&
                  ` 지금 표에 입력해 둔 난이도 ${keptDifficulty}개는 같은 문번에 그대로 남습니다.`}
              </div>
              <div
                style={{
                  maxHeight: 340,
                  overflow: "auto",
                  border: `1px solid ${T.line}`,
                  borderRadius: 10,
                }}
              >
                <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 560 }}>
                  <thead>
                    <tr>
                      {["문번", "정답", "배점", "유형 (출제 단원)", "문제 형태"].map((h) => (
                        <th key={h} style={{ ...th, textAlign: h === "정답" || h.startsWith("유형") ? "left" : "center" }}>
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {questions.map((q) => {
                      const label = questionLabel(q);
                      const tone = rowTone[label];
                      return (
                        <tr
                          key={label}
                          style={{
                            borderBottom: `1px solid ${T.line}`,
                            background:
                              tone === "error" ? T.badSoft : tone === "warn" ? T.warnSoft : undefined,
                          }}
                        >
                          <td style={{ ...td, fontWeight: 800, textAlign: "center", color: q.part ? T.sub : T.ink }}>
                            {label}
                          </td>
                          <td style={{ ...td, fontWeight: 700 }}>
                            {q.answer ? <MathText text={q.answer} /> : <span style={{ color: T.muted }}>—</span>}
                          </td>
                          <td style={{ ...td, textAlign: "center" }}>{q.points}</td>
                          <td style={td}>{q.type || <span style={{ color: T.muted }}>—</span>}</td>
                          <td style={{ ...td, textAlign: "center", whiteSpace: "nowrap" }}>
                            {isMultipleChoice(q) ? `객관식 (${q.choices})` : "단답형"}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      {confirming ? (
        <div
          style={{
            marginTop: 16,
            border: `1.5px solid ${T.warn}`,
            background: T.warnSoft,
            borderRadius: 12,
            padding: "12px 14px",
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 6,
              fontSize: 14.5,
              fontWeight: 800,
              color: T.warn,
              marginBottom: 8,
            }}
          >
            <AlertTriangle size={17} />
            주의 — 이 부분들이 달라집니다 ({diff.length}문항)
          </div>
          <div
            style={{
              maxHeight: 240,
              overflowY: "auto",
              background: "#fff",
              borderRadius: 9,
              padding: "6px 12px",
              fontSize: 13,
              lineHeight: 1.8,
              color: T.ink,
            }}
          >
            {diff.map((d) => (
              <DiffLine key={d.label} diff={d} />
            ))}
          </div>
          <div style={{ fontSize: 12.5, color: T.sub, lineHeight: 1.6, marginTop: 8 }}>
            난이도는 같은 문번이면 그대로 남습니다. 표에 채운 뒤 <b>답안 저장 · 재채점</b>을 눌러야
            저장되고
            {answeredCount > 0
              ? `, 그때 답안이 입력된 학생 ${answeredCount}명이 다시 채점됩니다.`
              : "."}
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginTop: 10 }}>
            <span style={{ flex: 1, minWidth: 160, fontSize: 14, fontWeight: 800, color: T.ink }}>
              정말 올리시겠습니까?
            </span>
            <Btn variant="outline" size="sm" onClick={() => setConfirming(false)}>
              취소
            </Btn>
            <Btn size="sm" onClick={commit} style={{ background: T.warn, borderColor: T.warn }}>
              올리기
            </Btn>
          </div>
        </div>
      ) : (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            flexWrap: "wrap",
            marginTop: 16,
          }}
        >
          <span style={{ fontSize: 12.5, color: noChange ? T.warn : T.sub, flex: 1, minWidth: 220 }}>
            {noChange ? (
              "지금 표와 똑같아 바뀌는 곳이 없습니다."
            ) : (
              <>
                표에 채운 뒤 <b>답안 저장 · 재채점</b>을 눌러야 저장됩니다.
              </>
            )}
          </span>
          <Btn variant="outline" size="sm" onClick={onClose}>
            취소
          </Btn>
          <Btn size="sm" onClick={apply} disabled={!questions.length || noChange}>
            표에 채우기{questions.length ? ` (${mainCount}문항)` : ""}
          </Btn>
        </div>
      )}
    </Modal>
  );
}

const radioLabel: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: 6,
  fontSize: 13,
  color: T.ink,
  cursor: "pointer",
};
