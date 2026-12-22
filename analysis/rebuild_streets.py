"""Rebuild street units from the clean inventory; reuse the stored terrain and DSM."""
import numpy as np
import rasterio
from rasterio import features
import pandas as pd
from common import rd,wr,P,ROOT
from street_units import make_blocks,assign


def main():
    boundary = rd("boundary").union_all()
    roads,p,b,g,dw = map(rd, ("roads","parcels","buildings","gers","dwellings"))
    blocks = make_blocks(boundary,roads,p,b,g)
    for frame in (p,b,g):
        frame["blk"] = assign(frame,blocks,frame is g)
    homes = b[b.hh>0]
    assert np.array_equal(dw.did,np.arange(1,len(dw)+1))
    assert np.allclose(dw.geometry.x, np.r_[homes.centroid.x,g.geometry.x])
    assert np.allclose(dw.geometry.y, np.r_[homes.centroid.y,g.geometry.y])
    dw["blk"]=np.r_[homes.blk,g.blk]
    assert dw.blk.isin(blocks.blk).all()
    for name,frame in zip(("blocks","parcels","buildings","gers","dwellings"),(blocks,p,b,g,dw)):
        wr(frame,name)
    with rasterio.open(ROOT/"data/slope_5m.tif") as src:
        slope = src.read(1,masked=True).filled(np.nan)
        T=src.transform
    with rasterio.open(ROOT/"data/dtm_5m.tif") as src:
        dem = src.read(1,masked=True).filled(np.nan)
        assert src.transform==T and slope.shape==dem.shape
    hz=rd("hazard")
    flood = hz[hz.kind=="flood"].union_all()
    rows = []
    for r in blocks.itertuples():
        m=features.geometry_mask([r.geometry],slope.shape,T,invert=True,all_touched=True)
        rows.append(dict(blk=r.blk,slope=round(float(np.nanmean(slope[m])),2),
                         steep_pct=round(float((slope[m]>=P["hazard"]["steepPct"]).mean()*100),1),
                         flood=round(r.geometry.intersection(flood).area/r.geometry.area*100,1),
                         elev=round(float(np.nanmean(dem[m])),1)))
    pd.DataFrame(rows).to_csv(ROOT/"data/terrain_blocks.csv",index=False)
    print(f"{len(blocks)} хэсэг, {blocks.area.sum()/10000:.3f} га, {dw.hh.sum():.0f} өрх")


if __name__ == "__main__":
    main()
