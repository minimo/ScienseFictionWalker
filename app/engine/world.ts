// ワールドの形状定義。石垣島を実寸で置く（東 = -X、西 = +X、北 = +Z、南の海 = -Z。単位はメートル）。
// 市街は「海岸線からの距離 d = z - shore(x)」、それ以外は海岸線ポリゴンからの符号付き距離 d（陸が正）で扱う。
import { AIRPORT_DATA } from './airport-data'
import { CAPE } from './cape-data'
import { BEACHES, ISLETS, KABIRA } from './kabira-data'
import { DISTRICT, HOSHINOYA, TK_BEACHES, TK_DEM, TK_DEM2 } from './taketomi-data'
import { COAST, DEM, SHORE_NODES, SHORE_STEP, SHORE_X0 } from './island-data'

export const STREET_Y = 4
export const LAMP = 32
/** 海岸通りとトラムの帯。x0–x1 が海岸線を均した区間、sx0–sx1 が通りのある区間、depth が平らに造成した奥行き */
export const TOWN = { x0: -2900, x1: 960, sx0: -2830, sx1: 890, depth: 75 }
/** 高架トラム: 軌道の海岸線からの距離 D、車両の床の高さ Y、折り返す（停車する）位置 X0（東の終点）・X1（西の終点） */
export const TRAM = { D: 51, Y: 15, X0: TOWN.sx0 + 130, X1: TOWN.sx1 - 90 }
/**
 * 駅の寸法（海岸線からの距離 d と、停車位置から線路の先へ向かう距離 u）。ホームは軌道の北側の d0–d1、u = ±len。
 * ホームの線路の先の端に箱形の駅舎（u = len–u1、d = bd0–bd1、壁の厚さ t）が付く。駅舎の中は、ホームから sd0–sd1 の幅の階段が
 * run m かけて地上のコンコースへ下り（中ほどに land m の踊り場）、コンコースの u = gate に改札の列がある。
 * 出入口は北の壁の u = doorN と、線路の先の端の壁の d = doorE
 */
export const PLATFORM = {
  d0: 52.7, d1: 59.6, len: 38, sd0: 54.4, sd1: 61.2, run: 24, land: 3,
  u1: 74, bd0: 54, bd1: 61.6, t: 0.3, gate: 66.5, doorN: [68, 72], doorE: [56, 60],
} as const
/** 駅舎の天井の高さ（ホームの床から） */
export const STATION_CEIL = 4.5
const footY: number[] = []
/** コンコースの床の高さ。床の板が地面と同じ高さで重なってちらつかないよう、地面より FLOOR_LIFT 上げる */
export const STATION_FLOOR_LIFT = 0.06
export const stationFoot = (i: number) => footY[i] ??= (() => { const p = STATIONS[i]!.at((PLATFORM.len + PLATFORM.run + PLATFORM.u1) / 2, (PLATFORM.bd0 + PLATFORM.bd1) / 2); return STATION_FLOOR_LIFT + height(p.x, p.z) })()
/** 階段の上端から t m 下った所の段の高さ（歩く面はなめらかな坂として扱う） */
export function stairY(i: number, t: number) {
  const P = PLATFORM, f = (P.run - P.land) / 2, top = STATIONS[i]!.y, foot = stationFoot(i), mid = (top + foot) / 2
  return t < f ? top - ((top - mid) * t) / f : t < f + P.land ? mid : mid - ((mid - foot) * Math.min(f, t - f - P.land)) / f
}
/** 駅の中の (u, d)。どの駅にも近くなければ null */
export function stationUD(x: number, z: number) {
  for (let i = 0; i < STATIONS.length; i++) {
    const S = STATIONS[i]!
    if (Math.abs(x - S.cx) > 160 || Math.abs(z - S.cz) > 160) continue
    const { u, d } = S.ud(x, z)
    if (d < PLATFORM.d0 || d > PLATFORM.bd1) continue
    if (u > -PLATFORM.len - 1 && u < PLATFORM.u1 + 1) return { i, u, d }
  }
  return null
}
/** 駅舎の外形の中か（壁を含む） */
export function inStationHouse(x: number, z: number) {
  const q = stationUD(x, z), P = PLATFORM
  return !!q && q.u > P.len && q.u < P.u1 && q.d > P.bd0 && q.d < P.bd1
}
export type StationKind = 'platform' | 'stair' | 'hall'
/** 駅のホーム・階段・コンコースの上なら、その駅の番号と床の高さ。高架の下の地面とは別に扱う */
export function stationFloor(x: number, z: number): { i: number; y: number; kind: StationKind } | null {
  const q = stationUD(x, z), P = PLATFORM
  if (!q) return null
  const { i, u, d } = q
  if (u > -P.len && u <= P.len && d <= P.d1) return { i, y: STATIONS[i]!.y, kind: 'platform' }
  if (u > P.len && u < P.len + P.run && d > P.sd0 && d < P.sd1) return { i, y: stairY(i, u - P.len), kind: 'stair' }
  // コンコース（出入口の壁の厚みの所も含む）
  if (u >= P.len + P.run && d > P.bd0 + P.t && (
    (u < P.u1 - P.t && d < P.bd1 - P.t) || (u < P.u1 && d < P.bd1 && ((u > P.doorN[0] && u < P.doorN[1]) || (d > P.doorE[0] && d < P.doorE[1])) && !(u >= P.u1 - P.t && d >= P.bd1 - P.t))
  )) return { i, y: stationFoot(i), kind: 'hall' }
  return null
}
/** 離島ターミナルから沖の発着場へ延びる桟橋 */
export const PIER = { x: 160, w: 7, z0: 2, z1: -340, padZ: -380, padR: 58 }
/** 離島ターミナルの岸壁（実際の岸壁線。凸な輪郭 [x, z]） */
export const QUAY = [[-6, 2], [62, -55], [343, -94], [356, 2]] as const
/** 岸壁の海側の縁 */
export const quaySouth = (x: number) => -55 - ((x - 62) * 39) / 281
/** 海岸通り以外に植える椰子（施設側が追加する） */
export const PALM_SPOTS: { x: number; z: number; h: number }[] = []
/** 施設側が追加する: 立っている人、木を植えない円 */
export const CROWD: { x: number; z: number; a: number; /** 地面以外に立つときの足もとの高さ */ y?: number }[] = []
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
export const PARKED: { x: number; z: number; a: number; /** 地面の高さ（省くと height()） */ y?: number }[] = []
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

