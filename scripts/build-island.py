"""石垣島の形状データ app/engine/island-data.ts 、建物データ buildings-data.ts、道路データ roads-data.ts を作る。

使い方: python3 scripts/build-island.py <osm.json> <dem タイルのフォルダ> <buildings.json> <roads.json>
  osm.json  Overpass API で [out:json];way["natural"="coastline"](24.30,124.04,24.64,124.38);out geom;
  dem/      地理院タイル dem_png のズーム 12（x_y.png、x=3459..3462 y=1758..1762。404 は海なので不要）

  buildings.json  同じく [out:json];way["building"](24.31,124.06,24.63,124.36);out tags geom;
  roads.json      同じく way["highway"]

座標: 東 = -X、西 = +X、北 = +Z（1 単位 = 1 m）。離島ターミナルの北側（街側）の端が z = 0 付近。
"""
import base64, json, math, os, sys
import numpy as np
from PIL import Image

LON, LAT = 124.1555, 24.337482  # world.ts の geo() と同じ値にする
KX, KZ = 111320 * math.cos(math.radians(24.45)), 110780
TX0, TX1 = -2900, 960         # 街路を敷く範囲（world.ts の TOWN と同じ）
NX0, STEP, NN = -3400, 200, 23  # 市街の海岸線 B スプラインの制御点
DEM = dict(x0=-19400, z0=-3200, s=120, w=244, h=292)

def w(lon, lat): return 160 - (lon - LON) * KX, (lat - LAT) * KZ
def lonlat(x, z): return LON + (160 - x) / KX, LAT + z / KZ

def rings(path):
    segs = [[w(p['lon'], p['lat']) for p in e['geometry']] for e in json.load(open(path))['elements']
            if e.get('tags', {}).get('natural') == 'coastline']
    out = []
    while segs:
        c, go = segs.pop(), True
        while c[0] != c[-1] and go:
            go = False
            for i, s in enumerate(segs):
                if s[0] == c[-1]: c = c + s[1:]
                elif s[-1] == c[0]: c = s[:-1] + c
                else: continue
                segs.pop(i); go = True
                break
        if c[0] == c[-1]: out.append(c[:-1])
    return sorted(out, key=area, reverse=True)

def area(c): return abs(sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(c, c[1:] + c[:1]))) / 2

def simplify(pts, tol):
    keep, st = {0, len(pts) - 1}, [(0, len(pts) - 1)]
    P = np.array(pts)
    while st:
        a, b = st.pop()
        if b - a < 2: continue
        d = P[b] - P[a]; L = math.hypot(*d); q = P[a + 1:b] - P[a]
        e = np.abs(q[:, 0] * d[1] - q[:, 1] * d[0]) / L if L > 1e-6 else np.hypot(q[:, 0], q[:, 1])
        i = int(e.argmax())
        if e[i] > tol: keep.add(a + 1 + i); st += [(a, a + 1 + i), (a + 1 + i, b)]
    return [pts[i] for i in sorted(keep)]

def shore(x, n):
    t = min(max((x - NX0) / STEP, 1), NN - 2 - 1e-6); i = int(t); f = t - i
    b = [(1 - f) ** 3, 3 * f ** 3 - 6 * f * f + 4, -3 * f ** 3 + 3 * f * f + 3 * f + 1, f ** 3]
    return sum(n[i - 1 + k] * b[k] for k in range(4)) / 6

R = rings(sys.argv[1])
main = R[0]

# 市街の南岸: 港の切り欠きを均した B スプライン
def south(x):
    zs = [a[1] + (b[1] - a[1]) * (x - a[0]) / (b[0] - a[0]) for a, b in zip(main, main[1:] + main[:1]) if (a[0] - x) * (b[0] - x) < 0]
    return min(zs)
node = []
for i in range(NN):
    xs = [min(NX0 + i * STEP + o, TX1 + 40) for o in range(-160, 161, 20)]
    node.append(float(np.mean([south(x) for x in xs])))
