"""Extract only the budget aggregates used by the local project from one Selbe snapshot."""
import json
from pathlib import Path
import re
import sys


def main(src):
    rows = [r["attributes"] for r in json.loads(src.read_bytes())["features"]]
    ids = {r["OBJECTID"]: r for r in rows}
    assert len(ids) == len(rows)
    clearance = [r for r in rows if str(r["bagts_tuvshin1"]) == "6"]
    assert {r["OBJECTID"] for r in clearance} == {74, 75, 76, 77}

    def seats(label, indices):
        selected = [ids[n] for n in indices]
        assert all(label in r["ajil_uilchilgee"] for r in selected)
        amounts = [re.search(r"([0-9,]+) хүүхдийн", r["ajil_uilchilgee"]) for r in selected]
        assert all(amounts)
        return {"n": len(selected), "seats": sum(int(m[1].replace(",", "")) for m in amounts),
                "budget": sum(r["ho_dun_geree"] for r in selected)}

    # Count each type in combined lines. Item 18 is separate foundation work.
    packages = [ids[n] for n in range(11, 18)]
    homes = 0
    for row in packages:
        matches = re.findall(r"(\d+) айлын орон сууц (\d+) блок", row["ajil_uilchilgee"])
        assert matches and len(matches) == row["ajil_uilchilgee"].count("блок")
        homes += sum(int(units)*int(blocks) for units, blocks in matches)
    result = {"snapshot": src.name, "field": "ho_dun_geree",
              "housing": {"n": len(packages), "homes": homes, "budget": sum(r["ho_dun_geree"] for r in packages)},
              "clearance": [{"id": n, "label": ids[n]["ajil_uilchilgee"],
                             "budget": ids[n]["ho_dun_geree"], "contract": ids[n].get("geree_dun") or None}
                            for n in (74, 75, 76, 77)],
              "school": seats("сургууль", range(60, 63)), "kinder": seats("цэцэрлэг", range(63, 68))}
    out = Path(__file__).resolve().parents[1] / "web/src/config/selbe.json"
    out.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf8")
    print("Selbe budget, MNT", sum(r["budget"] for r in result["clearance"]))


if __name__ == "__main__":
    main(Path(sys.argv[1]) if len(sys.argv) > 1 else Path("I:/Selbe/Selbe_cashflow_backup/Cashflow_0909-20260909-163326.json"))
