export type UnitArea = {
  properties: { name: string };
  geometry: { type: "Polygon"; coordinates: number[][][] } | { type: "MultiPolygon"; coordinates: number[][][][] };
};

// Even-odd fill supports both ring orientations and excludes interior holes.
export function inside(rings: number[][][], x: number, y: number) {
  let filled = false;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const a = ring[j], b = ring[i];
      if ((a[1] > y) !== (b[1] > y) && x < a[0] + (y-a[1]) * (b[0]-a[0]) / (b[1]-a[1]))
        filled = !filled;
    }
  }
  return filled;
}

export function unitNameAt(areas: UnitArea[], lon: number, lat: number) {
  for (const { geometry, properties } of areas) {
    const parts = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
    if (parts.some(rings => inside(rings, lon, lat))) return properties.name;
  }
}
