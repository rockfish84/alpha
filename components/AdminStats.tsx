"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  BarChart3,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  Search,
  TrendingDown,
  TrendingUp,
  Users,
} from "lucide-react";
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { T, md } from "@/lib/constants";
import { api } from "@/lib/api";
import { SCORE_BUCKETS } from "@/lib/grading";
import { normalizeClosedSubjects, visibleSubjects } from "@/lib/subject-status";
import {
  isTested,
  summarizeClass,
  summarizeStudent,
  type StatsRound,
  type StatsStudent,
  type StudentSummary,
  type SubjectStats,
} from "@/lib/class-stats-types";
import { Btn, Card, Empty, Pill, SectionTitle, Segmented, inputBase, lbl } from "./ui";

/* ============================== 색 · 기준값 ============================== */
// 점수 분포 5구간 (90~100 → 0~29). 높은 점수는 파랑, 가운데(50~69)는 회색, 낮은 점수는 주황·빨강으로
// 갈라지는 팔레트 — 이웃한 칸끼리 색약(ΔE 14)·정상 시각(ΔE 16)에서도 분명히 갈린다.
const DIST_COLORS = ["#244d9e", "#578bcd", "#afb1b5", "#e28339", "#c43922"];
/** 추이 미니 그림의 선 (보조 회색, 흰 바탕 대비 3:1) */
const CONTEXT = "#8792A7";
/** 학생 점수 추이의 반 평균 — 학생(남색 실선)과 확실히 갈리는 주황 점선 (흰 바탕 대비 3.7:1) */
const CLASS_AVG = "#D9622B";
const AVG_DASH = "6 4";
/** 학생 점수 추이의 반 최저~최고 범위 — 선이 묻히지 않게 아주 연하게 */
const BAND = "#94A3B8";
const GRID = "#E9EDF3";
/** 최근 흐름 카드에 올릴 최소 변화 (점) */
const MOMENTUM_MIN = 5;
/** 학생 목록의 추이 그림에 넣을 최근 회차 수 */
const SPARK_ROUNDS = 10;

const VIEWS = ["반별 통계", "학생별 통계"] as const;
type View = (typeof VIEWS)[number];

const LS_VIEW = "dubco:admin:stats:view";
const LS_STUDENT = "dubco:admin:stats:student";
const store = {
  get(k: string): string | null {
    try {
      return typeof window !== "undefined" ? window.localStorage.getItem(k) : null;
    } catch {
      return null;
    }
  },
  set(k: string, v: string) {
    try {
      if (typeof window !== "undefined") window.localStorage.setItem(k, v);
    } catch {
      /* ignore */
    }
  },
};

/* ============================== 작은 도우미 ============================== */
const WEEKDAY = ["일", "월", "화", "수", "목", "금", "토"];
function dayLabel(iso: string): string {
  const d = new Date(`${iso}T00:00:00.000Z`);
  return `${md(iso)}(${WEEKDAY[d.getUTCDay()]})`;
}

/** +5 / −3 / ±0 (빼기는 진짜 빼기 기호) */
function signed(n: number): string {
  if (n > 0) return `+${n}`;
  if (n < 0) return `−${Math.abs(n)}`;
  return "±0";
}

const dash = <span style={{ color: T.muted }}>—</span>;
/** 평균 등수 표시 (8.3 / 4) — 소수 첫째 자리, .0 은 뗀다 */
const rankText = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
const pctText = (v: number | null) => (v != null ? `${v}%` : "—");

const th: React.CSSProperties = {
  padding: "10px 10px",
  fontSize: 12,
  fontWeight: 800,
  color: T.sub,
  background: "#F6F8FB",
  borderBottom: `1px solid ${T.line}`,
  whiteSpace: "nowrap",
  textAlign: "center",
};
const td: React.CSSProperties = {
  padding: "9px 10px",
  fontSize: 13.5,
  color: T.ink,
  borderBottom: `1px solid ${T.line}`,
  whiteSpace: "nowrap",
  textAlign: "center",
  fontVariantNumeric: "tabular-nums",
};
const cardTitle: React.CSSProperties = { fontSize: 15, fontWeight: 800, color: T.ink };
const cardSub: React.CSSProperties = { fontSize: 12.5, color: T.muted, marginTop: 3 };
const footnote: React.CSSProperties = {
  padding: "10px 14px",
  fontSize: 12,
  color: T.muted,
  lineHeight: 1.6,
};

/* ============================== 말풍선 (막대·점 위에 올리면) ============================== */
type TipState = { x: number; y: number; content: React.ReactNode } | null;
const TipContext = React.createContext<(tip: TipState) => void>(() => {});

function useTip() {
  const set = React.useContext(TipContext);
  return useMemo(
    () => ({
      show: (e: React.MouseEvent, content: React.ReactNode) =>
        set({ x: e.clientX, y: e.clientY, content }),
      hide: () => set(null),
    }),
    [set]
  );
}

function FloatingTip({ tip }: { tip: NonNullable<TipState> }) {
  const flip = typeof window !== "undefined" && tip.x > window.innerWidth - 240;
  return (
    <div
      style={{
        position: "fixed",
        left: flip ? undefined : tip.x + 14,
        right: flip ? window.innerWidth - tip.x + 14 : undefined,
        top: tip.y + 14,
        zIndex: 90,
        pointerEvents: "none",
        ...tipBox,
      }}
    >
      {tip.content}
    </div>
  );
}

const tipBox: React.CSSProperties = {
  background: "#fff",
  border: `1px solid ${T.line}`,
  borderRadius: 10,
  boxShadow: "0 8px 24px rgba(15,25,50,.14)",
  padding: "9px 12px",
  fontSize: 12.5,
  color: T.sub,
  lineHeight: 1.55,
  minWidth: 140,
};

/** 범례·말풍선의 색 표시 — 그림 속 모양 그대로 (실선 · 점선 · 범위 칸 · 막대 칸) */
type KeyKind = "line" | "dash" | "band" | "box";
function keyStyle(kind: KeyKind, color: string | undefined, width: number): React.CSSProperties {
  const base: React.CSSProperties = { flexShrink: 0, boxSizing: "border-box" };
  if (!color) return { ...base, width, height: 2.5 }; // 색 없는 줄도 값이 같은 자리에서 시작하게
  if (kind === "line") return { ...base, width, height: 2.5, borderRadius: 2, background: color };
  if (kind === "dash") return { ...base, width, height: 0, borderTop: `2.5px dashed ${color}` };
  if (kind === "band") {
    return { ...base, width: 12, height: 10, borderRadius: 3, background: `${color}33`, border: `1px solid ${color}66` };
  }
  return { ...base, width: 12, height: 10, borderRadius: 3, background: color };
}

/** 말풍선 한 줄: 값이 먼저(굵게), 이름이 뒤 — 색은 옆의 짧은 표시로만 */
function TipRow({
  color,
  kind = "line",
  value,
  label,
}: {
  color?: string;
  kind?: KeyKind;
  value: React.ReactNode;
  label: string;
}) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
      <span style={{ ...keyStyle(kind, color, 12), width: 12 }} />
      <b style={{ color: T.ink, fontSize: 13.5, fontVariantNumeric: "tabular-nums" }}>{value}</b>
      <span>{label}</span>
    </div>
  );
}

