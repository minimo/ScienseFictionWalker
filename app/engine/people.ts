import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { patch } from './atmosphere'
import { instanced } from './city'
import { cullers } from './lod'
import { smooth } from './world'

// ---- 人物: 断面を連ねて体と服を作る。前は +Z、身長 1.76m ----
type V3 = [number, number, number]
export type Pose = 'walk' | 'stand' | 'photo' | 'sit'
/**
 * 座った姿勢: 立った姿の脚を股関節（高さ hipY）で前へ、膝（kneeY）で後ろへ angle だけ曲げ、全体を下げて
 * 股関節を座面の上の seat の高さに置く（足の裏は床に付く）。本物の人物も同じ寸法で座らせる
 */
export const SIT = { hipY: 0.88, kneeY: 0.47, angle: THREE.MathUtils.degToRad(80), seat: 0.575 }
/**
 * 塗り分け: 0 上着, 1 下衣, 2 肌, 3 髪, 4 靴, 5 鞄, 6 帽子, 7 頭（顔と髪を描き分ける）, 8 白い底,
 * 1.75 腕の肌（本物の人物が長袖なら袖の色にする）
 */
type Tone = 0 | 1 | 1.75 | 2 | 3 | 4 | 5 | 6 | 7 | 8
/** 関節: 0 動かない, 1 脚, 2 腕, 3 裾 */
type Joint = 0 | 1 | 2 | 3
interface Look { hair: 'short' | 'long' | 'tied'; legs: 'trousers' | 'shorts' | 'skirt'; hat?: boolean; bag?: 'back' | 'tote'; slim?: boolean }
/** 装いの 4 型。色と柄は人ごとに変わる */
const LOOKS: Look[] = [
  { hair: 'short', legs: 'trousers' },
  { hair: 'long', legs: 'skirt', slim: true, bag: 'tote' },
  { hair: 'short', legs: 'shorts', hat: true, bag: 'back' },
  { hair: 'tied', legs: 'trousers', slim: true },
]

/** 中心線 p と断面半径 (rx, rz) を連ねた管。ref は断面の rz 側の向き */
function tube(rings: { p: V3; rx: number; rz: number }[], seg: number, sub: number, ref: V3 = [0, 0, 1], caps = true) {
  const R: { p: THREE.Vector3; rx: number; rz: number }[] = [], at = (i: number) => rings[Math.max(0, Math.min(rings.length - 1, i))]!
  const cr = (a: number, b: number, c: number, d: number, t: number) => 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t)
  for (let i = 0; i < rings.length - 1; i++) for (let k = 0; k < sub; k++) {
    const t = k / sub, [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)]
    R.push({ p: new THREE.Vector3(...[0, 1, 2].map(q => cr(a.p[q]!, b.p[q]!, c.p[q]!, d.p[q]!, t)) as V3), rx: Math.max(0.002, cr(a.rx, b.rx, c.rx, d.rx, t)), rz: Math.max(0.002, cr(a.rz, b.rz, c.rz, d.rz, t)) })
  }
  const e = at(99); R.push({ p: new THREE.Vector3(...e.p), rx: e.rx, rz: e.rz })
  const pos: number[] = [], idx: number[] = [], T = new THREE.Vector3(), X = new THREE.Vector3(), Z = new THREE.Vector3()
  R.forEach((r, i) => {
    T.copy(R[Math.min(i + 1, R.length - 1)]!.p).sub(R[Math.max(0, i - 1)]!.p).normalize()
    X.crossVectors(T, Z.set(...ref)).normalize(); Z.crossVectors(X, T)
    for (let k = 0; k < seg; k++) { const a = (k / seg) * Math.PI * 2, c = Math.cos(a) * r.rx, s = Math.sin(a) * r.rz; pos.push(r.p.x + X.x * c + Z.x * s, r.p.y + X.y * c + Z.y * s, r.p.z + X.z * c + Z.z * s) }
  })
  for (let i = 0; i < R.length - 1; i++) for (let k = 0; k < seg; k++) { const a = i * seg + k, b = i * seg + ((k + 1) % seg); idx.push(a, b, a + seg, b, b + seg, a + seg) }
  if (caps) for (const [i, f] of [[0, 1], [R.length - 1, 0]] as const) {
    const c = pos.length / 3; pos.push(R[i]!.p.x, R[i]!.p.y, R[i]!.p.z)
    for (let k = 0; k < seg; k++) { const a = i * seg + k, b = i * seg + ((k + 1) % seg); if (f) idx.push(c, b, a); else idx.push(c, a, b) }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals()
  return g
}

