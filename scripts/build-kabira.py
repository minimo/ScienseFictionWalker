"""川平湾の細かい標高・小島・浜（app/engine/kabira-data.ts）を作る。

使い方: python3 scripts/build-kabira.py <osm.json> <dem5b タイルのフォルダ>
  osm.json: Overpass API で
    [out:json];(way["natural"="coastline"](24.440,124.120,24.480,124.170);way["natural"="beach"](24.440,124.120,24.480,124.170););out geom;
  タイル: 国土地理院 標高タイル dem5b_png（ズーム 15）の x = 27682〜27685, y = 14085〜14088
"""
import base64, json, os, struct, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from gsi_dem import Dem, patch_ts, world

X0, Z0, S, W, H = 600, 12600, 5, 281, 341  # 湾のまわり 1.4 km × 1.7 km
X1, Z1 = X0 + (W - 1) * S, Z0 + (H - 1) * S


def area(c): return abs(sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(c, c[1:] + c[:1]))) / 2
def inside(c): return all(X0 + 40 < x < X1 - 40 and Z0 + 40 < z < Z1 - 40 for x, z in c)
def ring(c): return base64.b64encode(b''.join(struct.pack('<hh', round(x), round(z)) for x, z in c)).decode()


islets, beaches = [], []
for e in json.load(open(sys.argv[1]))['elements']:
    g = e.get('geometry') or []
    if len(g) < 4 or g[0] != g[-1]: continue
    c = [world(p['lon'], p['lat']) for p in g[:-1]]
    if not inside(c): continue
    t = e.get('tags', {})
    # 2 ha 以上の島は build-island.py の COAST に入っている
    if t.get('natural') == 'coastline' and area(c) < 20000: islets.append(c)
    elif t.get('natural') == 'beach': beaches.append(c)
print('islets', len(islets), 'beaches', len(beaches))

with open(os.path.join(os.path.dirname(__file__), '../app/engine/kabira-data.ts'), 'w') as f:
    f.write('// scripts/build-kabira.py が生成。手で編集しない。\n// 海岸線・浜: © OpenStreetMap contributors (ODbL) / 標高: 国土地理院 標高タイル（DEM5B）を加工\n')
    f.write(patch_ts('KABIRA', '川平湾の標高格子', Dem(sys.argv[2]), X0, Z0, S, W, H))
    f.write(f'/** 2 ha 未満の小島の海岸線（Int16 の x, z の列、反時計回りとは限らない） */\nexport const ISLETS = {json.dumps([ring(c) for c in islets])}\n')
    f.write(f'/** 浜（Int16 の x, z の列） */\nexport const BEACHES = {json.dumps([ring(c) for c in beaches])}\n')
