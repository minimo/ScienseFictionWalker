"""国土地理院 標高タイル（PNG 形式、ズーム 15）を読む。build-cape.py・build-kabira.py が使う。

numpy なしで動くよう、PNG は自前で読む。タイルは {フォルダ}/15_{x}_{y}.png に置く。
海だけのタイルは配信されないので無くてよい（404 の応答を保存したものも無いものとして扱う）。
"""
import base64, math, os, struct, zlib

LON, LAT = 124.1555, 24.337482  # world.ts の geo() と同じ値にする
KX, KZ = 111320 * math.cos(math.radians(24.45)), 110780


def world(lon, lat): return 160 - (lon - LON) * KX, (lat - LAT) * KZ
def lonlat(x, z): return LON + (160 - x) / KX, LAT + z / KZ


def tiles_for(x0, z0, x1, z1, zoom=15):
    """範囲を覆うタイル番号の一覧（取得用）"""
    out = set()
    for x, z in ((x0, z0), (x1, z1), (x0, z1), (x1, z0)):
        lon, lat = lonlat(x, z); n = 2 ** zoom
        out.add((int((lon + 180) / 360 * n), int((1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n)))
    xs, ys = [t[0] for t in out], [t[1] for t in out]
    return [(a, b) for a in range(min(xs), max(xs) + 1) for b in range(min(ys), max(ys) + 1)]


def read_rgb(path):
    b = open(path, 'rb').read()
    if b[:8] != b'\x89PNG\r\n\x1a\n': raise FileNotFoundError(path)
    p, idat, w = 8, b'', 0
    while p < len(b):
        n, = struct.unpack('>I', b[p:p + 4]); t = b[p + 4:p + 8]; d = b[p + 8:p + 8 + n]; p += 12 + n
        if t == b'IHDR': w, _, bd, ct = struct.unpack('>IIBB', d[:10]); assert bd == 8 and ct == 2
        elif t == b'IDAT': idat += d
    raw, st, rows, prev, i = zlib.decompress(idat), w * 3, [], bytearray(w * 3), 0
    for _ in range(w):
        f = raw[i]; cur = bytearray(raw[i + 1:i + 1 + st]); i += 1 + st
        for k in range(st):
            a = cur[k - 3] if k >= 3 else 0; c = prev[k - 3] if k >= 3 else 0; u = prev[k]
            if f == 1: cur[k] = (cur[k] + a) & 255
            elif f == 2: cur[k] = (cur[k] + u) & 255
            elif f == 3: cur[k] = (cur[k] + (a + u) // 2) & 255
            elif f == 4:
                q = a + u - c; pa, pb, pc = abs(q - a), abs(q - u), abs(q - c)
                cur[k] = (cur[k] + (a if pa <= pb and pa <= pc else u if pb <= pc else c)) & 255
        rows.append(cur); prev = cur
    return rows


class Dem:
    def __init__(self, folder): self.folder, self.tiles = folder, {}

    def tile(self, x, y):
        if (x, y) not in self.tiles:
            try:
                rows = read_rgb(os.path.join(self.folder, f'15_{x}_{y}.png'))
                self.tiles[x, y] = [[None if v == 1 << 23 else (v - (1 << 24) if v > 1 << 23 else v) * 0.01
                                     for v in (r[3 * k] * 65536 + r[3 * k + 1] * 256 + r[3 * k + 2] for k in range(256))] for r in rows]
            except FileNotFoundError:
                self.tiles[x, y] = None
        return self.tiles[x, y]

    def px(self, a, b):
        t = self.tile(a // 256, b // 256)
        return None if t is None else t[b % 256][a % 256]

    def at(self, x, z):
        """ゲーム座標での標高（m）。データのない所（海）は None"""
        lon, lat = lonlat(x, z); n = 2 ** 15 * 256
        i = (lon + 180) / 360 * n - 0.5
        j = (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n - 0.5
        i0, j0 = math.floor(i), math.floor(j); fx, fy = i - i0, j - j0
        c = [self.px(i0, j0), self.px(i0 + 1, j0), self.px(i0, j0 + 1), self.px(i0 + 1, j0 + 1)]
        if any(v is None for v in c): return None
        return (c[0] * (1 - fx) + c[1] * fx) * (1 - fy) + (c[2] * (1 - fx) + c[3] * fx) * fy


def patch_ts(name, doc, dem, x0, z0, s, w, h, unit=0.4):
    """標高格子（Uint8、高さ = v * unit m、海は 0）を TS の定数にする"""
    out = bytearray()
    for j in range(h):
        for i in range(w):
            e = dem.at(x0 + i * s, z0 + j * s)
            out.append(0 if e is None else min(255, max(0, round(e / unit))))
    print(name, 'max', max(out) * unit)
    return f'''/** {doc}（Uint8、高さ = v * {unit} m、海は 0） */
export const {name} = {{ x0: {x0}, z0: {z0}, s: {s}, w: {w}, h: {h}, unit: {unit}, data: '{base64.b64encode(bytes(out)).decode()}' }}
'''