/** 肩と手首の位置、上腕と前腕の長さから肘を求める（pole の側へ曲げる） */
function elbow(a: V3, b: V3, up: number, low: number, pole: V3): V3 {
  const A = new THREE.Vector3(...a), u = new THREE.Vector3(...b).sub(A), L = u.length(), k = (up * up - low * low + L * L) / (2 * L), v = new THREE.Vector3(...pole)
  u.normalize(); v.addScaledVector(u, -v.dot(u)).normalize()
  return A.addScaledVector(u, k).addScaledVector(v, Math.sqrt(Math.max(0, up * up - k * k))).toArray() as V3
}

function head(n: number, hair: Look['hair']) {
  const g = new THREE.SphereGeometry(1, n, Math.round(n * 0.75)), p = g.attributes.position!, G = (v: number, s: number) => Math.exp(-(v * v) / (s * s))
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), f = smooth(0.1, 0.7, z)
    let X = x * 0.076 * (1 - 0.3 * Math.pow(Math.max(0, -y), 1.6)), Y = y * 0.118, Z = z * (z < 0 ? 0.1 * (1 - 0.35 * smooth(-0.1, -0.9, y)) : 0.092)
    Z += f * (0.02 * G(x, 0.17) * smooth(0.22, -0.2, y) * smooth(-0.42, -0.24, y)) // 鼻
    Z += f * (-0.009 * (G(x - 0.42, 0.2) + G(x + 0.42, 0.2)) * G(y - 0.1, 0.14) + 0.004 * G(y - 0.32, 0.12) + 0.007 * G(x, 0.25) * G(y + 0.52, 0.1) + 0.007 * G(x, 0.3) * G(y + 0.86, 0.2)) // 眼窩・眉・唇・あご
    X += Math.sign(x) * f * 0.003 * G(y + 0.12, 0.2) // 頬
    const h = smooth(-0.02, 0.05, Math.max(Y - 0.05 + Math.abs(X) * 0.1, Math.min(-Z + 0.012, Y + (hair === 'short' ? 0.05 : 0.09)))) // 髪の厚み
    const k = 1 + h * (hair === 'tied' ? 0.12 : 0.19)
    p.setXYZ(i, X * k, 1.64 + Y * (1 + h * (hair === 'tied' ? 0.07 : 0.12)), 0.006 + Z * k)
  }
  g.computeVertexNormals()
  return g
}

