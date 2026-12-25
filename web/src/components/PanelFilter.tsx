"use client";

import { CATS, HH, IND, SCORE_LEVELS, CURRENT_LEVELS, UTYPE } from "@/lib/config";
import { nf } from "@/lib/format";
import { useApp } from "@/lib/store";
import styles from "./PanelFilter.module.css";

const choices = {
  types: Object.entries(UTYPE).map(([key, { label, color }]) => ({ key, label, color })),
  homes: Object.entries(HH).map(([key, [label, color]]) => ({ key, label, color })),
  levels: SCORE_LEVELS.map(({ label, color }) => ({ key: label, label, color })),
};
type Group = keyof typeof choices;

export function PanelFilterToggle({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const { filters } = useApp();
  const active = Object.values(filters).some((keys) => keys.length > 0);
  return (
    <button className={styles.toggle} id="filter-toggle" aria-label="Газрын зургийн шүүлтүүр"
      title="Газрын зургийн шүүлтүүр" aria-expanded={open} aria-controls="map-filters"
      data-active={active} onClick={onToggle}>
      <svg viewBox="0 0 24 24" width="18" height="18" stroke="currentColor" strokeWidth="1.7" fill="none" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M3 4h18v2l-7 8v5l-4 2v-7L3 6Z" />
      </svg>
    </button>
  );
}

export function PanelFilter({ open, setOpen }: { open: boolean; setOpen: (open: boolean) => void }) {
  const { section, metric, vacantMap, rows, visibleRows, filters, toggleFilter, clearFilters, selected, setSelected } = useApp();
  const selectedRow = visibleRows.find((r) => r.blk === selected);
  const groups: [Group, string][] = [["types", "Кварталын төрөл"]];
  if (section === "overview" || section === "current" || section === "suit") groups.push(["homes", "Сууцны төрлөөр квартал шүүх"]);
  if (section === "current" || section === "assume") {
    const title = vacantMap ? "Барилгажаагүй газрын тохиромж" : CATS.find((c) => metric === "cat:" + c.key)?.short ?? IND[metric]?.short ?? "Нийт оноо";
    groups.push(["levels", "Үнэлгээ · " + title]);
  }
  const labels = groups.flatMap(([key]) => choices[key].filter((c) => filters[key].includes(c.key)).map((c) => c.label));

  return (
    <>
      {selectedRow && (
        <div className={styles.selected}>
          <div role="status">
            <div><strong>{selectedRow.name}</strong> · {UTYPE[selectedRow.utype]?.label}</div>
            <span>{nf(selectedRow.area_ha, 2)} га · {nf(selectedRow.hh)} өрх · {nf(selectedRow.pop)} хүн</span>
          </div>
          <button onClick={() => setSelected(null)} aria-label="Хэсгийн сонголт цуцлах" title="Кварталын сонголт цуцлах">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d="M6 6l12 12M6 18 18 6" />
            </svg>
          </button>
        </div>
      )}
      {(open || labels.length > 0) && (
        <div className={styles.summary}>
          {open ? <b>Газрын зураг шүүх</b> : (
            <button className={styles.active} onClick={() => setOpen(true)} title={labels.join(" · ")}>{labels.join(" · ")}</button>
          )}
          <span role="status">{visibleRows.length ? `${visibleRows.length} / ${rows.length} квартал` : "Тохирох квартал алга"}</span>
          <button className={styles.clear} aria-label="Шүүлтүүр цэвэрлэх" disabled={!labels.length} onClick={clearFilters}>Цэвэрлэх</button>
        </div>
      )}
      <div className={styles.drawer} id="map-filters" hidden={!open} onKeyDown={(e) => {
        if (e.key === "Escape") { setOpen(false); document.getElementById("filter-toggle")?.focus(); }
      }}>
        {open && <>
          {groups.map(([key, title]) => (
            <fieldset key={key}>
              <legend>{title}</legend>
              <div className={styles.options}>
                {choices[key].map((c, index) => (
                  <button key={c.key} aria-pressed={filters[key].includes(c.key)} onClick={() => toggleFilter(key, c.key)}>
                    <i style={{ background: key === "levels" && section === "current" ? CURRENT_LEVELS[index].color : c.color }} aria-hidden="true" />{c.label}
                  </button>
                ))}
              </div>
            </fieldset>
          ))}
          <select aria-label="Хэсэг сонгох" value={selectedRow?.blk ?? ""} disabled={!visibleRows.length}
            onChange={(e) => setSelected(e.target.value ? Number(e.target.value) : null)}>
            <option value="">Квартал сонгох</option>
            {[...visibleRows].sort((a, b) => a.name.localeCompare(b.name)).map((r) => (
              <option key={r.blk} value={r.blk}>{r.name} · {UTYPE[r.utype]?.label} · {nf(r.area_ha, 2)} га</option>
            ))}
          </select>
        </>}
      </div>
    </>
  );
}
