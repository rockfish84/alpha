"use client";

import React, { useMemo } from "react";
import { parseMath, type MathNode } from "@/lib/math-format";

const fracBox: React.CSSProperties = {
  display: "inline-flex",
  flexDirection: "column",
  alignItems: "stretch",
  verticalAlign: "middle",
  textAlign: "center",
  fontSize: "0.82em",
  lineHeight: 1.12,
  margin: "0 0.12em",
};

function Nodes({ nodes }: { nodes: MathNode[] }) {
  return (
    <>
      {nodes.map((n, i) => {
        if (n.k === "text") return <React.Fragment key={i}>{n.v}</React.Fragment>;
        if (n.k === "sup") {
          return (
            <sup key={i} style={{ fontSize: "0.72em", lineHeight: 0, verticalAlign: "0.5em" }}>
              <Nodes nodes={n.c} />
            </sup>
          );
        }
        if (n.k === "sub") {
          return (
            <sub key={i} style={{ fontSize: "0.72em", lineHeight: 0, verticalAlign: "-0.28em" }}>
              <Nodes nodes={n.c} />
            </sub>
          );
        }
        return (
          <span key={i} style={fracBox}>
            <span style={{ padding: "0 0.15em" }}>
              <Nodes nodes={n.n} />
            </span>
            <span style={{ padding: "0 0.15em", borderTop: "1.5px solid currentColor" }}>
              <Nodes nodes={n.d} />
            </span>
          </span>
        );
      })}
    </>
  );
}

/** 답을 수식 모양으로 보여 준다. 3/4 → 쌓인 분수, x^8 · x⁸ → 지수, log_3 · log₃ → 아래 첨자. */
export function MathText({ text, style }: { text: string; style?: React.CSSProperties }) {
  const nodes = useMemo(() => parseMath(text), [text]);
  return (
    <span style={style}>
      <Nodes nodes={nodes} />
    </span>
  );
}