function body(pose: Pose, L: Look, q: 0 | 1 | 2) {
  const parts: THREE.BufferGeometry[] = [], seg = [20, 12, 7][q]!, sub = [3, 1, 1][q]!, w = L.slim ? 0.9 : 1
  const add = (g: THREE.BufferGeometry, tone: Tone, side = 0, jt: Joint = 0) => {
    const n = g.attributes.position!.count, f = (v: number) => new THREE.Float32BufferAttribute(new Float32Array(n).fill(v), 1)
    g.deleteAttribute('uv'); g.setAttribute('part', f(side)); g.setAttribute('tone', f(tone)); g.setAttribute('jt', f(jt))
    parts.push(g)
  }
  const R = (x: number, y: number, z: number, rx: number, rz = rx) => ({ p: [x, y, z] as V3, rx, rz })
  // 胴（上着の裾は腰に少しかぶる）
  const sk = L.legs === 'skirt', torso = tube([sk ? R(0, 0.97, 0, 0.14 * w, 0.096) : R(0, 0.85, 0, 0.19 * w, 0.134), sk ? R(0, 1.01, 0, 0.142 * w, 0.098) : R(0, 0.95, 0, 0.183 * w, 0.13), R(0, 1.08, 0.003, 0.153 * w, 0.107), R(0, 1.2, 0.005, 0.163 * w, 0.114), R(0, 1.32, 0.002, 0.174 * w, 0.116), R(0, 1.405, -0.006, 0.172 * w, 0.096), R(0, 1.447, -0.012, 0.128 * w, 0.074), R(0, 1.478, -0.012, 0.066, 0.06)], seg, sub + (q === 1 ? 1 : 0)), tp = torso.attributes.position!
  for (let i = 0; i < tp.count; i++) { // 胸のなだらかな丸み、背中のくぼみ
    const x = tp.getX(i), y = tp.getY(i), z = tp.getZ(i)
    tp.setZ(i, z + (z > 0 ? (L.slim ? 0.026 : 0.011) * Math.exp(-Math.pow((y - 1.275) / 0.075, 2) - Math.pow((Math.abs(x) - 0.062) / 0.075, 2)) : 0.012 * Math.exp(-Math.pow((y - 1.12) / 0.1, 2) - Math.pow(x / 0.06, 2))))
  }
  torso.computeVertexNormals(); add(torso, 0)
  add(tube([R(0, 1.42, -0.012, 0.056, 0.056), R(0, 1.5, -0.004, 0.05, 0.052), R(0, 1.57, 0.004, 0.049, 0.053)], seg, sub), 2)
  if (q < 2) add(tube([R(0, 1.452, -0.014, 0.083, 0.074), R(0, 1.492, -0.016, 0.064, 0.064), R(0, 1.496, -0.016, 0.056, 0.056)], seg, 2, [0, 0, 1], false), 0) // 襟
  add(head([40, 18, 8][q]!, L.hair), 7)
  for (const s of [-1, 1]) if (q < 2) add(new THREE.SphereGeometry(1, 10, 8).scale(0.008, 0.026, 0.015).rotateY(s * 0.35).translate(s * 0.0775, 1.63, 0.01), 2)
  if (L.hair === 'long') add(tube([R(0, 1.72, -0.06, 0.05, 0.03), R(0, 1.64, -0.078, 0.08, 0.038), R(0, 1.5, -0.085, 0.092, 0.036), R(0, 1.36, -0.112, 0.09, 0.026), R(0, 1.28, -0.12, 0.06, 0.012)], seg, sub), 3)
  if (L.hair === 'tied') { add(new THREE.SphereGeometry(0.036, 12, 9).translate(0, 1.71, -0.112), 3); add(tube([R(0, 1.71, -0.12, 0.016), R(0, 1.64, -0.15, 0.03, 0.024), R(0, 1.54, -0.145, 0.027, 0.02), R(0, 1.46, -0.13, 0.008)], 10, sub), 3) }
  if (L.hat) { // つば広の帽子
    add(new THREE.LatheGeometry([[0.205, -0.02], [0.2, -0.012], [0.11, 0.004], [0.1, 0.02], [0.097, 0.075], [0.08, 0.1], [0, 0.106]].map(p => new THREE.Vector2(p[0], p[1])), seg + 4).scale(0.96, 1, 1.06).translate(0, 1.69, -0.004), 6)
    add(new THREE.CylinderGeometry(0.1, 0.103, 0.02, seg + 4, 1, true).scale(0.97, 1, 1.07).translate(0, 1.718, -0.004), 5)
  }
  for (const s of [-1, 1]) {
    const x = 0.088 * (L.slim ? 0.94 : 1), bare = L.legs !== 'trousers', k = bare ? 1 : 1.2
    // 脚
    add(tube([R(s * x * 0.9, 0.94, 0, 0.07, 0.085), R(s * x, 0.8, 0.004, 0.08 * (bare ? 0.93 : 1.04), 0.089), R(s * x, 0.62, 0.006, 0.064 * k, 0.067 * k), R(s * x, 0.49, 0.008, 0.052 * k, 0.056 * k), R(s * x, 0.36, -0.006, 0.05 * k, 0.057 * k), R(s * x, 0.22, -0.004, 0.038 * (bare ? 1 : 1.5), 0.042 * (bare ? 1 : 1.45)), R(s * x, 0.08, 0, 0.033 * (bare ? 1 : 1.75), 0.037 * (bare ? 1 : 1.7))], seg, sub), bare ? 2 : 1, s, 1)
    if (L.legs === 'shorts') add(tube([R(s * x * 0.9, 0.94, 0, 0.078, 0.1), R(s * x * 1.02, 0.8, 0.002, 0.094, 0.103), R(s * x * 1.06, 0.55, 0.006, 0.093, 0.092), R(s * x * 1.06, 0.545, 0.006, 0.07, 0.07)], seg, sub, [0, 0, 1], false), 1, s, 1)
    // 靴: 底と甲
    const shoe = (y: number, h: number, e: number, t: Tone) => {
      const g = tube([R(s * x, y, -0.085 - e, 0.018, h * 0.5), R(s * x, y, -0.06, 0.036 + e, h), R(s * x, y, 0.02, 0.038 + e, h * 0.95), R(s * x * 1.05, y, 0.11, 0.047 + e, h * 0.62), R(s * x * 1.05, y, 0.165 + e, 0.034, h * 0.42), R(s * x * 1.05, y, 0.18 + e, 0.012, h * 0.2)], Math.max(8, seg - 6), q ? 1 : 3, [0, 1, 0]), p = g.attributes.position!
      for (let i = 0; i < p.count; i++) if (p.getY(i) < y - h * 0.3) p.setY(i, y - h * 0.3)
      g.computeVertexNormals(); add(g, t, s, 1)
    }
    shoe(0.046, 0.062, 0, 4); if (q < 2) shoe(0.018, 0.026, 0.004, 8)
    // 腕
    const sh: V3 = [s * 0.17 * w, 1.398, -0.008], wr: V3 = pose === 'photo' ? [s * 0.122, 1.53, 0.35] : [s * 0.218 * w, 0.86, 0.04], el: V3 = pose === 'photo' ? elbow(sh, wr, 0.29, 0.25, [s * 0.5, -0.85, 0]) : [s * 0.215 * w, 1.1, -0.018]
    const at = (a: V3, b: V3, t: number) => [0, 1, 2].map(i => a[i]! + (b[i]! - a[i]!) * t) as V3, jt: Joint = pose === 'photo' ? 0 : 2, sd = pose === 'photo' ? 0 : -s, ref: V3 = pose === 'photo' ? [s, 0, 0] : [0, 0, 1], m = L.slim ? 0.88 : 1
    const ring = (p: V3, r: number, r2 = r) => ({ p, rx: r * m, rz: r2 * m })
    add(tube([ring(at(sh, el, 0.1), 0.046), ring(at(sh, el, 0.55), 0.042), ring(at(sh, el, 0.93), 0.036), ring(at(el, wr, 0.16), 0.037, 0.039), ring(at(el, wr, 0.5), 0.032), ring(wr, 0.023, 0.027)], Math.max(8, seg - 6), sub, ref), 1.75, sd, jt)
    add(tube([ring([sh[0] - s * 0.06, sh[1] + 0.016, sh[2]], 0.036, 0.05), ring([sh[0] - s * 0.008, sh[1] + 0.004, sh[2]], 0.046, 0.056), ring(at(sh, el, 0.2), 0.052, 0.058), ring(at(sh, el, 0.66), 0.058, 0.06), ring(at(sh, el, 0.67), 0.04)], Math.max(8, seg - 4), sub, ref, false), 0, sd, jt)
    // 手: 甲と指、親指
    const d = new THREE.Vector3(...wr).sub(new THREE.Vector3(...el)).normalize(), hp = (t: number, o = 0): V3 => [wr[0] + d.x * t, wr[1] + d.y * t, wr[2] + d.z * t + o]
    add(tube([ring(hp(-0.03), 0.022, 0.026), ring(hp(0), 0.021, 0.026), ring(hp(0.045), 0.017, 0.037), ring(hp(0.085), 0.015, 0.038), ring(hp(0.14, pose === 'photo' ? 0 : 0.012), 0.011, 0.03), ring(hp(0.175, pose === 'photo' ? 0 : 0.026), 0.007, 0.018)], 10, q ? 1 : 2, [0, 0, 1]), 2, sd, jt)
    if (!q) add(tube([ring(hp(0.02, 0.018), 0.01), ring(hp(0.06, 0.045), 0.011), ring(hp(0.1, 0.052), 0.007)], 7, 2, [1, 0, 0]), 2, sd, jt)
  }
  if (L.legs === 'skirt') {
    const g = tube([R(0, 1.045, 0.002, 0.158 * w, 0.113), R(0, 0.95, 0, 0.182 * w, 0.13), R(0, 0.8, 0, 0.2, 0.152), R(0, 0.62, 0, 0.222, 0.178), R(0, 0.44, 0, 0.24, 0.198)], seg + 10, sub, [0, 0, 1], false), p = g.attributes.position!
    for (let i = 0; i < p.count; i++) { const a = Math.atan2(p.getZ(i), p.getX(i)), k = 1 + 0.075 * Math.sin(a * 9) * smooth(0.9, 0.45, p.getY(i)); p.setX(i, p.getX(i) * k); p.setZ(i, p.getZ(i) * k) }
    g.computeVertexNormals(); add(g, 1, 0, 3)
  }
  if (L.legs !== 'skirt') add(tube([R(0, 0.82, 0, 0.1, 0.08), R(0, 0.87, 0, 0.158 * w, 0.112), R(0, 0.97, 0, 0.155 * w, 0.108)], seg, sub), 1)
  if (L.bag === 'back') {
    add(new THREE.CapsuleGeometry(0.1, 0.2, 5, 14).scale(1.28, 1, 0.68).translate(0, 1.2, -0.17), 5); if (q < 2) add(new THREE.CapsuleGeometry(0.05, 0.12, 4, 10).rotateZ(Math.PI / 2).scale(1, 1, 0.6).translate(0, 1.12, -0.235), 5)
    for (const s of [-1, 1]) if (q < 2) add(tube([R(s * 0.1, 1.36, -0.1, 0.02, 0.006), R(s * 0.105, 1.472, -0.01, 0.02, 0.008), R(s * 0.1, 1.37, 0.102, 0.02, 0.008), R(s * 0.108, 1.22, 0.116, 0.018, 0.008), R(s * 0.168, 1.08, 0.05, 0.015, 0.008), R(s * 0.12, 1.06, -0.11, 0.012, 0.006)], 8, 4, [s, 0, 0]), 5)
  }
  if (L.bag === 'tote') {
    add(new THREE.BoxGeometry(0.09, 0.27, 0.32).translate(0.262, 0.86, -0.02), 5)
    if (q < 2) for (const z of [-1, 1]) add(tube([R(0.26, 0.98, z * 0.08, 0.005), R(0.245, 1.12, z * 0.085, 0.005), R(0.215, 1.32, z * 0.075, 0.005), R(0.17, 1.452, z * 0.035 - 0.01, 0.006), R(0.14, 1.468, -0.01, 0.006)], 6, 4, [0, 0, 1]), 5)
  }
  const g = mergeGeometries(parts.map(g => g.index ? g : g))!
  // 色分け・柄・顔は曲げる前の位置で決める
  g.setAttribute('p0', g.attributes.position!.clone())
  if (pose === 'sit') sitDown(g)
  return g
}

