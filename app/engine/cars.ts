import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { patch } from './atmosphere'
import { clamp, lerp, smooth } from './world'

// ---- 車（すべて架空の車種。前は +Z、運転席は -X 側） ----
// 断面を前後に連ねた外板に、側面・前面・後面・窓を描いた 1 枚の図を貼る。
// 図は色（paint 部分は車体色を掛ける）と性質（R=塗装, G=粗さ, B=発光）の 2 枚組。

type P = [number, number]
export interface CarSpec {
  W: number; H: number; L: number
  /** 外板の範囲（既定は全長）。軽トラックは前のキャビンだけ */
  z0?: number
  /** 上側の輪郭 [z, y]（後ろ→前） */
  top: P[]
  belt: number; sill?: number; tumble: number
  /** 前窓・後窓の z の範囲 */
  wind: P; rwind?: P
  /** 側面の窓の z の範囲と柱の位置 */
  side: P; pillars: number[]
  doors: number[]; slide?: boolean
  wheels: P; wr: number
  hl: [number, number, number, number]
  tl: [number, number, number, number]
  grille: [number, number, number]; intake: [number, number, number]
  kind?: 'kei' | 'truck' | 'taxi' | 'bus' | 'suv'
  steel?: boolean
}
export const CARS: CarSpec[] = [
  { // 軽ハイトワゴン
    W: 1.48, H: 1.76, L: 3.4, belt: 1.0, tumble: 0.1, kind: 'kei', slide: true, steel: true,
    top: [[-1.7, 0.5], [-1.69, 0.95], [-1.6, 1.62], [-1.48, 1.74], [0.1, 1.76], [0.5, 1.68], [1.08, 1.05], [1.5, 0.93], [1.66, 0.76], [1.7, 0.4]],
    wind: [0.46, 1.1], rwind: [-1.7, -1.56], side: [-1.5, 1.2], pillars: [-0.72, 0.22], doors: [-0.72, 0.24, 1.02], wheels: [-1.18, 1.27], wr: 0.27,
    hl: [0.4, 0.68, 0.68, 0.88], tl: [0.6, 0.72, 0.72, 1.12], grille: [0.36, 0.7, 0.8], intake: [0.5, 0.28, 0.42],
  },
  { // コンパクト
    W: 1.69, H: 1.5, L: 3.95, belt: 0.92, tumble: 0.16,
    top: [[-1.97, 0.5], [-1.95, 0.9], [-1.72, 1.26], [-1.5, 1.42], [-0.5, 1.5], [0.15, 1.45], [1.05, 0.98], [1.65, 0.83], [1.9, 0.68], [1.97, 0.4]],
    wind: [0.14, 1.07], rwind: [-1.93, -1.52], side: [-1.5, 0.98], pillars: [-1.12, -0.28], doors: [-1.1, -0.26, 0.82], wheels: [-1.26, 1.27], wr: 0.3,
    hl: [0.46, 0.78, 0.63, 0.79], tl: [0.6, 0.82, 0.8, 1.02], grille: [0.42, 0.62, 0.7], intake: [0.56, 0.27, 0.48],
  },
  { // セダン
    W: 1.76, H: 1.45, L: 4.6, belt: 0.93, tumble: 0.2,
    top: [[-2.3, 0.5], [-2.28, 0.95], [-2.15, 1.04], [-1.6, 1.08], [-0.95, 1.38], [-0.4, 1.45], [0.15, 1.41], [1.0, 1.0], [1.8, 0.85], [2.2, 0.7], [2.3, 0.4]],
    wind: [0.14, 1.02], rwind: [-1.64, -0.94], side: [-1.45, 0.94], pillars: [-1.12, -0.22], doors: [-1.16, -0.2, 0.86], wheels: [-1.38, 1.4], wr: 0.32,
    hl: [0.48, 0.82, 0.62, 0.76], tl: [0.48, 0.84, 0.82, 0.96], grille: [0.42, 0.5, 0.72], intake: [0.62, 0.26, 0.4],
  },
  { // ミニバン
    W: 1.72, H: 1.85, L: 4.7, belt: 1.02, tumble: 0.13, slide: true,
    top: [[-2.35, 0.5], [-2.33, 1.0], [-2.2, 1.68], [-2.05, 1.82], [-0.2, 1.85], [0.7, 1.74], [1.6, 1.08], [2.1, 0.94], [2.3, 0.78], [2.35, 0.4]],
    wind: [0.66, 1.62], rwind: [-2.34, -2.14], side: [-2.02, 1.5], pillars: [-1.22, -0.16, 0.96], doors: [-1.2, -0.12, 0.98], wheels: [-1.38, 1.47], wr: 0.32,
    hl: [0.46, 0.8, 0.72, 0.86], tl: [0.7, 0.83, 0.8, 1.3], grille: [0.5, 0.5, 0.82], intake: [0.6, 0.26, 0.42],
  },
  { // SUV
    W: 1.8, H: 1.64, L: 4.4, belt: 1.02, tumble: 0.17, sill: 0.3, kind: 'suv',
    top: [[-2.2, 0.55], [-2.18, 1.02], [-1.94, 1.42], [-1.72, 1.56], [-0.7, 1.64], [0.1, 1.59], [0.85, 1.12], [1.8, 0.98], [2.12, 0.82], [2.2, 0.45]],
    wind: [0.08, 0.87], rwind: [-2.15, -1.74], side: [-1.75, 0.8], pillars: [-1.2, -0.32], doors: [-1.16, -0.3, 0.72], wheels: [-1.32, 1.32], wr: 0.36,
    hl: [0.48, 0.84, 0.78, 0.9], tl: [0.5, 0.86, 0.92, 1.05], grille: [0.44, 0.58, 0.82], intake: [0.6, 0.34, 0.5],
  },
  { // 軽トラック
    W: 1.48, H: 1.78, L: 3.4, z0: 0.36, belt: 1.02, tumble: 0.1, kind: 'truck', steel: true,
    top: [[0.36, 1.62], [0.42, 1.74], [0.7, 1.78], [1.0, 1.71], [1.5, 1.04], [1.63, 0.9], [1.69, 0.6], [1.7, 0.4]],
    wind: [0.97, 1.52], side: [0.5, 1.5], pillars: [], doors: [0.48, 1.4], wheels: [-0.72, 1.2], wr: 0.27,
    hl: [0.44, 0.66, 0.62, 0.8], tl: [0.55, 0.7, 0.4, 0.5], grille: [0.3, 0.7, 0.76], intake: [0.5, 0.28, 0.4],
  },
]
/** タクシー（セダンに行灯を載せたもの） */
CARS.push({ ...CARS[2]!, kind: 'taxi' })
export const BUS: CarSpec = {
  W: 2.48, H: 3.08, L: 10.5, belt: 1.5, tumble: 0.05, sill: 0.28, kind: 'bus', steel: true,
  top: [[-5.25, 0.6], [-5.24, 2.2], [-5.18, 2.9], [-5.02, 3.06], [4.85, 3.08], [5.06, 2.98], [5.2, 2.5], [5.25, 1.1], [5.25, 0.5]],
  wind: [5.04, 5.246], rwind: [-5.242, -5.12], side: [-4.95, 4.95], pillars: [-3.9, -2.75, -1.6, -0.45, 0.95, 2.1, 3.4], doors: [-0.45, 0.95, 3.5, 4.75], wheels: [-2.7, 2.9], wr: 0.48,
  hl: [0.78, 1.1, 0.72, 0.92], tl: [0.95, 1.15, 0.8, 1.35], grille: [0.5, 0.75, 0.85], intake: [0.9, 0.34, 0.44],
}

