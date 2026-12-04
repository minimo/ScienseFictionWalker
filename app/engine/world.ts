// ワールドの形状定義。石垣島を実寸で置く（東 = -X、西 = +X、北 = +Z、南の海 = -Z。単位はメートル）。
// 市街は「海岸線からの距離 d = z - shore(x)」、それ以外は海岸線ポリゴンからの符号付き距離 d（陸が正）で扱う。
import { AIRPORT_DATA } from './airport-data'
import { COAST, DEM, SHORE_NODES, SHORE_STEP, SHORE_X0 } from './island-data'

export const STREET_Y = 4
export const LAMP = 32
/** 海岸通りとトラムの帯。x0–x1 が海岸線を均した区間、sx0–sx1 が通りのある区間、depth が平らに造成した奥行き */
export const TOWN = { x0: -2900, x1: 960, sx0: -2830, sx1: 890, depth: 75 }
/** 離島ターミナルから沖の発着場へ延びる桟橋 */
export const PIER = { x: 160, w: 7, z0: 2, z1: -340, padZ: -380, padR: 58 }
/** 離島ターミナルの岸壁（実際の岸壁線。凸な輪郭 [x, z]） */
export const QUAY = [[-6, 2], [62, -55], [343, -94], [356, 2]] as const
/** 岸壁の海側の縁 */
export const quaySouth = (x: number) => -55 - ((x - 62) * 39) / 281
/** 海岸通り以外に植える椰子（施設側が追加する） */
export const PALM_SPOTS: { x: number; z: number; h: number }[] = []
/** 施設側が追加する: 立っている人、木を植えない円 */
export const CROWD: { x: number; z: number; a: number }[] = []
export const NO_TREES: { x: number; z: number; r: number }[] = []
/** 公設市場の中心と向き（局所 +v = アーケード側の正面、u = 正面から見て右） */
export const MARKET = { x: -96.45, z: 255.55, ry: Math.atan2(0.808, -0.59) }
/** 2 階へ上がる大階段: v0（下）から v1（上）、その奥に踊り場 */
export const MARKET_STAIR = { u0: -12.7, u1: -7.6, v0: 19.2, v1: 10.8, land: 2, h: 4.2 }
const marketStair = (x: number, z: number) => {
  const dx = x - MARKET.x, dz = z - MARKET.z, c = Math.cos(MARKET.ry), s = Math.sin(MARKET.ry), u = dx * c - dz * s, v = dx * s + dz * c, q = MARKET_STAIR
  return u < q.u0 || u > q.u1 || v > q.v0 || v < q.v1 - q.land ? 0 : Math.min(1, (q.v0 - v) / (q.v0 - q.v1)) * q.h
}
/** 施設の駐車場に停める車 */
export const PARKED: { x: number; z: number; a: number }[] = []
/** 旧市役所の正面中央と向き（+v = 南の外側、u = 正面から見て右） */
export const HALL = { x: 141.7, z: 319.55, ry: Math.atan2(-0.214, -0.977) }
/** 玄関前の基壇。v1 から南へ石段 1.75m */
export const HALL_TERRACE = { u0: -10.4, u1: 10.4, v0: -6, v1: 7, h: 0.75 }
const hallTerrace = (x: number, z: number) => {
  const dx = x - HALL.x, dz = z - HALL.z, c = Math.cos(HALL.ry), s = Math.sin(HALL.ry), u = dx * c - dz * s, v = dx * s + dz * c, q = HALL_TERRACE
  return u < q.u0 || u > q.u1 || v < q.v0 || v > q.v1 + 1.75 || (v > q.v1 && Math.abs(u) > 3.15) ? 0 : Math.min(1, (q.v1 + 1.75 - v) / 1.75) * q.h
}
/** バスターミナルの敷地（木を植えない） */
export const inBusYard = (x: number, z: number) => {
  const c = 0.9875, s = 0.1575, dx = x - 26, dz = z - 92
  return Math.abs(dx * c - dz * s) < 64 && Math.abs(dx * s + dz * c) < 20
}
export const QUAY_RY = Math.atan2(39, 281)
/** 浮桟橋: 岸壁の縁の x。渡り橋（gang × gw）の先に台船（len × w） */
export const DOCKS = [{ x: 84 }, { x: 118 }, { x: 206 }, { x: 242 }, { x: 278 }]
export const DOCK = { gang: 13, gw: 4, len: 42, w: 10 }
const onDock = (x: number, z: number, inset = 0) => z < -50 && DOCKS.some((d) => {
  const dx = x - d.x, dz = z - quaySouth(d.x), c = Math.cos(QUAY_RY), s = Math.sin(QUAY_RY), u = Math.abs(dx * c - dz * s), t = -(dx * s + dz * c)
  return (t > -2 && t < DOCK.gang + 1.5 && u < DOCK.gw / 2 - inset) || (t > DOCK.gang + inset && t < DOCK.gang + DOCK.len - inset && u < DOCK.w / 2 - inset)
})
const onQuay = (x: number, z: number, inset = 0) => QUAY.every(([ax, az], i) => {
  const [bx, bz] = QUAY[(i + 1) % QUAY.length]!
  return ((bx - ax) * (z - az) - (bz - az) * (x - ax)) / Math.hypot(bx - ax, bz - az) > (i === 3 ? 0 : inset) // 街側の辺は通れる
})

