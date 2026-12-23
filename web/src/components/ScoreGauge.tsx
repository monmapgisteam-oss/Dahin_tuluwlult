import type { CSSProperties } from "react";
import { nf } from "@/lib/format";
import { scoreColor, scoreLabel } from "@/lib/score";
import { HBars, type Bar } from "./ui";
import styles from "./ScoreGauge.module.css";

type Props = {
  score: number | null;
  groups: Pick<Bar, "key" | "label" | "value" | "active">[];
  onPick?: (key: string) => void;
  colorOf?: (value: number | null) => string;
};

const sweep = 260;
const ticks = 40;

export default function ScoreGauge({ score, groups, onPick, colorOf = scoreColor }: Props) {
  const fraction = Math.min(1, Math.max(0, (score ?? 0) / 100));
  const grade = scoreLabel(score);
  const badgeWidth = grade.length > 9 ? 102 : grade.length > 4 ? 80 : 52;
  return (
    <div className={styles.chart}>
      <svg className={styles.dial} viewBox="0 0 180 158" role="img"
        aria-label={score == null ? grade : `100 онооноос ${nf(score)} · ${grade}`}
        style={{ "--score": colorOf(score) } as CSSProperties}>
        <g transform="rotate(140 90 87)" fill="none" strokeWidth="12" strokeLinecap="round">
          <circle cx="90" cy="87" r="70" pathLength="360" stroke="var(--track)" strokeDasharray={`${sweep} 360`} />
          {fraction > 0 && <circle cx="90" cy="87" r="70" pathLength="360" stroke="var(--arc)" strokeDasharray={`${fraction * sweep} 360`} />}
          <g strokeWidth="1.3" strokeLinecap="butt">
            {Array.from({ length: ticks + 1 }, (_, i) => (
              <path key={i} d={`M147 87h${i % 5 ? 3 : 6}`} transform={`rotate(${i * sweep / ticks} 90 87)`}
                stroke={i < fraction * ticks ? "var(--arc)" : "var(--ink-3)"} opacity=".7" />
            ))}
          </g>
        </g>
        <g textAnchor="middle">
          <text x="90" y="91" fontSize="28" fontWeight="600" fill="var(--ink)">{nf(score)}</text>
          <text x="90" y="110" fontSize="12" fontWeight="500" fill="var(--ink-2)">100 онооноос</text>
          <rect x={90 - badgeWidth / 2} y="128" width={badgeWidth} height="26" rx="13" fill="var(--score)" opacity=".16" />
          <text x="90" y="145" fontSize="12.5" fontWeight="600" fill="var(--grade)">{grade}</text>
        </g>
      </svg>
      <HBars max={100} onPick={onPick} rows={groups.map((g) => ({
        ...g, color: colorOf(g.value), display: nf(g.value),
      }))} />
    </div>
  );
}