const N = 1024
/** 図の割り付け [x, y, 幅, 高さ] */
const BOX = { side: [0, 0, 1024, 384], front: [0, 384, 512, 256], rear: [512, 384, 512, 256], wind: [0, 640, 512, 160], rwind: [512, 640, 512, 160], top: [0, 800, 1024, 150] } as const
type Face = keyof typeof BOX
/** 単色の見本（付属の立体に使う） */
const SW = { tire: ['#0b0b0c', 0, 0.92, 0], alloy: ['#a4a7ab', 0, 0.32, 0], dark: ['#101113', 0, 0.75, 0], paint: ['#ffffff', 1, 0.2, 0], chrome: ['#c9ccd0', 0, 0.15, 0], glass: ['#0a0d10', 0, 0.06, 0], amber: ['#c8620c', 0, 0.3, 0], lamp: ['#f6e7b0', 0, 0.3, 0.5], steel: ['#5d6064', 0, 0.5, 0], mat: ['#26282a', 0, 0.9, 0] } as const
type Swatch = keyof typeof SW
const swUV = (s: Swatch): P => [(Object.keys(SW).indexOf(s) * 64 + 32) / N, 1 - 988 / N]

const topAt = (p: P[], z: number) => {
  for (let i = 1; i < p.length; i++) if (z <= p[i]![0]) { const a = p[i - 1]!, b = p[i]!; return lerp(a[1], b[1], clamp((z - a[0]) / (b[0] - a[0] + 1e-6))) }
  return p[p.length - 1]![1]
}
/** 角を落とす（細分） */
const chaikin = (p: P[]) => [p[0]!, ...p.slice(1).flatMap((b, i): P[] => { const a = p[i]!; return [[lerp(a[0], b[0], 0.25), lerp(a[1], b[1], 0.25)], [lerp(a[0], b[0], 0.75), lerp(a[1], b[1], 0.75)]] }), p[p.length - 1]!]

const faceUV = (c: CarSpec, f: Face, x: number, y: number, z: number): P => {
  const [bx, by, bw, bh] = BOX[f]
  let u = 0, v = 0
  if (f === 'side') { u = z / c.L + 0.5; v = y / (c.H + 0.04) }
  else if (f === 'front') { u = x / c.W + 0.5; v = y / (c.H + 0.04) }
  else if (f === 'rear') { u = -x / c.W + 0.5; v = y / (c.H + 0.04) }
  else if (f === 'wind') { u = x / c.W + 0.5; v = (c.wind[1] - z) / (c.wind[1] - c.wind[0]) }
  else if (f === 'rwind') { u = -x / c.W + 0.5; v = c.rwind ? (z - c.rwind[0]) / (c.rwind[1] - c.rwind[0]) : 0 }
  else { u = z / c.L + 0.5; v = x / c.W + 0.5 }
  return [(bx + 1.5 + clamp(u) * (bw - 3)) / N, 1 - (by + bh - 1.5 - clamp(v) * (bh - 3)) / N]
}

