// Small SVG charts for the performance pages: stacked (or single, signed) bars and multi-series lines.
// Thin marks, recessive grid, one y-axis, a legend for 2+ series, a hover readout for every point, and
// a table view for each chart (some series colors are light, so the numbers are always reachable).
import { useEffect, useRef, useState, type ReactNode } from "react";

export interface Series {
  key: string;
  label: string;
  color: string; // CSS color, e.g. "var(--s1)"
  values: (number | null)[];
}

function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(640);
  useEffect(() => {
    if (!ref.current || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(260, Math.round(e.contentRect.width))));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return { ref, w };
}

// Round numbers for gridlines.
function ticks(min: number, max: number, n = 4) {
  if (min === max) max = min + 1;
  const raw = (max - min) / n;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map((k) => k * mag).find((s) => s >= raw) ?? raw;
  const lo = Math.floor(min / step) * step;
  const hi = Math.ceil(max / step) * step;
  const out: number[] = [];
  for (let v = lo; v <= hi + step / 2; v += step) out.push(Math.round(v * 1e6) / 1e6);
  return out;
}

const monthShort = (ymStr: string, i: number, all: string[]) => {
  const d = new Date(Number(ymStr.slice(0, 4)), Number(ymStr.slice(5, 7)) - 1, 1);
  const m = d.toLocaleDateString("en-US", { month: "short" });
  return i === 0 || ymStr.endsWith("-01") || all.length <= 1 ? `${m} ’${ymStr.slice(2, 4)}` : m;
};

function Legend({ series }: { series: Series[] }) {
  if (series.length < 2) return null;
  return (
    <ul className="chart-legend">
      {series.map((s) => (
        <li key={s.key}>
          <span className="swatch" style={{ background: s.color }} aria-hidden="true" />
          {s.label}
        </li>
      ))}
    </ul>
  );
}

