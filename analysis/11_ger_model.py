"""Таван ханатай гэрийн жишиг 3D тэмдэг. Дахин үүсгэхдээ python analysis/11_ger_model.py

glTF метрээр, Y дээш, +Z урд зүг. Эх цэг нь газрын түвшин, суурь 45 см шигдэнэ.
"""
import json
import struct
from pathlib import Path

import numpy as np


class Mesh:
    def __init__(self):
        self.xyz, self.normals, self.rgb, self.indices = [], [], [], []

    def vertices(self, points, normals, tint, shade=1):
        start = len(self.xyz)
        self.xyz.extend(points)
        self.normals.extend(np.broadcast_to(normals, (len(points), 3)))
        color = np.frombuffer(bytes.fromhex(tint), dtype="u1") / 255
        self.rgb.extend(np.broadcast_to(color * np.asarray(shade)[..., None], (len(points), 3)))
        return start + np.arange(len(points))

    def quad(self, points, tint):
        p = np.asarray(points)
        n = np.cross(p[1] - p[0], p[2] - p[0])
        a, b, c, d = self.vertices(p, n / np.linalg.norm(n), tint)
        self.indices.extend([(a, b, c), (a, c, d)])

    def strip(self, start, end, tint, n=32, x=0, weather=0):
        """(радиус, өндөр) хоёр цагариг холбох, үзүүр дэх r=0 нь битүү таг."""
        r0, h0 = start
        r1, h1 = end
        a = np.arange(n) * (2 * np.pi / n)
        axis = np.array([0, 1, 0])
        radial = np.column_stack((np.sin(a), np.zeros(n), np.cos(a)))
        normal = (radial * (h1 - h0) + axis * (r0 - r1)) / np.hypot(h1 - h0, r1 - r0)

        def ring(r, h):
            if not r:
                return np.repeat(self.vertices([[x, h, 0]], normal[0], tint), n)
            shade = 1 + weather * (np.cos(7 * a + h) + 0.6 * np.sin(11 * a))
            return self.vertices(radial * r + [x, h, 0], normal, tint, shade)

        low, high = ring(r0, h0), ring(r1, h1)
        if r0:
            self.indices.extend(zip(low, np.roll(low, -1), np.roll(high, -1)))
        if r1:
            self.indices.extend(zip(low, np.roll(high, -1), high))

    def box(self, center, size, tint, angle=0):
        s, c = np.sin(angle), np.cos(angle)
        right, up, front = np.diag(np.array(size) / 2) @ [[c, s, 0], [-s, c, 0], [0, 0, 1]]
        for a, b, d in [(right, up, front), (up, front, right), (front, right, up)]:
            for sign in (-1, 1):
                p, u = center + sign * d, sign * a
                self.quad([p - u - b, p + u - b, p + u + b, p - u + b], tint)