export const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v))
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t
export const smooth = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a))
  return t * t * (3 - 2 * t)
}

// ---- 石垣空港 ----
const [RAX, RAZ, RBX, RBZ] = AIRPORT_DATA.runway, RLEN = Math.hypot(RBX - RAX, RBZ - RAZ)
/** 滑走路の中点が原点。u は滑走路に沿って南西（04 側）が正、v は横方向でターミナル側が正。y は造成した地盤の高さ */
export const AIRPORT = { x: (RAX + RBX) / 2, z: (RAZ + RBZ) / 2, dx: (RBX - RAX) / RLEN, dz: (RBZ - RAZ) / RLEN, len: RLEN, y: 35 }
export const toField = (x: number, z: number) => ({ u: (x - AIRPORT.x) * AIRPORT.dx + (z - AIRPORT.z) * AIRPORT.dz, v: (x - AIRPORT.x) * AIRPORT.dz - (z - AIRPORT.z) * AIRPORT.dx })
export const fromField = (u: number, v: number) => ({ x: AIRPORT.x + u * AIRPORT.dx + v * AIRPORT.dz, z: AIRPORT.z + u * AIRPORT.dz - v * AIRPORT.dx })
/** 平らに造成した範囲（u0, u1, v0, v1）: 滑走路と着陸帯・平行誘導路、エプロン・ターミナル・駐車場 */
const FIELD_RECTS = [[-1135, 1135, -160, 205], [250, 960, 150, 640]] as const
/** 造成範囲の縁からの距離（内側は 0） */
export function fieldGap(x: number, z: number) {
  const { u, v } = toField(x, z)
  let g = 1e9
  for (const [u0, u1, v0, v1] of FIELD_RECTS) g = Math.min(g, Math.hypot(Math.max(u0 - u, 0, u - u1), Math.max(v0 - v, 0, v - v1)))
  return g
}
/** 造成の度合い（造成範囲で 1、縁から 160 m で 0） */
export const airfield = (x: number, z: number) => (Math.abs(x - AIRPORT.x) > 1500 || Math.abs(z - AIRPORT.z) > 1500 ? 0 : smooth(160, 0, fieldGap(x, z)))

/** 再現性のある乱数 */
export function rng(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const h2 = (x: number, y: number) => {
  let n = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263)
  n = Math.imul(n ^ (n >>> 13), 1274126177)
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296
}
export function vnoise(x: number, y: number) {
  const ix = Math.floor(x), iy = Math.floor(y)
  let fx = x - ix, fy = y - iy
  fx = fx * fx * fx * (fx * (fx * 6 - 15) + 10)
  fy = fy * fy * fy * (fy * (fy * 6 - 15) + 10)
  return lerp(lerp(h2(ix, iy), h2(ix + 1, iy), fx), lerp(h2(ix, iy + 1), h2(ix + 1, iy + 1), fx), fy)
}
export function fbm(x: number, y: number, oct = 5) {
  let a = 0.5, s = 0
  for (let i = 0; i < oct; i++) {
    s += a * vnoise(x, y)
    const nx = x * 1.6 - y * 1.2 + 17.3
    y = x * 1.2 + y * 1.6 + 9.1
    x = nx
    a *= 0.5
  }
  return s
}