/** 外板 */
function hull(c: CarSpec, fine: boolean) {
  const prof = fine ? chaikin(chaikin(c.top)) : c.top, zs: number[] = [], gap = fine ? (c.kind === 'bus' ? 0.5 : 0.16) : 2
  prof.forEach((p, i) => {
    if (i) { const a = prof[i - 1]![0], n = Math.ceil((p[0] - a) / gap); for (let k = 1; k < n; k++) zs.push(a + ((p[0] - a) * k) / n) }
    zs.push(p[0])
  })
  const R = c.kind === 'bus' ? 0.25 : 0.55, yb = c.sill ?? 0.2, inset = c.kind === 'bus' ? 0.1 : c.W * 0.085
  if (fine) for (let k = 1; k < 6; k++) { zs.push(c.L / 2 - R * 0.5 * (k / 6), -c.L / 2 + R * 0.5 * (k / 6)) }
  const S = [...new Set(zs.filter(z => z >= (c.z0 ?? -9)))].sort((a, b) => a - b)
  const lowK = fine ? 9 : 2, upK = fine ? 5 : 1, arc = fine ? 4 : 1, flat = fine ? 3 : 1, rows: number[][][] = []
  for (const z of S) {
    const top = Math.max(yb + 0.06, topAt(prof, z)), r = Math.min(c.kind === 'bus' ? 0.14 : 0.09, (top - yb) * 0.3), mid = Math.min(top - r, c.belt)
    const taper = inset * Math.pow(clamp((Math.abs(z) - (c.L / 2 - R)) / R), 2.6)
    const wide = (y: number) => {
      const t = (y - yb) / Math.max(0.01, mid - yb)
      const tuck = 0.05 * Math.pow(clamp(1 - t * 2.2), 2) + 0.02 * smooth(0.82, 1.05, t), crease = c.kind === 'bus' ? 0 : 0.012 * Math.exp(-Math.pow((t - 0.8) / 0.07, 2))
      return c.W / 2 - 0.012 - taper - tuck + crease - c.tumble * Math.pow(clamp((y - c.belt) / (c.H - c.belt)), 1.15)
    }
    const row: number[][] = []
    for (let k = 0; k <= lowK; k++) { const y = lerp(yb, mid, k / lowK); row.push([wide(y), y]) }
    for (let k = 1; k <= upK; k++) { const y = lerp(mid, top - r, k / upK); row.push([wide(y), y]) }
    const w = wide(top - r)
    for (let k = 1; k <= arc; k++) { const a = (k / arc) * Math.PI / 2; row.push([w - r * (1 - Math.cos(a)), top - r + r * Math.sin(a)]) }
    for (let k = 1; k <= flat; k++) { const q = 1 - k / flat; row.push([(w - r) * q, top + 0.025 * (1 - q * q)]) }
    rows.push([...row, ...row.slice(0, -1).reverse().map(([x, y]) => [-x!, y!])])
  }
  const n = rows[0]!.length, sideK = lowK + upK + arc / 2, pos: number[] = [], idx: number[] = [], face: Face[] = []
  rows.forEach((row, i) => row.forEach(p => pos.push(p[0]!, p[1]!, S[i]!)))
  for (let i = 0; i < S.length - 1; i++) for (let k = 0; k < n - 1; k++) {
    const a = i * n + k, b = a + 1, d = a + n, e = d + 1, kk = Math.min(k, n - 2 - k)
    idx.push(a, b, d, b, e, d)
    const zm = (S[i]! + S[i + 1]!) / 2, sl = (topAt(prof, S[i + 1]!) - topAt(prof, S[i]!)) / (S[i + 1]! - S[i]!)
    const f: Face = kk + 0.5 < sideK ? 'side' : zm > c.wind[0] && zm < c.wind[1] ? 'wind' : c.rwind && zm > c.rwind[0] && zm < c.rwind[1] ? 'rwind' : sl < -1.1 ? 'front' : sl > 1.1 ? 'rear' : 'top'
    face.push(f, f)
  }
  // 前後の端を塞ぐ
  for (const [i, f] of [[0, 'rear'], [S.length - 1, 'front']] as const) for (let k = 0; k < (n - 1) / 2 - 0.5; k++) {
    const a = i * n + k, b = a + 1, d = i * n + n - 1 - k, e = d - 1
    if (f === 'front') idx.push(a, b, d, b, e, d); else idx.push(a, d, b, b, d, e)
    face.push(f, f)
  }
  let g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx)
  g.computeVertexNormals()
  g = g.toNonIndexed()
  const q = g.attributes.position!, uv = new Float32Array(q.count * 2)
  for (let i = 0; i < q.count; i++) uv.set(faceUV(c, face[Math.floor(i / 3)]!, q.getX(i), q.getY(i), q.getZ(i)), i * 2)
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
  return g
}

