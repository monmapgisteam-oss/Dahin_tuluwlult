"""3D загварын жижиг загварууд: шинэс, улиас, хус, машин, гэрэлтүүлэг → web/public/scen3d/*.glb

  python -B planning/master_models.py

Нэгж нь метр; Y дээшээ, -Z хойшоо, гарал цэг ёроолын голд. Өнгө нь оройн өнгөөр, зураг ашиглахгүй.
"""
import json, struct

import numpy as np

from lib import ROOT

OUT = ROOT / "web/public/scen3d"
RGB = lambda h: np.array([int(h[i:i + 2], 16) for i in (1, 3, 5)]) / 255
rng = np.random.default_rng(11)


class Model:
    def __init__(self): self.v, self.n, self.c, self.k = [], [], [], 0
    def tri(self, p, c, n=None):
        """p[…,3,3] гурвалжнууд; n өгөөгүй бол хавтгай нормаль"""
        p = np.asarray(p, float).reshape(-1, 3, 3); q = np.cross(p[:, 1] - p[:, 0], p[:, 2] - p[:, 0]); q /= np.maximum(np.linalg.norm(q, axis=1), 1e-9)[:, None]
        self.v.append(p.reshape(-1, 3)); self.n.append(np.repeat(q, 3, 0) if n is None else np.asarray(n, float).reshape(-1, 3)); self.c.append(np.broadcast_to(c, (len(p) * 3, 3)) if np.ndim(c) == 1 else np.asarray(c).reshape(-1, 3))
    def box(self, x, y, z, c, top=None):
        """x, y, z — (эхлэл, төгсгөл); top — дээд талын агшилт (x, z)"""
        tx, tz = top or (0, 0); a = [(x[0], y[0], z[0]), (x[1], y[0], z[0]), (x[1], y[0], z[1]), (x[0], y[0], z[1])]; b = [(x[0] + tx, y[1], z[0] + tz), (x[1] - tx, y[1], z[0] + tz), (x[1] - tx, y[1], z[1] - tz), (x[0] + tx, y[1], z[1] - tz)]
        for i in range(4): j = (i + 1) % 4; self.tri([[a[j], a[i], b[i]], [a[j], b[i], b[j]]], c)
        self.tri([[b[0], b[2], b[1]], [b[0], b[3], b[2]]], c)
    def tube(self, r0, r1, y0, y1, c, n=6, at=(0, 0)):
        t = np.linspace(0, 2 * np.pi, n + 1); p = lambda r, y, a: (at[0] + r * np.cos(a), y, at[1] + r * np.sin(a))
        for a, b in zip(t[:-1], t[1:]): self.tri([[p(r0, y0, a), p(r1, y1, a), p(r1, y1, b)], [p(r0, y0, a), p(r1, y1, b), p(r0, y0, b)]], c)
    def blob(self, at, r, lo, hi, y0, y1, rough=.16):
        """Навчны бөөн: жигд бус бөмбөлөг, доороо бараан, дээрээ гэрэлтэй"""
        P, F = ico(); d = 1 + rng.uniform(-rough, rough, len(P)); q = P * d[:, None] * r + at; w = np.clip((q[:, 1] - y0) / (y1 - y0), 0, 1)[:, None]; col = np.clip((lo + (hi - lo) * w) * rng.uniform(.93, 1.07, (len(P), 1)), 0, 1); nn = P * .8 + (q - [0, y0, 0]) / max(y1 - y0, 1) * .35; nn /= np.linalg.norm(nn, axis=1)[:, None]
        self.tri(q[F], col[F], nn[F])
    def save(self, name):
        v, n, c = (np.vstack(a).astype("<f4") for a in (self.v, self.n, self.c)); c = np.where(c <= .04045, c / 12.92, ((c + .055) / 1.055) ** 2.4).astype("<f4"); blob = v.tobytes() + n.tobytes() + c.tobytes(); m = len(v) * 12
        g = {"asset": {"version": "2.0"}, "scene": 0, "scenes": [{"nodes": [0]}], "nodes": [{"mesh": 0}], "meshes": [{"primitives": [{"attributes": {"POSITION": 0, "NORMAL": 1, "COLOR_0": 2}, "material": 0}]}], "materials": [{"doubleSided": True, "pbrMetallicRoughness": {"baseColorFactor": [1, 1, 1, 1], "metallicFactor": 0, "roughnessFactor": .95}}],
             "buffers": [{"byteLength": len(blob)}], "bufferViews": [{"buffer": 0, "byteOffset": i * m, "byteLength": m, "target": 34962} for i in range(3)], "accessors": [{"bufferView": i, "componentType": 5126, "count": len(v), "type": "VEC3", **({"min": v.min(0).tolist(), "max": v.max(0).tolist()} if i == 0 else {})} for i in range(3)]}
        j = json.dumps(g).encode(); j += b" " * (-len(j) % 4); (OUT / f"{name}.glb").write_bytes(struct.pack("<III", 0x46546C67, 2, 28 + len(j) + len(blob)) + struct.pack("<II", len(j), 0x4E4F534A) + j + struct.pack("<II", len(blob), 0x4E4942) + blob); print(name, len(v) // 3, "гурвалжин", (v.max(0) - v.min(0)).round(1))


def ico():
    """Нэг удаа хуваасан икосаэдр: 42 цэг, 80 гурвалжин"""
    g = (1 + 5 ** .5) / 2; P = [(-1, g, 0), (1, g, 0), (-1, -g, 0), (1, -g, 0), (0, -1, g), (0, 1, g), (0, -1, -g), (0, 1, -g), (g, 0, -1), (g, 0, 1), (-g, 0, -1), (-g, 0, 1)]; P = [np.array(p) / np.hypot(1, g) for p in P]
    F = [(0, 11, 5), (0, 5, 1), (0, 1, 7), (0, 7, 10), (0, 10, 11), (1, 5, 9), (5, 11, 4), (11, 10, 2), (10, 7, 6), (7, 1, 8), (3, 9, 4), (3, 4, 2), (3, 2, 6), (3, 6, 8), (3, 8, 9), (4, 9, 5), (2, 4, 11), (6, 2, 10), (8, 6, 7), (9, 8, 1)]; mid, out = {}, []
    def m(a, b):
        k = (min(a, b), max(a, b))
        if k not in mid: q = P[a] + P[b]; P.append(q / np.linalg.norm(q)); mid[k] = len(P) - 1
        return mid[k]
    for a, b, c in F: x, y, z = m(a, b), m(b, c), m(c, a); out += [(a, x, z), (b, y, x), (c, z, y), (x, y, z)]
    return np.array(P), np.array(out)


def larch(name, lo, hi):
    """Шинэс: давхарласан мөчир, хөнгөн, үзүүртэй"""
    m = Model(); m.tube(.22, .08, 0, 5, RGB("#7a5a41")); lo, hi = RGB(lo), RGB(hi); L = 7
    for i in range(L):
        y, h, r = 1.5 + i * 1.12, 2.1 - i * .1, 2.05 * (1 - i / (L + .6)) ** .85; n = 11; t = np.linspace(0, 2 * np.pi, n, endpoint=False) + i * .4; e = r * np.where(np.arange(n) % 2, 1., .72) * rng.uniform(.9, 1.1, n); yy = y - .35 * (np.arange(n) % 2) + rng.uniform(-.1, .1, n); ring = np.c_[e * np.cos(t), yy, e * np.sin(t)]; tip = np.array([0, y + h, 0])
        for a in range(n):
            b = (a + 1) % n; w = i / L; ca, ct = lo + (hi - lo) * w * .8, lo + (hi - lo) * min(1, w + .35); nn = [np.array([ring[k][0], r * .75, ring[k][2]]) for k in (a, b)]; nn = [q / np.linalg.norm(q) for q in nn]; m.tri([[ring[a], tip, ring[b]]], [[ca, ct, ca]], [[nn[0], (nn[0] + nn[1]) / np.linalg.norm(nn[0] + nn[1]), nn[1]]])
    m.save(name)


def poplar():
    m = Model(); m.tube(.2, .12, 0, 2.4, RGB("#a39a86")); lo, hi = RGB("#7d8f3c"), RGB("#bcc861")
    for y, r, s in ((2.7, 1.15, 1.2), (4.5, 1.5, 1.45), (6.4, 1.3, 1.5), (8.2, .85, 1.35)): m.blob((rng.uniform(-.15, .15), y, rng.uniform(-.15, .15)), np.array([r, s, r]), lo, hi, 1.2, 9.6)
    m.save("tree_pop")


def birch():
    m = Model(); m.tube(.17, .09, 0, 4.4, RGB("#eeeae0")); m.tube(.178, .165, 1., 1.12, RGB("#55504a")); m.tube(.165, .15, 1.8, 1.9, RGB("#55504a")); lo, hi = RGB("#6f8a3e"), RGB("#aebf5e")
    for x, y, z, r in ((0, 4.3, 0, 1.75), (1.35, 3.8, .5, 1.25), (-1.2, 4., .75, 1.3), (.2, 3.7, -1.35, 1.25), (.35, 5.9, .1, 1.25), (-.7, 5.4, -.5, 1.1)): m.blob((x, y, z), np.array([r, r * .92, r]), lo, hi, 2.4, 7.1)
    m.save("tree_dec")


def car(name, c):
    m = Model(); c = RGB(c); glass, tyre = RGB("#27323f"), RGB("#22252a"); m.box((-.9, .9), (.32, .92), (-2.25, 2.25), c, (.04, .1)); m.box((-.8, .8), (.92, 1.42), (-1.05, 1.55), glass, (.13, .42)); m.box((-.66, .66), (1.42, 1.5), (-.62, 1.12), c)
    for x in (-.92, .72):
        for z in (-1.6, 1.15): m.box((x, x + .2), (0, .62), (z, z + .62), tyre)
    m.box((-.7, .7), (.55, .72), (-2.29, -2.2), RGB("#fff6d8")); m.box((-.7, .7), (.55, .72), (2.2, 2.29), RGB("#c7352b")); m.save(name)


def lamp():
    m = Model(); g = RGB("#56606b"); m.tube(.09, .06, 0, 7, g); m.box((-.05, 1.5), (6.9, 7.), (-.05, .05), g); m.box((.95, 1.75), (6.8, 6.92), (-.16, .16), RGB("#fff3c4")); m.save("lamp")


if __name__ == "__main__":
    larch("tree_con", "#3f6b45", "#7fa35c"); larch("tree_gold", "#c4872f", "#efc35c"); poplar(); birch(); lamp()
    for i, c in enumerate(("#f4f5f6", "#aeb5bd", "#30363e", "#2f62a5", "#b23a30")): car(f"car{i}", c)