/** 市街（南岸）の海岸線 z 座標 */
export function shore(x: number) {
  const t = clamp((x - SHORE_X0) / SHORE_STEP, 1, SHORE_NODES.length - 2.001), i = Math.floor(t), f = t - i, g = 1 - f, n = SHORE_NODES
  return (g * g * g * n[i - 1]! + (3 * f * f * f - 6 * f * f + 4) * n[i]! + (-3 * f * f * f + 3 * f * f + 3 * f + 1) * n[i + 1]! + f * f * f * n[i + 2]!) / 6
}
export const shoreSlope = (x: number) => (shore(x + 1) - shore(x - 1)) / 2

export const bytes = (b: string) => Uint8Array.from(atob(b), c => c.charCodeAt(0))

/** 島の海岸線（[x, z, x, z, ...] の閉じた輪）。先頭が石垣島、残りは竹富島などの小島 */
export const coastRings = COAST.map(c => new Int16Array(bytes(c).buffer))

/** 海岸線からの符号付き距離の格子（陸が正） */
export const SDF = { x0: -21000, z0: -5500, s: 50, w: 640, h: 770 }
export const sdfData = /* @__PURE__ */ buildSdf()
function buildSdf() {
  const { x0, z0, s, w, h } = SDF
  const ax: number[] = [], az: number[] = [], bx: number[] = [], bz: number[] = []
  const near = new Int32Array(w * h).fill(-1), dist = new Float32Array(w * h).fill(1e9), inside = new Uint8Array(w * h)
  const test = (c: number, i: number, j: number, k: number) => {
    const px = x0 + i * s, pz = z0 + j * s, ux = bx[k]! - ax[k]!, uz = bz[k]! - az[k]!
    const t = clamp(((px - ax[k]!) * ux + (pz - az[k]!) * uz) / (ux * ux + uz * uz || 1))
    const q = Math.hypot(px - ax[k]! - ux * t, pz - az[k]! - uz * t)
    if (q < dist[c]!) { dist[c] = q; near[c] = k }
  }
  for (const r of coastRings) {
    const n = r.length / 2
    for (let e = 0; e < n; e++) {
      const f = (e + 1) % n, k = ax.length
      ax.push(r[e * 2]!); az.push(r[e * 2 + 1]!); bx.push(r[f * 2]!); bz.push(r[f * 2 + 1]!)
      // 線分のまわりの格子点は直接計算する
      const i0 = Math.floor((Math.min(ax[k]!, bx[k]!) - x0) / s) - 1, i1 = Math.ceil((Math.max(ax[k]!, bx[k]!) - x0) / s) + 1
      const j0 = Math.floor((Math.min(az[k]!, bz[k]!) - z0) / s) - 1, j1 = Math.ceil((Math.max(az[k]!, bz[k]!) - z0) / s) + 1
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) test(j * w + i, i, j, k)
      // 内外判定（走査線との交差で反転）
      if (az[k] !== bz[k]) for (let j = Math.max(0, j0); j <= j1; j++) {
        const pz = z0 + j * s
        if ((az[k]! <= pz) === (bz[k]! <= pz)) continue
        const x = ax[k]! + ((bx[k]! - ax[k]!) * (pz - az[k]!)) / (bz[k]! - az[k]!)
        for (let i = Math.max(0, Math.ceil((x - x0) / s)); i < w; i++) inside[j * w + i]! ^= 1
      }
    }
  }
  // 最寄りの線分を隣へ伝播させる
  for (let pass = 0; pass < 2; pass++) {
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) for (const [di, dj] of [[-1, 0], [0, -1], [-1, -1], [1, -1]] as const) {
      const a = i + di, b = j + dj
      if (a >= 0 && a < w && b >= 0 && near[b * w + a]! >= 0) test(j * w + i, i, j, near[b * w + a]!)
    }
    for (let j = h - 1; j >= 0; j--) for (let i = w - 1; i >= 0; i--) for (const [di, dj] of [[1, 0], [0, 1], [1, 1], [-1, 1]] as const) {
      const a = i + di, b = j + dj
      if (a >= 0 && a < w && b < h && near[b * w + a]! >= 0) test(j * w + i, i, j, near[b * w + a]!)
    }
  }
  return dist.map((v, c) => (inside[c] ? v : -v))
}

