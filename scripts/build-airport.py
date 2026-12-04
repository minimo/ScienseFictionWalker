"""石垣空港の形状データ app/engine/airport-data.ts を作る。

使い方: python3 scripts/build-airport.py <airport.json>
  airport.json  Overpass API で
    [out:json];(way["aeroway"](24.37,124.22,24.42,124.27);node["aeroway"](24.37,124.22,24.42,124.27);
    way["amenity"="parking"](24.38,124.23,24.41,124.26);way["building"="yes"]["man_made"="tower"](24.385,124.235,24.41,124.26););out geom;

座標は build-island.py と同じ（東 = -X、北 = +Z、1 単位 = 1 m）。
"""
import json, math, os, sys

LON, LAT = 124.1555, 24.337482
KX, KZ = 111320 * math.cos(math.radians(24.45)), 110780
def w(lon, lat): return [round(160 - (lon - LON) * KX, 1), round((lat - LAT) * KZ, 1)]

d = {k: [] for k in ('taxiways', 'aprons', 'terminals', 'bridges', 'gates', 'helipads', 'windsocks', 'als', 'parking')}
for e in json.load(open(sys.argv[1]))['elements']:
    t = e.get('tags', {})
    a = t.get('aeroway')
    if e['type'] == 'node':
        p = w(e['lon'], e['lat'])
        if a == 'gate': d['gates'].append(p + [int(t['ref'])])
        elif a == 'windsock': d['windsocks'].append(p)
        elif a == 'navigationaid' and t.get('navigationaid') == 'als': d['als'].append(p)
        continue
    g = [w(q['lon'], q['lat']) for q in e['geometry']]
    flat = lambda: [v for q in g for v in q]
    if a == 'runway': d['runway'] = g[0] + g[-1] + [float(t.get('width', 45))]
    elif a == 'taxiway': d['taxiways'].append(flat())
    elif a == 'apron': d['aprons'].append(flat()[:-2])
    elif a == 'terminal': d['terminals'].append(flat()[:-2])
    elif a == 'jet_bridge': d['bridges'].append(flat())
    elif a == 'helipad':
        d['helipads'].append([round(sum(q[0] for q in g[:-1]) / (len(g) - 1), 1), round(sum(q[1] for q in g[:-1]) / (len(g) - 1), 1)])
    elif a == 'stopway': d.setdefault('stopways', []).append(flat())
    elif t.get('amenity') == 'parking': d['parking'].append(flat()[:-2])
    elif t.get('man_made') == 'tower': d['tower'] = [round(sum(q[0] for q in g[:-1]) / (len(g) - 1), 1), round(sum(q[1] for q in g[:-1]) / (len(g) - 1), 1)]
d['gates'].sort(key=lambda p: p[2])

with open(os.path.join(os.path.dirname(__file__), '../app/engine/airport-data.ts'), 'w') as f:
    f.write('// scripts/build-airport.py が生成。手で編集しない。\n// 空港の輪郭: © OpenStreetMap contributors (ODbL)\n')
    f.write('/** 座標は [x, z, x, z, ...]（m）。runway は両端と幅、gates は [x, z, 番号] */\n')
    f.write('export const AIRPORT_DATA = ' + json.dumps(d, separators=(',', ':')) + ' as const\n')
print({k: len(v) for k, v in d.items()})