export function carGeometry(c: CarSpec, fine: boolean) {
  const l = [hull(c, fine)]
  const add = (g: THREE.BufferGeometry, s: Swatch) => {
    const q = g.index ? g.toNonIndexed() : g, [u, v] = swUV(s), a = q.attributes.uv!
    for (let i = 0; i < a.count; i++) a.setXY(i, u, v)
    l.push(q)
  }
  const bx = (x: number, y: number, z: number, w: number, h: number, d: number, s: Swatch) => add(new THREE.BoxGeometry(w, h, d).translate(x, y, z), s)
  const r = c.wr, tw = c.kind === 'bus' ? 0.28 : 0.19
  // 車台とタイヤハウスの奥
  bx(0, 0.2 + r * 0.85, 0, c.W - 0.5 - tw, r * 1.7, c.L - 1, 'dark')
  for (const z of c.wheels) {
    bx(0, r * 2.1 + 0.06, z, c.W - 0.14, 0.04, r * 2.6, 'dark')
    for (const s of [-1, 1]) {
      const x = s * (c.W / 2 - 0.045 - tw / 2), out = x + (s * tw) / 2
      const turn = (g: THREE.BufferGeometry) => g.rotateZ(-s * Math.PI / 2).translate(x, r, z) // 軸を左右に。+Y が外側
      if (!fine) { add(turn(new THREE.CylinderGeometry(r, r, tw, 10)), 'tire'); add(turn(new THREE.CylinderGeometry(r * 0.62, r * 0.62, 0.01, 10).translate(0, tw / 2 + 0.005, 0)), c.steel ? 'steel' : 'alloy'); continue }
      const h = tw / 2
      add(turn(new THREE.LatheGeometry([[r * 0.64, -h], [r * 0.92, -h], [r, -h + 0.03], [r, h - 0.03], [r * 0.95, h - 0.004], [r * 0.8, h + 0.004], [r * 0.66, h - 0.006], [r * 0.64, h - 0.02]].map(p => new THREE.Vector2(p[0], p[1])), 26)), 'tire')
      add(turn(new THREE.LatheGeometry([[r * 0.64, h - 0.02], [r * 0.61, h - 0.012], [r * 0.585, h - 0.03], [r * 0.56, h - 0.085]].map(p => new THREE.Vector2(p[0], p[1])), 26)), c.steel ? 'steel' : 'alloy')
      add(turn(new THREE.CylinderGeometry(r * 0.57, r * 0.57, 0.01, 22).translate(0, h - (c.steel ? 0.045 : 0.085), 0)), c.steel ? 'steel' : 'dark')
      if (!c.steel) for (let k = 0; k < 10; k++) {
        const a = Math.floor(k / 2) * 1.2566 + (k % 2 ? 0.17 : -0.17)
        add(new THREE.BoxGeometry(0.03, r * 0.52, 0.038).translate(0, r * 0.32, 0).rotateX(a).translate(out - s * 0.032, r, z), 'alloy')
      } else for (let k = 0; k < 8; k++) add(new THREE.CylinderGeometry(r * 0.06, r * 0.06, 0.012, 8).rotateZ(Math.PI / 2).translate(out - s * 0.038, r + Math.cos(k * 0.785) * r * 0.42, z + Math.sin(k * 0.785) * r * 0.42), 'dark')
      add(turn(new THREE.CylinderGeometry(r * 0.14, r * 0.17, 0.035, 14).translate(0, h - 0.03, 0)), c.steel ? 'steel' : 'chrome')
    }
  }
  if (c.kind === 'truck') {
    // 荷台
    const b = 0.3, e = -c.L / 2 + 0.03
    bx(0, 0.66, (b + e) / 2, 1.42, 0.07, b - e, 'paint'); bx(0, 0.71, (b + e) / 2, 1.34, 0.02, b - e - 0.06, 'mat')
    for (const s of [-1, 1]) { bx(s * 0.705, 0.82, (b + e) / 2, 0.035, 0.27, b - e, 'paint'); bx(s * 0.722, 0.95, (b + e) / 2, 0.02, 0.03, b - e, 'steel'); bx(s * 0.6, 0.46, e + 0.05, 0.18, 0.1, 0.04, 'amber'); bx(s * 0.69, 0.5, 0.3, 0.05, 0.25, 0.5, 'mat') }
    bx(0, 0.82, e, 1.42, 0.27, 0.035, 'paint'); bx(0, 0.82, b, 1.42, 0.27, 0.035, 'paint'); bx(0, 0.45, e + 0.03, 1.3, 0.16, 0.05, 'mat')
    if (fine) { for (const x of [-0.6, 0, 0.6]) bx(x, 1.25, b, 0.03, 0.75, 0.03, 'steel'); for (const y of [1.2, 1.6]) bx(0, y, b, 1.24, 0.03, 0.03, 'steel') }
  }
  if (c.kind === 'taxi') { bx(0, c.H + 0.06, -0.1, 0.5, 0.03, 0.18, 'dark'); bx(0, c.H + 0.12, -0.1, 0.42, 0.11, 0.14, 'lamp') }
  if (c.kind === 'bus') {
    bx(0, 3.16, -1.5, 1.7, 0.2, 2.6, 'steel'); bx(0, 3.16, 2.6, 1.5, 0.16, 1.4, 'steel')
    if (fine) for (const s of [-1, 1]) { bx(s * 1.16, 2.62, 5.36, 0.04, 0.04, 0.34, 'dark'); bx(s * 1.2, 2.36, 5.5, 0.2, 0.42, 0.1, 'dark') }
  } else if (fine) {
    // ドアミラー、屋根のアンテナ
    const mz = Math.min(c.wind[1] - 0.16, c.side[1] - 0.12)
    for (const s of [-1, 1]) {
      bx(s * (c.W / 2 - 0.02), c.belt + 0.03, mz, 0.14, 0.03, 0.06, 'dark')
      add(new THREE.SphereGeometry(1, 12, 8).scale(0.105, 0.075, 0.075).translate(s * (c.W / 2 + 0.1), c.belt + 0.1, mz), 'paint')
      bx(s * (c.W / 2 + 0.1), c.belt + 0.1, mz - 0.055, 0.165, 0.11, 0.02, 'glass')
    }
    if (c.kind !== 'truck') add(new THREE.ConeGeometry(0.035, 0.07, 6).scale(1, 1, 2.4).translate(0, c.H + 0.05, (c.rwind?.[1] ?? 0) + 0.3), 'paint')
    if (c.kind === 'suv') for (const s of [-1, 1]) bx(s * (c.W / 2 - 0.27), c.H + 0.03, -0.7, 0.035, 0.035, 1.6, 'steel')
  }
  return mergeGeometries(l)!
}

