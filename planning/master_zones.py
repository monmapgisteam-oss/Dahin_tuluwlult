"""Төлөвлөгөөний хэсгүүдийн нэр: газрын зурагт зураастай тэмдэглэгээгээр гарна → web/public/data/plan_zones.geojson

  python -B planning/master_zones.py        # master_web.py-ийн дараа

Албан ёсны бүсчлэл биш: зурсан төлөвлөгөөг байршил, гол зориулалтаар нь ялгасан нэр. Айл, га-г plans.geojson-оос бодно, хэсгүүд давхцахгүй.
"""
import json, sys

import geopandas as gpd, numpy as np, shapely as sh
from shapely.ops import unary_union

from lib import CRS, PLANS, ROOT

WEB = ROOT / "web/public/data"
box = sh.box
# Дарааллаар: эхэнд таарсан нь авна (EPSG:32648)
AREAS = [
    ("Төв талбайн бүс", "center", box(645935, 5309680, 646535, 5309995)),
    ("Сургууль, цэцэрлэгийн бүс", "school", box(645715, 5309995, 645950, 5310205)),
    ("Ойн амралтын бүс", "forest", sh.Polygon([(645770, 5310205), (645770, 5310480), (646120, 5310480), (646105, 5310335), (646178, 5310262), (646245, 5310195), (646405, 5310135), (646405, 5310055), (646330, 5309996), (645950, 5309996), (645950, 5310205)])),
    ("Нөхөж барих хэсэг", "infill", unary_union([box(644830, 5309600, 645935, 5310000), box(644830, 5310000, 645530, 5310235)])),
    ("Баруун орон сууцны бүс", "home", box(644400, 5310000, 645060, 5310800)),
    ("Дунд орон сууцны бүс", "home", box(645060, 5310000, 645770, 5310800)),
    ("Энгэрийн орон сууцны бүс", "home", box(645770, 5309995, 646585, 5310800)),
    ("Зүүн орон сууцны бүс", "home", box(646535, 5309500, 647000, 5310800)),
]


def main():
    f = gpd.read_file(WEB / "plans.geojson"); f = f[f.site == "A"].to_crs(CRS); out = []
    for p in PLANS:
        g = f[f.scen == p]; land = g[g.kind.isin(["lot", "green"])]; bld = g[(g.kind == "bld") & (g.role == "res")]; at = sh.point_on_surface(land.geometry.values); atb = sh.point_on_surface(bld.geometry.values); taken = sh.Polygon(); used = np.zeros(len(land), bool); usedb = np.zeros(len(bld), bool); no = 0
        for i, (name, kind, area) in enumerate(AREAS):
            last = i == len(AREAS) - 1; m = ~used & (last | sh.contains(area, at)); b = ~usedb & (last | sh.contains(area, atb)); used |= m; usedb |= b
            if not m.any(): continue
            no += 1; body = unary_union(land.geometry.values[m]); hh = float((bld.geometry.area.values[b] * (bld.floors.values[b] - bld.com.values[b])).sum()) * .75 / 60
            line = body.buffer(16).buffer(-12, join_style="round").simplify(1.5).difference(taken); taken = unary_union([taken, line.buffer(.5)]); parts = [sh.Polygon(q.exterior) for q in (line.geoms if hasattr(line, "geoms") else [line]) if q.area > 1500]; line = unary_union(parts); big = max(parts, key=lambda q: q.area); c = (646228., 5309850.) if kind == "center" else sh.maximum_inscribed_circle(big).coords[0]
            out.append(dict(scen=p, no=no, name=name, kind=kind, hh=round(hh), ha=round(body.area / 1e4, 1), c=c, geometry=line))
        assert used.all() and usedb.all(), p
    z = gpd.GeoDataFrame(out, crs=CRS); c = gpd.GeoSeries([sh.Point(q) for q in z.c], crs=CRS).to_crs(4326); z = z.drop(columns="c"); z["ax"], z["ay"] = c.x.round(6), c.y.round(6); z = z.to_crs(4326); z.geometry = sh.set_precision(z.geometry.values, 1e-6)
    (WEB / "plan_zones.geojson").write_text(z.to_json(drop_id=True, separators=(",", ":")), encoding="utf8"); print(z.pivot(index="name", columns="scen", values="hh").to_string(), "\n", z.groupby("scen")[["hh", "ha"]].sum())


if __name__ == "__main__": sys.stdout.reconfigure(encoding="utf8"); main()