const grid = (a: ArrayLike<number>, w: number, h: number, u: number, v: number) => {
  u = clamp(u, 0, w - 1.001); v = clamp(v, 0, h - 1.001)
  const i = Math.floor(u), j = Math.floor(v), k = j * w + i
  return lerp(lerp(a[k]!, a[k + 1]!, u - i), lerp(a[k + w]!, a[k + w + 1]!, u - i), v - j)
}
/** 市街の座標系を使う度合い */
const townW = (x: number, a: number) => smooth(TOWN.x0, TOWN.x0 + 60, x) * smooth(TOWN.x1, TOWN.x1 - 60, x) * smooth(2600, 1800, a)

/** 海岸線からの符号付き距離（陸が正） */
export function coast(x: number, z: number) {
  const a = z - shore(x), w = townW(x, a)
  return w >= 1 ? a : lerp(grid(sdfData, SDF.w, SDF.h, (x - SDF.x0) / SDF.s, (z - SDF.z0) / SDF.s), a, w)
}
/** 街路のある範囲か */
export const inTown = (x: number) => x > TOWN.sx0 && x < TOWN.sx1

/** GLSL 側の海岸線（shore・coast と同一式） */
export const SHORE_GLSL = /* glsl */ `
uniform sampler2D uCoast;
const float SN[${SHORE_NODES.length}]=float[${SHORE_NODES.length}](${SHORE_NODES.map(n => n.toFixed(1)).join(',')});
float shoreZ(float x){
  float t=clamp((x-(${SHORE_X0.toFixed(1)}))/${SHORE_STEP.toFixed(1)},1.,${(SHORE_NODES.length - 2.001).toFixed(3)}); int i=int(t); float f=t-float(i), g=1.-f;
  return (g*g*g*SN[i-1]+(3.*f*f*f-6.*f*f+4.)*SN[i]+(-3.*f*f*f+3.*f*f+3.*f+1.)*SN[i+1]+f*f*f*SN[i+2])/6.;
}
float inTown(float x){ return step(${TOWN.sx0.toFixed(1)},x)*step(x,${TOWN.sx1.toFixed(1)}); }
float coastD(vec2 p){
  float a=p.y-shoreZ(p.x);
  float w=smoothstep(0.,60.,p.x-(${TOWN.x0.toFixed(1)}))*smoothstep(0.,60.,${TOWN.x1.toFixed(1)}-p.x)*(1.-smoothstep(1800.,2600.,a));
  return mix(texture2D(uCoast,((p-vec2(${SDF.x0.toFixed(1)},${SDF.z0.toFixed(1)}))/${SDF.s.toFixed(1)}+.5)/vec2(${SDF.w}.,${SDF.h}.)).r,a,w);
}`

const demM = Float32Array.from(bytes(DEM.data), v => (v / 255) ** 2 * 530)
/** 実際の標高（国土地理院の標高タイルを間引いたもの） */
const elevation = (x: number, z: number) => grid(demM, DEM.w, DEM.h, (x - DEM.x0) / DEM.s, (z - DEM.z0) / DEM.s)