export function ChartTable({ labels, series, format, total }: { labels: string[]; series: Series[]; format: (v: number) => string; total?: boolean }) {
  return (
    <details className="chart-table">
      <summary>Show the numbers</summary>
      <div className="tbl-wrap">
        <table className="tbl">
          <thead>
            <tr>
              <th>Month</th>
              {series.map((s) => (
                <th key={s.key} className="n">{s.label}</th>
              ))}
              {total && <th className="n">Total</th>}
            </tr>
          </thead>
          <tbody>
            {labels.map((l, i) => (
              <tr key={l}>
                <td>{monthShort(l, 0, labels)}</td>
                {series.map((s) => (
                  <td key={s.key} className="n">{s.values[i] === null ? "—" : format(s.values[i]!)}</td>
                ))}
                {total && <td className="n">{format(series.reduce((a, s) => a + (s.values[i] ?? 0), 0))}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

interface Frame {
  labels: string[];
  series: Series[];
  format: (v: number) => string;
  axisFormat?: (v: number) => string;
  height?: number;
  caption?: ReactNode;
}

function useHover() {
  const [hover, setHover] = useState<number | null>(null);
  return { hover, setHover };
}

// Bars, stacked when there are several series. Negative values stack below zero.
export function BarChart({ labels, series, format, axisFormat = format, height = 240, caption, total = true }: Frame & { total?: boolean }) {
  const { ref, w } = useWidth();
  const { hover, setHover } = useHover();
  const padL = 56, padR = 8, padT = 10, padB = 26;
  const n = labels.length;
  const pos = labels.map((_, i) => series.reduce((s, x) => s + Math.max(0, x.values[i] ?? 0), 0));
  const neg = labels.map((_, i) => series.reduce((s, x) => s + Math.min(0, x.values[i] ?? 0), 0));
  const t = ticks(Math.min(0, ...neg), Math.max(0, ...pos));
  const y0 = t[0], y1 = t[t.length - 1];
  const H = height, plotH = H - padT - padB, plotW = w - padL - padR;
  const y = (v: number) => padT + plotH - ((v - y0) / (y1 - y0)) * plotH;
  const slot = plotW / Math.max(1, n);
  const bw = Math.max(3, Math.min(28, slot * 0.6));
  const every = Math.ceil(n / Math.max(1, Math.floor(plotW / 54)));

  const bars: ReactNode[] = [];
  labels.forEach((_, i) => {
    let up = 0, down = 0;
    const cx = padL + slot * i + slot / 2;
    const segs = series.map((s) => ({ s, v: s.values[i] ?? 0 })).filter((x) => x.v !== 0);
    const topPos = [...segs].reverse().find((x) => x.v > 0)?.s.key;
    const topNeg = [...segs].reverse().find((x) => x.v < 0)?.s.key;
    for (const { s, v } of segs) {
      const from = v > 0 ? up : down;
      const to = from + v;
      if (v > 0) up = to;
      else down = to;
      const yA = y(Math.max(from, to)), yB = y(Math.min(from, to));
      const h = Math.max(0, yB - yA - (segs.length > 1 ? 2 : 0)); // 2px surface gap between segments
      const isEnd = v > 0 ? s.key === topPos : s.key === topNeg;
      const r = isEnd ? Math.min(4, bw / 2, h) : 0;
      const x = cx - bw / 2;
      const top = v > 0 ? yA : yA + (segs.length > 1 ? 2 : 0);
      // Round only the data end (top of positive, bottom of negative); the baseline end stays square.
      const d =
        v > 0
          ? `M${x},${top + h} V${top + r} Q${x},${top} ${x + r},${top} H${x + bw - r} Q${x + bw},${top} ${x + bw},${top + r} V${top + h} Z`
          : `M${x},${top} V${top + h - r} Q${x},${top + h} ${x + r},${top + h} H${x + bw - r} Q${x + bw},${top + h} ${x + bw},${top + h - r} V${top} Z`;
      bars.push(<path key={`${i}-${s.key}`} d={d} fill={s.color} opacity={hover === null || hover === i ? 1 : 0.45} />);
    }
  });

  return (
    <figure className="chart">
      <Legend series={series} />
      <div className="chart-plot" ref={ref}>
        <svg width={w} height={H} role="img" aria-label={typeof caption === "string" ? caption : "Chart"} onPointerLeave={() => setHover(null)}
          onPointerMove={(e) => {
            const box = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
            const i = Math.floor((e.clientX - box.left - padL) / slot);
            setHover(i >= 0 && i < n ? i : null);
          }}>
          {t.map((v) => (
            <g key={v}>
              <line x1={padL} x2={w - padR} y1={y(v)} y2={y(v)} className={v === 0 ? "axis-zero" : "grid"} />
              <text x={padL - 6} y={y(v) + 4} className="tick" textAnchor="end">{axisFormat(v)}</text>
            </g>
          ))}
          {bars}
          {labels.map((l, i) =>
            i % every === 0 ? (
              <text key={l} x={padL + slot * i + slot / 2} y={H - 8} className="tick" textAnchor="middle">{monthShort(l, i, labels)}</text>
            ) : null,
          )}
        </svg>
        {hover !== null && (
          <Tip x={padL + slot * hover + slot / 2} w={w} title={monthShort(labels[hover], 0, labels)}>
            {series.map((s) => (
              <div key={s.key} className="tip-row">
                <span className="swatch" style={{ background: s.color }} />
                <b>{s.values[hover] === null ? "—" : format(s.values[hover]!)}</b> <span>{s.label}</span>
              </div>
            ))}
            {total && series.length > 1 && (
              <div className="tip-row tip-total"><b>{format(series.reduce((a, s) => a + (s.values[hover] ?? 0), 0))}</b> <span>Total</span></div>
            )}
          </Tip>
        )}
      </div>
      {caption && <figcaption>{caption}</figcaption>}
      <ChartTable labels={labels} series={series} format={format} total={total && series.length > 1} />
    </figure>
  );
}

// Lines on one shared scale. Gaps where a value is missing.
export function LineChart({ labels, series, format, axisFormat = format, height = 220, caption, band }: Frame & { band?: { from: number; to: number; label: string } }) {
  const { ref, w } = useWidth();
  const { hover, setHover } = useHover();
  const padL = 52, padR = 10, padT = 10, padB = 26;
  const n = labels.length;
  const vals = series.flatMap((s) => s.values.filter((v): v is number => v !== null));
  const t = ticks(Math.min(0, ...vals, band?.from ?? 0), Math.max(...vals, band?.to ?? 0, 0.0001));
  const y0 = t[0], y1 = t[t.length - 1];
  const H = height, plotH = H - padT - padB, plotW = w - padL - padR;
  const x = (i: number) => padL + (n <= 1 ? plotW / 2 : (plotW * i) / (n - 1));
  const y = (v: number) => padT + plotH - ((v - y0) / (y1 - y0)) * plotH;
  const every = Math.ceil(n / Math.max(1, Math.floor(plotW / 54)));

  const path = (s: Series) => {
    let d = "", pen = false;
    s.values.forEach((v, i) => {
      if (v === null) {
        pen = false;
        return;
      }
      d += `${pen ? "L" : "M"}${x(i)},${y(v)} `;
      pen = true;
    });
    return d;
  };

  return (
    <figure className="chart">
      <Legend series={series} />
      <div className="chart-plot" ref={ref}>
        <svg width={w} height={H} role="img" aria-label={typeof caption === "string" ? caption : "Chart"} onPointerLeave={() => setHover(null)}
          onPointerMove={(e) => {
            const box = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
            const i = n <= 1 ? 0 : Math.round(((e.clientX - box.left - padL) / plotW) * (n - 1));
            setHover(i >= 0 && i < n ? i : null);
          }}>
          {band && (
            <g>
              <rect x={padL} width={plotW} y={y(band.to)} height={Math.max(0, y(band.from) - y(band.to))} className="band" />
              <text x={w - padR - 4} y={y(band.to) - 4} className="tick" textAnchor="end">{band.label}</text>
            </g>
          )}
          {t.map((v) => (
            <g key={v}>
              <line x1={padL} x2={w - padR} y1={y(v)} y2={y(v)} className={v === 0 ? "axis-zero" : "grid"} />
              <text x={padL - 6} y={y(v) + 4} className="tick" textAnchor="end">{axisFormat(v)}</text>
            </g>
          ))}
          {series.map((s) => (
            <path key={s.key} d={path(s)} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
          ))}
          {/* Lone points (a value with no neighbours) still need a mark. */}
          {series.map((s) =>
            s.values.map((v, i) =>
              v !== null && (s.values[i - 1] ?? null) === null && (s.values[i + 1] ?? null) === null ? (
                <circle key={`${s.key}${i}`} cx={x(i)} cy={y(v)} r={4} fill={s.color} />
              ) : null,
            ),
          )}
          {hover !== null && (
            <g>
              <line x1={x(hover)} x2={x(hover)} y1={padT} y2={padT + plotH} className="crosshair" />
              {series.map((s) =>
                s.values[hover] !== null ? <circle key={s.key} cx={x(hover)} cy={y(s.values[hover]!)} r={5} fill={s.color} className="hover-dot" /> : null,
              )}
            </g>
          )}
          {labels.map((l, i) =>
            i % every === 0 ? (
              <text key={l} x={x(i)} y={H - 8} className="tick" textAnchor="middle">{monthShort(l, i, labels)}</text>
            ) : null,
          )}
        </svg>
        {hover !== null && (
          <Tip x={x(hover)} w={w} title={monthShort(labels[hover], 0, labels)}>
            {series.map((s) => (
              <div key={s.key} className="tip-row">
                <span className="swatch" style={{ background: s.color }} />
                <b>{s.values[hover] === null ? "—" : format(s.values[hover]!)}</b> <span>{s.label}</span>
              </div>
            ))}
          </Tip>
        )}
      </div>
      {caption && <figcaption>{caption}</figcaption>}
      <ChartTable labels={labels} series={series} format={format} />
    </figure>
  );
}

function Tip({ x, w, title, children }: { x: number; w: number; title: string; children: ReactNode }) {
  const left = x > w * 0.6;
  return (
    <div className="chart-tip" style={left ? { right: w - x + 12 } : { left: x + 12 }} role="status">
      <div className="tip-title">{title}</div>
      {children}
    </div>
  );
}