def ger():
    m = Mesh()
    # Суурь, хаяавч, эсгий бүрээс, гурван бүслүүр
    m.strip((0, -.45), (2.96, -.45), "67594b")
    m.strip((2.96, -.45), (3, .03), "8f7c68", weather=.045)
    m.strip((3, .03), (3, .18), "897052")
    m.strip((3, .18), (3, 1.51), "e7decb", weather=.026)
    for h in (.33, .87, 1.38):
        m.strip((3.012, h), (3.012, h + .047), "9f7956")

    # Дээврийн ирмэг, эсгий, тооно руу татсан даруулга
    m.strip((3, 1.51), (3.1, 1.51), "8e765e")
    m.strip((3.1, 1.51), (3.1, 1.59), "c9ba9f")
    roof = [(3.1, 1.59), (2.91, 1.73), (2.25, 2.02), (1.38, 2.34), (.67, 2.55)]
    for a, b in zip(roof, roof[1:]):
        m.strip(a, b, "ede6d6", weather=.022)
    for angle in np.arange(8) * (np.pi / 4) + np.pi / 8:
        across = np.array([np.cos(angle), 0, -np.sin(angle)]) * .027
        line = [np.array([r * np.sin(angle), h + .012, r * np.cos(angle)]) for r, h in roof]
        for a, b in zip(line, line[1:]):
            m.quad([a - across, a + across, b + across, b - across], "ab9173")

    # Тоононы модон хүрээ, шил, хөндлөвч, яндан
    m.strip((.67, 2.55), (.67, 2.66), "974420")
    m.strip((.67, 2.66), (.57, 2.66), "cf7031")
    m.strip((.57, 2.66), (0, 2.72), "465459")
    for angle in np.arange(4) * np.pi / 4:
        along = np.array([np.sin(angle), 0, np.cos(angle)]) * .59
        side = np.array([np.cos(angle), 0, -np.sin(angle)]) * .021
        for sign in (-1, 1):
            p = np.array([0, 2.73, 0])
            q = np.array([0, 2.675, 0]) + sign * along
            m.quad([q - sign * side, q + sign * side, p + sign * side, p - sign * side], "d08039")
    m.strip((.082, 2.67), (.082, 3.30), "697174", n=12, x=.24)
    m.strip((.082, 3.30), (.066, 3.30), "969c99", n=12, x=.24)
    m.strip((.066, 3.30), (0, 3.30), "212426", n=12, x=.24)

    # Урд хаалга, тотго, босго, хээтэй хавтас, гууль
    m.box((0, .78, 2.99), (1, 1.4, .11), "873618")
    for side in (-1, 1):
        m.box((side * .495, .77, 2.98), (.09, 1.45, .2), "ae4b21")
        m.box((side * .225, .77, 3.05), (.43, 1.30, .025), "d66921")
        for h in (.46, 1.08):
            m.box((side * .225, h, 3.065), (.36, .55, .012), "a94319")
            for size, z, color in [(.22, 3.075, "e9af4e"), (.145, 3.084, "265657")]:
                m.box((side * .225, h, z), (size, size, .009), color, np.pi / 4)
        m.box((side * .075, .77, 3.08), (.065, .055, .04), "edc66c")
    for h in (.065, 1.47):
        m.box((0, h, 2.985), (1.15, .105, .21), "913919")
        m.box((0, h, 3.095), (1.07, .024, .008), "e9ad44")
    return m


def glb(mesh):
    """Нэг материал, нэг индексжүүлсэн тор. glTF өнгийг шугаман RGB-д хадгална."""
    pos = np.array(mesh.xyz, dtype="<f4")
    rgb = np.clip(np.array(mesh.rgb), 0, 1)
    linear = np.where(rgb <= .04045, rgb / 12.92, ((rgb + .055) / 1.055) ** 2.4)
    rgba = np.column_stack((linear, np.ones(len(pos))))
    views, accessors, data = [], [], bytearray()

    def add(array, kind, component, **extra):
        views.append(dict(buffer=0, byteOffset=len(data), byteLength=array.nbytes,
                          target=34963 if kind == "SCALAR" else 34962))
        accessors.append(dict(bufferView=len(views) - 1, componentType=component,
                              count=len(array), type=kind, **extra))
        data.extend(array.tobytes())
        data.extend(b"\0" * (-len(data) % 4))
        return len(views) - 1

    attributes = dict(POSITION=add(pos, "VEC3", 5126, min=pos.min(0).tolist(), max=pos.max(0).tolist()),
                      NORMAL=add(np.array(mesh.normals, dtype="<f4"), "VEC3", 5126),
                      COLOR_0=add(np.rint(255 * rgba).astype("u1"), "VEC4", 5121, normalized=True))
    indices = add(np.array(mesh.indices, dtype="<u2").ravel(), "SCALAR", 5123)
    primitive = dict(attributes=attributes, indices=indices, material=0)
    material = dict(pbrMetallicRoughness=dict(metallicFactor=0, roughnessFactor=.87))
    model = dict(asset=dict(version="2.0"), scene=0, scenes=[dict(nodes=[0])], nodes=[dict(mesh=0)],
                 meshes=[dict(primitives=[primitive])], materials=[material], accessors=accessors,
                 bufferViews=views, buffers=[dict(byteLength=len(data))])
    header = json.dumps(model, separators=(",", ":")).encode()
    header += b" " * (-len(header) % 4)
    return (struct.pack("<4sIII4s", b"glTF", 2, 28 + len(header) + len(data), len(header), b"JSON")
            + header + struct.pack("<I4s", len(data), b"BIN\0") + data)


if __name__ == "__main__":
    output = Path(__file__).resolve().parents[1] / "web/public/symbols/ger.glb"
    output.parent.mkdir(parents=True, exist_ok=True)
    model = ger()
    output.write_bytes(glb(model))
    print(f"{output.name}: {len(model.indices)} triangles, {output.stat().st_size} bytes")