/** 地形の高さ */
export function height(x: number, z: number) {
  const d = coast(x, z)
  if (d <= -5) return Math.max(-14, 2.5 + (d + 5) * 0.054)
  if (d < 0) return lerp(2.5, STREET_Y, (d + 5) / 5)
  const flat = smooth(TOWN.x0 - 700, TOWN.x0, x) * smooth(TOWN.x1 + 700, TOWN.x1, x) * smooth(TOWN.depth + 260, TOWN.depth, z - shore(x))
  if (flat >= 1) return STREET_Y
  const e = Math.max(0, elevation(x, z) - STREET_Y) * (1 - flat) * smooth(0, 160, d)
  // 標高格子より細かい起伏を足す
  // 市街は道路と建物が乗るので、標高格子のまま滑らかにしておく
  const town = smooth(-3600, -2900, x) * smooth(2600, 1900, x) * smooth(3000, 2300, z)
  const y = STREET_Y + e + (1 - town) * (e > 1 ? Math.min(e, 110) * 0.3 * (fbm(x * 0.005, z * 0.005, 5) - 0.48) : 0)
  const f = airfield(x, z)
  return f > 0 ? lerp(y, AIRPORT.y, f) : y
}

// ---- 歩行用の当たり判定（向きのある箱を区画ごとに登録する） ----
interface Box { x: number; z: number; hw: number; hd: number; c: number; s: number }
const CELL = 64, cells = new Map<number, Box[]>()
const cellKey = (i: number, j: number) => i * 4096 + j
export function addCollider(x: number, z: number, w: number, d: number, ry = 0) {
  const b = { x, z, hw: w / 2, hd: d / 2, c: Math.cos(ry), s: Math.sin(ry) }, r = Math.hypot(b.hw, b.hd) + 1
  for (let i = Math.floor((x - r) / CELL); i <= Math.floor((x + r) / CELL); i++) for (let j = Math.floor((z - r) / CELL); j <= Math.floor((z + r) / CELL); j++) {
    const k = cellKey(i, j), l = cells.get(k)
    if (l) l.push(b)
    else cells.set(k, [b])
  }
}

/** 半径 r の円が建物などに掛かるか */
export const blocked = (x: number, z: number, r: number) => (cells.get(cellKey(Math.floor(x / CELL), Math.floor(z / CELL))) ?? []).some((b) => {
  const dx = x - b.x, dz = z - b.z
  return Math.abs(dx * b.c - dz * b.s) < b.hw + r && Math.abs(dx * b.s + dz * b.c) < b.hd + r
})

/** 歩行面の高さ（縁石・岸壁・桟橋を含む） */
export function walkHeight(x: number, z: number) {
  if (z < PIER.z0 && z > PIER.z1 - 12 && Math.abs(x - PIER.x) < PIER.w) return STREET_Y
  if (z < PIER.z0 && (onQuay(x, z) || onDock(x, z))) return STREET_Y
  if (Math.hypot(x - PIER.x, z - PIER.padZ) < PIER.padR) return STREET_Y
  if (Math.abs(x - HALL.x) < 16 && Math.abs(z - HALL.z) < 16) { const h = hallTerrace(x, z); if (h) return STREET_Y + h }
  if (Math.abs(x - MARKET.x) < 26 && Math.abs(z - MARKET.z) < 26) { const h = marketStair(x, z); if (h) return STREET_Y + h }
  const y = height(x, z)
  if (!inTown(x) || y > STREET_Y + 0.01) return y
  const d = z - shore(x)
  return d > 0.4 && d < 13.5 ? y + 0.15 : y
}

const onPier = (x: number, z: number) =>
  (z < PIER.z0 + 2 && z > PIER.z1 - 12 && Math.abs(x - PIER.x) < PIER.w - 0.6)
  || onQuay(x, z, 0.8) || onDock(x, z, 0.5)
  || Math.hypot(x - PIER.x, z - PIER.padZ) < PIER.padR - 1

/** 歩いて立てる場所か（桟橋・岸壁・発着場、または波打ち際より陸側） */
export const standable = (x: number, z: number) => onPier(x, z) || coast(x, z) >= -46

/** 進行方向 1.5m 先までの平均勾配で登坂可否を判定（下りは制限しない） */
function tooSteep(ox: number, oz: number, x: number, z: number) {
  const l = Math.hypot(x - ox, z - oz)
  if (l < 1e-5) return false
  const k = 1.5 / l
  return (height(ox + (x - ox) * k, oz + (z - oz) * k) - height(ox, oz)) / 1.5 > 2
}