// ---- 高架トラムの線路と海岸通り（真栄里の先で海岸を離れ、石垣空港まで延びる） ----
// 線路は浜崎の先（西）から始まる 1 本の線。道のり s は西の端が 0 で、空港へ向かって増える。
// 市街では海岸線から TRAM.D の所を通り、真栄里の先（x = TOWN.sx0、点 J）からは直線と円弧で空港駅まで行く。
/** 線路の西の端の x（浜崎駅の先） */
const LINE_WEST = TOWN.sx1 - 10
/** 空港駅の停車位置（空港座標 u, v）。線路はターミナル前の駐車場の外側を v 一定の直線で北東へ進む */
export const AIRPORT_STOP = { u: 500, v: 660.4 }
/** 海岸通りの空港側の端: 国道と空港への道が交わる交差点。浜崎側の端: 浜崎駅の先の交差点（北の市街へ続く道と、西の港の道） */
export const ROAD_ENDS = { airport: { x: -8801.6, z: 5197.9 }, west: { x: 918.8, z: 88.4 } }
/** 海岸通り（線路から海側へずれた帯）: 中心線の、市街の海岸線からの距離と、半幅 */
export const BLVD = { d: 27.75, hw: 14.25 }
const LX: number[] = [], LZ: number[] = []
/** 直線と円弧でつないだ線を step m ごとに点にする。turn[i] は pts[i + 1] の角の半径 */
function filletLine(pts: number[][], turn: number[], step: number, put: (x: number, z: number) => void) {
  let px = pts[0]![0]!, pz = pts[0]![1]!
  const seg = (ax: number, az: number, bx: number, bz: number) => { const n = Math.max(1, Math.round(Math.hypot(bx - ax, bz - az) / step)); for (let k = 0; k < n; k++) put(ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n) }
  for (let i = 1; i < pts.length - 1; i++) {
    const [ax, az] = pts[i - 1] as [number, number], [bx, bz] = pts[i] as [number, number], [cx, cz] = pts[i + 1] as [number, number], R = turn[i - 1]!
    const l1 = Math.hypot(bx - ax, bz - az), l2 = Math.hypot(cx - bx, cz - bz), t1x = (bx - ax) / l1, t1z = (bz - az) / l1, t2x = (cx - bx) / l2, t2z = (cz - bz) / l2
    const th = Math.atan2(t1x * t2z - t1z * t2x, t1x * t2x + t1z * t2z), tl = R * Math.tan(Math.abs(th) / 2), sg = th > 0 ? 1 : -1
    const qx = bx - t1x * tl, qz = bz - t1z * tl, ox = qx - t1z * sg * R, oz = qz + t1x * sg * R, a0 = Math.atan2(qz - oz, qx - ox)
    seg(px, pz, qx, qz)
    const n = Math.max(1, Math.round((Math.abs(th) * R) / step))
    for (let k = 0; k < n; k++) { const a = a0 + (th * k) / n; put(ox + R * Math.cos(a), oz + R * Math.sin(a)) }
    px = bx + t2x * tl; pz = bz + t2z * tl
  }
  const [ex, ez] = pts[pts.length - 1]!
  seg(px, pz, ex!, ez!); put(ex!, ez!)
}
for (let x = LINE_WEST; x > TOWN.sx0; x -= 2) { LX.push(x); LZ.push(shore(x) + TRAM.D) }
const LINE_J = LX.length
{
  const jx = TOWN.sx0, jz = shore(jx) + TRAM.D, sl = shoreSlope(jx), l = Math.hypot(1, sl)
  const c6 = fromField(3000, AIRPORT_STOP.v), end = fromField(AIRPORT_STOP.u - 50, AIRPORT_STOP.v)
  // 海岸沿いに少し進んでから北東へ折れ、宮良の集落の西を抜けて湾の奥を回り、丘の肩を越えて空港の南西から入る
  filletLine([[jx, jz], [jx - 150 / l, jz - (150 * sl) / l], [-3480, 420], [-3780, 1550], [-4400, 2380], [-5900, 2950], [c6.x, c6.z], [end.x, end.z]],
    [450, 900, 900, 800, 1200, 1500], 2, (x, z) => { LX.push(x); LZ.push(z) })
}
const LS = [0], LTX: number[] = [], LTZ: number[] = []
for (let i = 1; i < LX.length; i++) LS.push(LS[i - 1]! + Math.hypot(LX[i]! - LX[i - 1]!, LZ[i]! - LZ[i - 1]!))
for (let i = 0; i < LX.length; i++) {
  const a = Math.max(0, i - 1), b = Math.min(LX.length - 1, i + 1), dx = LX[b]! - LX[a]!, dz = LZ[b]! - LZ[a]!, l = Math.hypot(dx, dz)
  LTX.push(dx / l); LTZ.push(dz / l)
}
/** 線路: 点 J（海岸を離れる所）の道のり sJ と全長 len */
export const LINE = { sJ: LS[LINE_J]!, len: LS[LS.length - 1]! }
const lineIndex = (s: number) => {
  let a = 0, b = LS.length - 1
  while (b - a > 1) { const m = (a + b) >> 1; if (LS[m]! <= s) a = m; else b = m }
  return a
}
/** 道のり s の所の線路の中心と、空港へ向かう向き (tx, tz) */
export function lineAt(s: number) {
  s = clamp(s, 0, LINE.len)
  const i = lineIndex(s), f = (s - LS[i]!) / Math.max(1e-6, LS[i + 1]! - LS[i]!)
  return { x: lerp(LX[i]!, LX[i + 1]!, f), z: lerp(LZ[i]!, LZ[i + 1]!, f), tx: lerp(LTX[i]!, LTX[i + 1]!, f), tz: lerp(LTZ[i]!, LTZ[i + 1]!, f) }
}
/** 市街の区間で、x の所の道のり */
export const lineS = (x: number) => { const t = clamp((LINE_WEST - x) / 2, 0, LINE_J - 1), i = Math.min(LINE_J - 2, Math.floor(t)); return lerp(LS[i]!, LS[i + 1]!, t - i) }
/**
 * 海岸通りの横方向: 線路から北（駅のホームの側）へ向かう向き。市街では海岸線からの距離 d の向き（真北）で測るので、
 * 点 J から 200 m かけて線路に直交する向きへ移す。k はその向きの、線路に直交する成分（道幅もこの割合で狭まる）
 */
export function lineSide(s: number) {
  const p = lineAt(s), w = smooth(LINE.sJ, LINE.sJ + 200, s), mx = lerp(0, p.tz, w), mz = lerp(1, -p.tx, w)
  return { x: p.x, z: p.z, mx, mz, k: mx * p.tz - mz * p.tx }
}

/** 線路沿いの帯（道路と高架）を均した地面の高さ。道のりで 10 m ごと */
let lineProf: Float32Array | null = null
function lineProfile() {
  if (lineProf) return lineProf
  const n = Math.ceil((LINE.len - LINE.sJ) / 10) + 1, raw = new Float32Array(n)
  for (let k = 0; k < n; k++) {
    const s = LINE.sJ + k * 10, q = lineSide(s), rx = q.x - q.mx * (TRAM.D - BLVD.d), rz = q.z - q.mz * (TRAM.D - BLVD.d)
    raw[k] = (ground(q.x, q.z, coast(q.x, q.z)) + ground(rx, rz, coast(rx, rz))) / 2
  }
  // 起伏をならす（前後 150 m の平均を 2 回）。点 J では市街の地盤の高さに合わせる
  let a = raw
  for (let pass = 0; pass < 2; pass++) {
    const b = new Float32Array(n)
    for (let k = 0; k < n; k++) { let t = 0; for (let j = -15; j <= 15; j++) t += a[clamp(k + j, 0, n - 1)]!; b[k] = t / 31 }
    a = b
  }
  for (let k = 0; k < n; k++) a[k] = lerp(STREET_Y, a[k]!, smooth(0, 150, k * 10))
  return (lineProf = a)
}
/** 道のり s の所の、均した地面の高さ（市街の区間は通りの高さ） */
export function lineGround(s: number) {
  if (s <= LINE.sJ) return STREET_Y
  const a = lineProfile(), t = clamp((s - LINE.sJ) / 10, 0, a.length - 1.001), i = Math.floor(t)
  return lerp(a[i]!, a[i + 1]!, t - i)
}
/** 道のり s の所の、高架の車両の床の高さ */
export const lineY = (s: number) => lineGround(s) + TRAM.Y - STREET_Y