/* ============================== 지표 타일 ============================== */
function Delta({ value, unit = "", note }: { value: number | null; unit?: string; note?: string }) {
  if (value == null) return null;
  const up = value > 0;
  const flat = value === 0;
  const color = flat ? T.muted : up ? T.ok : T.bad;
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 12.5 }}>
      <span
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: 1,
          color,
          fontWeight: 800,
        }}
      >
        {!flat && (up ? <ArrowUpRight size={14} /> : <ArrowDownRight size={14} />)}
        {signed(value)}
        {unit}
      </span>
      {note && <span style={{ color: T.muted }}>{note}</span>}
    </span>
  );
}

function StatTile({
  label,
  value,
  unit,
  delta: d,
  sub,
}: {
  label: string;
  value: React.ReactNode;
  unit?: string;
  /** 증감 (값이 없으면 줄을 그리지 않는다) */
  delta?: { value: number | null; unit?: string; note?: string };
  sub?: React.ReactNode;
}) {
  const empty = value == null || value === "";
  const delta = d && d.value != null ? <Delta value={d.value} unit={d.unit} note={d.note} /> : null;
  return (
    <Card style={{ padding: "15px 16px", minWidth: 0 }}>
      <div style={{ fontSize: 12.5, color: T.sub, fontWeight: 700, marginBottom: 8 }}>{label}</div>
      <div
        style={{
          fontSize: 27,
          fontWeight: 800,
          color: empty ? T.muted : T.ink,
          lineHeight: 1,
          letterSpacing: -0.3,
        }}
      >
        {empty ? "—" : value}
        {!empty && unit && (
          <span style={{ fontSize: 14, fontWeight: 700, color: T.muted, marginLeft: 3 }}>{unit}</span>
        )}
      </div>
      {(delta || sub) && (
        <div style={{ marginTop: 9, display: "flex", flexDirection: "column", gap: 3 }}>
          {delta}
          {sub && <div style={{ fontSize: 12, color: T.muted }}>{sub}</div>}
        </div>
      )}
    </Card>
  );
}

const tileGrid: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(158px, 1fr))",
  gap: 12,
  marginBottom: 16,
};

/* ============================== 범례 ============================== */
/** 범례 — 표시는 그림 속 모양 그대로 (실선 · 점선 · 범위 칸) */
function Legend({ items }: { items: { label: string; color: string; kind: KeyKind }[] }) {
  return (
    <div style={{ display: "flex", gap: 14, flexWrap: "wrap", alignItems: "center" }}>
      {items.map((it) => (
        <span
          key={it.label}
          style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12.5, color: T.sub }}
        >
          <span style={keyStyle(it.kind, it.color, 18)} />
          {it.label}
        </span>
      ))}
    </div>
  );
}

/* ============================== 꺾은선 (반 평균 / 학생 점수 추이) ============================== */
type TrendPoint = {
  date: string;
  label: string;
  avg: number | null;
  range: [number, number] | null;
  mine?: number | null;
  round: StatsRound;
  mineRank?: { rank: number | null; total: number; excluded: boolean; attendance: string } | null;
};

function TrendTooltip({ active, payload, student }: any) {
  if (!active || !payload?.length) return null;
  const p: TrendPoint = payload[0].payload;
  const r = p.round;
  return (
    <div style={tipBox}>
      <div style={{ fontWeight: 800, color: T.ink, marginBottom: 4 }}>
        {dayLabel(p.date)}
        {r.pastExam && <span style={{ color: T.muted, fontWeight: 600 }}> · 기출</span>}
      </div>
      {student && (
        <TipRow
          color={T.primary}
          value={p.mine != null ? `${p.mine}점` : "미응시"}
          label={
            p.mine == null
              ? p.mineRank?.attendance === "결석"
                ? "결석"
                : ""
              : p.mineRank?.excluded
              ? "순위 제외"
              : p.mineRank?.rank != null
              ? `${p.mineRank.rank}/${p.mineRank.total}등`
              : ""
          }
        />
      )}
      <TipRow
        color={student ? CLASS_AVG : T.primary}
        kind={student ? "dash" : "line"}
        value={p.avg != null ? `${p.avg}점` : "—"}
        label="반 평균"
      />
      {student && p.mine != null && p.avg != null && (
        <div style={{ paddingLeft: 19 }}>
          <Delta value={p.mine - p.avg} unit="점" note="반 평균 대비" />
        </div>
      )}
      {r.best != null && r.worst != null && (
        <TipRow
          color={student ? BAND : T.primary}
          kind="band"
          value={`${r.worst}~${r.best}점`}
          label="최저~최고"
        />
      )}
      {!student && r.median != null && <TipRow value={`${r.median}점`} label="중앙값" />}
      <div style={{ marginTop: 3, color: T.muted }}>응시 {r.participants}명</div>
    </div>
  );
}

/** 마지막 점에만 값 표시 (모든 점에 숫자를 달지 않는다) */
function endLabel(lastIndex: number) {
  // eslint-disable-next-line react/display-name
  return (props: any) => {
    const { x, y, value, index } = props;
    if (index !== lastIndex || value == null || x == null || y == null) return <g />;
    return (
      <text
        x={x + 9}
        y={y - 9}
        fontSize={12.5}
        fontWeight={800}
        fill={T.ink}
        style={{ fontVariantNumeric: "tabular-nums" }}
      >
        {value}
      </text>
    );
  };
}

// 빠진 회차(점수 없음)는 선을 잇지 않고 끊는다 — 점선은 '반 평균'이 쓰므로 학생 선에 섞지 않는다.
// 차트에 넘기는 값은 고정해 둔다. recharts 는 자식 props 가 바뀌면 애니메이션을 처음부터 다시
// 하므로, 렌더마다 새 객체를 넘기면 점·끝 값이 사라진 채 선이 중간에서 멈춰 보인다.
const DOT = { r: 4, fill: T.primary, stroke: "#fff", strokeWidth: 2 };
const ACTIVE_DOT = { ...DOT, r: 6 };
const CLASS_AVG_DOT = { r: 4, fill: CLASS_AVG, stroke: "#fff", strokeWidth: 2 };
const CHART_MARGIN = { top: 18, right: 26, left: -14, bottom: 4 };
const X_PADDING = { left: 10, right: 10 };
const Y_TICKS = [0, 20, 40, 60, 80, 100];
const Y_DOMAIN: [number, number] = [0, 100];
const AXIS_TICK = { fontSize: 12, fill: T.sub };
const Y_TICK = { fontSize: 12, fill: T.muted };
const CURSOR = { stroke: T.muted, strokeWidth: 1 };
const X_AXIS_LINE = { stroke: T.line };

const TrendChart = React.memo(function TrendChart({
  data,
  student,
}: {
  data: TrendPoint[];
  student: boolean;
}) {
  const label = useMemo(() => {
    const key = student ? "mine" : "avg";
    return endLabel(data.reduce((at, p, i) => (p[key] != null ? i : at), -1));
  }, [data, student]);
  const tooltip = useMemo(() => <TrendTooltip student={student} />, [student]);
  return (
    <ResponsiveContainer width="100%" height={268}>
      <ComposedChart data={data} margin={CHART_MARGIN}>
        <CartesianGrid stroke={GRID} vertical={false} />
        <XAxis
          dataKey="label"
          tick={AXIS_TICK}
          tickLine={false}
          axisLine={X_AXIS_LINE}
          minTickGap={10}
          padding={X_PADDING}
        />
        <YAxis domain={Y_DOMAIN} ticks={Y_TICKS} tick={Y_TICK} tickLine={false} axisLine={false} />
        <Tooltip content={tooltip} cursor={CURSOR} isAnimationActive={false} />
        <Area
          type="monotone"
          dataKey="range"
          stroke="none"
          fill={student ? BAND : T.primary}
          fillOpacity={student ? 0.13 : 0.1}
          activeDot={false}
          isAnimationActive={false}
        />
        {student && (
          <Line
            type="monotone"
            dataKey="avg"
            stroke={CLASS_AVG}
            strokeWidth={2}
            strokeDasharray={AVG_DASH}
            dot={false}
            activeDot={CLASS_AVG_DOT}
            isAnimationActive={false}
          />
        )}
        <Line
          type="monotone"
          dataKey={student ? "mine" : "avg"}
          stroke={T.primary}
          strokeWidth={2.5}
          dot={DOT}
          activeDot={ACTIVE_DOT}
          label={label}
          isAnimationActive={false}
        />
      </ComposedChart>
    </ResponsiveContainer>
  );
});