/** 立った姿の脚（と裾）を曲げて座らせる */
function sitDown(g: THREE.BufferGeometry) {
  const p = g.attributes.position!, n = g.attributes.normal!, jt = g.attributes.jt!, { hipY: H, kneeY: K, angle: A, seat } = SIT
  const rot = (y: number, z: number, cy: number, cz: number, a: number) => { const c = Math.cos(a), s = Math.sin(a), dy = y - cy, dz = z - cz; return [cy + dy * c - dz * s, cz + dy * s + dz * c] as const }
  for (let i = 0; i < p.count; i++) {
    const j = jt.getX(i)
    if (j > 0.5 && (j < 1.5 || j > 2.5)) { // 脚・靴・半ズボン（1）とスカートの裾（3）
      const y0 = p.getY(i), wh = smooth(H + 0.04, H - 0.08, y0), wk = j > 2.5 ? 0 : smooth(K + 0.06, K - 0.06, y0)
      // 膝で後ろへ、続いて股関節で前へ曲げる（境目は曲げ具合を緩めて丸く折る）
      let [y, z] = rot(y0, p.getZ(i), K, 0.008, A * wk);
      [y, z] = rot(y, z, H, 0, -A * wh)
      p.setY(i, y); p.setZ(i, z)
      let [ny, nz] = rot(n.getY(i), n.getZ(i), 0, 0, A * wk);
      [ny, nz] = rot(ny, nz, 0, 0, -A * wh)
      n.setY(i, ny); n.setZ(i, nz)
    }
    p.setY(i, p.getY(i) - (H - seat))
  }
  p.needsUpdate = n.needsUpdate = true
  g.computeBoundingSphere()
}