/** 線路の空港寄りの区間（点 J から先）のまわりの格子: 線路からの横の距離 lat（北が正）と道のり s。8 m ごと */
const BG = (() => {
  let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9
  for (let i = LINE_J; i < LX.length; i++) { x0 = Math.min(x0, LX[i]!); x1 = Math.max(x1, LX[i]!); z0 = Math.min(z0, LZ[i]!); z1 = Math.max(z1, LZ[i]!) }
  const s = 8, R = 110
  return { x0: x0 - R, z0: z0 - R, x1: x1 + R, z1: z1 + R, s, w: Math.ceil((x1 - x0 + 2 * R) / s) + 1, h: Math.ceil((z1 - z0 + 2 * R) / s) + 1, R }
})()
let bandLat: Float32Array | null = null, bandS: Float32Array | null = null
function buildBand() {
  const N = BG.w * BG.h, lat = new Float32Array(N).fill(1e4), ss = new Float32Array(N), best = new Float32Array(N).fill(1e12), r = Math.ceil(BG.R / BG.s)
  for (let i = LINE_J; i < LX.length; i++) {
    const cx = LX[i]!, cz = LZ[i]!, tx = LTX[i]!, tz = LTZ[i]!, ci = Math.round((cx - BG.x0) / BG.s), cj = Math.round((cz - BG.z0) / BG.s)
    for (let j = cj - r; j <= cj + r; j++) for (let k = ci - r; k <= ci + r; k++) {
      if (k < 0 || j < 0 || k >= BG.w || j >= BG.h) continue
      const vx = BG.x0 + k * BG.s - cx, vz = BG.z0 + j * BG.s - cz, d2 = vx * vx + vz * vz, c = j * BG.w + k
      if (d2 > BG.R * BG.R || d2 >= best[c]!) continue
      const along = vx * tx + vz * tz
      if (i === LINE_J && along < 0) continue // 点 J より市街側は市街の海岸通りのまま
      best[c] = d2; lat[c] = vx * tz - vz * tx; ss[c] = clamp(LS[i]! + along, LINE.sJ, LINE.len)
    }
  }
  bandLat = lat; bandS = ss
}
/** 線路の空港寄りの区間の近くなら、線路からの横の距離 lat（北・駅の側が正）と道のり s */
export function lineBand(x: number, z: number) {
  if (x < BG.x0 || x > BG.x1 || z < BG.z0 || z > BG.z1) return null
  if (!bandLat) buildBand()
  const u = (x - BG.x0) / BG.s, v = (z - BG.z0) / BG.s, i = Math.min(BG.w - 2, Math.floor(u)), j = Math.min(BG.h - 2, Math.floor(v)), c = j * BG.w + i
  const L = bandLat!, S = bandS!
  if (L[c]! > 1e3 || L[c + 1]! > 1e3 || L[c + BG.w]! > 1e3 || L[c + BG.w + 1]! > 1e3) return null
  const fu = u - i, fv = v - j, bl = (a: Float32Array) => lerp(lerp(a[c]!, a[c + 1]!, fu), lerp(a[c + BG.w]!, a[c + BG.w + 1]!, fu), fv)
  return { lat: bl(L), s: bl(S) }
}
/** 均す帯の、線路からの横の範囲（海側は海岸通りの路肩まで、北は空港駅の駅舎まで） */
const BAND_LAT = [-(TRAM.D - BLVD.d + BLVD.hw) - 4, 13] as const
/** 線路沿いの帯の中か（m だけ広げて判定する。建物や木を置かない） */
export const inLineBand = (x: number, z: number, m = 0) => { const q = lineBand(x, z); return !!q && q.lat > BAND_LAT[0] - m && q.lat < BAND_LAT[1] + m }
/** 線路の空港寄りの区間から r m 以内か（粗い判定。地形の格子を細かくする所に使う） */
const LINE_SPARSE: number[] = []
for (let i = LINE_J; i < LX.length; i += 20) LINE_SPARSE.push(LX[i]!, LZ[i]!)
export function lineNear(x: number, z: number, r: number) {
  for (let i = 0; i < LINE_SPARSE.length; i += 2) if (Math.abs(LINE_SPARSE[i]! - x) < r + 40 && Math.abs(LINE_SPARSE[i + 1]! - z) < r + 40 && Math.hypot(LINE_SPARSE[i]! - x, LINE_SPARSE[i + 1]! - z) < r + 40) return true
  return false
}
/** 帯の地面を、道のりごとの均した高さへ寄せる（帯の外 30 m で元の地形に戻る。浜には及ぼさない） */
function lineFlat(x: number, z: number, d: number, y: number) {
  if (x < BG.x0 || x > BG.x1 || z < BG.z0 || z > BG.z1 || d < -2) return y
  const q = lineBand(x, z)
  if (!q) return y
  const out = Math.max(0, BAND_LAT[0] - q.lat, q.lat - BAND_LAT[1]), w = smooth(30, 0, out) * smooth(-2, 8, d)
  return w > 0 ? lerp(y, lineGround(q.s), w) : y
}

/**
 * 海岸通りの中心線: 浜崎の先の交差点（西の端）から、市街の海岸沿い、線路の海側を経て、空港の手前の交差点（東の端）まで。
 * 点ごとに位置、横の向き m（北が正。車線の位置は中心 + m × 市街での海岸線からの距離の差）、道幅の割合 k、
 * 道路網として描く区間か（市街の区間は地面のシェーダーが海岸線からの距離で描く）
 */
export interface BlvdPt { x: number; z: number; mx: number; mz: number; k: number; net: boolean; r: number }
export const BLVD_LINE: BlvdPt[] = (() => {
  const l: Omit<BlvdPt, 'r'>[] = [], W = ROAD_ENDS.west, x0 = TOWN.sx1, z0 = shore(x0) + BLVD.d, R = W.x - x0
  // 西の端: 交差点から南へ下り、左へ曲がって東へ向かう
  for (let z = W.z; z > z0 + R; z -= 4) l.push({ x: W.x, z, mx: -1, mz: 0, k: 1, net: true })
  for (let k = 0; k < 12; k++) { const a = (-Math.PI / 2 * k) / 12; l.push({ x: x0 + R * Math.cos(a), z: z0 + R + R * Math.sin(a), mx: -Math.cos(a), mz: -Math.sin(a), k: 1, net: true }) }
  for (let x = x0; x > TOWN.sx0; x -= 4) l.push({ x, z: shore(x) + BLVD.d, mx: 0, mz: 1, k: 1, net: x === x0 })
  // 点 J から先は線路の海側。空港の手前の交差点にいちばん近づいた所で交差点へつなぐ
  const A = ROAD_ENDS.airport, ext: Omit<BlvdPt, 'r'>[] = []
  for (let i = LINE_J; i < LX.length; i++) {
    const q = lineSide(LS[i]!)
    ext.push({ x: q.x - q.mx * (TRAM.D - BLVD.d), z: q.z - q.mz * (TRAM.D - BLVD.d), mx: q.mx, mz: q.mz, k: q.k, net: true })
  }
  let best = 0
  ext.forEach((p, i) => { if (Math.hypot(p.x - A.x, p.z - A.z) < Math.hypot(ext[best]!.x - A.x, ext[best]!.z - A.z)) best = i })
  l.push(...ext.slice(0, best), { ...ext[best]!, x: A.x, z: A.z })
  let r = 0
  return l.map((p, i) => { if (i) r += Math.hypot(p.x - l[i - 1]!.x, p.z - l[i - 1]!.z); return { ...p, r } })
})()
/** 海岸通りの中心線の、西の端からの道のり r の所: 位置、進む向き（東の端へ向かう向き）、横の向き */
export function blvdAt(r: number) {
  const B = BLVD_LINE
  r = clamp(r, 0, B[B.length - 1]!.r)
  let a = 0, b = B.length - 1
  while (b - a > 1) { const m = (a + b) >> 1; if (B[m]!.r <= r) a = m; else b = m }
  const p = B[a]!, q = B[b]!, f = (r - p.r) / Math.max(1e-6, q.r - p.r), L = Math.max(1e-6, q.r - p.r)
  return { x: lerp(p.x, q.x, f), z: lerp(p.z, q.z, f), tx: (q.x - p.x) / L, tz: (q.z - p.z) / L, mx: lerp(p.mx, q.mx, f), mz: lerp(p.mz, q.mz, f) }
}