/** 図を描く */
function carTextures(c: CarSpec) {
  const mk = (n: number) => { const e = document.createElement('canvas'); e.width = e.height = n; return e.getContext('2d')! }
  const A = mk(N), B = mk(N / 2), both = [A, B]
  B.scale(0.5, 0.5)
  type Look = [string, number, number, number?]
  const css = (l: Look, g: CanvasRenderingContext2D) => (g === A ? l[0] : `rgb(${l[1] * 255},${l[2] * 255},${(l[3] ?? 0) * 255})`)
  let sx = 1, sy = 1, ox = 0, oy = 0
  // 図の中はメートル単位で描く
  const use = (f: Face, w: number, h: number, u0: number, flip = 1) => {
    const [x, y, bw, bh] = BOX[f]
    both.forEach((g) => { g.restore(); g.save(); g.beginPath(); g.rect(x, y, bw, bh); g.clip() })
    sx = (bw / w) * flip; sy = -bh / h; ox = x + (flip > 0 ? -u0 * bw / w : bw + u0 * bw / w); oy = y + bh * (f === 'top' ? 0.5 : 1)
  }
  const X = (u: number) => ox + u * sx, Y = (v: number) => oy + v * sy
  const trace = (g: CanvasRenderingContext2D, p: P[]) => { g.beginPath(); p.forEach(([u, v], i) => (i ? g.lineTo(X(u), Y(v)) : g.moveTo(X(u), Y(v)))) }
  const poly = (p: P[], l: Look) => both.forEach((g) => { trace(g, p); g.closePath(); g.fillStyle = css(l, g); g.fill() })
  const line = (p: P[], w: number, l: Look, close = false) => both.forEach((g) => { trace(g, p); if (close) g.closePath(); g.lineWidth = w * Math.abs(sx); g.lineJoin = g.lineCap = 'round'; g.strokeStyle = css(l, g); g.stroke() })
  const rr = (u0: number, u1: number, v0: number, v1: number, r: number, l: Look) => both.forEach((g) => {
    const a = Math.min(X(u0), X(u1)), b = Math.min(Y(v0), Y(v1)), w = Math.abs(X(u1) - X(u0)), h = Math.abs(Y(v1) - Y(v0))
    g.beginPath(); g.roundRect(a, b, w, h, Math.min(r * Math.abs(sx), w / 2, h / 2)); g.fillStyle = css(l, g); g.fill()
  })
  const dot = (u: number, v: number, r: number, l: Look) => both.forEach((g) => { g.beginPath(); g.ellipse(X(u), Y(v), r * Math.abs(sx), r * Math.abs(sy), 0, 0, 7); g.fillStyle = css(l, g); g.fill() })
  const PAINT: Look = ['#ffffff', 1, 0.2], SEAM: Look = ['#3c3c3c', 0.7, 0.6], SHADE: Look = ['#b9b9b9', 1, 0.25], MAT: Look = ['#1a1b1d', 0, 0.85], GLASS: Look = ['#10161a', 0, 0.05], RUB: Look = ['#060607', 0, 0.6], SEAT: Look = ['#262b2e', 0, 0.06], CHROME: Look = ['#c2c5c9', 0, 0.16]
  both.forEach((g) => { g.save(); g.fillStyle = css(PAINT, g); g.fillRect(0, 0, N, N) })
  Object.values(SW).forEach((s, i) => both.forEach((g) => { g.fillStyle = css(s as unknown as Look, g); g.fillRect(i * 64, 952, 64, 72) }))
  const bus = c.kind === 'bus', H = c.H + 0.04, yb = c.sill ?? 0.2, prof = chaikin(chaikin(c.top)), e0 = c.z0 ?? -c.L / 2, e1 = c.L / 2
  const lamp = (p: P[], l: Look, r: Look) => { poly(p, l); line(p, bus ? 0.02 : 0.012, r, true) }

  // --- 側面
  use('side', c.L, H, -c.L / 2)
  both.forEach((g) => {
    if (g !== A) return
    const q = g.createLinearGradient(0, Y(c.belt), 0, Y(yb)); q.addColorStop(0, '#ffffff'); q.addColorStop(0.45, '#efefef'); q.addColorStop(1, '#a8a49c'); g.fillStyle = q
    g.fillRect(X(-c.L / 2), Y(c.belt), c.L * sx, (c.belt - yb) * -sy)
  })
  rr(e0, e1, 0, yb + (c.kind === 'suv' ? 0.14 : 0.07), 0, MAT)
  if (bus) { rr(e0, e1, 0.98, 1.16, 0, ['#f2f2ee', 0, 0.35]); rr(e0, e1, 1.2, 1.24, 0, ['#f2f2ee', 0, 0.35]); rr(e0, e1, 2.72, 3.3, 0, ['#e9e9e4', 0, 0.35]) }
  const glassTop = (z: number) => Math.min(topAt(prof, z) - (bus ? 0.42 : 0.1), c.H - (bus ? 0.42 : 0.14))
  const beltAt = (z: number) => c.belt + 0.04 + (bus ? 0 : 0.05 * smooth(0.6, -c.L / 2, z))
  const pane = (a: number, b: number, m: number): P[] => {
    const up: P[] = [], dn: P[] = []
    for (let i = 0; i <= 30; i++) { const z = lerp(a, b, i / 30), y = glassTop(z) - m; if (y > beltAt(z) + m + 0.01) { up.push([z, y]); dn.push([z, beltAt(z) + m]) } }
    return [...up, ...dn.reverse()]
  }
  const edge = [c.side[0], ...c.pillars, c.side[1]]
  const all = pane(c.side[0], c.side[1], 0)
  poly(all, RUB); line(all, 0.025, RUB, true)
  for (let i = 0; i < edge.length - 1; i++) {
    const a = edge[i]! + 0.035, b = edge[i + 1]! - 0.035, p = pane(a, b, 0.02)
    if (p.length < 6) continue
    poly(p, GLASS)
    both.forEach((g) => { // 車内の影
      g.save(); trace(g, p); g.closePath(); g.clip()
      if (bus) for (let z = a; z < b; z += 0.75) { g.fillStyle = css(SEAT, g); g.beginPath(); g.roundRect(X(z), Y(c.belt + 0.42), 0.42 * sx, 99, 5); g.fill() }
      else {
        g.fillStyle = css(SEAT, g); const z = lerp(a, b, 0.3), y = c.belt + 0.02
        g.beginPath(); g.roundRect(X(z), Y(y + 0.2), 0.17 * sx, 99, 8); g.fill(); g.beginPath(); g.roundRect(X(z + 0.02), Y(y + 0.36), 0.11 * sx, 0.13 * -sy, 7); g.fill()
      }
      if (g === A) { const q = g.createLinearGradient(0, Y(c.H), 0, Y(c.belt)); q.addColorStop(0, 'rgba(0,0,0,.5)'); q.addColorStop(0.5, 'rgba(0,0,0,0)'); g.fillStyle = q; g.fillRect(X(a), Y(c.H), (b - a) * sx, (c.H - c.belt) * -sy) }
      g.restore()
    })
    if (bus) line([[a, c.belt + 0.85], [b, c.belt + 0.85]], 0.02, RUB)
  }
  line([[c.side[0], beltAt(c.side[0])], [c.side[1] - 0.02, beltAt(c.side[1])]], 0.014, bus ? RUB : c.steel ? MAT : CHROME)
  // ドアの線
  const dy = yb + 0.13
  const arch = (z: number) => c.wheels.some(w => Math.abs(z - w) < c.wr + 0.12)
  c.doors.forEach((z) => { const rear = arch(z) && z < 0, y0 = rear ? c.wr * 2 + 0.08 : dy; line([[z + (rear ? 0.2 : 0), y0], [z + (rear ? 0.05 : 0), y0 + 0.14], [z, c.belt - 0.05], [z, Math.min(c.belt + 0.02, topAt(prof, z) - 0.06)]], 0.009, SEAM) })
  if (bus) {
    for (const [a, b] of [[c.doors[0]!, c.doors[1]!], [c.doors[2]!, c.doors[3]!]] as const) {
      rr(a, b, 0.36, 2.66, 0.04, RUB)
      for (const k of [0, 1]) rr(lerp(a, b, k / 2) + 0.05, lerp(a, b, (k + 1) / 2) - 0.05, 0.5, 2.55, 0.05, GLASS)
    }
    for (const z of [-4.6, -3.9, 0.95, 1.9]) line([[z, 0.35], [z, 0.95]], 0.012, SEAM)
    for (const z of c.pillars) if (z !== c.doors[0] && z !== c.doors[1]) line([[z, c.belt + 0.06], [z, 2.64]], 0.03, ['#34383b', 0, 0.4])
    for (const z of c.doors) line([[z, 0.36], [z, 2.66]], 0.03, ['#8d9194', 0, 0.35])
    for (const i of [0, 2]) line([[(c.doors[i]! + c.doors[i + 1]!) / 2, 0.42], [(c.doors[i]! + c.doors[i + 1]!) / 2, 2.6]], 0.025, ['#8d9194', 0, 0.35])
    rr(2.2, 3.3, 2.28, 2.6, 0.02, RUB); rr(2.3, 3.2, 2.41, 2.47, 0.02, ['#ffb347', 0, 0.5, 0.4]) // 左右で同じ図を使うので文字は入れない
  } else {
    line([[c.doors[0]! + (arch(c.doors[0]!) ? 0.22 : 0), dy], [c.doors[c.doors.length - 1]!, dy]], 0.009, SEAM)
    c.doors.slice(0, -1).forEach((z, i) => { const u = z + (i === 0 && c.slide && c.doors.length > 2 ? c.doors[1]! - z - 0.28 : 0.07); rr(u - 0.01, u + 0.2, c.belt - 0.155, c.belt - 0.105, 0.02, ['#4a4a4a', 1, 0.5]); rr(u, u + 0.19, c.belt - 0.135, c.belt - 0.1, 0.015, PAINT) })
    if (c.slide) line([[e0 + 0.2, c.belt - 0.1], [c.doors[0]!, c.belt - 0.1]], 0.012, SEAM) // スライドドアのレール
    if (c.kind !== 'truck') line([[-c.wheels[1] - 0.1, c.belt - 0.2], [-c.wheels[1] + 0.06, c.belt - 0.2], [-c.wheels[1] + 0.06, c.belt - 0.06], [-c.wheels[1] - 0.1, c.belt - 0.06]], 0.006, SEAM, true)
    // ボンネットとバンパーの分かれ目
    const hz = c.wind[1]
    line([[hz - 0.05, topAt(prof, hz) - 0.07], [lerp(hz, e1, 0.6), topAt(prof, lerp(hz, e1, 0.6)) - 0.06], [e1 - 0.14, c.hl[3] + 0.015]], 0.008, SEAM)
    line([[c.wheels[1] + c.wr + 0.07, c.hl[2] - 0.12], [e1 - 0.25, c.hl[2] - 0.03]], 0.008, SEAM)
    if (!c.z0) line([[c.wheels[0] - c.wr - 0.07, c.tl[2] - 0.2], [e0 + 0.15, c.tl[2] - 0.05], [e0, c.tl[2] - 0.05]], 0.008, SEAM)
    rr(c.wheels[1] + c.wr + 0.06, c.wheels[1] + c.wr + 0.13, c.hl[2] - 0.2, c.hl[2] - 0.16, 0.01, ['#d8781c', 0, 0.3])
  }
  if (c.kind === 'taxi') { rr(e0, e1, 0.6, 0.68, 0, ['#e8c23a', 0, 0.3]); rr(e0, e1, 0.56, 0.585, 0, ['#e8c23a', 0, 0.3]) }
  const wrap = bus ? 0.12 : 0.3
  lamp([[e1 - wrap, c.hl[3] - 0.01], [e1, c.hl[3] - 0.04], [e1, c.hl[2]], [e1 - wrap * 0.7, c.hl[2] + 0.03]], ['#aab0b4', 0, 0.08, 0.35], RUB)
  if (!c.z0) lamp([[e0, c.tl[3]], [e0 + wrap * 0.8, c.tl[3] - 0.03], [e0 + wrap * 0.6, c.tl[2] + 0.02], [e0, c.tl[2]]], ['#7c0b0b', 0, 0.1, 0.35], RUB)
  // タイヤハウス: 縁を付けて切り抜く
  for (const w of c.wheels) {
    if (c.z0 && w < c.z0) continue
    const R = c.wr + 0.065, arcP = (r: number): P[] => Array.from({ length: 33 }, (_, i): P => { const a = (i / 32) * Math.PI * 1.1 - 0.157; return [w + Math.cos(a) * r, c.wr + 0.01 + Math.sin(a) * r] })
    if (c.kind === 'suv') poly(arcP(R + 0.07), MAT)
    line(arcP(R + 0.012), 0.022, c.kind === 'suv' ? MAT : SHADE)
    both.forEach((g) => { if (g === B) return; g.globalCompositeOperation = 'destination-out'; trace(g, [...arcP(R), [w - R, -0.1], [w + R, -0.1]]); g.closePath(); g.fill(); g.globalCompositeOperation = 'source-over' })
  }

  const plate = (v: number) => {
    const kei = c.kind === 'kei' || c.kind === 'truck'
    rr(-0.172, 0.172, v - 0.09, v + 0.09, 0.012, [bus || c.kind === 'taxi' ? '#1f6b43' : kei ? '#e0b92c' : '#eeeeea', 0, 0.5])
    A.fillStyle = bus || c.kind === 'taxi' ? '#f2f2f2' : kei ? '#151515' : '#1c5a3a'
    A.textAlign = 'center'; A.textBaseline = 'middle'
    const k = Math.abs(sy)
    A.save(); A.translate(X(0), 0); A.scale(Math.abs(sx) / k, 1)
    A.font = `600 ${0.05 * k}px sans-serif`; A.fillText('八重山 057', 0, Y(v + 0.052), 0.2 * k); A.font = `700 ${0.1 * k}px sans-serif`; A.fillText('57-03', 0, Y(v - 0.026), 0.27 * k); A.restore()
  }
  const W = c.W / 2
  // --- 前面
  use('front', c.W, H, -W)
  rr(-W, W, 0, yb + 0.06, 0, MAT)
  rr(-c.intake[0], c.intake[0], c.intake[1], c.intake[2], 0.05, RUB)
  for (let y = c.intake[1] + 0.03; y < c.intake[2]; y += 0.035) line([[-c.intake[0] + 0.03, y], [c.intake[0] - 0.03, y]], 0.007, MAT)
  rr(-c.grille[0], c.grille[0], c.grille[1], c.grille[2], 0.03, c.steel ? MAT : CHROME); rr(-c.grille[0] + 0.012, c.grille[0] - 0.012, c.grille[1] + 0.012, c.grille[2] - 0.012, 0.025, RUB)
  for (let y = c.grille[1] + 0.035; y < c.grille[2] - 0.015; y += 0.04) line([[-c.grille[0] + 0.03, y], [c.grille[0] - 0.03, y]], 0.009, c.steel ? MAT : ['#55585c', 0, 0.3])
  line([[-W, c.hl[2] - 0.03], [-c.hl[0], c.hl[2] - 0.03]], 0.008, SEAM); line([[W, c.hl[2] - 0.03], [c.hl[0], c.hl[2] - 0.03]], 0.008, SEAM)
  line([[-W, c.hl[3] + 0.015], [W, c.hl[3] + 0.015]], 0.009, SEAM)
  for (const s of [-1, 1]) {
    const [a, b, y0, y1] = c.hl
    lamp([[s * a, y0 + 0.025], [s * (a + 0.04), y1 - 0.04], [s * W, y1], [s * W, y0], [s * (a + 0.05), y0]], ['#565b60', 0, 0.06, 0.12], RUB)
    const m = (y0 + y1) / 2, r = Math.min(0.062, (y1 - y0) * 0.36)
    for (const u of [a + 0.11, b - 0.07]) { dot(s * u, m, r * 1.2, CHROME); dot(s * u, m, r, ['#dfe6ea', 0, 0.05, 1]); dot(s * u, m, r * 0.5, ['#f7fbff', 0, 0.05, 1]) }
    rr(s * (a + 0.06), s * (b + 0.02), y0 + 0.008, y0 + 0.022, 0.005, ['#e9eef2', 0, 0.1, 0.5])
    if (!bus) { dot(s * (c.intake[0] + 0.08), c.intake[1] + 0.07, 0.05, RUB); dot(s * (c.intake[0] + 0.08), c.intake[1] + 0.07, 0.034, ['#aab0b4', 0, 0.1]) }
    else rr(s * 0.6, s * 0.74, 0.76, 0.88, 0.03, ['#d8781c', 0, 0.2])
  }
  plate(c.intake[2] - 0.02)
  if (bus) rr(-W, W, 1.16, 1.2, 0, MAT)

  // --- 後面
  use('rear', c.W, H, -W, -1)
  rr(-W, W, 0, yb + (c.kind === 'suv' ? 0.25 : 0.1), 0, MAT)
  if (c.kind === 'truck') { rr(-0.45, 0.45, 1.15, 1.6, 0.05, RUB); rr(-0.43, 0.43, 1.17, 1.58, 0.04, GLASS) }
  else {
    line([[-W, c.tl[2] - 0.05], [W, c.tl[2] - 0.05]], 0.01, SEAM)
    const pv = bus ? 0.62 : c.tl[2] - 0.02 + (c.kind === 'taxi' || c === CARS[2] ? -0.02 : -0.0)
    rr(-0.3, 0.3, pv - 0.12, pv + 0.12, 0.03, ['#c8c8c8', 1, 0.3]); plate(pv); rr(-0.3, 0.3, pv + 0.11, pv + 0.135, 0.01, c.steel ? MAT : CHROME)
    for (const s of [-1, 1]) {
      const [a, , y0, y1] = c.tl
      lamp([[s * a, y0 + 0.02], [s * (a + 0.02), y1], [s * W, y1], [s * W, y0]], ['#8d0c0c', 0, 0.1, 0.5], RUB)
      rr(s * (a + 0.03), s * W, lerp(y0, y1, 0.38), lerp(y0, y1, 0.54), 0.01, ['#d9d4cc', 0, 0.1]); rr(s * (a + 0.03), s * W, lerp(y0, y1, 0.16), lerp(y0, y1, 0.34), 0.01, ['#c9650f', 0, 0.1])
      rr(s * (W - 0.32), s * (W - 0.14), yb + 0.14, yb + 0.18, 0.01, ['#8d0c0c', 0, 0.2])
      line([[s * (a - 0.02), c.tl[2] - 0.05], [s * (a - 0.02), y1 + 0.1]], 0.008, SEAM)
    }
    if (bus) for (let y = 1.0; y < 1.45; y += 0.05) line([[-0.75, y], [0.75, y]], 0.02, MAT)
  }

  // --- 前窓・後窓（横は実寸、縦は 0〜1）
  const glassPane = (f: 'wind' | 'rwind', top: number) => {
    use(f, c.W, 1, -W, f === 'wind' ? 1 : -1)
    const b = W - (f === 'wind' ? 0.1 : 0.15), t = top
    const p: P[] = [[-b, 0.04], [-t, 0.95], [t, 0.95], [b, 0.04]]
    poly(p, RUB); poly(p.map(([u, v]): P => [u * 0.955, v < 0.5 ? (f === 'wind' ? 0.13 : 0.1) : 0.9]), GLASS)
    both.forEach((g) => { g.fillStyle = css(SEAT, g); for (const u of bus ? [] : [-0.34, 0.34]) { g.beginPath(); g.roundRect(X(u) - 0.11 * Math.abs(sx), Y(0.62), 0.22 * Math.abs(sx), 0.2 * -sy, 9); g.fill(); g.beginPath(); g.roundRect(X(u) - 0.2 * Math.abs(sx), Y(0.4), 0.4 * Math.abs(sx), 0.3 * -sy, 9); g.fill() } })
    if (f === 'wind') {
      line([[-b * 0.7, 0.07], [-0.05, 0.16]], 0.013, RUB); line([[0.02, 0.07], [b * 0.75, 0.2]], 0.013, RUB)
      if (!bus) rr(-0.11, 0.11, 0.78, 0.88, 0.02, RUB)
      else { rr(-0.95, 0.95, 0.8, 0.93, 0.02, ['#0a0a0a', 0, 0.2]); A.fillStyle = '#ffb347'; A.textAlign = 'center'; A.textBaseline = 'middle'; A.font = '700 17px sans-serif'; A.fillText('57  宇宙港線  離島ターミナル', X(0), Y(0.865), 360); B.fillStyle = 'rgb(0,60,160)'; B.fillRect(X(-0.8), Y(0.91), 1.6 * sx, 14) }
    } else if (!bus) { for (let v = 0.22; v < 0.85; v += 0.09) line([[-b * 0.86, v], [b * 0.86, v]], 0.004, ['#1c1614', 0, 0.1]); line([[-0.02, 0.08], [0.3, 0.16]], 0.014, RUB); rr(-0.15, 0.15, 0.91, 0.95, 0.01, ['#7c0b0b', 0, 0.2, 0.3]) }
  }
  glassPane('wind', W - c.tumble - 0.13)
  if (c.rwind) glassPane('rwind', W - c.tumble - (c.rwind[1] - c.rwind[0] > 0.5 ? 0.15 : 0.14))

  // --- 上面
  use('top', c.L, c.W, -c.L / 2)
  if (!bus) {
    const w = W - 0.1, z = c.wind[1]
    rr(z - 0.02, z + 0.05, -w, w, 0.02, MAT); for (const s of [-1, 1]) line([[z, s * w], [e1 - 0.1, s * (w - 0.05)]], 0.009, SEAM)
    for (const s of [-1, 1]) line([[z + 0.1, s * w * 0.55], [e1 - 0.2, s * w * 0.42]], 0.03, ['#ececec', 1, 0.2])
    for (const s of [-1, 1]) line([[c.rwind?.[1] ?? e0, s * (W - c.tumble - 0.13)], [c.wind[0], s * (W - c.tumble - 0.13)]], 0.014, MAT)
    if (c.rwind && c.rwind[0] > e0 + 0.3) for (const s of [-1, 1]) line([[c.rwind[0], s * w * 0.92], [e0, s * w * 0.9]], 0.009, SEAM)
  }
  both.forEach(g => g.restore())
  const tx = (g: CanvasRenderingContext2D, srgb: boolean) => { const t = new THREE.CanvasTexture(g.canvas); if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t }
  return { map: tx(A, true), prop: tx(B, false) }
}

