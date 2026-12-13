"use client";

// 점수 추이 꺾은선과 그 범례·말풍선. 관리자 성적 통계와 학생·학부모 학습 통계가 함께 쓴다.
import React, { useMemo } from "react";
import { ArrowDownRight, ArrowUpRight } from "lucide-react";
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

/* ============================== 색 ============================== */
/** 학생 점수 추이의 반 평균 — 학생(남색 실선)과 확실히 갈리는 주황 점선 (흰 바탕 대비 3.7:1) */
export const CLASS_AVG = "#D9622B";
const AVG_DASH = "6 4";
/** 학생 점수 추이의 반 최저~최고 범위 — 선이 묻히지 않게 아주 연하게 */
export const BAND = "#94A3B8";
export const GRID = "#E9EDF3";

/* ============================== 작은 도우미 ============================== */
const WEEKDAY = ["일", "월", "화", "수", "목", "금", "토"];
export function dayLabel(iso: string): string {
  const d = new Date(`${iso}T00:00:00.000Z`);
  return `${md(iso)}(${WEEKDAY[d.getUTCDay()]})`;
}

/** +5 / −3 / ±0 (빼기는 진짜 빼기 기호) */
export function signed(n: number): string {
  if (n > 0) return `+${n}`;
  if (n < 0) return `−${Math.abs(n)}`;
  return "±0";
}

/** 증감 표시 (오르면 초록 ↗, 내리면 빨강 ↘) */
export function Delta({
  value,
  unit = "",
  note,
}: {
  value: number | null;
  unit?: string;
  note?: string;
}) {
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

/* ============================== 범례 · 말풍선 ============================== */
export const tipBox: React.CSSProperties = {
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
export type KeyKind = "line" | "dash" | "band" | "box";
export function keyStyle(
  kind: KeyKind,
  color: string | undefined,
  width: number
): React.CSSProperties {
  const base: React.CSSProperties = { flexShrink: 0, boxSizing: "border-box" };
  if (!color) return { ...base, width, height: 2.5 }; // 색 없는 줄도 값이 같은 자리에서 시작하게
  if (kind === "line") return { ...base, width, height: 2.5, borderRadius: 2, background: color };
  if (kind === "dash") return { ...base, width, height: 0, borderTop: `2.5px dashed ${color}` };
  if (kind === "band") {
    return {
      ...base,
      width: 12,
      height: 10,
      borderRadius: 3,
      background: `${color}33`,
      border: `1px solid ${color}66`,
    };
  }
  return { ...base, width: 12, height: 10, borderRadius: 3, background: color };
}

/** 말풍선 한 줄: 값이 먼저(굵게), 이름이 뒤 — 색은 옆의 짧은 표시로만 */
export function TipRow({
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

/** 범례 — 표시는 그림 속 모양 그대로 (실선 · 점선 · 범위 칸) */
export function Legend({
  items,
}: {
  items: { label: string; color: string; kind: KeyKind }[];
}) {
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

/** 학생 점수 추이의 범례 (학생 · 반 평균 · 반 최저~최고) */
export function studentTrendLegend(name: string) {
  return [
    { label: name, color: T.primary, kind: "line" as const },
    { label: "반 평균", color: CLASS_AVG, kind: "dash" as const },
    { label: "반 최저~최고", color: BAND, kind: "band" as const },
  ];
}

/* ============================== 꺾은선 ============================== */
/** 그래프의 한 회차 */
export interface TrendPoint {
  /** YYYY-MM-DD */
  date: string;
  /** x 축 글자 (9/5) */
  label: string;
  /** 반 평균 · 최고 · 최저 (순위 제외 학생은 뺀 값) */
  avg: number | null;
  best: number | null;
  worst: number | null;
  /** 최저~최고 범위 (없으면 null) */
  range: [number, number] | null;
  median?: number | null;
  /** 응시 인원 */
  participants: number;
  pastExam?: boolean;
  /** 학생 점수 — 학생 그래프에서만. 빠진 회차는 null (선을 끊는다) */
  mine?: number | null;
  mineRank?: { rank: number | null; total: number; excluded: boolean; attendance: string } | null;
}

function TrendTooltip({ active, payload, student }: any) {
  if (!active || !payload?.length) return null;
  const p: TrendPoint = payload[0].payload;
  return (
    <div style={tipBox}>
      <div style={{ fontWeight: 800, color: T.ink, marginBottom: 4 }}>
        {dayLabel(p.date)}
        {p.pastExam && <span style={{ color: T.muted, fontWeight: 600 }}> · 기출</span>}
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
      {p.best != null && p.worst != null && (
        <TipRow
          color={student ? BAND : T.primary}
          kind="band"
          value={`${p.worst}~${p.best}점`}
          label="최저~최고"
        />
      )}
      {!student && p.median != null && <TipRow value={`${p.median}점`} label="중앙값" />}
      <div style={{ marginTop: 3, color: T.muted }}>응시 {p.participants}명</div>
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

/**
 * 100점 환산 점수 추이.
 * student=false: 반 평균(남색) + 최저~최고 범위 — 반별 통계
 * student=true: 학생(남색 실선) + 반 평균(주황 점선) + 반 최저~최고(연한 범위)
 */
export const ScoreTrendChart = React.memo(function ScoreTrendChart({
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
