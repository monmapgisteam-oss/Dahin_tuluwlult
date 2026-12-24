"""Яндантай (зуухтай) байшин: агаарын бохирдлын эх үүсвэр.

Эх өгөгдлийн 813 «байшин»-гийн ихэнх нь хэмжээгээр таамаглагдсан (70 нь л «Амины орон сууц» гэж бичигдсэн).
3 см DSM дээр зуухны хоолой харагдахгүй (дээвэр тэгширсэн), тиймээс дараах дүрмээр нарийсгана:
  * 1–2 давхар (3+ давхар нь төв халаалт эсвэл тусдаа бойлертой байх магадлалтай)
  * суурийн талбай 40–200 м² (жижиг нь туслах, том нь үйлчилгээ/олон айл)
  * орон сууц, үйлчилгээ, нийтийн нэгж талбар дээрх байшинг хасна. Талбаргүй 81 байшин нь
    гэр хорооллын жирийн сууц (1–2 давхар, ~66 м²) тул оруулна.
Гэр бүгд зуухтай. Гаралт: web/public/data/stoves.json (барилгын bid, dwellings.json-ийн мөрийн индекс).
"""
import json
import geopandas as gpd
import numpy as np
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]; WEB = ROOT / "web/public/data"
P = json.loads((ROOT / "web/src/config/params.json").read_text(encoding="utf8"))
FLOORS_MAX, FP_MIN, FP_MAX, GROUPS = 2, P["pop"]["houseMinM2"], 200, ("ger", "amin", "none")

b = gpd.read_file(WEB / "buildings.geojson").to_crs(32648)
b["geometry"] = b.geometry.force_2d()
p = gpd.read_file(WEB / "parcels.geojson").to_crs(32648)[["pid", "grp", "geometry"]]
c = gpd.GeoDataFrame(b[["bid"]], geometry=b.geometry.centroid, crs=b.crs)
j = gpd.sjoin(c, p, how="left", predicate="within")
j = j[~j.index.duplicated()]
b["pgrp"] = j.grp.fillna("none").values

house = b.ug == "house"
stove = house & (b.floors.fillna(1) <= FLOORS_MAX) & b.fp.between(FP_MIN, FP_MAX) & b.pgrp.isin(GROUPS)

# dwellings.json: эхлээд өрхтэй барилгын төв (bid дараалал), дараа нь гэр (02_prepare)
dw = json.loads((WEB / "dwellings.json").read_text(encoding="utf8")); ci = dw["cols"].index
withHh = b[b.hh.fillna(0) > 0].sort_values("bid").reset_index(drop=True)
rows = dw["rows"]
assert sum(1 for r in rows if r[ci("kind")] != "ger") == len(withHh), "dwellings.json ба buildings.geojson зөрж байна"
ll = gpd.GeoSeries(withHh.geometry.centroid, crs=b.crs).to_crs(4326)
off = max(abs(ll.x.iloc[i] - rows[i][ci("lon")]) + abs(ll.y.iloc[i] - rows[i][ci("lat")]) for i in range(len(withHh)))
assert off < 5e-5, f"барилгын төв, суурьшлын цэг зөрж байна ({off})"
stoveBid = set(b.bid[stove].astype(int))
dwIdx = [i for i in range(len(withHh)) if int(withHh.bid.iloc[i]) in stoveBid and rows[i][ci("kind")] == "house"]

why = {
    "3+ давхар": int((house & (b.floors.fillna(1) > FLOORS_MAX)).sum()),
    f"<{FP_MIN} эсвэл >{FP_MAX} м²": int((house & ~b.fp.between(FP_MIN, FP_MAX)).sum()),
    "орон сууц/үйлчилгээний талбарт": int((house & ~b.pgrp.isin(GROUPS)).sum()),
}
out = {"rule": {"floorsMax": FLOORS_MAX, "fpMin": FP_MIN, "fpMax": FP_MAX, "parcels": list(GROUPS)},
       "houses": int(house.sum()), "stoves": len(dwIdx), "excluded": why,
       "bid": sorted(stoveBid), "dw": dwIdx}
(WEB / "stoves.json").write_text(json.dumps(out, ensure_ascii=False), encoding="utf8")
print("байшин", int(house.sum()), "→ яндантай", len(dwIdx), "| хасагдсан (давхцана):", why)