/**
 * i 番目の人の装いの型（LOOKS の番号）。型ごとの割合は、近くで差し替える本物の人物の数（PALETTE.n）に合わせる。
 * 人物の少ない型に人が偏ると、同じ人物ばかりが並ぶため
 */
export const lookOf = (i: number) => {
  const n = PALETTE.n.value, all = n.x + n.y + n.z + n.w
  let h = ((i * 0.7548777 + 0.137) % 1) * all
  for (let v = 0; v < 3; v++) { h -= n.getComponent(v); if (h < 0) return v }
  return 3
}
/** 群れの i 番目の人の個体差の種（シェーダーの aS と同じ値） */
export const seedOf = (i: number) => Math.fround((i * 0.6180339) % 1)
/**
 * 近くで差し替える本物の人物（humans.ts）の服の色。遠くの人形も同じ色を着せて、差し替えの前後で服が変わらないようにする。
 * 人物は装いの型ごとに並べ、型 v の人は seed で off[v] から n[v] 人のうちの 1 人になる。
 * 1 人あたり 5 色: 上着, 下衣, 靴, 髪, 肌（線形の色）。人物は 24 人まで
 */
export const PALETTE = { on: { value: 0 }, col: { value: Array.from({ length: 120 }, () => new THREE.Vector3()) }, off: { value: new THREE.Vector4() }, n: { value: new THREE.Vector4(1, 1, 1, 1) } }
/** 型 v の seed の人が着る人物の番号（PALETTE の並び） */
export const paletteIndex = (look: number, seed: number) => {
  const n = PALETTE.n.value.getComponent(look), o = PALETTE.off.value.getComponent(look)
  return o + Math.min(Math.floor(Math.fround(seed) * n), n - 1)
}

