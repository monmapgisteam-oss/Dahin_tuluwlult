"""Build the six detached-house symbols used by the air quality scene.

Run python analysis/25_stove_house_model.py. As with ger.glb, Y is up and +Z
faces south. Ground is Y=0. Only X and Z are stretched to fit a footprint.
The stove outlet must stay on the vertical axis for every heading and scale.
"""
from pathlib import Path
from runpy import run_path

import numpy as np


HERE = Path(__file__).resolve().parent
OUTPUT = HERE.parent / "web/public/symbols"
ger = run_path(str(HERE / "11_ger_model.py"))
Mesh, glb = ger["Mesh"], ger["glb"]

# Roof sheet, dark flashing, wall, trim, door, roof pitch, cladding rows.
STYLES = {
    "a": ("994c3a", "62352d", "e1cfb0", "f6ebd5", "79472c", .290, 1),
    "b": ("515862", "383b40", "bc8c62", "613f2d", "754020", .325, 13),
    "c": ("556d78", "364957", "d2cfbc", "f2ece0", "496260", .255, 8),
}


def house(floors, variant):
    m = Mesh()
    roof, flashing, wall, trim, door, pitch, courses = STYLES[variant]
    lift = (floors - 1) * 2.9
    ridge = 4.055 + lift
    eave = ridge - pitch * 4
    wall_top = eave + .055
    outlet = 5.1 + lift

    # A skirt below the ground plane accommodates sloping sites.
    m.box((0, -.56, 0), (9.42, 1.68, 7.10), "8b8376")
    m.box((0, .306, 0), (9.44, .055, 7.14), "6e6256")

    def facade(nx, nz, half, distance):
        def point(x, y, offset):
            d = distance + offset
            return (nx * d + nz * x, y, nz * d - nx * x)

        def panel(x, y, w, h, depth, tint, shade=1):
            pts = [point(x + dx * w, y + dy * h, depth)
                   for dx, dy in [(-.5, 0), (.5, 0), (.5, 1), (-.5, 1)]]
            a, b, c, d = m.vertices(pts, [nx, 0, nz], tint, shade)
            m.indices.extend([(a, b, c), (a, c, d)])

        def block(x, y, w, h, depth, tint):
            size = (depth, h, w) if nx else (w, h, depth)
            m.box(point(x, y + h / 2, depth / 2 - .009), size, tint)

        # Plaster or sawn boards with darkened top and bottom edges.
        for floor in range(floors):
            y = floor * 2.9 + .325
            dy = ((y + 2.9 if floor + 1 < floors else wall_top) - y) / courses
            for i in range(courses):
                level = 1 + .026 * np.sin(i * 13.7)
                shade = np.array([.87, .87, 1.04, 1.04]) * level if courses > 1 else [1, 1, .82, .82]
                panel(0, y + i * dy, half * 2, dy, 0, wall, shade)

        for side in (-1, 1):
            panel(side * (half - .058), .32, .116, wall_top - .32, .008, trim)
        if floors == 2:
            panel(0, 3.12, 2 * half, .11, .014, trim)
        if nx:
            a, b, c = m.vertices([point(-half, wall_top, 0), point(half, wall_top, 0),
                                  point(0, ridge - .09, 0)], [nx, 0, nz], wall, [1, 1, .73])
            m.indices.append((a, b, c))
            panel(0, wall_top + .115, .55, .29, .03, trim)
            for n in range(3):
                panel(0, wall_top + .15 + .08 * n, .46, .051, .045, "443f39")
        else:
            panel(0, wall_top - .14, 2 * half, .14, .016, flashing)

        def window(x, y, w):
            # Projecting casing, recessed glass, central mullion and drip sill.
            block(x, y, w, 1.31, .083, trim)
            panel(x, y + .065, w - .135, 1.185, .081, "293e4e")
            panel(x, y + .115, w - .23, 1.08, .092, "577384", [.51, .61, 1.23, 1.12])
            panel(x, y + .04, .065, 1.23, .11, trim)
            panel(x, y + .92, w - .09, .052, .115, trim)
            panel(x, y - .042, w + .11, .072, .125, "e8dfd0")

        entrance = {"a": 2.03, "b": -3.43, "c": -.05}[variant]
        for n in range(floors):
            if nx:
                windows = [-1.51, 1.51] if variant != "c" else [0]
            elif nz == 1 and n == 0:
                windows = {"a": [-3.15, -.64], "b": [-1.31, 1.23, 3.38],
                           "c": [-2.79, 2.79]}[variant]
            else:
                windows = [-3.08, 0, 3.08] if nz == 1 else [-2.27, 2.27]
            for i, x in enumerate(windows):
                window(x, 1.025 + 2.9 * n, 1.35 if nx or i == 1 else 1.55)

        if nz == 1:
            block(entrance, .28, 1.23, 2.23, .085, trim)
            panel(entrance, .308, 1.066, 2.105, .085, door)
            for y in [.48, 1.36]:
                panel(entrance, y, .77, .76, .105, "453331")
                panel(entrance, y + .043, .68, .67, .116, door if y < 1 else "435764")
            block(entrance + .40, 1.21, .12, .055, .17, "dfc286")
            block(entrance, -.36, 1.62, .52, .498, "8d877b")
            block(entrance, .16, 1.51, .165, .293, "b7ae9c")
            block(entrance, 2.54, 1.58, .08, .482, flashing)

    for sign in (-1, 1):
        facade(0, sign, 4.65, 3.5)
        facade(sign, 0, 3.5, 4.65)

    # Folded standing seams catch sun from either direction. The last narrow
    # panel on each slope overlaps the ridge beneath a matching metal cap.
    for sign in (-1, 1):
        def sheet(x, z, dy=0):
            return (x * sign, ridge - z * pitch + dy, z * sign)

        for i in range(25):
            x = -5 + .4 * i
            a, b = x, x + .4
            border = .021
            m.quad([sheet(a, 4), sheet(b - 2*border, 4),
                    sheet(b - 2*border, 0), sheet(a, 0)], roof)
            for u, v, du, dv in [(b - 2*border, b - border, 0, .025),
                                  (b - border, b, .025, 0)]:
                m.quad([sheet(u, 4, du), sheet(v, 4, dv),
                        sheet(v, 0, dv), sheet(u, 0, du)], roof)
        m.quad([sheet(-5, .13, .036), sheet(5, .13, .036),
                sheet(5, 0, .064), sheet(-5, 0, .064)], roof)
        m.quad([sheet(-5, 0, -.12), sheet(5, 0, -.12),
                sheet(5, 4, -.12), sheet(-5, 4, -.12)], "665b4d")
        m.box((0, eave - .067, sign * 3.96), (10, .135, .08), flashing)
        for x in [-5, 5]:
            pts = [sheet(x, 0), sheet(x, 4), sheet(x, 4, -.12), sheet(x, 0, -.12)]
            m.quad(pts if x > 0 else pts[::-1], flashing)

    # Brick riser, flashing, concrete cap and dark metal flue. Top-centre is
    # the projection anchor of the smoke emitter for every footprint.
    m.box((0, ridge + .055, 0), (.65, .195, .61), "514b47")
    for row in range(4):
        m.box((0, ridge + .198 + row * .10, 0), (.456, .102, .42),
              ["964d36", "b16949", "8e4938", "a7583d"][row])
    m.box((0, ridge + .588, 0), (.544, .085, .50), "aaa194")
    m.strip((.111, ridge + .615), (.111, outlet - .043), "494e50", n=12)
    m.strip((.119, outlet - .043), (.119, outlet), "717976", n=12)
    m.strip((.119, outlet), (.085, outlet), "a1a09a", n=12)
    m.strip((.085, outlet), (0, outlet), "1b1f23", n=12)
    return m


def validate(m, floors):
    pos, idx, normals = np.asarray(m.xyz), np.asarray(m.indices), np.asarray(m.normals)
    top = 5.1 if floors == 1 else 8.0
    np.testing.assert_allclose(pos.min(0), [-5, -1.4, -4], atol=1e-7)
    np.testing.assert_allclose(pos.max(0), [5, top, 4], atol=1e-7)
    assert np.any(np.linalg.norm(pos - [0, top, 0], axis=1) < 1e-7)
    np.testing.assert_allclose(np.linalg.norm(normals, axis=1), 1)
    a, b, c = pos[idx].transpose(1, 0, 2)
    assert (np.einsum("ij,ij->i", np.cross(b - a, c - a), normals[idx[:, 0]]) > 0).all()
    assert idx.max() < 65536 and len(idx) <= 1400


if __name__ == "__main__":
    OUTPUT.mkdir(parents=True, exist_ok=True)
    for floors in [1, 2]:
        for variant in STYLES:
            mesh = house(floors, variant)
            validate(mesh, floors)
            output = OUTPUT / f"house-{floors}-{variant}.glb"
            output.write_bytes(glb(mesh))
            print(f"{output.name}: {len(mesh.indices)} triangles, {output.stat().st_size} bytes")