# 離島ターミナル前後は漁港や船だまりの切り欠きを埋めて、まっすぐな岸壁にする
# （ターミナルの岸壁そのものは world.ts の QUAY が実際の輪郭で張り出す）
node[13:] = [-670, -500, -310, -130, -10, 0, 0, 0, 0, 0]
node = [round(v, 1) for v in node]
print('shore nodes', node)

def near(p): return min(range(len(main)), key=lambda i: math.dist(main[i], p))
a, b = near((TX1, shore(TX1, node))), near((TX0, shore(TX0, node)))
n = len(main)
arc = lambda i, j: [main[(i + k) % n] for k in range((j - i) % n + 1)]
rest = max(arc(b, a), arc(a, b)[::-1], key=len)  # b → a の北回り
new = [(x, shore(x, node)) for x in range(TX1, TX0 - 1, -40)]
R[0] = new + rest[1:-1]
print('area km2', area(main) / 1e6, '->', area(R[0]) / 1e6)

polys = []
for i, c in enumerate(R):
    # 南ぬ浜町（ターミナル前の埋立地）は宇宙港の水面にするため除く
    if area(c) < 20000 or (i and -1000 < c[0][0] < 2000 and c[0][1] < 0): continue
    h = len(c) // 2
    s = simplify(c[:h + 1], 8)[:-1] + simplify(c[h:] + c[:1], 8)[:-1]
    polys.append([(round(x), round(z)) for x, z in s])
print('polygons', [len(p) for p in polys], 'x', min(p[0] for c in polys for p in c), max(p[0] for c in polys for p in c), 'z', min(p[1] for c in polys for p in c), max(p[1] for c in polys for p in c))

tiles = {}
def tile(x, y):
    if (x, y) not in tiles:
        f = os.path.join(sys.argv[2], f'{x}_{y}.png')
        try:
            v = np.asarray(Image.open(f).convert('RGB')).astype(np.int64)
            v = v[..., 0] * 65536 + v[..., 1] * 256 + v[..., 2]
            tiles[x, y] = np.where(v == 1 << 23, 0, np.where(v > 1 << 23, v - (1 << 24), v)) * 0.01
        except OSError: tiles[x, y] = np.zeros((256, 256))
    return tiles[x, y]
