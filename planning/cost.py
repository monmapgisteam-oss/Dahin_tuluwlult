"""Өртөг: бусад хэрэгслийн бодит тоо хэмжээ × системийн нэгж үнэ, мэдрэмж, алдагдалгүй борлуулах үнэ.

  python -B planning/cost.py --plan soft --site A --run <ажил> [--share 35] [--housing 1000] [--price 1160]

Тооцооны дараалал
  1. Нэгж үнэ: web/src/lib/cost.ts (бүгд ТААМАГЛАЛ). Үнэ байхгүй зүйлд үнэ зохиохгүй, «үнэ хэрэгтэй» хүснэгтэд тоо хэмжээг нь бичнэ.
  2. Нэг хувилбарыг хоёр аргаар: вэбийн арга (шугам бүрийн урт = шинэ гудамжны урт) ба хэрэгслүүдийн татсан сүлжээний бодит урт.
  3. Мэдрэмж: эх сурвалжтай өөр утгыг нэг нэгээр нь тавьж нийт дүн, үр дүн, алдагдалгүй үнэ хэрхэн өөрчлөгдөхийг харуулна.
Ус, бохир, дулаан, цахилгаан, инженерийн бэлтгэлийн дараа ажиллуулна (run.py --all дарааллыг өөрөө барина).
"""
import math

from clearance import prices
from lib import NET_RATIO, Report, fmt, latest, main

OPTIONS = [("share", 0., "тэндээ баригдах байр авах өрхийн хувь (0 = cost.ts)"), ("housing", 0., "орон сууцны барилгын үнэ, $/м² (0 = cost.ts)"),
           ("price", 0., "орон сууцны борлуулах үнэ, $/м² (0 = cost.ts)"), ("branch", .5, "барилгын холболтын 1 м-ийн үнэ, гол шугамынхад харьцуулсан")]
NAME = {"water": "Ус", "sewer": "Бохир", "heat": "Дулаан", "power": "Цахилгаан", "storm": "Борооны ус"}
# шугам → (хэрэгсэл, гол шугамын тоо хэмжээний түлхүүрийн эхлэл, барилгын холболтын түлхүүр)
NETS = {"water": ("water", ("water_dn",), ("water_house",)), "sewer": ("water", ("sewer_dn",), ("sewer_house",)), "heat": ("heat", ("heat_dn", "heat_link"), ("heat_house",)),
        "power": ("power", ("trench",), ()), "storm": ("prep", ("storm_dn",), ())}
GROUP = {"build": "Орон сууц, үйлчилгээний барилга", "social": "Сургууль, цэцэрлэг", "road": "Гудамж", "utility": "Инженерийн шугам сүлжээ", "green": "Ногоон байгууламж",
         "parking": "Авто зогсоол", "prep": "Газар шорооны ажил"}
OF = {"gfaRes": "build", "gfaCom": "build", "kinderSeat": "social", "schoolSeat": "social", "roadPerimeter": "road", "roadCollector": "road", "roadLocal": "road", "roadInner": "road",
      "parkHa": "green", "yardHa": "green", "corridorHa": "green", "stall": "parking", "stallUnder": "parking", "earth": "prep", **{k: "utility" for k in NETS}}


def scheme(p, c):
    """web/src/lib/model.ts scenQty, scenFin-тэй ижил тоо хэмжээ."""
    b, ha, len_ = p.bld, p.green.groupby("role").area.sum() / 1e4, p.streets.length.groupby(p.streets.cls).sum() / 1000
    g, s = (lambda k: float(ha.get(k, 0))), (lambda k: float(len_.get(k, 0)))
    under = {"super": c["underSuper"], "hybrid": (c["underSoft"] + c["underSuper"]) / 2}.get(p.scen, c["underSoft"]) / 100
    stalls = math.ceil(p.hh * c["stallPerHh"]); deep = round(stalls * under); km = float(p.streets.length.sum() / 1000)
    steep = p.par["scenario"]["slopeNoBuild"]
    return {"gfaRes": float(b.gfa_res.sum()), "gfaCom": float(b.gfa_com.sum()), "kinderSeat": int(b.seats[b.role == "kinder"].sum()), "schoolSeat": int(b.seats[b.role == "school"].sum()),
            "roadPerimeter": s("perimeter"), "roadCollector": s("collector"), "roadLocal": s("local") + s("link") + s("access"), "roadInner": s("inner"),
            "parkHa": g("park") + g("slope") * .3, "yardHa": g("court") + g("yard") + g("pocket"), "corridorHa": g("corridor"),
            "stall": stalls - deep, "stallUnder": deep, "earth": float((p.lots.area * p.lots.slope.clip(upper=steep) / 100).sum() * c["terraceM"]), **{k: km for k in NETS}}