/** 移動後の座標を補正する */
export function resolve(p: { x: number; z: number }, ox: number, oz: number, r = 0.35) {
  // 桟橋の上にいたら端から落ちない
  const wasPier = oz < -3 && onPier(ox, oz) && walkHeight(ox, oz) === STREET_Y && height(ox, oz) < 3
  if (wasPier && p.z < -3 && !onPier(p.x, p.z)) {
    if (onPier(p.x, oz)) p.z = oz
    else if (onPier(ox, p.z)) p.x = ox
    else { p.x = ox; p.z = oz }
    return
  }
  if (!onPier(p.x, p.z)) {
    // 波打ち際より沖へは出られない。岸へ向かう勾配に沿って押し戻す
    for (let i = 0; i < 3; i++) {
      const d = coast(p.x, p.z)
      if (d >= -46) break
      const gx = (coast(p.x + 2, p.z) - coast(p.x - 2, p.z)) / 4, gz = (coast(p.x, p.z + 2) - coast(p.x, p.z - 2)) / 4
      const k = (-45.99 - d) / Math.max(0.2, gx * gx + gz * gz)
      p.x += gx * k; p.z += gz * k
    }
    // 急斜面は登れないが、等高線方向へは滑って進める
    if (height(p.x, p.z) > STREET_Y + 2 && tooSteep(ox, oz, p.x, p.z)) {
      if (!tooSteep(ox, oz, p.x, oz)) p.z = oz
      else if (!tooSteep(ox, oz, ox, p.z)) p.x = ox
      else { p.x = ox; p.z = oz }
    }
  } else if (p.z < -5 && walkHeight(p.x, p.z) - walkHeight(ox, oz) > 0.9) {
    p.x = ox; p.z = oz
  }
  for (const b of cells.get(cellKey(Math.floor(p.x / CELL), Math.floor(p.z / CELL))) ?? []) {
    const dx = p.x - b.x, dz = p.z - b.z
    let lx = dx * b.c - dz * b.s, lz = dx * b.s + dz * b.c
    const ex = b.hw + r - Math.abs(lx), ez = b.hd + r - Math.abs(lz)
    if (ex <= 0 || ez <= 0) continue
    if (ex < ez) lx += lx < 0 ? -ex : ex
    else lz += lz < 0 ? -ez : ez
    p.x = b.x + lx * b.c + lz * b.s
    p.z = b.z - lx * b.s + lz * b.c
  }
}

// ---- 地名 ----
/** 経度・緯度 → ワールド座標（scripts/build-island.py と同じ式） */
const geo = (lon: number, lat: number) => ({ x: 160 - (lon - 124.1555) * 111320 * Math.cos((24.45 * Math.PI) / 180), z: (lat - 24.337482) * 110780 })
/** 集落 */
export const VILLAGES = ([
  ['大浜', 124.2, 24.3465], ['宮良', 124.214, 24.3475], ['白保', 124.246, 24.357], ['名蔵', 124.1475, 24.402], ['川平', 124.1436, 24.4545], ['吉原', 124.1563, 24.4484],
  ['野底', 124.2425, 24.4965], ['伊原間', 124.2836, 24.5092], ['平久保', 124.3043, 24.5759], ['竹富島', 124.088, 24.3299],
] as const).map(([name, lon, lat]) => ({ name, ...geo(lon, lat) }))
export const PLACES: { name: string; x: number; z: number }[] = [...VILLAGES, ...([
  ['バンナ岳', 124.1649, 24.381], ['於茂登岳', 124.1835, 24.4267], ['川平湾', 124.144, 24.461], ['平久保崎', 124.3148, 24.6065], ['御神崎', 124.1185, 24.4525], ['底地ビーチ', 124.1325, 24.4695], ['フサキビーチ', 124.122, 24.362], ['真栄里', 124.175, 24.334],
] as const).map(([name, lon, lat]) => ({ name, ...geo(lon, lat) }))]