/* ============================== 작은 그림들 ============================== */
/** 점수 분포 한 줄 막대 (구간 사이 2px 틈, 칸마다 말풍선) */
function DistBar({ distribution, total }: { distribution: number[]; total: number }) {
  const tip = useTip();
  const parts = SCORE_BUCKETS.map((b, i) => ({ b, count: distribution[i] ?? 0, color: DIST_COLORS[i] }));
  const summary = parts.map((p) => `${p.b.label}점 ${p.count}명`).join(", ");
  return (
    <div
      role="img"
      aria-label={`점수 분포: ${summary}`}
      style={{ display: "flex", gap: 2, height: 12, width: 168 }}
    >
      {parts
        .filter((p) => p.count > 0)
        .map((p, i, shown) => (
          <div
            key={p.b.label}
            onMouseMove={(e) =>
              tip.show(
                e,
                <>
                  <TipRow color={p.color} kind="box" value={`${p.count}명`} label={`${p.b.label}점`} />
                  <div style={{ color: T.muted }}>응시자의 {Math.round((p.count / total) * 100)}%</div>
                </>
              )
            }
            onMouseLeave={tip.hide}
            style={{
              flexGrow: p.count,
              flexBasis: 0,
              minWidth: 4,
              background: p.color,
              borderRadius:
                shown.length === 1
                  ? 4
                  : i === 0
                  ? "4px 0 0 4px"
                  : i === shown.length - 1
                  ? "0 4px 4px 0"
                  : 0,
            }}
          />
        ))}
    </div>
  );
}

function DistLegend() {
  return (
    <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
      <span style={{ fontSize: 12, color: T.muted }}>점수 분포</span>
      {SCORE_BUCKETS.map((b, i) => (
        <span
          key={b.label}
          style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 12, color: T.sub }}
        >
          <span style={{ width: 10, height: 10, borderRadius: 3, background: DIST_COLORS[i] }} />
          {b.label}
        </span>
      ))}
    </div>
  );
}

/** 점수 추이 미니 그림 (0~100 고정 축 → 학생끼리 비교 가능) */
function Sparkline({ values, width = 92, height = 28 }: { values: (number | null)[]; width?: number; height?: number }) {
  const pad = 4;
  const n = values.length;
  const x = (i: number) => (n <= 1 ? width / 2 : pad + (i * (width - pad * 2)) / (n - 1));
  const y = (v: number) => pad + ((100 - v) * (height - pad * 2)) / 100;
  const pts = values
    .map((v, i) => (v == null ? null : ([x(i), y(v)] as const)))
    .filter((p): p is readonly [number, number] => p != null);
  if (!pts.length) return <span style={{ color: T.muted, fontSize: 12 }}>—</span>;
  const last = pts[pts.length - 1];
  return (
    <svg width={width} height={height} style={{ display: "block" }} aria-hidden>
      <line x1={pad} x2={width - pad} y1={y(50)} y2={y(50)} stroke={GRID} strokeWidth={1} />
      <polyline
        points={pts.map((p) => p.join(",")).join(" ")}
        fill="none"
        stroke={CONTEXT}
        strokeWidth={1.6}
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      <circle cx={last[0]} cy={last[1]} r={3.2} fill={T.primary} stroke="#fff" strokeWidth={1.5} />
    </svg>
  );
}

function HwMark({ v }: { v: number | null }) {
  if (v == null) return dash;
  const [glyph, color] = v === 1 ? ["O", T.ok] : v === 0.5 ? ["△", T.warn] : ["X", T.bad];
  return <span style={{ fontWeight: 900, fontSize: 15, color }}>{glyph}</span>;
}

function RoundTags({ round }: { round: StatsRound }) {
  return (
    <>
      {round.pastExam && (
        <span title={round.pastExamSchool || "기출 회차"}>
          <Pill tone="primary">기출</Pill>
        </span>
      )}
      {!round.published && <Pill tone="muted">비공개</Pill>}
      {isTested(round) && !round.hasKey && (
        <span title="답안 키 없이 점수만 입력한 회차">
          <Pill tone="muted">점수만</Pill>
        </span>
      )}
    </>
  );
}

/* ============================== 정렬 머리글 ============================== */
type SortDir = "asc" | "desc";
function useSort<K extends string>(key: K, dir: SortDir) {
  const [sort, setSort] = useState<{ key: K; dir: SortDir }>({ key, dir });
  const toggle = useCallback(
    (k: K, firstDir: SortDir) =>
      setSort((s) => (s.key === k ? { key: k, dir: s.dir === "asc" ? "desc" : "asc" } : { key: k, dir: firstDir })),
    []
  );
  return { sort, toggle };
}

function SortTh<K extends string>({
  label,
  k,
  sort,
  onSort,
  first = "desc",
  align = "center",
}: {
  label: string;
  k: K;
  sort: { key: K; dir: SortDir };
  onSort: (k: K, first: SortDir) => void;
  first?: SortDir;
  align?: "left" | "center";
}) {
  const on = sort.key === k;
  return (
    <th
      style={{ ...th, textAlign: align, cursor: "pointer", userSelect: "none", color: on ? T.primary : T.sub }}
      onClick={() => onSort(k, first)}
      aria-sort={on ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}
    >
      {label}
      <span style={{ marginLeft: 3, fontSize: 10, opacity: on ? 1 : 0.35 }}>
        {on ? (sort.dir === "asc" ? "▲" : "▼") : "▼"}
      </span>
    </th>
  );
}

