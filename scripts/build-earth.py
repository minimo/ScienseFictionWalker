"""高空から見る地球の陸の形 public/earth/land.png を作る。

使い方: python3 scripts/build-earth.py <ne フォルダ>
  ne/  Natural Earth（パブリックドメイン）の GeoJSON
       https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ の
       ne_10m_land.geojson ne_10m_minor_islands.geojson ne_10m_lakes.geojson

出力: 8192×4096 の正距円筒図法（左端が西経 180 度、上端が北緯 90 度）のグレースケール PNG。
値は海岸線までの符号付き距離で、128 + 距離(km) * 2（陸が正、±64 km で飽和）。
石垣島と竹富島は島のメッシュで描くので除く。numpy・Pillow・scipy が必要。
"""
import json, math, os, sys
import numpy as np
from PIL import Image, ImageDraw
from scipy.ndimage import distance_transform_edt

W, H, SS = 8192, 4096, 4           # 出力の大きさと、塗るときの細かさ
SW, SH = W * SS, H * SS
RANGE = 64.0                       # km
KM = 2 * math.pi * 6371.0 / SW     # 細かい格子 1 つの南北の長さ（km）
SKIP = (124.04, 124.38, 24.30, 24.64)  # 島のメッシュの範囲（build-island.py の取得範囲）
BAND = 64                          # 出力の行数ずつ距離を求める

def polys(path, rank=99):
    g = [f['geometry'] for f in json.load(open(path))['features'] if (f['properties'].get('scalerank') or 0) <= rank]
    for x in g:
        if x is None: continue
        yield from (x['coordinates'] if x['type'] == 'MultiPolygon' else [x['coordinates']])

def xy(ring): return [((lon + 180) / 360 * SW, (90 - lat) / 180 * SH) for lon, lat in ring]

def skip(ring):
    cx = sum(p[0] for p in ring) / len(ring); cy = sum(p[1] for p in ring) / len(ring)
    return SKIP[0] < cx < SKIP[1] and SKIP[2] < cy < SKIP[3]

def main(ne):
    img = Image.new('1', (SW, SH), 0)
    d = ImageDraw.Draw(img)
    for name in ('ne_10m_land', 'ne_10m_minor_islands'):
        for p in polys(os.path.join(ne, name + '.geojson')):
            if skip(p[0]): continue
            d.polygon(xy(p[0]), fill=1)
            for h in p[1:]: d.polygon(xy(h), fill=0)
    for p in polys(os.path.join(ne, 'ne_10m_lakes.geojson'), 1):  # 宇宙から見える大きな湖だけ
        d.polygon(xy(p[0]), fill=0)
    land = np.array(img, dtype=bool)
    del img
    out = np.zeros((H, W), np.uint8)
    pad = int(RANGE / KM) + 8
    for r0 in range(0, H, BAND):
        a, b = r0 * SS, (r0 + BAND) * SS
        lat = 90 - (r0 + BAND / 2) / H * 180
        cs = max(math.cos(math.radians(lat)), 1e-3)
        pc = min(SW // 2, int(pad / cs) + 8)
        top, bot = max(0, a - pad), min(SH, b + pad)
        m = np.pad(land[top:bot], ((0, 0), (pc, pc)), mode='wrap')
        sam = (KM, KM * cs)
        sd = distance_transform_edt(m, sampling=sam) - distance_transform_edt(~m, sampling=sam)
        sd = sd[a - top:a - top + (b - a), pc:pc + SW]
        sd = sd.reshape(BAND, SS, W, SS).mean(axis=(1, 3))
        out[r0:r0 + BAND] = np.clip(np.round(128 + sd * 2), 0, 255).astype(np.uint8)
        print(f'\r{r0 + BAND}/{H}', end='', flush=True)
    print()
    os.makedirs('public/earth', exist_ok=True)
    Image.fromarray(out).save('public/earth/land.png', optimize=True)
    print('public/earth/land.png', os.path.getsize('public/earth/land.png') // 1024, 'KB')

if __name__ == '__main__':
    main(sys.argv[1])
