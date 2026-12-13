"use client";

import { useState } from "react";
import { ChartTooltip, HaloLabel, Legend, XLabel, YGrid } from "@/components/charts/primitives";
import { useChartKeyboard, useElementWidth } from "@/components/charts/hooks";
import { linear, niceScale } from "@/components/charts/scale";
import { Segmented } from "@/components/ui/segmented";
import { TYPE_COLOR, TYPE_LABEL, TYPE_ORDER } from "../labels";
import type { Week } from "../types";

const H = 240;
const PAD = { top: 20, right: 8, bottom: 28, left: 40 };
const GAP = 2; // between stacked segments

function weekLabel(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", timeZone: "UTC" });
}

function total(w: Week): number {
  return TYPE_ORDER.reduce((s, t) => s + (w.counts[t] ?? 0), 0);
}

// intScale is niceScale with whole-number steps: counts are never fractional.
function intScale(max: number) {
  const s = niceScale(0, Math.max(max, 4), 4);
  return { ...s, ticks: s.ticks.filter((t) => Number.isInteger(t)) };
}

function Chart({ weeks }: { weeks: Week[] }) {
  const [ref, width] = useElementWidth<HTMLDivElement>();
  const { active, setActive, onKeyDown, onBlur } = useChartKeyboard(weeks.length);
  const max = Math.max(0, ...weeks.map(total));
  const scale = intScale(max);
  const y = linear([scale.min, scale.max], [H - PAD.bottom, PAD.top]);
  const plotW = Math.max(0, width - PAD.left - PAD.right);
  const step = weeks.length ? plotW / weeks.length : 0;
  const barW = Math.max(4, Math.min(48, step * 0.6));

  const tip = active != null ? weeks[active] : null;
  return (
    <div ref={ref} className="relative">
      {width > 0 && (
        <svg
          width={width}
          height={H}
          role="img"
          aria-label="Feedback received per week, by type"
          tabIndex={0}
          onKeyDown={onKeyDown}
          onBlur={onBlur}
          onMouseLeave={() => setActive(null)}
          className="outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <YGrid scale={scale} y={y} x0={PAD.left} x1={width - PAD.right} format={(v) => String(v)} />
          {weeks.map((w, i) => {
            const cx = PAD.left + step * i + step / 2;
            const x = Math.round(cx - barW / 2);
            let top = y(0);
            const segs = TYPE_ORDER.map((t) => {
              const n = w.counts[t] ?? 0;
              if (n === 0) return null;
              const h = y(0) - y(n);
              const seg = { t, y: top - h, h: Math.max(1, h - GAP) };
              top -= h;
              return seg;
            });
            const sum = total(w);
            return (
              <g key={w.weekStart} onMouseEnter={() => setActive(i)}>
                <rect x={PAD.left + step * i} y={PAD.top} width={step} height={H - PAD.top - PAD.bottom} fill="transparent" />
                {segs.map(
                  (s) =>
                    s && <rect key={s.t} x={x} y={s.y + GAP} width={barW} height={s.h} fill={TYPE_COLOR[s.t]} opacity={active == null || active === i ? 1 : 0.55} />,
                )}
                {sum > 0 && (
                  <HaloLabel x={cx} y={top - 4} fill="#1C1C1C">
                    {sum}
                  </HaloLabel>
                )}
                {(weeks.length <= 13 || i % 2 === 0) && (
                  <XLabel x={cx} y={H - 8}>
                    {weekLabel(w.weekStart)}
                  </XLabel>
                )}
              </g>
            );
          })}
        </svg>
      )}
      {tip && active != null && (
        <ChartTooltip
          x={PAD.left + step * (active + 1)}
          xLeft={PAD.left + step * active}
          top={PAD.top}
          width={width}
          title={`Week of ${weekLabel(tip.weekStart)}`}
          rows={TYPE_ORDER.map((t) => ({ label: TYPE_LABEL[t], value: String(tip.counts[t] ?? 0), color: TYPE_COLOR[t] }))}
          total={{ label: "Total", value: String(total(tip)) }}
        />
      )}
    </div>
  );
}

function Table({ weeks }: { weeks: Week[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-xs font-semibold tracking-wide text-tertiary-foreground uppercase">
            <th className="py-2 pr-4 font-semibold">Week of</th>
            {TYPE_ORDER.map((t) => (
              <th key={t} className="py-2 pr-4 text-right font-semibold">
                {TYPE_LABEL[t]}
              </th>
            ))}
            <th className="py-2 text-right font-semibold">Total</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {[...weeks].reverse().map((w) => (
            <tr key={w.weekStart}>
              <td className="py-2 pr-4">{weekLabel(w.weekStart)}</td>
              {TYPE_ORDER.map((t) => (
                <td key={t} className="py-2 pr-4 text-right tabular-nums">
                  {w.counts[t] ?? 0}
                </td>
              ))}
              <td className="py-2 text-right font-semibold tabular-nums">{total(w)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// WeeklyChart is feedback received per week stacked by type (Idea, Bug,
// Praise, Question from the bottom), with a Table view of the same numbers.
export function WeeklyChart({ weeks }: { weeks: Week[] }) {
  const [view, setView] = useState<"chart" | "table">("chart");
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Legend items={TYPE_ORDER.map((t) => ({ label: TYPE_LABEL[t], color: TYPE_COLOR[t] }))} />
        <Segmented
          label="View"
          value={view}
          onChange={setView}
          options={[
            { key: "chart", label: "Chart" },
            { key: "table", label: "Table" },
          ]}
        />
      </div>
      {view === "chart" ? <Chart weeks={weeks} /> : <Table weeks={weeks} />}
    </div>
  );
}

export function weeklyTotal(weeks: Week[], last = weeks.length): number {
  return weeks.slice(-last).reduce((s, w) => s + total(w), 0);
}