/** on: 灯火を点ける（駐車中は 0）。昼は車幅灯程度に抑える */
export function carMaterial(c: CarSpec, tex: ReturnType<typeof carTextures>, on: number, color = 0xffffff) {
  return patch(new THREE.MeshStandardMaterial({ map: tex.map, color, alphaTest: 0.5, envMapIntensity: 1.15 }), {
    key: 'car2', lamps: true, uniforms: { uProp: { value: tex.prop }, uOn: { value: on } },
    fragPars: 'uniform sampler2D uProp; uniform float uOn;',
    color: `vec3 cp=texture2D(uProp,vMapUv).rgb; { vec3 tx=sampledDiffuseColor.rgb;
      vec3 pc=diffuse; 
      #if defined( USE_INSTANCING_COLOR ) || defined( USE_COLOR )
      pc*=vColor.rgb;
      #endif
      diffuseColor.rgb=tx*mix(vec3(1.),pc,cp.r); }`,
    rough: 'roughnessFactor=clamp(cp.g+.05*vn(vWP.xz*3.),.04,1.); metalnessFactor=.12*cp.r;',
    emis: 'totalEmissiveRadiance+=sampledDiffuseColor.rgb*cp.b*uOn*mix(.25,7.,uNight);',
  })
}
export const makeCar = (c: CarSpec) => ({ c, near: carGeometry(c, true), far: carGeometry(c, false), tex: carTextures(c) })