def clearing(p):
    """web/src/lib/clearance.ts planReloc-той ижил тоо хэмжээ."""
    P, b = p.gone["p"], p.gone["b"]
    P = P[P.grp.isin(["ger", "amin"])]; own = float(P.area[P.right == "өмчлөх"].sum()); house = b[b.ug == "house"]
    return {"own": own, "poss": float(P.area.sum()) - own, "two": float(P.area[P.pid.isin(house.pid[house.floors >= 2])].sum()), "house": float(house.gfa.sum()),
            "aux": float(b.gfa[b.ug == "aux"].sum()), "ger": len(p.gone["g"]), "parcels": len(P), "hh": len(house) + len(p.gone["g"])}


def money(q, z, u, c):
    """Тоо хэмжээ → ам.доллар. perParcel өгвөл газар, байшингийн олговрыг нэг талбарын дүнгээр солино."""
    cash, swap = 1 - c["inKindShare"] / 100, z["hh"] * c["inKindShare"] / 100
    comp = (z["own"] * u["landOwn"] + z["poss"] * u["landPoss"] + z["two"] * u["land2F"] + z["house"] * u["house"]) if "perParcel" not in c else z["parcels"] * c["perParcel"]
    reloc = (comp * cash + z["aux"] * u["aux"] + z["ger"] * u["ger"] + z["parcels"] * u["yard"] + swap * c["rentMonths"] * u["rent"]
             + (z["house"] + z["aux"]) * u["demo"]) * (1 + c["admin"] / 100)
    part = dict.fromkeys(GROUP, 0.)
    for k, v in q.items(): part[OF[k]] += v * u[k]
    k = (1 + c["cont"] / 100) * (1 + c["soft"] / 100)
    build = sum(part.values()) * k; public = (sum(part.values()) - part["build"] - part["parking"]) * k
    sell = max(0., q["gfaRes"] * NET_RATIO - swap * c["inKindM2"])
    other = q["gfaCom"] * NET_RATIO * c["priceCom"] + q["stallUnder"] * c["priceStall"]
    total = build + reloc
    return {"part": part, "extra": build - sum(part.values()), "reloc": reloc, "comp": comp, "total": total, "public": public, "sell": sell, "revenue": sell * c["priceRes"] + other,
            "even": (total - other) / sell, "evenPrivate": (total - public - other) / sell}