// 屋内（env < 1）は空からの環境光だけを弱める。近くで差し替える本物の人物（humans.ts）と同じ明るさにする
const material = (walk: boolean, env: number) => patch(new THREE.MeshStandardMaterial({ roughness: 0.85, envMapIntensity: env, side: THREE.DoubleSide }), {
  key: walk ? 'people-w' : 'people', lamps: true,
  uniforms: { uPalOn: PALETTE.on, uPal: PALETTE.col, uPalOff: PALETTE.off, uPalN: PALETTE.n },
  vertPars: 'uniform float uPalOn; attribute float lk; varying float vLk; attribute float part; attribute float tone; attribute float jt; attribute float aS; attribute vec3 p0; varying float vT; varying float vSd; varying vec3 vLP; vec2 rot2(vec2 p,float a){ float c=cos(a),s=sin(a); return vec2(p.x*c-p.y*s,p.x*s+p.y*c); }',
  vertPre: `vT=tone; vLP=p0; vSd=fract(aS); vLk=lk;
    ${walk
      ? /* glsl */ `{ float ph=uTime*5.2+vSd*40., sw=sin(ph)*part;
        if(jt>.5&&jt<1.5){ // 膝を曲げてから股関節で振る
          float kn=smoothstep(.55,.43,position.y)*(.12+.95*max(0.,cos(ph)*part)*smoothstep(-1.,.4,-sw+.4));
          transformed.yz=rot2(transformed.yz-vec2(.49,.0),kn)+vec2(.49,.0); transformed.yz=rot2(transformed.yz-vec2(.92,0.),-sw*.42)+vec2(.92,0.); }
        else if(jt>1.5&&jt<2.5){ float el=smoothstep(1.15,1.05,position.y)*(.28+.22*sw);
          transformed.yz=rot2(transformed.yz-vec2(1.1,-.018),-el)+vec2(1.1,-.018); transformed.yz=rot2(transformed.yz-vec2(1.38,-.008),-sw*.38)+vec2(1.38,-.008); }
        else if(jt>2.5){ float s=clamp(position.x*9.,-1.,1.)*sin(ph), d=.94-position.y; transformed.z+=d*(s*.34+.04*sin(ph*2.)); }
        else { transformed.x+=.008*sin(ph)*smoothstep(.8,1.2,position.y); transformed.xz=rot2(transformed.xz,-.06*sin(ph)*smoothstep(1.,1.4,position.y)*(1.-smoothstep(1.44,1.5,position.y))); }
        transformed.y+=abs(cos(ph))*.024-.012; }`
      : 'transformed.x+=sin(uTime*.7+vSd*30.)*.009*p0.y; transformed.z+=sin(uTime*1.6+vSd*50.)*.0035*smoothstep(1.,1.25,p0.y)*step(.5,1.5-abs(tone-.5));'}
    if(uPalOn>.5&&tone>4.5&&tone<6.5) transformed=vec3(0.); // 本物の人物は帽子も鞄も持たないので、人形からも外す`,
  fragPars: `varying float vT; varying float vSd; varying vec3 vLP; varying float vLk; uniform float uPalOn; uniform vec3 uPal[120]; uniform vec4 uPalOff,uPalN;
    vec3 pick(float k,vec3 a,vec3 b,vec3 c,vec3 d,vec3 e){ k*=5.; return k<1.?a:k<2.?b:k<3.?c:k<4.?d:e; }`,
  color: /* glsl */ `{
    float s1=fract(vSd*7.13),s2=fract(vSd*13.7),s3=fract(vSd*23.3),s4=fract(vSd*31.9),px=length(fwidth(vLP)); vec3 p=vLP,c;
    vec3 skin=mix(vec3(.50,.31,.21),vec3(.30,.165,.10),s3*s3), hair=s4<.7?vec3(.016,.013,.012):s4<.88?vec3(.055,.030,.018):vec3(.22,.21,.20);
    bool pal=uPalOn>.5; vec3 pT,pB,pS,pA;
    if(pal){ int l=int(vLk+.5); float n=uPalN[l]; int k=int(uPalOff[l]+min(floor(vSd*n),n-1.))*6; pT=uPal[k]; pB=uPal[k+1]; pS=uPal[k+2]; hair=uPal[k+3]; skin=uPal[k+4]; pA=uPal[k+5]; }
    float near=smoothstep(.008,.0015,px), fold=vn(vec2(atan(p.x,p.z)*3.,p.y*7.))*.6+vn(vec2(p.x*21.+p.z*9.,p.y*13.))*.4;
    if(vT<.5){ // 上着: 無地・横縞・花柄のかりゆし風
      c=pick(s1,vec3(.62,.60,.56),vec3(.10,.16,.27),vec3(.42,.12,.09),vec3(.14,.30,.29),vec3(.52,.40,.20));
      if(s2<.2) c=mix(c,vec3(.6,.58,.54),step(.5,fract(p.y*21.))*near);
      else if(s2<.62){ vec2 u=vec2(atan(p.x,p.z)*1.9,p.y*8.5), i=floor(u), f=fract(u)-.5-.25*(vec2(h21(i),h21(i+7.))-.5); float a=atan(f.y,f.x)+h21(i)*6., r=length(f); float fl=smoothstep(.30+.11*cos(a*5.),.24+.11*cos(a*5.),r); c=mix(c,mix(vec3(.66,.60,.50),c*1.9+.05,step(.5,s3)),fl*near); c=mix(c,vec3(.5,.34,.08),smoothstep(.07,.05,r)*near); }
      if(pal) c=pT; // 本物の人物と同じ色の無地
      if(p.z>.04&&abs(p.x)<.1){ c*=1.-.45*near*smoothstep(.003,.0012,abs(p.x-.012)); vec2 b=vec2(p.x,fract(p.y/.085)*.085-.042); c=mix(c,vec3(.6),near*smoothstep(.0055,.004,length(b))); }
      if(p.z>.06) c*=1.-.35*near*smoothstep(.003,.0012,abs(max(abs(p.x-.07)-.032,abs(p.y-1.285)-.038))); // 胸ポケット
      c*=.66+.5*fold; }
    else if(vT<1.5){ c=pick(s2,vec3(.045,.06,.105),vec3(.30,.26,.19),vec3(.045,.045,.05),vec3(.16,.17,.16),vec3(.40,.39,.36)); if(pal) c=pB; c*=.62+.55*fold; c*=1.-.3*near*smoothstep(.004,.001,abs(abs(p.x)-.152))*step(abs(p.z),.03); c=mix(c,vec3(.07,.045,.03),step(.945,p.y)*step(p.y,.975)); }
    else if(vT<2.5){ c=skin; if(p.y<.75) c*=.92+.12*fold;
      if(pal&&vT<1.9&&distance(pA,skin)>.04) c=pA*(.66+.5*fold); } // 長袖
    else if(vT<3.5) c=hair*(.55+.9*vn(vec2(atan(p.x,p.z)*40.,p.y*4.)));
    else if(vT<4.5){ c=pick(s3,vec3(.5),vec3(.03),vec3(.16,.09,.05),vec3(.08,.10,.16),vec3(.30,.27,.22)); if(pal) c=pS; c*=1.-.4*near*smoothstep(.3,.45,abs(fract(p.z*55.)-.5))*step(.05,p.y)*step(.03,p.z)*step(p.z,.11); }
    else if(vT<5.5){ c=pick(s4,vec3(.07,.08,.09),vec3(.34,.30,.22),vec3(.30,.10,.06),vec3(.10,.17,.14),vec3(.42,.36,.28)); c*=.75+.35*vn(p.xy*30.+p.z*20.); }
    else if(vT<6.5){ c=mix(vec3(.46,.37,.23),vec3(.55,.54,.50),step(.6,s1)); c*=.75+.3*near*step(.5,fract(p.y*140.))+.1*fold; }
    else if(vT<7.5){ // 頭: 生え際、目、眉、口
      vec3 q=p-vec3(0.,1.64,.006); float hl=max(q.y-.052-.012*s2+abs(q.x)*.12+.005*sin(q.x*70.+vSd*20.),min(-q.z+.012,q.y+.05)), ha=smoothstep(-.004,.004,hl+(vn(vec2(q.x*190.,q.y*40.))-.5)*.016);
      c=skin*(1.+.10*smoothstep(.03,.0,length(vec2(abs(q.x)-.042,q.y+.022)))*vec3(1.,-.4,-.5));
      if(q.z>.03){ vec2 f=vec2(abs(q.x),q.y), e=f-vec2(.032,.012); float lid=length(e/vec2(.0155,.0068));
        c*=1.-.28*smoothstep(1.9,1.,lid); vec3 eye=mix(vec3(.50,.48,.46),vec3(.035,.018,.010),smoothstep(.0068,.0058,length(e))); eye=mix(eye,vec3(.75),smoothstep(.0018,.001,length(e-vec2(.002,.0025)))); c=mix(c,eye,smoothstep(1.06,.94,lid));
        c=mix(c,hair*.6,smoothstep(.0022,.001,abs(e.y-.0066+e.x*e.x*22.))*step(abs(e.x),.0165));
        c=mix(c,hair,.8*smoothstep(.0042,.0022,abs(f.y-.034+pow(abs(f.x-.034),2.)*7.))*smoothstep(.02,.016,abs(f.x-.034)));
        vec2 m=vec2(q.x,q.y+.061); float lip=length(m/vec2(.0235,.0082)); c=mix(c,skin*vec3(.92,.58,.55),smoothstep(1.1,.8,lip)*.75); c*=1.-.55*smoothstep(.0016,.0006,abs(m.y-.0008+m.x*m.x*3.))*step(abs(m.x),.022);
        c*=1.-.5*smoothstep(.0042,.002,length(vec2(f.x-.0085,q.y+.0325))); c*=1.-.18*smoothstep(.01,.0,abs(q.y+.041))*step(f.x,.016); }
      c=mix(c,hair*(.5+1.*vn(vec2(atan(q.x,q.z+.02)*42.+q.y*20.,q.y*9.))),ha); }
    else c=vec3(.5,.49,.47);
    diffuseColor.rgb=c*diffuse*(.72+.28*smoothstep(.0,.5,p.y)); }`,
  rough: 'roughnessFactor=vT>1.5&&vT<2.5?.55:vT>6.5&&vT<7.5?.52:vT>3.5&&vT<4.5?.5:.88;',
  normal: '{ float a=smoothstep(.006,.0015,length(fwidth(vLP)))*((vT<1.5)?1.:0.); vec2 u=vec2(vLP.x*11.+vLP.z*13.,vLP.y*9.); normal=normalize(normal+a*.5*vec3(vn(u+3.)-.5,vn(u+17.)-.5,0.)); }',
})

