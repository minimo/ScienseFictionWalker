"""竹富島の保存地区・桟橋・防波堤・浜・なごみの塔（app/engine/taketomi-data.ts）を作る。

使い方: python3 scripts/build-taketomi.py <osm.json> <hoshinoya.json> <dem5b タイルのフォルダ>
  タイル: 国土地理院 標高タイル dem5b_png（ズーム 15）の x = 27678〜27680, y = 14099〜14101
  osm.json: Overpass API で
    [out:json];(way["natural"="beach"](24.312,124.068,24.348,124.106);way["man_made"~"pier|breakwater"](24.312,124.068,24.348,124.106);
      node["man_made"="tower"](24.312,124.068,24.348,124.106);way["name"="竹富島伝統的建造物保存地区"];);out geom;
  hoshinoya.json: 星のや竹富島のまわり（建物・池）
    [out:json][bbox:24.3167,124.0919,24.3258,124.1028];(way[building];way[natural=water];);out geom;
"""
import base64, json, math, os, struct, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from gsi_dem import Dem, patch_ts, world


def ring(c): return base64.b64encode(b''.join(struct.pack('<hh', round(x * 10 - 70000), round(z * 10)) for x, z in c)).decode()


district, beaches, piers, lines, tower = None, [], [], [], None
for e in json.load(open(sys.argv[1]))['elements']:
    t = e.get('tags', {})
    if e['type'] == 'node':
        if t.get('name') == 'なごみの塔': tower = [round(v, 1) for v in world(e['lon'], e['lat'])]
        continue
    g = e.get('geometry') or []
    c = [world(p['lon'], p['lat']) for p in g]
    closed = len(g) > 3 and g[0] == g[-1]
    if t.get('name') == '竹富島伝統的建造物保存地区': district = c[:-1]
    elif t.get('natural') == 'beach' and closed: beaches.append(c[:-1])
    elif t.get('man_made') in ('pier', 'breakwater'):
        (piers if closed else lines).append(c[:-1] if closed else c)
print('beaches', len(beaches), 'piers', len(piers), 'lines', len(lines), 'tower', tower)



def rect(c):
    """閉じた輪郭を、最長辺の向きにそろえた外接矩形 (x, z, 幅, 奥行, 向き) にする"""
    i = max(range(len(c)), key=lambda k: math.dist(c[k], c[(k + 1) % len(c)]))
    (ax, az), (bx, bz) = c[i], c[(i + 1) % len(c)]
    ux, uz = (bx - ax) / math.dist(c[i], c[(i + 1) % len(c)]), (bz - az) / math.dist(c[i], c[(i + 1) % len(c)])
    us = [x * ux + z * uz for x, z in c]; vs = [-x * uz + z * ux for x, z in c]
    u, v = (min(us) + max(us)) / 2, (min(vs) + max(vs)) / 2
    # M4(…, ry) の局所 x 軸は (cos ry, -sin ry)
    return [round(u * ux - v * uz, 1), round(u * uz + v * ux, 1), round(max(us) - min(us), 1), round(max(vs) - min(vs), 1), round(math.atan2(-uz, ux), 4)]


# 星のや竹富島: 敷地（客室の並ぶ範囲）の中の建物と、楕円のプール
villas, pool = [], None
for e in json.load(open(sys.argv[2]))['elements']:
    t, g = e.get('tags', {}), e.get('geometry') or []
    c = [world(p['lon'], p['lat']) for p in g][:-1]
    if not c: continue
    cx, cz = sum(p[0] for p in c) / len(c), sum(p[1] for p in c) / len(c)
    if not (5960 < cx < 6230 and -1930 < cz < -1660): continue
    if 'building' in t: villas.append(rect(c))
    elif t.get('natural') == 'water': pool = c
print('hoshinoya', len(villas), 'pool', pool is not None)

with open(os.path.join(os.path.dirname(__file__), '../app/engine/taketomi-data.ts'), 'w') as f:
    f.write(f'''// scripts/build-taketomi.py が生成。手で編集しない。
// © OpenStreetMap contributors (ODbL)
// 輪と線は Int16 の (x * 10 - 70000, z * 10) の列（0.1 m 単位、竹富島のまわりで Int16 に収める）
/** 竹富島伝統的建造物群保存地区 */
export const DISTRICT = {json.dumps(ring(district))}
/** 浜 */
export const TK_BEACHES = {json.dumps([ring(c) for c in beaches])}
/** 輪郭のある桟橋と防波堤（東港） */
export const TK_PIERS = {json.dumps([ring(c) for c in piers])}
/** 線だけの桟橋と防波堤（西桟橋など） */
export const TK_LINES = {json.dumps([ring(c) for c in lines])}
/** なごみの塔 */
export const NAGOMI = {{ x: {tower[0]}, z: {tower[1]} }}
// 標高: 国土地理院 標高タイル（DEM5B）を加工
''')
    f.write(f'''/** 星のや竹富島の建物（x, z, 幅, 奥行, 向き。OSM の輪郭の外接矩形）と、楕円のプールの輪郭 */
export const HOSHINOYA: number[][] = {json.dumps(villas)}
export const HOSHI_POOL = {json.dumps(ring(pool))}
''')
    dem = Dem(sys.argv[3])
    f.write(patch_ts('TK_DEM', '竹富島の集落まわりの標高格子（1.1 km × 1.35 km）', dem, 6680, -1700, 5, 217, 271, 0.1))
    f.write(patch_ts('TK_DEM2', '竹富島の南東（星のや竹富島・アイヤル浜）の標高格子（0.9 km × 0.9 km）', dem, 5560, -2300, 5, 181, 181, 0.1))