def build(p, run, share=0., housing=0., price=0., branch=.5):
    u, c = prices()
    if share: c["inKindShare"] = share
    if housing: u["gfaRes"] = housing
    if price: c["priceRes"] = price
    R = Report(p, "cost", "Өртөг", {"share": share, "housing": housing, "price": price, "branch": branch})
    q0, z = scheme(p, c), clearing(p); q, rows, missing, left = dict(q0), [], [], []
    bn = lambda usd: usd * c["rate"] / 1e9                                                 # тэрбум төгрөг
    for k, (dom, mains, house) in NETS.items():
        d = latest(run, p.key, dom)
        n = {x["key"]: x for x in d["quantities"]} if d else {}
        a, h = (sum(x["amount"] or 0 for key, x in n.items() if key.startswith(ks) and x["unit"] == "м") / 1000 if ks else 0. for ks in (mains, house))
        if a:
            q[k] = a + h * branch; rows.append([NAME[k], q0[k], a, h, bn(q0[k] * u[k]), bn(q[k] * u[k]), q[k] / q0[k]])
        else:
            missing.append(NAME[k])
    d = latest(run, p.key, "prep"); cut = next((x["amount"] for x in d["quantities"] if x["key"] == "cut"), None) if d else None
    if cut: q["earth"] = cut                                                               # барилгын талбайн ухалт, газар дээр нь дүүргэнэ
    for dom in ("transport", "prep", "water", "heat", "power", "corridor", "green", "social"):
        if d := latest(run, p.key, dom):
            left += [[d["title"], x["label"], x["amount"], x["unit"]] for x in d["quantities"]
                     if x["amount"] and not any(dom == n[0] and x["key"].startswith(n[1] + n[2]) for n in NETS.values()) and not (dom == "prep" and x["key"] in ("cut", "fill")) and dom != "social"]
    A, B = money(q0, z, u, c), money(q, z, u, c)

    R.kpi("total", "Нийт зардал", bn(B["total"]), "тэрбум ₮", f"вэбийн хялбаршуулсан аргаар {fmt(bn(A['total']))}")
    R.kpi("per_hh", "Нэг шинэ өрхөд ногдох", B["total"] * c["rate"] / p.hh / 1e6, "сая ₮"); R.kpi("per_m2", "Нэг м² барилгад ногдох", B["total"] / float(p.bld.gfa.sum()), "$/м²")
    R.kpi("utility", "Шугам сүлжээ", bn(B["part"]["utility"]), "тэрбум ₮", f"вэбийн аргаар {fmt(bn(A['part']['utility']))}")
    R.kpi("reloc", "Газар чөлөөлөлт, нүүлгэлт", bn(B["reloc"]), "тэрбум ₮", f"{fmt(z['parcels'])} нэгж талбар, {fmt(z['hh'])} өрх; {fmt(c['inKindShare'])} % нь байраар солино гэж үзсэн")
    R.kpi("public", "Нийтийн дэд бүтэц, нийгмийн байгууламж", bn(B["public"]), "тэрбум ₮", "гудамж, шугам, сургууль, цэцэрлэг, ногоон, газар шороо")
    R.kpi("even", "Алдагдалгүй байх борлуулах үнэ", B["even"], "$/м²", f"системийн борлуулах үнэ {fmt(c['priceRes'])}")
    R.kpi("even_private", "Мөн, нийтийн дэд бүтцийг улс, нийслэл барьбал", B["evenPrivate"], "$/м²")
    R.kpi("net", "Орлогоос зардлыг хассан дүн", bn(B["revenue"] - B["total"]), "тэрбум ₮")

    # Мэдрэмж: нэг удаад нэг утга
    def case(name, src, uu=None, cc=None, qq=None):
        r = money({**q, **(qq or {})}, z, {**u, **(uu or {})}, {**c, **(cc or {})})
        return [name, bn(r["total"]), 100 * (r["total"] / B["total"] - 1), r["even"], bn(r["revenue"] - r["total"]), src]
    under = q["stall"] + q["stallUnder"]
    cases = [case("Орон сууцны барилга 1,000 $/м²", "b.green.ub_greencut", uu={"gfaRes": 1000.}),
             case("Нэг талбарын бэлэн олговор 205 сая ₮", "b.clearance.ub-selbe", cc={"perParcel": 205e6 / c["rate"]}),
             case("Байраар солих өрх 35 %", "b.clearance.ub-willing", cc={"inKindShare": 35.}),
             case("Борлуулах үнэ 4 сая ₮/м²", "b.clearance.ub-selbe", cc={"priceRes": 4e6 / c["rate"]}),
             case("Түр суурьшил 36 сар", "b.clearance.ub-selbe", cc={"rentMonths": 36.}),
             case("Бүх зогсоол ил", "", qq={"stall": under, "stallUnder": 0}),
             case("Шугам сүлжээ вэбийн аргаар", "", qq={k: q0[k] for k in NETS})]
    both = case("Барилга 1,000 $/м², борлуулах үнэ 4 сая ₮/м² зэрэг", "дээрх хоёр эх сурвалж", uu={"gfaRes": 1000.}, cc={"priceRes": 4e6 / c["rate"]})
    R.table("cases", "Мэдрэмж: нэг утгыг өөрчлөхөд", ["Өөрчлөлт", "Нийт, тэрбум ₮", "Зөрүү, %", "Алдагдалгүй үнэ, $/м²", "Орлого − зардал, тэрбум ₮", "Эх сурвалж"], cases + [both])
    if rows:
        R.table("nets", "Шугам сүлжээ: вэбийн арга ба татсан сүлжээ", ["Шугам", "Вэбийн урт, км", "Гол шугам, км", "Барилгын холболт, км", "Вэбийн дүн, тэрбум ₮", "Шинэ дүн, тэрбум ₮", "Харьцаа"], rows)
    R.table("parts", "Зардлын бүтэц, тэрбум ₮", ["Бүлэг", "Вэбийн арга", "Бодит тоо хэмжээгээр", "Эзлэх хувь"],
            [[GROUP[k], bn(A["part"][k]), bn(B["part"][k]), 100 * B["part"][k] / B["total"]] for k in GROUP]
            + [["Гэнэтийн зардал, зураг төсөл", bn(A["extra"]), bn(B["extra"]), 100 * B["extra"] / B["total"]], ["Газар чөлөөлөлт, нүүлгэлт", bn(A["reloc"]), bn(B["reloc"]), 100 * B["reloc"] / B["total"]]])
    if left:
        R.table("unpriced", "Нэгж үнэ хэрэгтэй тоо хэмжээ (дүнд ороогүй)", ["Чиглэл", "Зүйл", "Тоо хэмжээ", "Нэгж"], left)

    more = B["part"]["utility"] / A["part"]["utility"]; big = max(cases, key=lambda r: abs(r[2]))
    R.say(f"Нийт зардал ойролцоогоор {fmt(bn(B['total']))} тэрбум ₮, нэг шинэ өрхөд {fmt(B['total'] * c['rate'] / p.hh / 1e6)} сая ₮ ногдоно. Нэгж үнэ бүгд таамаг тул тендерийн төсөв биш.")
    if rows:
        R.say(f"Шугам сүлжээ татсан уртаараа {fmt(bn(B['part']['utility']))} тэрбум ₮ буюу вэбийн хялбаршуулсан тооноос {fmt(more)} дахин их. "
              f"Вэб шугам бүрийг шинэ гудамжтай ижил урттай гэж үздэг; нийт дүн үүнээс {fmt(100 * (B['total'] / A['total'] - 1))} % өснө.")
    R.say(f"Дүнг хамгийн их өөрчлөх нь: {big[0].lower() if big[0][0] != 'О' else big[0]} ({'+' if big[2] > 0 else ''}{fmt(big[2])} %).")
    R.say(f"Алдагдалгүй байх борлуулах үнэ {fmt(B['even'])} $/м² ({fmt(B['even'] * c['rate'] / 1e6)} сая ₮/м²). Барилгын өртгийг 1,000 $/м² гэвэл {fmt(cases[0][3])} $/м² болно; "
          f"2025 онд Улаанбаатарт зарласан шинэ байрны үнэ 4 сая ₮/м² буюу {fmt(4e6 / c['rate'])} $/м².")
    for k, label, unit, why in (("gfaRes", "Орон сууцны барилгын өртөг", "$/м²", "cost.ts; 2024 оны эх сурвалжид 1,000 $/м² гэж бий"), ("water", "Усны шугам", "$/км", "cost.ts"), ("sewer", "Бохирын шугам", "$/км", "cost.ts"),
                                ("heat", "Дулааны шугам", "$/км", "cost.ts"), ("power", "Цахилгааны шугам", "$/км", "cost.ts"), ("storm", "Борооны шугам", "$/км", "cost.ts")):
        R.assume(k, label, u[k], unit, why)
    R.assume("branch", "Барилгын холболтын 1 м, гол шугамтай харьцуулсан", branch, "", "Улаанбаатар, Бразилийн судалгаанд салбар шугам гол шугамын 0.3–0.6 хэсэг (b.water.ub_cost, b.water.brazil)")
    R.assume("station", "Станц, худаг, хаалтын үнэ", "1 км шугамын үнэд орсон", "", "системд тусдаа үнэ байхгүй")
    R.assume("rate", "Ханш", c["rate"], "₮/$", "cost.ts"); R.assume("cont", "Гэнэтийн зардал", c["cont"], "%", "cost.ts"); R.assume("soft", "Зураг төсөл, хяналт", c["soft"], "%", "cost.ts")
    R.world("Орон сууцны барилгын өртөг", u["gfaRes"], "$/м²", "b.green.ub_greencut", "нэгж өртөг")
    R.world("Нэг талбарт ногдох олговор, бүгд бэлнээр", B["comp"] * c["rate"] / z["parcels"] / 1e6, "сая ₮", "b.clearance.ub-selbe", "ногдсон дундаж олговор")
    R.world("Байраар солих өрх", c["inKindShare"], "%", "b.clearance.ub-willing", "Өөр дэд төвд байраар солих", "Сэлбийн асуулгад тэндээ баригдах байраар солих сонирхолтой нь 9 %, өөр дэд төвд солих нь 20 % байсан")
    R.ask("Нэгж үнийн саналыг хэнээс авах вэ: барилга, шугам сүлжээ, гудамж, газар чөлөөлөлт", "Захиалагч, төсөвчин", "Бүх үнэ таамаг; хувилбарын зөрүү үнийн эргэлзээнээс бага байж болно")
    if missing:
        R.ask(f"{', '.join(missing)}: татсан сүлжээ алга, вэбийн уртаар бодсон. Тухайн хэрэгслийг ажиллуулсны дараа дахин бодно", "Өртгийн агент")
    R.qty("total_mnt", "Нийт зардал", bn(B["total"]), "тэрбум ₮")
    return R


if __name__ == "__main__":
    main("cost", __doc__, build, OPTIONS)
