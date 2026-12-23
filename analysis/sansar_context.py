"""Nearby roof edges visible on the KTMS orthophoto, for context only.

Metres east and south of UTM 48N (645000, 5310030). These are
approximate roof outlines outside the site, not surveyed building footprints.
"""
import geopandas as gpd
import numpy as np
import rasterio
from rasterio.mask import mask
import shapely as s

from common import CRS, ROOT, WEB
from shapely.affinity import affine_transform


def roofs():
    outlines = [
        # Shops, service buildings and apartments west of the junction.
        [(-233.5,-85.5), (-218,-80), (-218,-72), (-213.5,-67),
         (-213.5,-58.5), (-231.8,-58.5)],
        [(-188.5,-60), (-168.5,-60), (-168.5,-36), (-169.5,-36),
         (-169.5,-31), (-187,-31), (-187,-36), (-188.5,-36)],
        [(-165,-58), (-152,-54), (-152,-45), (-165,-45)],
        [(-210.5,-20.5), (-191.5,-23), (-189.5,-3), (-209.5,-.5)],
        [(-137,-40), (-134,-45), (-111.5,-31.5), (-115,-25)],
        [(-115,-23.5), (-108.5,-31), (-86,-13), (-92,-5)],
        [(-95,.3), (-84,-11), (-76,-6), (-80,-1),
         (-76,2.5), (-82,11)],
        [(-72,11.5), (-64,5), (-58,13), (-65,18.5)],
        [(-177.3,6.5), (-112,-.5), (-110.5,13.2), (-175.8,20)],
        [(-186.4,30.4), (-173,29), (-161.5,133), (-175,134.5)],
        [(-132.8,43.8), (-61.5,36.3), (-60,49.4), (-131.4,57)],
        [(-113,75), (-105.5,74), (-104.5,83), (-112,84)],
        [(-154,94.5), (-121,91), (-119.5,107), (-152,111)],
        [(-120.5,95), (-104,93.5), (-102,126.5), (-118.5,128)],
        [(-88.5,81), (-27,74), (-32,69), (-21,67), (-16,85),
         (-22,86), (-22,87.5), (-87,94)],
        [(-30,93), (-15.5,90), (-12.5,102), (-27,106.5)],
        # Kindergarten grounds and residential blocks farther south.
        [(-148,141), (-81.5,133.5), (-81,138.5), (-147,147.5)],
        [(-140,147), (-126.5,145.5), (-124.5,166), (-138,167.5)],
        [(-114,144.5), (-100,143), (-98.5,163), (-112,164.5)],
        [(-87.5,142), (-74.5,140.5), (-72.5,160), (-85.5,161.5)],
        [(-171,153), (-160,152), (-159.5,165.5), (-170,166)],
        [(-47,116), (-33.5,114.5), (-19,247), (-32,249)],
        # Filling station, larger commercial blocks and eastern frontage.
        [(44.7,41.5), (57.8,35), (60,40.5), (47.5,47.5)],
        [(52,49.5), (59,45.5), (69.4,62.1), (62.5,66.4)],
        [(61.8,71), (73.5,64), (80.5,74.8), (68.5,81.5)],
        [(82.8,92.5), (92,90.5), (93.5,100), (118,95.5),
         (116,87), (129,84.5), (133,106.5), (88,115)],
        [(96,86), (112,82), (114,93), (98,96)],
        [(122,79.5), (132,77.5), (135,82), (124,87)],
        [(139,85), (147.5,90.5), (144,95.5), (135,90.5)],
        [(156,100), (161.5,92), (168,96.5), (163,104)],
        [(171.5,139.5), (187.5,113.5), (199,120.5), (195.5,126.5),
         (193.5,125.5), (192.5,129.5), (197.5,133.5), (188,149.5)],
        [(52.8,116), (68,95), (82.5,92.5), (90.5,126), (85,127.5),
         (80,135.5), (59,139), (57.5,126), (54.5,126)],
        [(55.5,145.6), (65.5,144), (70,168.5), (60,170.5)],
        [(68,137.8), (80,136), (88.5,178.5), (67.5,183),
         (66,175.5), (75,173.5)],
        [(90,154.5), (164,163.3), (162.5,176), (89,167.2)],
    ]
    return s.union_all([s.Polygon(ring) for ring in outlines])


def export_context(boundary):
    """Use only roof shapes with measurable relief outside the study area.

    Sample the local surface once at export so 3D only loads the outlines
    and a height. The lower part of the surrounding ring approximates street
    elevation, excluding walls and parked vehicles as far as practical.
    """
    rows = []
    with rasterio.open(ROOT / "data/dsm_1m.tif") as dsm:
        for roof in s.get_parts(affine_transform(roofs(), [1, 0, 0, -1, 645000, 5310030])):
            if boundary.intersects(roof):
                continue
            ground = roof.buffer(9).difference(roof.buffer(2))
            top = mask(dsm, [roof.buffer(-.65)], crop=True, filled=False)[0].compressed()
            base = mask(dsm, [ground], crop=True, filled=False)[0].compressed()
            if not top.size or not base.size:
                continue
            height = np.median(top) - np.percentile(base, 15)
            if np.isfinite(height) and height >= 2:
                rows.append({"geometry": roof, "height_m": round(float(height), 1)})
    context = gpd.GeoDataFrame(rows, columns=["height_m", "geometry"], geometry="geometry", crs=CRS)
    context = context.to_crs(4326)
    context.geometry = context.geometry.set_precision(1e-7)
    (WEB / "road_context.geojson").write_text(context.to_json(drop_id=True), encoding="utf8")