/* ============================== 반별 통계 ============================== */
function ClassView({
  stats,
  onOpenStudent,
}: {
  stats: SubjectStats;
  onOpenStudent: (id: string) => void;
}) {
  const summary = useMemo(() => summarizeClass(stats), [stats]);
  const summaries = useMemo(
    () => new Map(stats.students.map((s) => [s.id, summarizeStudent(stats, s)])),
    [stats]
  );
  const tested = useMemo(() => stats.rounds.filter(isTested), [stats]);
  const trend: TrendPoint[] = useMemo(
    () =>
      tested.map((r) => ({
        date: r.date,
        label: md(r.date),
        avg: r.avg,
        range: r.best != null && r.worst != null ? [r.worst, r.best] : null,
        round: r,
      })),
    [tested]
  );
  const latest = summary.latest;
  const [hw0, hw1] = stats.hwLabels;

  return (
    <>
      <div style={tileGrid}>
        <StatTile
          label="반 평균"
          value={summary.avg}
          unit="점"
          sub={summary.tested ? `테스트 ${summary.tested}회 평균` : "아직 치른 테스트 없음"}
        />
        <StatTile
          label="최근 회차 평균"
          value={latest?.avg}
          unit="점"
          delta={{ value: summary.change, unit: "점", note: "직전 회차 대비" }}
          sub={latest ? `${dayLabel(latest.date)} · 응시 ${latest.participants}명` : undefined}
        />
        <StatTile
          label="응시율"
          value={summary.participation}
          unit="%"
          sub={`재원생 ${summary.active}명 기준`}
        />
        <StatTile
          label="출석률"
          value={summary.attendanceRate}
          unit="%"
          sub={summary.attendanceRate != null ? `지각 ${summary.late} · 결석 ${summary.absent}` : "출결 기록 없음"}
        />
        <StatTile
          label="과제 완료율"
          value={summary.hwRate[0]}
          unit="%"
          sub={
            summary.hwRate[0] != null
              ? `${hw0} ${pctText(summary.hwRate[1])} · ${hw1} ${pctText(summary.hwRate[2])}`
              : "과제 기록 없음"
          }
        />
      </div>

      <Card style={{ padding: "16px 18px 8px", marginBottom: 16 }}>
        <div
          style={{
            display: "flex",
            alignItems: "flex-start",
            justifyContent: "space-between",
            gap: 12,
            flexWrap: "wrap",
            marginBottom: 6,
          }}
        >
          <div>
            <div style={cardTitle}>회차별 반 평균 추이</div>
            <div style={cardSub}>100점 환산 · 점에 마우스를 올리면 그 회차의 최고·최저·중앙값이 보입니다</div>
          </div>
          <Legend
            items={[
              { label: "반 평균", color: T.primary, kind: "line" },
              { label: "최저~최고 범위", color: T.primary, kind: "band" },
            ]}
          />
        </div>
        {trend.length ? (
          <TrendChart data={trend} student={false} />
        ) : (
          <Empty icon={<TrendingUp size={28} />} text="아직 채점된 테스트가 없습니다" />
        )}
      </Card>

      <RoundTable stats={stats} />

      <MomentumCard stats={stats} summaries={summaries} onOpen={onOpenStudent} />

      <Leaderboard stats={stats} summaries={summaries} onOpen={onOpenStudent} />
    </>
  );
}