def elev(x, z):
    lon, lat = lonlat(x, z)
    px = (lon + 180) / 360 * 4096 * 256
    py = (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * 4096 * 256
    return float(tile(int(px) // 256, int(py) // 256)[int(py) % 256, int(px) % 256])
D = DEM
g = np.zeros((D['h'], D['w']), np.uint8)
for j in range(D['h']):
    for i in range(D['w']):
        x, z = D['x0'] + i * D['s'], D['z0'] + j * D['s']
        v = np.mean([elev(x + o, z + p) for o in (-30, 0, 30) for p in (-30, 0, 30)])
        g[j, i] = round(min(1, math.sqrt(max(0, v) / 530)) * 255)
print('max elevation', (g.max() / 255) ** 2 * 530)

b64 = lambda a: base64.b64encode(a.tobytes()).decode()
with open(os.path.join(os.path.dirname(__file__), '../app/engine/island-data.ts'), 'w') as f:
    f.write(f'''// scripts/build-island.py が生成。手で編集しない。
// 海岸線: © OpenStreetMap contributors (ODbL) / 標高: 国土地理院 標高タイルを加工
/** 市街の海岸線（一様 3 次 B スプラインの制御点） */
export const SHORE_X0 = {NX0}, SHORE_STEP = {STEP}
export const SHORE_NODES = {json.dumps(node)}
/** 海岸線ポリゴン（Int16 の x, z の列） */
export const COAST = {json.dumps([b64(np.array(p, '<i2')) for p in polys])}
/** 標高格子（Uint8、高さ = (v / 255)^2 * 530 m） */
export const DEM = {{ x0: {D['x0']}, z0: {D['z0']}, s: {D['s']}, w: {D['w']}, h: {D['h']}, data: '{b64(g)}' }}
''')

# ---- 建物 ----
SX0, SX1, STRIP = -2830, 890, 60  # 海岸通りとトラムの帯（world.ts の TOWN）。ここに掛かる建物は除く
LEVEL = 3.2
def obb(g):
    best = None
    for p, q in zip(g, g[1:] + g[:1]):
        L = math.dist(p, q)
        if L < .3: continue
        ux, uz = (q[0] - p[0]) / L, (q[1] - p[1]) / L
        u = [x * ux + z * uz for x, z in g]; v = [-x * uz + z * ux for x, z in g]
        a, b, c, d = min(u), max(u), min(v), max(v)
        if best is None or (b - a) * (d - c) < best[0]:
            m, n = (a + b) / 2, (c + d) / 2
            best = ((b - a) * (d - c), m * ux - n * uz, m * uz + n * ux, b - a, d - c, math.atan2(-uz, ux))
    return best
def inside(x, z, c):
    r = False
    for (ax, az), (bx, bz) in zip(c, c[1:] + c[:1]):
        if (az > z) != (bz > z) and x < ax + (bx - ax) * (z - az) / (bz - az): r = not r
    return r
def tall(t, a, k, city):
    """高さ（m）。実測値のある建物はごくわずかなので、ほとんどは用途と面積からの推定"""
    num = lambda v: float(v.split(';')[0].replace('m', ''))
    try:
        if 'height' in t: return num(t['height'])
        if 'building:levels' in t: return num(t['building:levels']) * LEVEL + .6
    except ValueError: pass
    b = t['building']
    n = {'hotel': 5, 'apartments': 4, 'school': 3, 'hospital': 3}.get(b)
    if b in ('greenhouse', 'roof'): return 3.2
    if n is None and city:  # 中心街は中層が多い
        n = 1 + int((.3 + .9 * k * k) * (1 if a < 60 else 2.4 if a < 160 else 4 if a < 450 else 5))
    if n is None:
        if a < 60: n = 1
        elif a < 200: n = 1 if k < .62 else 2
        elif a < 450: n = 1 if k < .4 else 2 if k < .82 else 3
        else: return 6.5 + 3 * k
    return n * LEVEL + .5
land = [p for p in polys]
LANDMARK = {210672853, 215189967, 215189984, 211463422, 211918105, 636392007, 636392008}  # バスターミナル（landmarks.ts）と 730 交差点の角の建物（crossing.ts）、公設市場（market.ts）、旧市役所（cityhall.ts）は個別に作る
rect, poly, skip = [], [], 0
for e in json.load(open(sys.argv[3]))['elements']:
    g = [w(q['lon'], q['lat']) for q in e.get('geometry', [])]
    if e['id'] in LANDMARK or len(g) < 4 or g[0] != g[-1]: continue
    g = [tuple(q) for q in simplify(g[:-1], .25)]
    if len(g) < 3: continue
    a = area(g); box = obb(g)
    if a < 12 or box is None: continue
    _, x, z, W, D, ry = box
    city = math.hypot(x - 120, z - 260) < 620
    if any(SX0 - 12 < px < SX1 + 12 and -260 < pz - shore(px, node) < STRIP for px, pz in g) or not any(inside(x, z, c) for c in land): skip += 1; continue
    kind = 1 if e['tags']['building'] == 'greenhouse' else 0
    h = round(min(60, max(2.6, tall(e['tags'], a, e['id'] * .6180339 % 1, city))) * 10) * 2 + kind
    if a / box[0] > .9: rect += [round(x), round(z), round(W * 10), round(D * 10), round(ry * 10000), h]
    else:
        if sum(p[0] * q[1] - q[0] * p[1] for p, q in zip(g, g[1:] + g[:1])) < 0: g.reverse()
        poly += [len(g), h, round(x), round(z)] + [round(v * 10) for px, pz in g for v in (px - round(x), pz - round(z))]
print('buildings rect', len(rect) // 6, 'skipped', skip, 'poly ints', len(poly))
with open(os.path.join(os.path.dirname(__file__), '../app/engine/buildings-data.ts'), 'w') as f:
    f.write(f'''// scripts/build-island.py が生成。手で編集しない。
// 建物の輪郭: © OpenStreetMap contributors (ODbL)。高さはほとんどが推定
/** ほぼ長方形の建物（Int16）: x, z [m], 幅, 奥行き [0.1 m], 向き [1e-4 rad], 高さ [0.1 m] * 2 + (温室なら 1) */
export const RECTS = '{b64(np.array(rect, '<i2'))}'
/** それ以外（Int16）: 頂点数, 高さ（同上）, x, z [m], 頂点ごとの dx, dz [0.1 m]（x-z 平面で面積が正の向き） */
export const POLYS = '{b64(np.array(poly, '<i2'))}'
''')

# ---- 道路 ----
TYPE = {'trunk': 0, 'primary': 0, 'trunk_link': 0, 'secondary': 1, 'secondary_link': 1, 'tertiary': 2, 'tertiary_link': 2, 'unclassified': 3, 'residential': 3,
        'service': 4, 'track': 5, 'path': 6, 'footway': 6, 'pedestrian': 6}
# アーケードの通りは、両側の建物のすき間の中央を通す（market.ts の LANES と同じ値。両端は元の交差点につなぐ）
WAY_FIX = {47585326: [(-45.1, 285.2), (-47.5, 279.4), (-92.1, 221.5), (-96.5, 218.5), (-98.3, 213.5), (-124.2, 180.4), (-128.6, 177.5)],
           47585325: [(-77.8, 313.4), (-104.0, 276.8), (-120.9, 252.0), (-145.6, 212.0), (-149.0, 205.6), (-156.2, 194.9)]}
ways = []
for e in json.load(open(sys.argv[4]))['elements']:
    t = e['tags']
    if t['highway'] not in TYPE or t.get('tunnel', 'no') != 'no': continue
    g = [tuple(round(v * 10) for v in w(q['lon'], q['lat'])) for q in e['geometry']]
    if e['id'] in WAY_FIX:  # 元の頂点に近い点は元の値を使い、つながりを保つ
        g = [min(g, key=lambda p: abs(p[0] - x * 10) + abs(p[1] - z * 10)) if min(abs(p[0] - x * 10) + abs(p[1] - z * 10) for p in g) < 3 else (round(x * 10), round(z * 10)) for x, z in WAY_FIX[e['id']]]
    ways.append((TYPE[t['highway']], g))
use = {}
for _, g in ways:
    for q in set(g): use[q] = use.get(q, 0) + 1
out, nseg = [], 0
for k, g in ways:
    # 交差点の頂点は必ず残して間引く（車と歩行者が乗り換える節点になる）
    cut = [i for i, q in enumerate(g) if i in (0, len(g) - 1) or use[q] > 1]
    h = [g[0]]
    for a, b in zip(cut, cut[1:]): h += simplify(g[a:b + 1], 4)[1:]
    h = [q for i, q in enumerate(h) if i == 0 or q != h[i - 1]]
    while len(h) > 1:
        ax, az = round(h[0][0] / 10), round(h[0][1] / 10)
        n = 1
        while n < len(h) and max(abs(h[n][0] - ax * 10), abs(h[n][1] - az * 10)) < 32000: n += 1
        if n < 2: h = h[1:]; continue  # 3.2 km を超える線分はない
        out += [n, k, ax, az] + [v for x, z in h[:n] for v in (x - ax * 10, z - az * 10)]
        nseg += n - 1
        h = h[n - 1:]
print('road segments', nseg)
with open(os.path.join(os.path.dirname(__file__), '../app/engine/roads-data.ts'), 'w') as f:
    f.write(f'''// scripts/build-island.py が生成。手で編集しない。
// 道路: © OpenStreetMap contributors (ODbL)
/** Int16: 頂点数, 種別, x, z [m], 頂点ごとの dx, dz [0.1 m]。種別 0 国道・主要道 1 県道 2 一般道 3 生活道路 4 構内路 5 農道 6 歩道 */
export const ROADS = '{b64(np.array(out, '<i2'))}'
''')
