"use client";

import { P } from "@/lib/config";
import { nf } from "@/lib/format";
import { LAND_LABELS, type LandBudget, type LandGroup } from "@/lib/landBudget";
import { useApp } from "@/lib/store";
import { OK_MIN, SITE_T, DEFAULT_W, MODEL_IDS } from "@/lib/suit";
import type { LandChoice, SiteChoice } from "@/lib/siteSelection";
import { useSuitState } from "@/lib/suitStore";
import { Section } from "../ui";
import css from "./SitePanel.module.css";

export function LandSummary({ budget, filter, pick }: {
  budget: LandBudget; filter: SiteChoice | null; pick: (n: LandChoice) => void;
}) {
  const { screen, scen, setScen, go } = useApp();
  const [{ W, T }] = useSuitState();
  const changed = T !== SITE_T || MODEL_IDS.some(m => W[m] !== DEFAULT_W[m]);
  const hints = [`≤ ${screen.cap} давхар`, "Эрх, хил, барилга", "Эрх шалгах", "Нөөц"];
  function row(i: LandGroup) {
    return <button type="button" className={css.landRow} aria-pressed={filter === i}
      onClick={() => pick(i)} title="Газрын зурагт харах">
      <span>{LAND_LABELS[i]}</span><small>{hints[i]}</small><b>{nf(budget.groups[i], 2)} га</b>
    </button>;
  }
  return <Section title="Төлөвлөх талбар" right={
    <span className={css.hint}>≥{OK_MIN} оноо · налуу &lt;{P.scenario.slopeNoBuild}%</span>}>
    <div className={css.rows}>
      {row(0)}
      {row(1)}
      <button className={css.landRow} type="button" aria-pressed={filter === "potential"}
        onClick={() => pick("potential")} title="Боломжит болон нягтлах талбарыг зурагт харах">
        <span>Нягтлах талбарыг нэмбэл</span><b>{nf(budget.potential, 2)} га</b>
      </button>
    </div>
    <details className={css.fold}>
      <summary>Бусад ба нөөц газар<span>{nf(budget.groups[2] + budget.groups[3], 2)} га</span></summary>
      <div className={css.other}>{row(2)}{row(3)}</div>
    </details>
    <div className={css.actions}>
      <label><input type="checkbox" checked={scen.useVacant} onChange={e => setScen({ ...scen, useVacant: e.target.checked })} />
        Нөөц газрыг төлөвлөлтөд оруулах</label>
      <button type="button" className="xlink" onClick={() => go("scenario")}>Хувилбар →</button>
    </div>
    {changed && <div className="suitSrc">Хувилбарын суурь · Анхны жин · Т{SITE_T}</div>}
  </Section>;
}