// ---- 高架トラムの駅 ----
/** 駅の (u, d) とワールド座標の対応。u は停車位置から線路の先（駅舎の側）へ、d は市街の駅では海岸線から、空港駅では線路から北へ TRAM.D を足した距離 */
export interface Station {
  name: string; en: string
  /** u の正の向きが、空港へ向かう向きのとき -1、浜崎へ向かう向きのとき +1（板の向きの計算に使う） */
  out: 1 | -1
  /** 停車位置の道のりと、およその位置（近くの駅を探すのに使う） */
  s: number; cx: number; cz: number
  /** ホームの床の高さ */
  readonly y: number
  at(u: number, d: number): { x: number; z: number; a: number }
  ud(x: number, z: number): { u: number; d: number }
  /** 改札の内側から見る出口の案内 */
  exit: string
}
const shoreStation = (name: string, en: string, x0: number, out: 1 | -1, exit: string): Station => ({
  name, en, out, s: lineS(x0), cx: x0, cz: shore(x0) + TRAM.D, y: TRAM.Y, exit,
  at: (u, d) => { const x = x0 + out * u; return { x, z: shore(x) + d, a: -Math.atan(shoreSlope(x)) } },
  ud: (x, z) => ({ u: (x - x0) * out, d: z - shore(x) }),
})
const airportStation = (): Station => {
  const o = fromField(AIRPORT_STOP.u, AIRPORT_STOP.v), tx = -AIRPORT.dx, tz = -AIRPORT.dz, nx = tz, nz = -tx, a = Math.atan2(nx, nz)
  // 停車位置の道のり: 線路の終点から 50 m 手前
  const s = LINE.len - 50
  return {
    name: '石垣空港', en: 'Ishigaki Airport', out: -1, s, cx: o.x, cz: o.z, exit: '空港ターミナル  Airport Terminal',
    get y() { return lineY(s) },
    at: (u, d) => ({ x: o.x + tx * u + nx * (d - TRAM.D), z: o.z + tz * u + nz * (d - TRAM.D), a }),
    ud: (x, z) => ({ u: (x - o.x) * tx + (z - o.z) * tz, d: TRAM.D + (x - o.x) * nx + (z - o.z) * nz }),
  }
}
/** 駅（線路の西から順に）。浜崎と石垣空港が終点、真栄里は途中駅 */
export const STATIONS: Station[] = [
  shoreStation('浜崎', 'Hamasaki', TRAM.X1, 1, '市街・海岸通り  City / Seafront'),
  shoreStation('真栄里', 'Maezato', TRAM.X0, -1, '市街・海岸通り  City / Seafront'),
  airportStation(),
]

export const bytes = (b: string) => Uint8Array.from(atob(b), c => c.charCodeAt(0))

/** 島の海岸線（[x, z, x, z, ...] の閉じた輪）。先頭が石垣島、残りは竹富島などの小島 */
export const coastRings = COAST.map(c => new Int16Array(bytes(c).buffer))

