// ワールドの形状定義。海は -Z 側、陸は +Z 側。単位はメートル。
// 市街は「海岸線からの距離 d = z - shore(x)」の座標系で敷設する。
export const STREET_Y = 4
export const PX = 96 // 街区ピッチ（x）
export const PZ = 84 // 街区ピッチ（d）
export const ST = 9 // 道路の半幅
export const ROW0 = 51 // 最初の x 方向道路（トラム通り）の中心 d
export const LAMP = 32
export const TUNNEL_X = -575
export const PIER = { x: 160, w: 7, z0: 2, z1: -960, padZ: -1000, padR: 58 }

export const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v))
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t
export const smooth = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a))
  return t * t * (3 - 2 * t)
}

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

/** 海岸線 z 座標 */
export function shore(x: number) {
  if (x > 400) {
    const t = x - 400
    return t < 2080 ? -(t * t) / 3200 : -1352 - 1.3 * (t - 2080)
  }
  return -240 * smooth(-480, -820, x)
}
export const shoreSlope = (x: number) => (shore(x + 1) - shore(x - 1)) / 2

/** GLSL 側の海岸線（shore と同一式） */
export const SHORE_GLSL = /* glsl */ `
float shoreZ(float x){
  if(x>400.){ float t=x-400.; return t<2080. ? -(t*t)/3200. : -1352.-1.3*(t-2080.); }
  return -240.*smoothstep(0.,1.,(-480.-x)/340.);
}`

/** 地形の高さ */
export function height(x: number, z: number) {
  const d = z - shore(x)
  let y: number
  if (d >= 0) y = STREET_Y
  else if (d > -5) y = lerp(2.5, STREET_Y, (d + 5) / 5)
  else y = Math.max(-14, 2.5 + (d + 5) * 0.054)
  // 内陸の山並み
  const m = smooth(1500, 4600, d)
  if (m > 0) {
    const n = fbm(x * 0.0009 + 5, z * 0.0009)
    y += m * (Math.pow(n * 1.35, 2.2) * 900)
  }
  // 湾の西に連なる山
  const wm = smooth(-1500, -2600, x) * smooth(-60, 500, d)
  if (wm > 0) y += wm * Math.pow(fbm(x * 0.0015, z * 0.0015 + 3) * 1.4, 2) * 520
  // 岬の丘
  const r = Math.hypot((x + 900) / 430, (z - 40) / 350)
  if (r < 1) {
    let b = smooth(1, 0.1, r)
    b *= smooth(-18, 75, d)
    const n = fbm(x * 0.011, z * 0.011)
    const cliff = Math.pow(1 - Math.abs(2 * fbm(x * 0.022 + 9, z * 0.022, 4) - 1), 2)
    let hy = b * (104 + n * 42) + cliff * 13 * b * (1 - b) * 4
    // 海岸道路とトンネル坑口の切り通し
    if (x > TUNNEL_X) hy *= 1 - smooth(4, 8, d) * smooth(74, 62, d)
    y += hy
  }
  return y
}

// ---- 歩行用の当たり判定 ----
export interface Box { x0: number; x1: number; z0: number; z1: number }
export const colliders: Box[] = []

/** 歩行面の高さ（縁石・桟橋を含む） */
export function walkHeight(x: number, z: number) {
  if (z < PIER.z0 && Math.abs(x - PIER.x) < PIER.w) return STREET_Y
  if (Math.hypot(x - PIER.x, z - PIER.padZ) < PIER.padR) return STREET_Y
  const y = height(x, z)
  const d = z - shore(x)
  if (d > 60 && y < STREET_Y + 0.01) {
    const fx = ((x % PX) + PX) % PX
    const fd = (d - ROW0) % PZ
    if (fx > ST && fx < PX - ST && fd > ST && fd < PZ - ST) return y + 0.15
  }
  if (d > 0.4 && d < 13.5 && y < STREET_Y + 0.01) return y + 0.15
  return y
}

const onPier = (x: number, z: number) =>
  (z < PIER.z0 + 2 && z > PIER.z1 - 12 && Math.abs(x - PIER.x) < PIER.w - 0.6)
  || Math.hypot(x - PIER.x, z - PIER.padZ) < PIER.padR - 1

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
    p.x = clamp(p.x, -1230, 1480)
    // 東側は遊歩道と海岸道路だけ歩ける
    if (p.x > 560 && oz - shore(ox) > 41.5) p.x = 560
    const d = p.z - shore(p.x)
    // 砂浜から桟橋の側面へ潜り込んだ場合は段差として弾く
    const lim = clamp(d, -46, p.x > 560 ? 41 : 470)
    p.z = lim + shore(p.x)
    // 急斜面は登れないが、等高線方向へは滑って進める
    if (height(p.x, p.z) > STREET_Y + 2 && tooSteep(ox, oz, p.x, p.z)) {
      if (!tooSteep(ox, oz, p.x, oz)) p.z = oz
      else if (!tooSteep(ox, oz, ox, p.z)) p.x = ox
      else { p.x = ox; p.z = oz }
    }
  } else if (p.z < -5 && walkHeight(p.x, p.z) - walkHeight(ox, oz) > 0.9) {
    p.x = ox; p.z = oz
  }
  for (const b of colliders) {
    if (p.x > b.x0 - r && p.x < b.x1 + r && p.z > b.z0 - r && p.z < b.z1 + r) {
      const l = p.x - (b.x0 - r), rr = b.x1 + r - p.x, t = p.z - (b.z0 - r), bb = b.z1 + r - p.z
      const m = Math.min(l, rr, t, bb)
      if (m === l) p.x = b.x0 - r
      else if (m === rr) p.x = b.x1 + r
      else if (m === t) p.z = b.z0 - r
      else p.z = b.z1 + r
    }
  }
}