function RoundTable({ stats }: { stats: SubjectStats }) {
  const rows = useMemo(() => [...stats.rounds].reverse(), [stats]);
  if (!rows.length) return null;
  return (
    <Card style={{ overflow: "hidden", marginBottom: 16 }}>
      <div
        style={{
          padding: "14px 18px 12px",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "flex-end",
          gap: 12,
          flexWrap: "wrap",
        }}
      >
        <div>
          <div style={cardTitle}>회차별 성적</div>
          <div style={cardSub}>최근 회차가 위에 옵니다</div>
        </div>
        <DistLegend />
      </div>
      <div style={{ overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 860 }}>
          <thead>
            <tr>
              <th style={{ ...th, textAlign: "left", paddingLeft: 18 }}>회차</th>
              <th style={th}>응시</th>
              <th style={th}>평균</th>
              <th style={th}>중앙값</th>
              <th style={th}>최고</th>
              <th style={th}>최저</th>
              <th style={{ ...th, textAlign: "left" }}>점수 분포</th>
              <th style={th}>과제</th>
              <th style={th}>출결 (출석·지각·결석)</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const tested = isTested(r);
              return (
                <tr key={r.date}>
                  <td style={{ ...td, textAlign: "left", paddingLeft: 18 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                      <b>{dayLabel(r.date)}</b>
                      <RoundTags round={r} />
                    </div>
                  </td>
                  {tested ? (
                    <>
                      <td style={td}>{r.participants}명</td>
                      <td style={{ ...td, fontWeight: 800 }}>{r.avg ?? "—"}</td>
                      <td style={td}>{r.median ?? "—"}</td>
                      <td style={td}>{r.best ?? "—"}</td>
                      <td style={td}>{r.worst ?? "—"}</td>
                      <td style={{ ...td, textAlign: "left" }}>
                        <DistBar distribution={r.distribution} total={r.participants} />
                      </td>
                    </>
                  ) : (
                    <td colSpan={6} style={{ ...td, color: T.muted, textAlign: "left" }}>
                      테스트 없음 (출결·과제만 기록)
                    </td>
                  )}
                  <td style={td}>{r.hwRate != null ? `${r.hwRate}%` : dash}</td>
                  <td style={{ ...td, color: T.sub }}>
                    {r.present + r.late + r.absent ? (
                      <>
                        {r.present}
                        <span style={{ color: T.muted }}> · </span>
                        <span style={{ color: r.late ? T.warn : T.sub }}>{r.late}</span>
                        <span style={{ color: T.muted }}> · </span>
                        <span style={{ color: r.absent ? T.bad : T.sub }}>{r.absent}</span>
                      </>
                    ) : (
                      dash
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div style={footnote}>
        평균·중앙값·최고·최저는 순위 제외 학생을 뺀 값이고(학생 화면과 같음), 점수 분포는 응시자 전원입니다.
        출결은 테스트를 봤거나 과제 검사를 받았으면 출석(지각은 기록대로), 둘 다 없으면 결석으로 셉니다.
        관리자 화면에는 <b>비공개</b> 회차도 함께 보입니다.
      </div>
    </Card>
  );
}

function MomentumCard({
  stats,
  summaries,
  onOpen,
}: {
  stats: SubjectStats;
  summaries: Map<string, StudentSummary>;
  onOpen: (id: string) => void;
}) {
  const tested = stats.rounds.map(isTested);
  const list = stats.students
    .filter((s) => s.status === "재원" && s.enrolled)
    .map((s) => ({ s, m: summaries.get(s.id)?.momentum ?? null }))
    .filter((x): x is { s: StatsStudent; m: number } => x.m != null);
  const up = list.filter((x) => x.m >= MOMENTUM_MIN).sort((a, b) => b.m - a.m).slice(0, 5);
  const down = list.filter((x) => x.m <= -MOMENTUM_MIN).sort((a, b) => a.m - b.m).slice(0, 5);
  const series = (s: StatsStudent) =>
    s.rounds.filter((_, i) => tested[i]).map((r) => r?.pct ?? null).slice(-SPARK_ROUNDS);

  // 가장 최근 회차에 점수가 없는 재원생 (그 회차 전부터 다니던 학생만)
  const lastIndex = tested.lastIndexOf(true);
  const missed =
    lastIndex < 0
      ? []
      : stats.students
          .filter((s) => s.status === "재원" && s.enrolled)
          .filter((s) => {
            const first = s.rounds.findIndex((r) => r != null);
            return first >= 0 && first <= lastIndex && s.rounds[lastIndex]?.pct == null;
          })
          .sort((a, b) => a.name.localeCompare(b.name, "ko"));

  const heading = (icon: React.ReactNode, title: string, note?: string) => (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 6,
        fontSize: 13,
        fontWeight: 800,
        color: T.sub,
        marginBottom: 6,
      }}
    >
      {icon}
      {title}
      {note && <span style={{ fontWeight: 600, color: T.muted }}>{note}</span>}
    </div>
  );
  const emptyLine = (text: string) => (
    <div style={{ fontSize: 12.5, color: T.muted, padding: "8px 0" }}>{text}</div>
  );

  const movers = (title: string, icon: React.ReactNode, rows: typeof up, emptyText: string) => (
    <div style={{ minWidth: 0 }}>
      {heading(icon, title)}
      {rows.length === 0
        ? emptyLine(emptyText)
        : rows.map(({ s, m }) => (
            <button
              key={s.id}
              onClick={() => onOpen(s.id)}
              style={{
                width: "calc(100% + 16px)",
                display: "flex",
                alignItems: "center",
                gap: 10,
                padding: "7px 8px",
                margin: "0 -8px",
                border: "none",
                background: "transparent",
                borderRadius: 10,
                cursor: "pointer",
                fontFamily: "inherit",
                textAlign: "left",
              }}
              onMouseEnter={(e) => (e.currentTarget.style.background = "#F4F7FB")}
              onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
              title="학생별 통계 열기"
            >
              <span style={{ flex: 1, minWidth: 0, fontSize: 13.5, fontWeight: 700, color: T.ink }}>
                {s.name}
              </span>
              <Sparkline values={series(s)} width={74} height={24} />
              <span style={{ width: 52, textAlign: "right" }}>
                <Delta value={m} />
              </span>
            </button>
          ))}
    </div>
  );

  return (
    <Card style={{ padding: "16px 18px", marginBottom: 16 }}>
      <div style={{ marginBottom: 12 }}>
        <div style={cardTitle}>최근 흐름</div>
        <div style={cardSub}>
          오르는 중 · 떨어지는 중은 최근 3회와 그 이전을 <b style={{ color: T.sub }}>반 평균 대비 점수</b>로
          비교합니다 (시험 난이도 영향 제외 · 5회 이상 응시한 재원생)
        </div>
      </div>
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 250px), 1fr))",
          gap: "16px 32px",
        }}
      >
        {movers("오르는 중", <TrendingUp size={15} color={T.ok} />, up, "눈에 띄게 오른 학생이 없습니다")}
        {movers("떨어지는 중", <TrendingDown size={15} color={T.bad} />, down, "눈에 띄게 떨어진 학생이 없습니다")}
        {lastIndex >= 0 && (
          <div style={{ minWidth: 0 }}>
            {heading(
              <AlertTriangle size={14} color={missed.length ? T.warn : T.muted} />,
              "최근 회차 미응시",
              `· ${dayLabel(stats.rounds[lastIndex].date)} ${missed.length}명`
            )}
            {missed.length ? (
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", paddingTop: 2 }}>
                {missed.map((s) => {
                  const a = s.rounds[lastIndex]?.attendance;
                  return (
                    <button
                      key={s.id}
                      onClick={() => onOpen(s.id)}
                      title="학생별 통계 열기"
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 5,
                        padding: "5px 10px",
                        borderRadius: 999,
                        border: `1px solid ${T.line}`,
                        background: "#fff",
                        cursor: "pointer",
                        fontFamily: "inherit",
                        fontSize: 13,
                        fontWeight: 700,
                        color: T.ink,
                      }}
                    >
                      {s.name}
                      <span style={{ fontSize: 11.5, fontWeight: 600, color: T.muted }}>
                        {a === "결석" ? "결석" : a ? `${a} · 점수 없음` : "기록 없음"}
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : (
              emptyLine("재원생 모두 응시했습니다")
            )}
          </div>
        )}
      </div>
    </Card>
  );
}

type BoardKey = "avg" | "name" | "taken" | "vs" | "latest" | "change" | "top" | "hw" | "absent";

function Leaderboard({
  stats,
  summaries,
  onOpen,
}: {
  stats: SubjectStats;
  summaries: Map<string, StudentSummary>;
  onOpen: (id: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [showAll, setShowAll] = useState(false);
  const { sort, toggle } = useSort<BoardKey>("avg", "desc");
  const tested = stats.rounds.map(isTested);
  const others = stats.students.filter((s) => !(s.status === "재원" && s.enrolled)).length;

  // 순위는 평균 점수 기준 (같은 점수는 같은 순위, 재원생끼리)
  const rankOf = useMemo(() => {
    const avgs = stats.students
      .filter((s) => s.status === "재원" && s.enrolled)
      .map((s) => summaries.get(s.id)?.avg)
      .filter((v): v is number => v != null);
    return (avg: number | null) => (avg == null ? null : avgs.filter((a) => a > avg).length + 1);
  }, [stats, summaries]);

  const rows = useMemo(() => {
    const q = query.trim();
    const list = stats.students
      .filter((s) => showAll || (s.status === "재원" && s.enrolled))
      .filter((s) => !q || s.name.includes(q) || s.school.includes(q))
      .map((s) => ({ s, x: summaries.get(s.id)! }));
    const val = (r: (typeof list)[number]): number | string | null => {
      switch (sort.key) {
        case "name":
          return r.s.name;
        case "taken":
          return r.x.held ? r.x.taken / r.x.held : null;
        case "vs":
          return r.x.vsClass;
        case "latest":
          return r.x.latest?.pct ?? null;
        case "change":
          return r.x.change;
        case "top":
          return r.x.avgRank;
        case "hw":
          return r.x.hwRate;
        case "absent":
          return r.x.absent;
        default:
          return r.x.avg;
      }
    };
    const sign = sort.dir === "asc" ? 1 : -1;
    return list.sort((a, b) => {
      const va = val(a);
      const vb = val(b);
      // 값이 없는 학생은 늘 아래로
      if (va == null || vb == null) return va == null ? (vb == null ? 0 : 1) : -1;
      const by = typeof va === "string" ? va.localeCompare(String(vb), "ko") : va - (vb as number);
      return by * sign || a.s.name.localeCompare(b.s.name, "ko");
    });
  }, [stats, summaries, query, showAll, sort]);

  return (
    <Card style={{ overflow: "hidden" }}>
      <div
        style={{
          padding: "14px 18px 12px",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: 12,
          flexWrap: "wrap",
        }}
      >
        <div>
          <div style={cardTitle}>학생별 성적</div>
          <div style={cardSub}>줄을 누르면 그 학생의 성적 추이가 열립니다 · 머리글을 누르면 정렬</div>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          {others > 0 && (
            <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, color: T.sub, cursor: "pointer" }}>
              <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />
              퇴원·반 이동 {others}명 포함
            </label>
          )}
          <div style={{ position: "relative" }}>
            <Search
              size={15}
              color={T.muted}
              style={{ position: "absolute", left: 10, top: "50%", transform: "translateY(-50%)" }}
            />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="이름·학교 검색"
              style={{ ...inputBase, width: 170, padding: "7px 10px 7px 31px", fontSize: 13.5 }}
            />
          </div>
        </div>
      </div>
      <div style={{ overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 940 }}>
          <thead>
            <tr>
              <th style={{ ...th, width: 46 }}>순위</th>
              <SortTh label="이름" k="name" sort={sort} onSort={toggle} first="asc" align="left" />
              <SortTh label="응시" k="taken" sort={sort} onSort={toggle} />
              <SortTh label="평균" k="avg" sort={sort} onSort={toggle} />
              <SortTh label="반 평균 대비" k="vs" sort={sort} onSort={toggle} />
              <SortTh label="평균 등수" k="top" sort={sort} onSort={toggle} first="asc" />
              <SortTh label="최근" k="latest" sort={sort} onSort={toggle} />
              <SortTh label="직전 대비" k="change" sort={sort} onSort={toggle} />
              <th style={th}>추이 (최근 {SPARK_ROUNDS}회)</th>
              <SortTh label="과제" k="hw" sort={sort} onSort={toggle} />
              <SortTh label="결석" k="absent" sort={sort} onSort={toggle} />
              <th style={{ ...th, width: 28 }} />
            </tr>
          </thead>
          <tbody>
            {rows.map(({ s, x }) => {
              const active = s.status === "재원" && s.enrolled;
              const rank = active ? rankOf(x.avg) : null;
              return (
                <tr
                  key={s.id}
                  onClick={() => onOpen(s.id)}
                  style={{ cursor: "pointer" }}
                  onMouseEnter={(e) => (e.currentTarget.style.background = "#F7F9FC")}
                  onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
                >
                  <td style={{ ...td, fontWeight: 800, color: rank && rank <= 3 ? T.primary : T.sub }}>
                    {rank ?? "—"}
                  </td>
                  <td style={{ ...td, textAlign: "left" }}>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpen(s.id);
                      }}
                      style={{
                        border: "none",
                        background: "none",
                        padding: 0,
                        cursor: "pointer",
                        fontFamily: "inherit",
                        textAlign: "left",
                      }}
                    >
                      <span style={{ fontSize: 14, fontWeight: 800, color: T.ink }}>{s.name}</span>
                      {!active && (
                        <span style={{ marginLeft: 6 }}>
                          <Pill tone="muted">{s.enrolled ? "퇴원" : "반 이동"}</Pill>
                        </span>
                      )}
                      <div style={{ fontSize: 12, color: T.muted, marginTop: 1 }}>
                        {[s.school, s.grade].filter(Boolean).join(" · ") || "—"}
                      </div>
                    </button>
                  </td>
                  <td
                    style={{ ...td, color: x.held - x.taken >= 2 ? T.warn : T.sub }}
                    title={x.held > x.taken ? `${x.held - x.taken}회 미응시` : undefined}
                  >
                    {x.taken}/{x.held}
                  </td>
                  <td style={{ ...td, fontWeight: 800, fontSize: 14.5 }}>{x.avg ?? "—"}</td>
                  <td style={td}>{x.vsClass != null ? <Delta value={x.vsClass} /> : dash}</td>
                  <td style={td} title={x.topPct != null ? `상위 ${x.topPct}%` : undefined}>
                    {x.avgRank != null ? (
                      <>
                        {rankText(x.avgRank)}등
                        <span style={{ fontSize: 12, color: T.muted }}> / {x.rankOf}명</span>
                      </>
                    ) : (
                      dash
                    )}
                  </td>
                  <td style={td}>{x.latest ? x.latest.pct : "—"}</td>
                  <td style={td}>{x.change != null ? <Delta value={x.change} /> : dash}</td>
                  <td style={{ ...td, padding: "4px 10px" }}>
                    <div style={{ display: "flex", justifyContent: "center" }}>
                      <Sparkline
                        values={s.rounds.filter((_, i) => tested[i]).map((r) => r?.pct ?? null).slice(-SPARK_ROUNDS)}
                      />
                    </div>
                  </td>
                  <td style={{ ...td, color: T.sub }}>{x.hwRate != null ? `${x.hwRate}%` : "—"}</td>
                  <td style={{ ...td, color: x.absent ? T.bad : T.muted }}>{x.absent}</td>
                  <td style={{ ...td, color: T.muted }}>
                    <ChevronRight size={16} />
                  </td>
                </tr>
              );
            })}
            {!rows.length && (
              <tr>
                <td colSpan={12} style={{ ...td, color: T.muted, padding: 28 }}>
                  {query ? "검색 결과가 없습니다" : "학생이 없습니다"}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <div style={footnote}>
        응시 = 응시 회차 / 다닌 기간(첫 기록 이후)에 치른 회차 · 평균 등수 = 응시한 회차 등수의 평균 (인원은 그 회차들의 평균 응시 인원) ·
        추이 그림은 0~100점 같은 눈금이라 학생끼리 비교할 수 있습니다.
      </div>
    </Card>
  );
}

/* ============================== 학생별 통계 ============================== */
function StudentView({
  stats,
  student,
}: {
  stats: SubjectStats;
  student: StatsStudent;
}) {
  const x = useMemo(() => summarizeStudent(stats, student), [stats, student]);
  const [hw0, hw1] = stats.hwLabels;

  // 이 학생이 다닌 기간(첫 기록 이후)의 회차만
  const span = useMemo(() => {
    const first = student.rounds.findIndex((r) => r != null);
    if (first < 0) return [] as number[];
    let last = -1;
    student.rounds.forEach((r, i) => {
      if (r) last = i;
    });
    const until = student.status === "재원" && student.enrolled ? stats.rounds.length - 1 : last;
    return stats.rounds.map((_, i) => i).filter((i) => i >= first && i <= until);
  }, [stats, student]);

  const trend: TrendPoint[] = useMemo(
    () =>
      span
        .filter((i) => isTested(stats.rounds[i]))
        .map((i) => {
          const r = stats.rounds[i];
          const mine = student.rounds[i];
          return {
            date: r.date,
            label: md(r.date),
            avg: r.avg,
            range: r.best != null && r.worst != null ? [r.worst, r.best] : null,
            mine: mine?.pct ?? null,
            round: r,
            mineRank: mine
              ? {
                  rank: mine.rank,
                  total: mine.rankTotal,
                  excluded: mine.rankExcluded,
                  attendance: mine.attendance,
                }
              : null,
          };
        }),
    [span, stats, student]
  );

  const latestRound = x.latest ? stats.rounds[x.latest.index] : null;

  return (
    <>
      <div style={tileGrid}>
        <StatTile
          label="평균 점수"
          value={x.avg}
          unit="점"
          delta={{ value: x.vsClass, unit: "점", note: "반 평균 대비" }}
        />
        <StatTile
          label="최근 점수"
          value={x.latest?.pct}
          unit="점"
          delta={{ value: x.change, unit: "점", note: "직전 응시 대비" }}
          sub={latestRound ? dayLabel(latestRound.date) : undefined}
        />
        <StatTile label="최고 점수" value={x.best} unit="점" />
        <StatTile
          label="평균 등수"
          value={
            x.avgRank != null ? (
              <>
                <span style={{ fontSize: 14, fontWeight: 700, color: T.muted, marginRight: 5 }}>
                  {x.rankOf}명 중
                </span>
                {rankText(x.avgRank)}
              </>
            ) : null
          }
          unit="등"
          sub={
            [
              x.topPct != null ? `상위 ${x.topPct}%` : "",
              x.lastRank ? `최근 ${x.lastRank.rank}/${x.lastRank.total}등` : "",
            ]
              .filter(Boolean)
              .join(" · ") || undefined
          }
        />
        <StatTile
          label="응시"
          value={x.held ? `${x.taken}/${x.held}` : null}
          unit="회"
          sub={
            x.present + x.late + x.absent
              ? x.late || x.absent
                ? `지각 ${x.late} · 결석 ${x.absent}`
                : "지각·결석 없음"
              : "출결 기록 없음"
          }
        />
        <StatTile
          label="과제 완료율"
          value={x.hwRate}
          unit="%"
          sub={`${hw0} · ${hw1} 합산`}
        />
      </div>

      <Card style={{ padding: "16px 18px 8px", marginBottom: 16 }}>
        <div
          style={{
            display: "flex",
            alignItems: "flex-start",
            justifyContent: "space-between",
            gap: 12,
            flexWrap: "wrap",
            marginBottom: 6,
          }}
        >
          <div>
            <div style={cardTitle}>점수 추이</div>
            <div style={cardSub}>
              100점 환산 · {student.name} 학생이 다닌 기간의 회차 · 빠진 회차는 선을 끊어 표시합니다
            </div>
          </div>
          <Legend
            items={[
              { label: student.name, color: T.primary, kind: "line" },
              { label: "반 평균", color: CLASS_AVG, kind: "dash" },
              { label: "반 최저~최고", color: BAND, kind: "band" },
            ]}
          />
        </div>
        {trend.some((p) => p.mine != null) ? (
          <TrendChart data={trend} student />
        ) : (
          <Empty icon={<TrendingUp size={28} />} text="아직 응시한 테스트가 없습니다" />
        )}
      </Card>

      <StudentRounds stats={stats} student={student} span={span} />
    </>
  );
}

function StudentRounds({
  stats,
  student,
  span,
}: {
  stats: SubjectStats;
  student: StatsStudent;
  span: number[];
}) {
  const rows = [...span].reverse();
  const [hw0, hw1] = stats.hwLabels;
  if (!rows.length) return null;
  return (
    <Card style={{ overflow: "hidden" }}>
      <div style={{ padding: "14px 18px 12px" }}>
        <div style={cardTitle}>회차별 기록</div>
        <div style={cardSub}>
          최근 회차가 위에 옵니다 · 출결은 테스트를 봤거나 과제 검사를 받았으면 출석입니다 · 특이사항은
          클리닉 현황에서 적은 내용입니다
        </div>
      </div>
      <div style={{ overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 900 }}>
          <thead>
            <tr>
              <th style={{ ...th, textAlign: "left", paddingLeft: 18 }}>회차</th>
              <th style={th}>출결</th>
              <th style={th}>점수</th>
              <th style={th}>반 평균</th>
              <th style={th}>차이</th>
              <th style={th}>등수</th>
              <th style={th}>{hw0}</th>
              <th style={th}>{hw1}</th>
              <th style={{ ...th, textAlign: "left" }}>특이사항</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((i) => {
              const r = stats.rounds[i];
              const mine = student.rounds[i];
              const tested = isTested(r);
              return (
                <tr key={r.date}>
                  <td style={{ ...td, textAlign: "left", paddingLeft: 18 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                      <b>{dayLabel(r.date)}</b>
                      <RoundTags round={r} />
                    </div>
                  </td>
                  <td style={td}>
                    {mine?.attendance ? (
                      <Pill
                        tone={mine.attendance === "출석" ? "ok" : mine.attendance === "지각" ? "warn" : "bad"}
                      >
                        {mine.attendance}
                      </Pill>
                    ) : (
                      <span style={{ fontSize: 12.5, color: T.muted }}>{mine ? "미기록" : "기록 없음"}</span>
                    )}
                  </td>
                  <td style={{ ...td, fontWeight: 800, fontSize: 14.5 }}>
                    {!tested ? (
                      <span style={{ fontSize: 12.5, fontWeight: 600, color: T.muted }}>테스트 없음</span>
                    ) : mine?.pct != null ? (
                      mine.pct
                    ) : (
                      <span style={{ fontSize: 12.5, fontWeight: 600, color: T.muted }}>미응시</span>
                    )}
                  </td>
                  <td style={{ ...td, color: T.sub }}>{tested && r.avg != null ? r.avg : "—"}</td>
                  <td style={td}>
                    {mine?.pct != null && r.avg != null ? <Delta value={mine.pct - r.avg} /> : dash}
                  </td>
                  <td style={{ ...td, color: T.sub }}>
                    {mine?.rankExcluded && mine.pct != null ? (
                      <span title={mine.rankExcludedReason || undefined}>
                        <Pill tone="muted">순위 제외</Pill>
                      </span>
                    ) : mine?.rank != null ? (
                      <>
                        <b style={{ color: T.ink }}>{mine.rank}</b>/{mine.rankTotal}
                      </>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td style={td}>
                    <HwMark v={mine?.hwDone ?? null} />
                  </td>
                  <td style={td}>
                    <HwMark v={mine?.hwSsen ?? null} />
                  </td>
                  <td
                    style={{
                      ...td,
                      textAlign: "left",
                      whiteSpace: "normal",
                      minWidth: 180,
                      maxWidth: 320,
                      fontSize: 13,
                      color: mine?.note ? T.ink : T.muted,
                      lineHeight: 1.45,
                    }}
                  >
                    {mine?.rankExcluded && mine.rankExcludedReason && (
                      <div style={{ color: T.sub }}>순위 제외 · {mine.rankExcludedReason}</div>
                    )}
                    {mine?.note || (mine?.rankExcluded && mine.rankExcludedReason ? null : "—")}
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

/* ============================== 학생 고르기 ============================== */
function studentOrder(stats: SubjectStats): { active: StatsStudent[]; others: StatsStudent[] } {
  const byName = (a: StatsStudent, b: StatsStudent) => a.name.localeCompare(b.name, "ko");
  const active = stats.students.filter((s) => s.status === "재원" && s.enrolled).sort(byName);
  const others = stats.students.filter((s) => !(s.status === "재원" && s.enrolled)).sort(byName);
  return { active, others };
}

function StudentPicker({
  stats,
  studentId,
  onChange,
}: {
  stats: SubjectStats;
  studentId: string;
  onChange: (id: string) => void;
}) {
  const { active, others } = useMemo(() => studentOrder(stats), [stats]);
  const flat = useMemo(() => [...active, ...others], [active, others]);
  const at = flat.findIndex((s) => s.id === studentId);
  const step = (d: number) => {
    if (!flat.length) return;
    onChange(flat[(at + d + flat.length) % flat.length].id);
  };
  const label = (s: StatsStudent) =>
    `${s.name}${s.school || s.grade ? ` (${[s.school, s.grade].filter(Boolean).join(" · ")})` : ""}`;

  return (
    <div style={{ flex: "1 1 260px", maxWidth: 390, minWidth: 0 }}>
      <div style={lbl}>학생</div>
      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
        <Btn variant="outline" size="sm" onClick={() => step(-1)} title="이전 학생" style={{ padding: "8px 8px" }}>
          <ChevronLeft size={16} />
        </Btn>
        <select
          style={{ ...inputBase, flex: 1, minWidth: 0 }}
          value={studentId}
          onChange={(e) => onChange(e.target.value)}
          disabled={!flat.length}
        >
          {!flat.length && <option value="">학생 없음</option>}
          {active.length > 0 && (
            <optgroup label={`재원생 ${active.length}명`}>
              {active.map((s) => (
                <option key={s.id} value={s.id}>
                  {label(s)}
                </option>
              ))}
            </optgroup>
          )}
          {others.length > 0 && (
            <optgroup label="퇴원 · 반 이동">
              {others.map((s) => (
                <option key={s.id} value={s.id}>
                  {label(s)}
                </option>
              ))}
            </optgroup>
          )}
        </select>
        <Btn variant="outline" size="sm" onClick={() => step(1)} title="다음 학생" style={{ padding: "8px 8px" }}>
          <ChevronRight size={16} />
        </Btn>
        {at >= 0 && (
          <span style={{ fontSize: 12.5, color: T.muted, marginLeft: 2, whiteSpace: "nowrap" }}>
            {at + 1} / {flat.length}
          </span>
        )}
      </div>
    </div>
  );
}

function StudentHeader({ stats, student }: { stats: SubjectStats; student: StatsStudent }) {
  const active = student.status === "재원" && student.enrolled;
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 14, flexWrap: "wrap" }}>
      <div
        style={{
          width: 44,
          height: 44,
          borderRadius: 999,
          background: T.primarySoft,
          color: T.primary,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          fontSize: 17,
          fontWeight: 800,
          flexShrink: 0,
        }}
      >
        {student.name.slice(0, 1)}
      </div>
      <div style={{ minWidth: 0 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <span style={{ fontSize: 19, fontWeight: 800, color: T.ink }}>{student.name}</span>
          {!active && <Pill tone="muted">{student.enrolled ? "퇴원" : "반 이동 (기록만 남음)"}</Pill>}
        </div>
        <div style={{ fontSize: 13, color: T.sub, marginTop: 2 }}>
          {[student.school, student.grade, stats.subject].filter(Boolean).join(" · ")}
        </div>
      </div>
    </div>
  );
}

/* ============================== 탭 ============================== */
export function AdminStats({
  termId,
  subjects,
  closedSubjects,
  initialSubject,
  onSubject,
}: {
  termId: string;
  subjects: string[];
  closedSubjects?: string[];
  initialSubject?: string;
  onSubject?: (subject: string) => void;
}) {
  const [view, setView] = useState<View>(() =>
    store.get(LS_VIEW) === "학생별 통계" ? "학생별 통계" : "반별 통계"
  );
  const [showClosed, setShowClosed] = useState(false);
  const closedList = useMemo(
    () => normalizeClosedSubjects(closedSubjects, subjects),
    [closedSubjects, subjects]
  );
  const pickable = useMemo(
    () => visibleSubjects({ subjects, closedSubjects }, showClosed),
    [subjects, closedSubjects, showClosed]
  );
  const [subject, setSubject] = useState(() =>
    initialSubject && pickable.includes(initialSubject) ? initialSubject : pickable[0] ?? ""
  );
  useEffect(() => {
    setSubject((cur) => (pickable.includes(cur) ? cur : pickable[0] ?? ""));
  }, [pickable]);
  useEffect(() => {
    if (subject) onSubject?.(subject);
  }, [subject, onSubject]);
  useEffect(() => store.set(LS_VIEW, view), [view]);

  const [studentId, setStudentId] = useState(() => store.get(LS_STUDENT) ?? "");
  useEffect(() => {
    if (studentId) store.set(LS_STUDENT, studentId);
  }, [studentId]);

  // 반별로 한 번 불러온 통계는 다시 쓰고, 새로고침 버튼으로만 다시 받는다
  const [cache, setCache] = useState<Record<string, SubjectStats>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [loadedAt, setLoadedAt] = useState<Record<string, number>>({});
  const reqId = useRef(0);
  const [tip, setTip] = useState<TipState>(null);

  const load = useCallback(
    async (subj: string) => {
      const id = ++reqId.current;
      setLoading(true);
      setError("");
      try {
        const data: SubjectStats = await api.get(
          `/api/admin/stats?term=${encodeURIComponent(termId)}&subject=${encodeURIComponent(subj)}`
        );
        setCache((c) => ({ ...c, [subj]: data }));
        setLoadedAt((t) => ({ ...t, [subj]: Date.now() }));
      } catch (e: any) {
        if (id === reqId.current) setError(e.message || "통계를 불러오지 못했습니다.");
      } finally {
        if (id === reqId.current) setLoading(false);
      }
    },
    [termId]
  );

  useEffect(() => {
    if (subject && !cache[subject]) load(subject);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subject]);

  // 새 반을 불러오는 동안에는 보던 화면을 흐리게 그대로 둔다 (깜빡임·자리 이동 없음)
  const lastShown = useRef<SubjectStats | null>(null);
  const stats = cache[subject] ?? null;
  if (stats) lastShown.current = stats;
  const shown = stats ?? lastShown.current;
  const stale = !stats || loading;

  const { active: activeStudents, others: otherStudents } = useMemo(
    () => (shown ? studentOrder(shown) : { active: [], others: [] }),
    [shown]
  );
  const student =
    shown?.students.find((s) => s.id === studentId) ?? activeStudents[0] ?? otherStudents[0] ?? null;

  const openStudent = useCallback((id: string) => {
    setStudentId(id);
    setView("학생별 통계");
    if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "smooth" });
  }, []);

  const loadedTime = loadedAt[subject];

  return (
    <TipContext.Provider value={setTip}>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
          flexWrap: "wrap",
          marginBottom: 16,
        }}
      >
        <SectionTitle noMargin>성적 통계</SectionTitle>
        <Segmented options={[...VIEWS]} value={view} onChange={(v) => setView(v as View)} />
      </div>

      <Card style={{ padding: 14, marginBottom: 16 }}>
        <div style={{ display: "flex", gap: 14, flexWrap: "wrap", alignItems: "flex-end" }}>
          <div style={{ minWidth: 170 }}>
            <div style={lbl}>반 (수업)</div>
            <select style={inputBase} value={subject} onChange={(e) => setSubject(e.target.value)}>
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
          {view === "학생별 통계" && shown && student && (
            <StudentPicker stats={shown} studentId={student.id} onChange={setStudentId} />
          )}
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
              <input type="checkbox" checked={showClosed} onChange={(e) => setShowClosed(e.target.checked)} />
              종료 수업
            </label>
          )}
          <div style={{ flex: 1 }} />
          <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 2 }}>
            {loadedTime && (
              <span style={{ fontSize: 12, color: T.muted }}>
                {new Date(loadedTime).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" })} 기준
              </span>
            )}
            <Btn variant="outline" size="sm" onClick={() => subject && load(subject)} disabled={!subject || loading}>
              <RefreshCw size={14} style={loading ? { animation: "dubco-spin 1s linear infinite" } : undefined} />
              새로고침
            </Btn>
          </div>
        </div>
      </Card>

      {error && (
        <Card style={{ padding: "12px 16px", marginBottom: 16, borderColor: T.badSoft, color: T.bad, fontSize: 13.5 }}>
          {error}
        </Card>
      )}

      {!subject ? (
        <Card style={{ padding: 8 }}>
          <Empty icon={<Users size={28} />} text="이 학기에 진행 중인 수업이 없습니다" />
        </Card>
      ) : !shown ? (
        <div style={{ padding: 40, color: T.muted }}>{error ? "" : "불러오는 중…"}</div>
      ) : (
        <div style={{ opacity: stale ? 0.55 : 1, transition: "opacity .15s", pointerEvents: stale ? "none" : undefined }}>
          {!shown.rounds.length ? (
            <Card style={{ padding: 8 }}>
              <Empty icon={<BarChart3 size={28} />} text={`${shown.subject} 반에 아직 기록된 회차가 없습니다`} />
            </Card>
          ) : view === "반별 통계" ? (
            <ClassView stats={shown} onOpenStudent={openStudent} />
          ) : student ? (
            <>
              <StudentHeader stats={shown} student={student} />
              <StudentView key={student.id} stats={shown} student={student} />
            </>
          ) : (
            <Card style={{ padding: 8 }}>
              <Empty icon={<Users size={28} />} text="이 반에 학생이 없습니다" />
            </Card>
          )}
        </div>
      )}
      {tip && <FloatingTip tip={tip} />}
      <style>{`@keyframes dubco-spin { to { transform: rotate(360deg); } }`}</style>
    </TipContext.Provider>
  );
}