/** 海岸線からの符号付き距離の格子（陸が正） */
export const SDF = { x0: -21000, z0: -5500, s: 50, w: 640, h: 770 }
export const sdfData = /* @__PURE__ */ buildSdf(SDF, coastRings)
interface Grid { x0: number; z0: number; s: number; w: number; h: number }
function buildSdf({ x0, z0, s, w, h }: Grid, rings: Int16Array[]) {
  const ax: number[] = [], az: number[] = [], bx: number[] = [], bz: number[] = []
  const near = new Int32Array(w * h).fill(-1), dist = new Float32Array(w * h).fill(1e9), inside = new Uint8Array(w * h)
  const test = (c: number, i: number, j: number, k: number) => {
    const px = x0 + i * s, pz = z0 + j * s, ux = bx[k]! - ax[k]!, uz = bz[k]! - az[k]!
    const t = clamp(((px - ax[k]!) * ux + (pz - az[k]!) * uz) / (ux * ux + uz * uz || 1))
    const q = Math.hypot(px - ax[k]! - ux * t, pz - az[k]! - uz * t)
    if (q < dist[c]!) { dist[c] = q; near[c] = k }
  }
  for (const r of rings) {
    const n = r.length / 2
    for (let e = 0; e < n; e++) {
      const f = (e + 1) % n, k = ax.length
      ax.push(r[e * 2]!); az.push(r[e * 2 + 1]!); bx.push(r[f * 2]!); bz.push(r[f * 2 + 1]!)
      // 線分のまわりの格子点は直接計算する
      const i0 = Math.floor((Math.min(ax[k]!, bx[k]!) - x0) / s) - 1, i1 = Math.ceil((Math.max(ax[k]!, bx[k]!) - x0) / s) + 1
      const j0 = Math.floor((Math.min(az[k]!, bz[k]!) - z0) / s) - 1, j1 = Math.ceil((Math.max(az[k]!, bz[k]!) - z0) / s) + 1
      for (let j = Math.max(0, j0); j <= Math.min(h - 1, j1); j++) for (let i = Math.max(0, i0); i <= Math.min(w - 1, i1); i++) test(j * w + i, i, j, k)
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

/** 川平湾: 2 ha 未満の小島と浜（build-kabira.py） */
export const isletRings = ISLETS.map(c => new Int16Array(bytes(c).buffer))
const beachRings = BEACHES.map(c => new Int16Array(bytes(c).buffer))
/** 川平湾だけ細かい海岸線の格子（4 m）。小島もここで初めて陸になる */
export const KSDF = { x0: KABIRA.x0, z0: KABIRA.z0, s: 4, w: Math.floor(((KABIRA.w - 1) * KABIRA.s) / 4) + 1, h: Math.floor(((KABIRA.h - 1) * KABIRA.s) / 4) + 1 }
export const ksdfData = /* @__PURE__ */ buildSdf(KSDF, [...coastRings, ...isletRings])
/** 川平湾の小島（マジバナリを含む）からの距離。小島の水際は砂浜でなく岩にする */
export const kisletData = /* @__PURE__ */ buildSdf(KSDF, [...isletRings, ...coastRings.slice(1).filter(r => r.every((v, i) => (i % 2 ? v > KSDF.z0 && v < KSDF.z0 + (KSDF.h - 1) * KSDF.s : v > KSDF.x0 && v < KSDF.x0 + (KSDF.w - 1) * KSDF.s)))])
/** 川平湾の浜の格子（1 = 砂浜） */
export const kbeachData = /* @__PURE__ */ fill(KSDF, beachRings.map(r => Array.from(r)))
const KX1 = KSDF.x0 + (KSDF.w - 1) * KSDF.s, KZ1 = KSDF.z0 + (KSDF.h - 1) * KSDF.s
/** 竹富島の中か（島全体を覆う矩形、縁の 150 m でぼかす） */
export const taketomiW = (x: number, z: number) => smooth(TKG.x0, TKG.x0 + 150, x) * smooth(TKX1, TKX1 - 150, x) * smooth(TKG.z0, TKG.z0 + 150, z) * smooth(TKZ1, TKZ1 - 150, z)
/** 竹富島の集落（保存地区）の中か（0〜1） */
export const inTkVillage = (x: number, z: number) => x < TKG.x0 || z < TKG.z0 || x > TKX1 || z > TKZ1 ? 0 : grid(tkDistrict, TKG.w, TKG.h, (x - TKG.x0) / TKG.s, (z - TKG.z0) / TKG.s)
/** 川平湾の細かい海岸線を使う度合い（縁の 120 m で粗い格子へ移る） */
export const kabiraW = (x: number, z: number) => smooth(KSDF.x0, KSDF.x0 + 120, x) * smooth(KX1, KX1 - 120, x) * smooth(KSDF.z0, KSDF.z0 + 120, z) * smooth(KZ1, KZ1 - 120, z)

/** 竹富島の輪と線（taketomi-data.ts）を [x, z, ...] の m 単位に戻す */
export const tkRing = (b: string) => Array.from(new Int16Array(bytes(b).buffer), (v, i) => (i % 2 ? v / 10 : (v + 70000) / 10))
/** 多角形の中を 1 にした格子 */
function fill({ x0, z0, s, w, h }: Grid, rings: number[][]) {
  const a = new Float32Array(w * h)
  for (const r of rings) {
    const n = r.length / 2
    for (let j = 0; j < h; j++) {
      const pz = z0 + j * s
      for (let e = 0; e < n; e++) {
        const ax = r[e * 2]!, az = r[e * 2 + 1]!, bx = r[((e + 1) % n) * 2]!, bz = r[((e + 1) % n) * 2 + 1]!
        if ((az <= pz) === (bz <= pz)) continue
        const x = ax + ((bx - ax) * (pz - az)) / (bz - az)
        for (let i = Math.max(0, Math.ceil((x - x0) / s)); i < w; i++) a[j * w + i] = 1 - a[j * w + i]!
      }
    }
  }
  return a
}
/** 竹富島の伝統的建造物群保存地区（集落）と浜の格子（r = 集落、g = 浜） */
export const TKG = { x0: 5500, z0: -2350, s: 4, w: 751, h: 676 }
export const tkDistrict = /* @__PURE__ */ fill(TKG, [tkRing(DISTRICT)])
/** 星のや竹富島の建物のまわりの庭（白砂）。建物の外接矩形を 2.2 m 広げた輪 */
const gardenRing = ([x, z, w, d, ry]: number[]) => {
  const c = Math.cos(ry!), s = Math.sin(ry!), a = w! / 2 + 2.2, b = d! / 2 + 2.2
  return [[-a, -b], [a, -b], [a, b], [-a, b]].flatMap(([u, v]) => [x! + u! * c + v! * s, z! - u! * s + v! * c])
}
/** 星のや竹富島の敷地（島じゅうの建物の箱は出さず、taketomi.ts で客室を建てる） */
export const inHoshinoya = (x: number, z: number) => x > 5960 && x < 6230 && z > -1930 && z < -1660
export const tkBeach = /* @__PURE__ */ fill(TKG, [...TK_BEACHES.map(tkRing), ...HOSHINOYA.map(gardenRing)])
const TKX1 = TKG.x0 + (TKG.w - 1) * TKG.s, TKZ1 = TKG.z0 + (TKG.h - 1) * TKG.s

// ---- 竹富港（竹富東港） ----
/** 港の範囲。この中は細かい海岸線（2 m 格子）を使い、岸壁の前の海を掘り下げ、陸を岸壁の高さに均す（縁の 40 m でぼかす） */
export const TKPORT = { x0: 6190, x1: 6700, z0: -480, z1: 110 }
/** 岸壁の線（OSM の海岸線のうち、港の岸壁になっている所。南の漁港の突堤から北東の浮桟橋の岸壁まで）。陸は進む向きの右（法線 (dz, -dx)） */
export const TK_QUAY: [number, number][] = [[6247, -467], [6217, -440], [6247, -400], [6276, -423], [6306, -383], [6260, -345], [6292, -305], [6300, -313], [6311, -297], [6319, -304], [6376, -230], [6299, -167], [6343, -112], [6425, -175], [6500, -81]]
/** 岸壁の天端（エプロン）の奥行き。地形はこの内側で海底まで落とし、エプロンの床で覆う */
export const TK_APRON = 12
export const PG = { x0: TKPORT.x0 - 40, z0: TKPORT.z0 - 40, s: 2, w: (TKPORT.x1 - TKPORT.x0 + 80) / 2 + 1, h: (TKPORT.z1 - TKPORT.z0 + 80) / 2 + 1 }
/** 港の細かい海岸線（陸が正） */
export const portSdf = /* @__PURE__ */ buildSdf(PG, coastRings.filter(r => r.some((v, i) => i % 2 === 0 && v > PG.x0 - 500 && v < PG.x0 + PG.w * PG.s + 500)))
/** 岸壁の前の掘り下げた度合い（海側は岸壁から 45 m まで 1、75 m で 0）と、陸側のエプロンの範囲（1） */
export const portDeep = /* @__PURE__ */ (() => {
  const a = new Float32Array(PG.w * PG.h), Q = TK_QUAY
  for (let j = 0; j < PG.h; j++) for (let i = 0; i < PG.w; i++) {
    const x = PG.x0 + i * PG.s, z = PG.z0 + j * PG.s, k = j * PG.w + i
    let best = 1e9, apron = false
    for (let e = 0; e < Q.length - 1; e++) {
      const [ax, az] = Q[e]!, [bx, bz] = Q[e + 1]!, ux = bx - ax, uz = bz - az, L2 = ux * ux + uz * uz
      const t = ((x - ax) * ux + (z - az) * uz) / L2, tc = clamp(t)
      best = Math.min(best, Math.hypot(x - ax - ux * tc, z - az - uz * tc))
      // 陸側の帯（端の岸壁は線の外へはみ出さない）
      const v = ((x - ax) * uz - (z - az) * ux) / Math.sqrt(L2)
      if (t > -0.001 && t < 1.001 && v > -1 && v < TK_APRON + 0.5) apron = true
      if (e > 0 && Math.hypot(x - ax, z - az) < TK_APRON + 0.5) apron = true
    }
    a[k] = portSdf[k]! < 0 ? smooth(75, 45, best) : apron ? 1 : 0
  }
  return a
})()
/** 防波堤の内側（波が立たない）。北の防波堤と東の小さな防波堤、南の漁港までを囲む */
const HARBOR: [number, number][] = [[5975, -188], [6052, -190], [6149, -147], [6478, 88], [6577, 10], [6665, -20], [6600, -170], [6400, -280], [6280, -500], [6080, -420]]
export const portHarbor = /* @__PURE__ */ (() => {
  const a = new Float32Array(PG.w * PG.h), n = HARBOR.length
  for (let j = 0; j < PG.h; j++) for (let i = 0; i < PG.w; i++) {
    const x = PG.x0 + i * PG.s, z = PG.z0 + j * PG.s
    let c = false
    for (let e = 0, f = n - 1; e < n; f = e++) {
      const [ax, az] = HARBOR[e]!, [bx, bz] = HARBOR[f]!
      if (az > z !== bz > z && x < ((bx - ax) * (z - az)) / (bz - az) + ax) c = !c
    }
    a[j * PG.w + i] = c ? 1 : 0
  }
  return a
})()
const portW = (x: number, z: number) => smooth(TKPORT.x0 - 40, TKPORT.x0, x) * smooth(TKPORT.x1 + 40, TKPORT.x1, x) * smooth(TKPORT.z0 - 40, TKPORT.z0, z) * smooth(TKPORT.z1 + 40, TKPORT.z1, z)
/** 竹富港の岸壁の前（掘り下げた海、またはエプロン）か（0〜1） */
export const tkPortDeep = (x: number, z: number) => {
  const w = x < PG.x0 || z < PG.z0 || x > PG.x0 + (PG.w - 1) * PG.s || z > PG.z0 + (PG.h - 1) * PG.s ? 0 : portW(x, z)
  return w > 0 ? w * grid(portDeep, PG.w, PG.h, (x - PG.x0) / PG.s, (z - PG.z0) / PG.s) : 0
}
/** 港の建物（市街の箱の建物を出さず、tkport.ts で建てる）: 竹富港ターミナルと、ゆがふ館 */
export const inTkPortSite = (x: number, z: number) => Math.hypot(x - 6431, z + 198) < 26 || Math.hypot(x - 6512, z + 226) < 14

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
  if (w >= 1) return a
  let d = grid(sdfData, SDF.w, SDF.h, (x - SDF.x0) / SDF.s, (z - SDF.z0) / SDF.s)
  const k = kabiraW(x, z)
  if (k > 0) d = lerp(d, grid(ksdfData, KSDF.w, KSDF.h, (x - KSDF.x0) / KSDF.s, (z - KSDF.z0) / KSDF.s), k)
  const p = x < PG.x0 || z < PG.z0 || x > PG.x0 + (PG.w - 1) * PG.s || z > PG.z0 + (PG.h - 1) * PG.s ? 0 : portW(x, z)
  if (p > 0) d = lerp(d, grid(portSdf, PG.w, PG.h, (x - PG.x0) / PG.s, (z - PG.z0) / PG.s), p)
  return lerp(d, a, w)
}
/** 街路のある範囲か */
export const inTown = (x: number) => x > TOWN.sx0 && x < TOWN.sx1

/** GLSL 側の海岸線（shore・coast と同一式） */
export const SHORE_GLSL = /* glsl */ `
uniform sampler2D uCoast,uCoastK;
/** 川平湾の細かい海岸線を使う度合い */
float kabiraW(vec2 p){ return smoothstep(${KSDF.x0.toFixed(1)},${(KSDF.x0 + 120).toFixed(1)},p.x)*smoothstep(${KX1.toFixed(1)},${(KX1 - 120).toFixed(1)},p.x)*smoothstep(${KSDF.z0.toFixed(1)},${(KSDF.z0 + 120).toFixed(1)},p.y)*smoothstep(${KZ1.toFixed(1)},${(KZ1 - 120).toFixed(1)},p.y); }
/** 川平湾の細かい海岸線の格子: r = 海岸線からの距離、g = 浜、b = 小島からの距離 */
vec3 kabiraC(vec2 p){ return texture2D(uCoastK,((p-vec2(${KSDF.x0.toFixed(1)},${KSDF.z0.toFixed(1)}))/${KSDF.s.toFixed(1)}+.5)/vec2(${KSDF.w}.,${KSDF.h}.)).rgb; }
uniform sampler2D uTake,uPort;
/** 竹富港の細かい格子を使う度合い */
float portW(vec2 p){ return smoothstep(${(TKPORT.x0 - 40).toFixed(1)},${TKPORT.x0.toFixed(1)},p.x)*smoothstep(${(TKPORT.x1 + 40).toFixed(1)},${TKPORT.x1.toFixed(1)},p.x)*smoothstep(${(TKPORT.z0 - 40).toFixed(1)},${TKPORT.z0.toFixed(1)},p.y)*smoothstep(${(TKPORT.z1 + 40).toFixed(1)},${TKPORT.z1.toFixed(1)},p.y); }
/** 竹富港の格子: r = 海岸線からの距離、g = 岸壁の前の掘り下げた所、b = 防波堤の内側 */
vec3 portC(vec2 p){ return texture2D(uPort,((p-vec2(${PG.x0.toFixed(1)},${PG.z0.toFixed(1)}))/${PG.s.toFixed(1)}+.5)/vec2(${PG.w}.,${PG.h}.)).rgb; }
/** 竹富島の中か */
float taketomiW(vec2 p){ return smoothstep(${TKG.x0.toFixed(1)},${(TKG.x0 + 150).toFixed(1)},p.x)*smoothstep(${TKX1.toFixed(1)},${(TKX1 - 150).toFixed(1)},p.x)*smoothstep(${TKG.z0.toFixed(1)},${(TKG.z0 + 150).toFixed(1)},p.y)*smoothstep(${TKZ1.toFixed(1)},${(TKZ1 - 150).toFixed(1)},p.y); }
/** 竹富島の格子: r = 集落、g = 浜 */
vec2 takeC(vec2 p){ return texture2D(uTake,((p-vec2(${TKG.x0.toFixed(1)},${TKG.z0.toFixed(1)}))/${TKG.s.toFixed(1)}+.5)/vec2(${TKG.w}.,${TKG.h}.)).rg; }
/** 湾の内側（波が穏やかでエメラルド色の所） */
float kabiraBay(vec2 p){ return smoothstep(650.,800.,p.x)*smoothstep(2000.,1850.,p.x)*smoothstep(12650.,12800.,p.y)*smoothstep(14150.,13900.,p.y); }
const float SN[${SHORE_NODES.length}]=float[${SHORE_NODES.length}](${SHORE_NODES.map(n => n.toFixed(1)).join(',')});
float shoreZ(float x){
  float t=clamp((x-(${SHORE_X0.toFixed(1)}))/${SHORE_STEP.toFixed(1)},1.,${(SHORE_NODES.length - 2.001).toFixed(3)}); int i=int(t); float f=t-float(i), g=1.-f;
  return (g*g*g*SN[i-1]+(3.*f*f*f-6.*f*f+4.)*SN[i]+(-3.*f*f*f+3.*f*f+3.*f+1.)*SN[i+1]+f*f*f*SN[i+2])/6.;
}
float inTown(float x){ return step(${TOWN.sx0.toFixed(1)},x)*step(x,${TOWN.sx1.toFixed(1)}); }
float coastD(vec2 p){
  float a=p.y-shoreZ(p.x);
  float w=smoothstep(0.,60.,p.x-(${TOWN.x0.toFixed(1)}))*smoothstep(0.,60.,${TOWN.x1.toFixed(1)}-p.x)*(1.-smoothstep(1800.,2600.,a));
  float d=texture2D(uCoast,((p-vec2(${SDF.x0.toFixed(1)},${SDF.z0.toFixed(1)}))/${SDF.s.toFixed(1)}+.5)/vec2(${SDF.w}.,${SDF.h}.)).r;
  float k=kabiraW(p); if(k>0.) d=mix(d,kabiraC(p).r,k);
  float q=portW(p); if(q>0.) d=mix(d,portC(p).r,q);
  return mix(d,a,w);
}`

const demM = Float32Array.from(bytes(DEM.data), v => (v / 255) ** 2 * 530)
/** 実際の標高（国土地理院の標高タイルを間引いたもの） */
const elevation = (x: number, z: number) => grid(demM, DEM.w, DEM.h, (x - DEM.x0) / DEM.s, (z - DEM.z0) / DEM.s)

/** 細かい標高格子（国土地理院 5 m）。縁の 120 m で粗い格子へ移る */
// cliff: 海岸線から何 m で標高どおりの高さになるか（川平湾の小島は切り立っている）
const patches = [{ ...CAPE, cliff: 20 }, { ...KABIRA, cliff: 3 }, { ...TK_DEM, cliff: 40 }, { ...TK_DEM2, cliff: 25 }].map(p => ({ ...p, m: Float32Array.from(bytes(p.data), v => v * p.unit), x1: p.x0 + (p.w - 1) * p.s, z1: p.z0 + (p.h - 1) * p.s }))
type Patch = (typeof patches)[number]
const patchW = (p: Patch, x: number, z: number) => smooth(p.x0, p.x0 + 120, x) * smooth(p.x1, p.x1 - 120, x) * smooth(p.z0, p.z0 + 120, z) * smooth(p.z1, p.z1 - 120, z)
const patchElev = (p: Patch, x: number, z: number) => grid(p.m, p.w, p.h, (x - p.x0) / p.s, (z - p.z0) / p.s)
/** 平久保埼灯台（北緯 24°36′32″ 東経 124°18′54″ の小丘の頂）。y は足元を均した高さ */
export const LIGHTHOUSE = { x: -15998, z: 30067, y: patchElev(patches[0]!, -15998, 30067) }
NO_TREES.push({ x: LIGHTHOUSE.x, z: LIGHTHOUSE.z, r: 60 }) // 灯台の丘は草地
/** 赤山丘: なごみの塔の建つ公園の小山。5 m の標高では木と一緒に均されているので盛り足す。頂（r0 の内）は塔の足元で平ら。
 *  OSM の塔の点は北の道の端に乗っているので、塔の座標（北緯 24.33072° 東経 124.08553°）を南北の道の間に合わせた所を中心にする */
const AKA = { x: 7250.5, z: -745.6 }
export const AKAYAMA = { ...AKA, r0: 4.5, r1: 10.5, y: patchElev(patches[2]!, AKA.x, AKA.z) + 2.2 }
NO_TREES.push({ x: AKAYAMA.x, z: AKAYAMA.z, r: AKAYAMA.r0 + 1 }) // 塔のまわりの頂は広場
/** 細かい標高の陸の高さ（海際の崖も残す） */
const fine = (p: Patch, x: number, z: number, d: number) => {
  const y = STREET_Y + Math.max(0, patchElev(p, x, z) - STREET_Y) * smooth(0, p.cliff, d)
  if (p === patches[2]) { const r = Math.hypot(x - AKAYAMA.x, z - AKAYAMA.z); return r < AKAYAMA.r1 ? lerp(y, AKAYAMA.y, smooth(AKAYAMA.r1, AKAYAMA.r0, r)) : y }
  return p === patches[0] ? lerp(y, LIGHTHOUSE.y, smooth(16, 7, Math.hypot(x - LIGHTHOUSE.x, z - LIGHTHOUSE.z))) : y
}

/** 地形の高さ */
export function height(x: number, z: number) {
  const d = coast(x, z), y = lineFlat(x, z, d, ground(x, z, d))
  const p = x < PG.x0 || z < PG.z0 || x > PG.x0 + (PG.w - 1) * PG.s || z > PG.z0 + (PG.h - 1) * PG.s ? 0 : portW(x, z)
  if (p <= 0) return y
  // 竹富港: 陸は岸壁の高さに均す。岸壁の前の海は深く掘り下げ、地形はエプロンの床の下（岸壁の線から 2.5 m 以内）で海底まで落とす
  const flat = d > 0 ? lerp(y, STREET_Y, p * smooth(160, 100, d)) : y, k = p * grid(portDeep, PG.w, PG.h, (x - PG.x0) / PG.s, (z - PG.z0) / PG.s)
  return k > 0 ? lerp(flat, d > 0 ? lerp(-5.5, flat, smooth(0.3, 2.5, d)) : -5.5, k) : flat
}
/** 港などで手を加える前の地形の高さ */
function ground(x: number, z: number, d: number) {
  // 川平湾は砂浜が狭く、すぐ深くなる。小島の根元は切り立っていて、すぐ水に入る
  const kw = d < 0 ? kabiraW(x, z) : 0
  if (kw > 0) {
    const isle = kw * smooth(30, 6, Math.abs(grid(kisletData, KSDF.w, KSDF.h, (x - KSDF.x0) / KSDF.s, (z - KSDF.z0) / KSDF.s)))
    if (isle > 0) {
      const y = d <= -5 ? Math.max(-14, 2.5 + (d + 5) * lerp(0.054, 0.25, kw)) : lerp(2.5, STREET_Y, (d + 5) / 5)
      return lerp(y, Math.max(-14, STREET_Y + d * 1.6), isle)
    }
  }
  if (d <= -5) return Math.max(-14, 2.5 + (d + 5) * lerp(0.054, 0.25, kw))
  if (d < 0) return lerp(2.5, STREET_Y, (d + 5) / 5)
  const flat = smooth(TOWN.x0 - 700, TOWN.x0, x) * smooth(TOWN.x1 + 700, TOWN.x1, x) * smooth(TOWN.depth + 260, TOWN.depth, z - shore(x))
  if (flat >= 1) return STREET_Y
  // 平久保崎と川平湾は細かい標高を使う
  let pw = 0, pf: Patch | undefined
  for (const p of patches) { const w = patchW(p, x, z); if (w > 0) { pw = w; pf = p; break } }
  if (pf && pw >= 1) return fine(pf, x, z, d)
  const e = Math.max(0, elevation(x, z) - STREET_Y) * (1 - flat) * smooth(0, 160, d)
  // 標高格子より細かい起伏を足す
  // 市街は道路と建物が乗るので、標高格子のまま滑らかにしておく
  const town = smooth(-3600, -2900, x) * smooth(2600, 1900, x) * smooth(3000, 2300, z)
  let y = STREET_Y + e + (1 - town) * (e > 1 ? Math.min(e, 110) * 0.3 * (fbm(x * 0.005, z * 0.005, 5) - 0.48) : 0)
  if (pf) y = lerp(y, fine(pf, x, z, d), pw)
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
/** 歩ける細長い桟橋（a から b、半幅 hw、上面の高さ y。y1 があれば b の端では y1 の坂）。竹富島の西桟橋、竹富港の浮桟橋と渡り橋など */
export const DECKS: { ax: number; az: number; bx: number; bz: number; hw: number; y: number; y1?: number }[] = []
/** 桟橋の上面の高さ */
const deckY = (k: (typeof DECKS)[number], x: number, z: number) => {
  if (k.y1 === undefined) return k.y
  const ux = k.bx - k.ax, uz = k.bz - k.az
  return lerp(k.y, k.y1, clamp(((x - k.ax) * ux + (z - k.az) * uz) / (ux * ux + uz * uz)))
}
/** 波打ち際の限界（海岸線からの距離）。竹富港の岸壁の前は深いので、岸壁の縁より先へは出られない */
const seaLimit = (x: number, z: number) => (tkPortDeep(x, z) > 0.5 ? 0.4 : -46)
const onDeck = (x: number, z: number, m = 0) => DECKS.find(k => {
  const ux = k.bx - k.ax, uz = k.bz - k.az, L = Math.hypot(ux, uz), t = ((x - k.ax) * ux + (z - k.az) * uz) / (L * L)
  return t > 0 && t < 1 && Math.abs(((x - k.ax) * uz - (z - k.az) * ux) / L) < k.hw - m
})

/** なごみの塔（上れる物見台）。taketomi.ts が建てたときに位置が入る（y は足元） */
export const TOWER = { x: 0, z: 0, ry: 0, y: 0, on: false }
/** 塔の局所寸法（階段のある正面が -z）: 見晴らし台の床の高さ、床の半幅、塔の外形の半幅、階段の x と z の範囲 */
export const TW = { deck: 3.76, half: 1.03, outer: 1.25, sx0: 0.2, sx1: 0.8, sz0: -3.55, sz1: -1.15 }
/** 塔の床の、足元からの高さ。塔の外は -1、塔身・手すり壁・階段の袖壁は Infinity */
function towerFloor(x: number, z: number) {
  if (!TOWER.on) return -1
  const dx = x - TOWER.x, dz = z - TOWER.z
  if (dx * dx + dz * dz > 25) return -1
  const c = Math.cos(TOWER.ry), s = Math.sin(TOWER.ry), lx = dx * c - dz * s, lz = dx * s + dz * c
  const stair = lx > TW.sx0 && lx < TW.sx1
  if (stair && lz > TW.sz0 && lz <= TW.sz1) return (TW.deck * (lz - TW.sz0)) / (TW.sz1 - TW.sz0)
  if (Math.abs(lx) < TW.half && Math.abs(lz) < TW.half) return TW.deck
  if (stair && lz > TW.sz1 && lz < -TW.half + 0.01) return TW.deck // 手すり壁の階段の口
  if (Math.abs(lx) < TW.outer && Math.abs(lz) < TW.outer) return Infinity
  if (lz > TW.sz0 && lz < TW.sz1 && ((lx > TW.sx0 - 0.12 && lx <= TW.sx0) || (lx >= TW.sx1 && lx < TW.sx1 + 0.12))) return Infinity
  return -1
}

export function walkHeight(x: number, z: number) {
  const tf = towerFloor(x, z)
  if (tf >= 0 && tf !== Infinity) return TOWER.y + tf
  const dk = onDeck(x, z)
  if (dk) return Math.max(deckY(dk, x, z), height(x, z))
  // 竹富港のエプロン（地形はその下で海底へ落としてある）
  if (tkPortDeep(x, z) > 0.5 && coast(x, z) > -0.5) return STREET_Y + 0.02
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
export const standable = (x: number, z: number) => onPier(x, z) || !!onDeck(x, z, 0.5) || coast(x, z) >= seaLimit(x, z)

/** 進行方向 1.5m 先までの平均勾配で登坂可否を判定（下りは制限しない） */
function tooSteep(ox: number, oz: number, x: number, z: number) {
  const l = Math.hypot(x - ox, z - oz)
  if (l < 1e-5) return false
  const k = 1.5 / l
  return (height(ox + (x - ox) * k, oz + (z - oz) * k) - height(ox, oz)) / 1.5 > 2
}

/** 移動後の座標を補正する */
export function resolve(p: { x: number; z: number }, ox: number, oz: number, r = 0.35) {
  // なごみの塔: 階段からだけ上り下りでき、袖壁と手すり壁は越えられない（0.6 m より大きい段差は越えない）
  const f0 = Math.min(TW.deck, towerFloor(ox, oz))
  if (f0 !== -1 || towerFloor(p.x, p.z) !== -1) {
    const ok = (x: number, z: number) => { const f = towerFloor(x, z); return f !== Infinity && Math.abs(Math.max(0, f) - Math.max(0, f0)) < 0.6 }
    if (!ok(p.x, p.z)) {
      if (ok(p.x, oz)) p.z = oz
      else if (ok(ox, p.z)) p.x = ox
      else { p.x = ox; p.z = oz }
    }
  }
  // 桟橋の上にいたら端から落ちない
  const wasPier = oz < -3 && onPier(ox, oz) && walkHeight(ox, oz) === STREET_Y && height(ox, oz) < 3
  if (wasPier && p.z < -3 && !onPier(p.x, p.z)) {
    if (onPier(p.x, oz)) p.z = oz
    else if (onPier(ox, p.z)) p.x = ox
    else { p.x = ox; p.z = oz }
    return
  }
  // 西桟橋のような歩ける桟橋の上では沖まで行けるが、両脇の海へは降りられない
  const sea = (x: number, z: number) => !onDeck(x, z, 0.35) && coast(x, z) < seaLimit(x, z)
  const dk = onDeck(ox, oz, 0.35)
  if (dk && sea(p.x, p.z)) {
    // 縁に沿って滑らせる（桟橋の幅の内側へ押し戻す）
    const ux = dk.bx - dk.ax, uz = dk.bz - dk.az, L = Math.hypot(ux, uz)
    const t = clamp(((p.x - dk.ax) * ux + (p.z - dk.az) * uz) / (L * L), 0.001, 0.999), m = dk.hw - 0.4
    const s = clamp(((p.x - dk.ax) * uz - (p.z - dk.az) * ux) / L, -m, m)
    p.x = dk.ax + ux * t + (uz / L) * s; p.z = dk.az + uz * t - (ux / L) * s
  } else if (!onPier(p.x, p.z) && !onDeck(p.x, p.z, 0.35)) {
    // 波打ち際より沖へは出られない。岸へ向かう勾配に沿って押し戻す
    for (let i = 0; i < 3; i++) {
      const d = coast(p.x, p.z), lim = seaLimit(p.x, p.z)
      if (d >= lim) break
      const gx = (coast(p.x + 2, p.z) - coast(p.x - 2, p.z)) / 4, gz = (coast(p.x, p.z + 2) - coast(p.x, p.z - 2)) / 4
      const k = (lim + 0.01 - d) / Math.max(0.2, gx * gx + gz * gz)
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