const geos = new Map<string, THREE.BufferGeometry>()
const geo = (pose: Pose, v: number, q: 0 | 1 | 2) => {
  const k = `${pose}${v}${q}`
  if (!geos.has(k)) geos.set(k, body(pose, LOOKS[v]!, q))
  return geos.get(k)!
}
/**
 * 船の部屋や乗り物の中に据え置いた人（still の群れ）。近くでは humans.ts が本物の人物に差し替える。
 * 位置は群れのインスタンス行列から毎回読む（船の部屋は作ったあとで船体の座標へ移されるため）
 */
export interface Seat { pose: Pose; look: number; seed: number; im: THREE.InstancedMesh; k: number; env: number }
export const SEATS: Seat[] = []

/** 人の群れ。i 番目の人の装いは常に同じ。距離で描き分け、遠くは影を落とさない */
export class Crowd {
  group = new THREE.Group()
  private to: { c: ReturnType<typeof cullers.add>; i: number }[][] = []
  /** still: 距離で間引かない（動く乗り物の中の人） */
  constructor(pose: Pose, ms: THREE.Matrix4[], o: { moving?: boolean; env?: number; still?: boolean } = {}) {
    const mat = material(pose === 'walk', o.env ?? 1)
    LOOKS.forEach((_, v) => {
      const id = ms.map((_, i) => i).filter(i => lookOf(i) === v)
      if (!id.length) return
      const mk = (q: 0 | 1 | 2, cast = true) => {
        const g = geo(pose, v, q).clone()
        g.setAttribute('lk', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position!.count).fill(v), 1))
        g.setAttribute('aS', new THREE.InstancedBufferAttribute(Float32Array.from(id, seedOf), 1))
        const im = instanced(g, mat, id.map(i => ms[i]!), cast)
        this.group.add(im)
        if (!o.still) im.frustumCulled = false
        return im
      }
      if (o.still) { const im = mk(1); id.forEach((i, k) => SEATS.push({ pose, look: v, seed: seedOf(i), im, k, env: o.env ?? 1 })); return }
      const c = [cullers.add(mk(0), 10, !!o.moving), cullers.add(mk(1), 38, !!o.moving, 10), cullers.add(mk(2), 110, !!o.moving, 38), cullers.add(mk(2, false), 380, !!o.moving, 110)]
      id.forEach((i, k) => { this.to[i] = c.map(c => ({ c, i: k })) })
    })
  }
  private hidden = new Set<number>()
  set(i: number, m: THREE.Matrix4) {
    for (const t of this.to[i]!) { m.toArray(t.c.src, t.i * 16); if (this.hidden.has(i)) t.c.src.fill(0, t.i * 16, t.i * 16 + 11) }
  }
  /** i 番目の人を隠す（近くでは humans.ts の人物に差し替える）。位置は残して形だけ潰す */
  hide(i: number, on: boolean, m?: THREE.Matrix4) {
    if (on === this.hidden.has(i)) return
    if (on) this.hidden.add(i); else this.hidden.delete(i)
    for (const t of this.to[i]!) {
      if (on) t.c.src.fill(0, t.i * 16, t.i * 16 + 11); else m?.toArray(t.c.src, t.i * 16)
      t.c.touch()
    }
  }
}
