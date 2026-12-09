import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { patch } from './atmosphere'
import { glowMat, simpleMat } from './city'

/**
 * 離島航路の高速船（架空の船。全長 30 m・幅 7.6 m のアルミ製双胴船）。原点は喫水線の中心、船首は局所 -z。
 * 細い二つの船体（V 字の船底、前へ反り上がる船首）を橋渡しの構造でつなぎ、その上に客室（前面を傾けた窓、黒い窓の帯）、
 * 屋上に操舵室とレーダーの柱、救命いかだ。後部は手すりに囲まれた屋外デッキで、両舷の手すりの切れ目（舷門）から乗り降りする。
 * 客室は 4 + 4 列の座席が 13 列、中央に通路。
 */
export const FERRY = {
  len: 30, beam: 7.6,
  /** 甲板（客室と後部デッキの床）の高さ */
  deck: 1.75,
  /** 客室: 前の壁（床の高さで）・後ろの壁、内側の半幅、天井 */
  front: -8.4, rear: 8.0, half: 3.42, ceil: 3.98,
  /** 座席の並ぶ範囲（z）と通路の半幅 */
  seat0: -5.95, seat1: 5.75, aisle: 0.78,
  /** 後部デッキの後端と、舷門（手すりの切れ目）の z の範囲 */
  stern: 14.3, gate: [10.0, 11.4] as const,
}
const F = FERRY, H = 15 // 船尾は z = +15、船首は z = -15

const clean = (q: THREE.BufferGeometry) => {
  const t = q.index ? q.toNonIndexed() : q
  t.deleteAttribute('uv')
  if (t.attributes.normal) t.deleteAttribute('normal')
  return t
}
/** 部品をまとめて、面ごとの法線にする */
const merge = (l: THREE.BufferGeometry[]) => {
  const g = mergeGeometries(l.map(clean))!
  g.computeVertexNormals()
  return g
}
const box = (w: number, h: number, d: number, x: number, y: number, z: number) => new THREE.BoxGeometry(w, h, d).translate(x, y, z)

/** 平面形を y0〜y1 に押し出す。aft = 船尾の z、fore = 船首の丸みが始まる z、tip = 船首の z */
const plan = (w: number, aft: number, fore: number, tip: number, y0: number, y1: number, cx = 0) => {
  const s = new THREE.Shape()
  s.moveTo(cx - w / 2, aft); s.lineTo(cx + w / 2, aft); s.lineTo(cx + w / 2, fore)
  s.quadraticCurveTo(cx + w * 0.42, (fore + tip) / 2, cx, tip); s.quadraticCurveTo(cx - w * 0.42, (fore + tip) / 2, cx - w / 2, fore)
  return new THREE.ExtrudeGeometry(s, { depth: y1 - y0, bevelEnabled: false, curveSegments: 10 }).rotateX(Math.PI / 2).translate(0, y1, 0)
}
/** 側面形（[z, y] の輪郭）を幅 w で押し出す */
const side = (pts: [number, number][], w: number, cx = 0) => {
  const s = new THREE.Shape(pts.map(([z, y]) => new THREE.Vector2(z, y)))
  return new THREE.ExtrudeGeometry(s, { depth: w, bevelEnabled: false }).rotateY(-Math.PI / 2).translate(cx + w / 2, 0, 0)
}

/** 片方の船体: 断面（V 字の船底と、少し開いた舷側）を船首から船尾へつないだ面。船首は細く反り上がり、船尾は平らな板（トランサム） */
function demiHull(cx: number) {
  const N = 30, sec: THREE.Vector3[][] = []
  for (let i = 0; i <= N; i++) {
    const t = i / N, z = -H + t * 2 * H
    const b = THREE.MathUtils.smoothstep(z, -H, -5.5) // 船首の細り
    const hw = 0.03 + 0.92 * Math.sqrt(b) - (z > 12 ? (z - 12) * 0.02 : 0)
    const kb = THREE.MathUtils.lerp(1.3, -0.9, Math.pow(THREE.MathUtils.smoothstep(z, -H, -6), 0.7)) // 船底（船首で反り上がる）
    const ks = F.deck + 0.32 * (1 - THREE.MathUtils.smoothstep(z, -H, -7)) // 舷の上端（船首で高い）
    const p: [number, number][] = [[-hw * 0.96, ks], [-hw, kb + (ks - kb) * 0.42], [-hw * 0.6, kb + 0.2], [0, kb], [hw * 0.6, kb + 0.2], [hw, kb + (ks - kb) * 0.42], [hw * 0.96, ks]]
    sec.push(p.map(([x, y]) => new THREE.Vector3(cx + x, y, z)))
  }
  const pos: number[] = [], put = (...v: THREE.Vector3[]) => { for (const q of v) pos.push(q.x, q.y, q.z) }
  for (let i = 0; i < N; i++) for (let j = 0; j < 6; j++) {
    const a = sec[i]![j]!, b = sec[i]![j + 1]!, c = sec[i + 1]![j]!, d = sec[i + 1]![j + 1]!
    put(a, b, c, b, d, c)
  }
  // トランサム
  const L = sec[N]!, C = L.reduce((s, v) => s.add(v), new THREE.Vector3()).multiplyScalar(1 / L.length)
  for (let j = 0; j < 6; j++) put(C, L[j]!, L[j + 1]!)
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  return g
}

/** 座席 1 脚（座面の中心が原点、前は -z）: 青い布張りの座面と背もたれ、白い枕カバー、肘掛けと脚 */
function seat() {
  const back = (w: number, h: number, d: number, y: number) => new THREE.BoxGeometry(w, h, d).translate(0, h / 2, 0).rotateX(0.2).translate(0, y, 0.24)
  return {
    cloth: [box(0.5, 0.12, 0.48, 0, 0.44, 0), back(0.5, 0.72, 0.1, 0.48)],
    cover: [back(0.44, 0.2, 0.115, 0.48 + 0.55).translate(0, 0, 0.0)],
    metal: [box(0.06, 0.4, 0.38, 0.27, 0.2, 0.02), box(0.05, 0.05, 0.42, 0.27, 0.62, -0.02), box(0.1, 0.38, 0.1, 0, 0.19, 0.05)],
  }
}

interface Parts { hull: THREE.BufferGeometry; white: THREE.BufferGeometry; paint: THREE.BufferGeometry; glass: THREE.BufferGeometry; dark: THREE.BufferGeometry; cloth: THREE.BufferGeometry; cover: THREE.BufferGeometry; metal: THREE.BufferGeometry; floor: THREE.BufferGeometry; lamp: THREE.BufferGeometry; screen: THREE.BufferGeometry; orange: THREE.BufferGeometry }
let parts: Parts | undefined

function build(): Parts {
  const B = F.beam, D = F.deck, HX = B / 2 - 0.95 // 船体の中心の x
  const hull: THREE.BufferGeometry[] = [demiHull(-HX), demiHull(HX)]
  // 船体をつなぐ構造（下は波の当たらない高さ）と、船首の甲板
  hull.push(plan(B, H, -10, -13.6, 1.0, D))
  // 舷のゴムの防舷材（黒い帯）
  const dark: THREE.BufferGeometry[] = [plan(B + 0.18, H + 0.06, -10.05, -13.78, D - 0.32, D - 0.12)]
  // 船尾のウォータージェットの噴出口
  for (const s of [-1, 1]) dark.push(new THREE.CylinderGeometry(0.32, 0.36, 0.5, 14).rotateX(Math.PI / 2).translate(s * HX, -0.05, H + 0.1))

  // ---- 客室 ----
  const white: THREE.BufferGeometry[] = [], glass: THREE.BufferGeometry[] = [], paint: THREE.BufferGeometry[] = []
  const rakeZ = (y: number) => F.front + ((y - D) / (F.ceil + 0.1 - D)) * 2.3 // 前面の窓の傾き（床で F.front、屋根で 2.3 m 後ろ）
  const W0 = 2.68, W1 = 3.72 // 窓の帯の下端と上端
  const WX = F.half + 0.06 // 側壁の中心の x
  for (const s of [-1, 1]) {
    // 腰壁と、窓の上の幕板。前端は前面の傾きに合わせる
    white.push(side([[F.rear, D], [F.rear, W0], [rakeZ(W0), W0], [F.front, D]], 0.12, s * WX))
    white.push(side([[F.rear, W1], [F.rear, F.ceil + 0.12], [rakeZ(F.ceil + 0.12), F.ceil + 0.12], [rakeZ(W1), W1]], 0.12, s * WX))
    // 窓: 1.5 m ごとの黒い方立てで区切る
    for (let z = rakeZ(W1) + 0.2; z < F.rear - 0.3; z += 1.5) dark.push(box(0.15, W1 - W0, 0.1, s * WX, (W0 + W1) / 2, z))
    glass.push(side([[F.rear - 0.1, W0], [F.rear - 0.1, W1], [rakeZ(W1), W1], [rakeZ(W0), W0]], 0.04, s * (WX + 0.0)))
    dark.push(side([[F.rear, W0 - 0.06], [F.rear, W0], [rakeZ(W0), W0], [rakeZ(W0 - 0.06), W0 - 0.06]], 0.16, s * WX), side([[F.rear, W1], [F.rear, W1 + 0.06], [rakeZ(W1 + 0.06), W1 + 0.06], [rakeZ(W1), W1]], 0.16, s * WX))
    // 船体の色の帯: 腰壁に前へ上がる 2 本の線
    paint.push(side([[F.rear, D + 0.18], [F.rear, D + 0.5], [-2, D + 0.5], [rakeZ(D + 0.9) + 0.1, D + 0.9], [rakeZ(D + 0.62) + 0.05, D + 0.62], [-2.4, D + 0.18]], 0.02, s * (WX + 0.07)))
    paint.push(side([[F.rear, D + 0.6], [F.rear, D + 0.7], [-1.6, D + 0.7], [rakeZ(W0 - 0.12), W0 - 0.12], [rakeZ(W0 - 0.2), W0 - 0.2], [-1.8, D + 0.6]], 0.02, s * (WX + 0.07)))
  }
  // 前面: 腰壁と、傾いた大窓（3 枚に区切る）
  const rk = Math.atan2(2.3, F.ceil + 0.1 - D), fl = (W1 - W0) / Math.cos(rk), fz = (rakeZ(W0) + rakeZ(W1)) / 2
  white.push(new THREE.BoxGeometry(B - 0.4, (W0 - D) / Math.cos(rk), 0.12).rotateX(-rk).translate(0, (D + W0) / 2, (F.front + rakeZ(W0)) / 2))
  white.push(new THREE.BoxGeometry(B - 0.4, (F.ceil + 0.12 - W1) / Math.cos(rk), 0.12).rotateX(-rk).translate(0, (W1 + F.ceil + 0.12) / 2, (rakeZ(W1) + rakeZ(F.ceil + 0.12)) / 2))
  glass.push(new THREE.BoxGeometry(B - 0.4, fl, 0.04).rotateX(-rk).translate(0, (W0 + W1) / 2, fz))
  for (const x of [-1.2, 1.2]) dark.push(new THREE.BoxGeometry(0.12, fl, 0.14).rotateX(-rk).translate(x, (W0 + W1) / 2, fz))
  // 後ろの壁: 中央に扉口（開いた引き戸）、両脇に窓
  white.push(box(B / 2 - 0.95, F.ceil + 0.12 - D, 0.12, -(0.75 + (B / 2 - 0.95) / 2), (D + F.ceil + 0.12) / 2, F.rear), box(B / 2 - 0.95, F.ceil + 0.12 - D, 0.12, 0.75 + (B / 2 - 0.95) / 2, (D + F.ceil + 0.12) / 2, F.rear))
  white.push(box(1.5, F.ceil + 0.12 - 3.85, 0.12, 0, (3.85 + F.ceil + 0.12) / 2, F.rear))
  for (const s of [-1, 1]) {
    glass.push(box(1.6, 0.9, 0.04, s * 2.1, 3.1, F.rear + 0.07))
    dark.push(box(0.08, 2.1, 0.16, s * 0.75, D + 1.05, F.rear), box(0.7, 2.0, 0.05, s * 1.15, D + 1.0, F.rear - 0.1)) // 扉の枠と、開いた引き戸
  }
  // 屋根: 角を丸めた板。客室の上の屋上デッキ
  white.push(new RoundedBoxGeometry(B - 0.1, 0.24, F.rear - rakeZ(F.ceil + 0.12) + 0.4, 3, 0.1).translate(0, F.ceil + 0.24, (F.rear + rakeZ(F.ceil + 0.12)) / 2 + 0.1))

  // ---- 操舵室: 屋根の前寄り。前を傾け、ぐるりと黒い窓 ----
  const R0 = F.ceil + 0.36
  white.push(side([[0.6, R0], [0.6, R0 + 1.85], [-3.7, R0 + 1.85], [-5.3, R0]], 4.6))
  glass.push(side([[0.66, R0 + 0.78], [0.66, R0 + 1.58], [-3.96, R0 + 1.58], [-4.64, R0 + 0.78]], 4.66))
  white.push(new RoundedBoxGeometry(5, 0.16, 5, 2, 0.06).translate(0, R0 + 1.93, -1.75)) // 庇
  // レーダーの柱、汽笛、アンテナ
  white.push(new THREE.CylinderGeometry(0.1, 0.14, 2.6, 10).translate(0, R0 + 3.2, -1.2), box(1.6, 0.1, 0.12, 0, R0 + 3.6, -1.2), box(0.5, 0.35, 0.4, 0, R0 + 2.15, -1.2))
  dark.push(new THREE.CylinderGeometry(0.02, 0.03, 2.2, 5).translate(1.9, R0 + 3, 0.2), new THREE.CylinderGeometry(0.02, 0.03, 2.2, 5).translate(-1.9, R0 + 3, 0.2))
  dark.push(new THREE.CylinderGeometry(0.12, 0.05, 0.4, 10).rotateX(Math.PI / 2).translate(0.4, R0 + 2.5, -1.6))
  // 救命いかだ（白い筒）と、屋上の手すり
  const orange: THREE.BufferGeometry[] = []
  for (const x of [-2.5, -1.2, 1.2, 2.5]) { white.push(new THREE.CylinderGeometry(0.32, 0.32, 1.15, 14).translate(x, R0 + 0.36, 5.8)); dark.push(box(0.7, 0.12, 0.2, x, R0 + 0.06, 5.4), box(0.7, 0.12, 0.2, x, R0 + 0.06, 6.2)) }
  for (const s of [-1, 1]) for (let z = 1.2; z <= F.rear; z += 1.1) dark.push(box(0.04, 0.9, 0.04, s * (B / 2 - 0.25), R0 + 0.45, z))
  for (const s of [-1, 1]) dark.push(box(0.05, 0.05, F.rear - 1.2, s * (B / 2 - 0.25), R0 + 0.9, (F.rear + 1.2) / 2))
  dark.push(box(B - 0.5, 0.05, 0.05, 0, R0 + 0.9, F.rear))

  // ---- 後部デッキ: 手すり（舷門は空ける）、救命浮輪、ベンチ、旗竿 ----
  const RX = B / 2 - 0.12, gate = (z: number) => z > F.gate[0] - 0.01 && z < F.gate[1] + 0.01
  for (const s of [-1, 1]) {
    for (let z = F.rear + 0.2; z <= H - 0.3; z += 0.85) if (!gate(z)) dark.push(box(0.05, 1.0, 0.05, s * RX, D + 0.5, z))
    for (const [z0, z1] of [[F.rear, F.gate[0]], [F.gate[1], H - 0.3]] as const) for (const y of [D + 1.0, D + 0.55]) white.push(box(0.07, 0.07, z1 - z0, s * RX, y, (z0 + z1) / 2))
    for (const z of F.gate) white.push(box(0.09, 1.05, 0.09, s * RX, D + 0.52, z))
    orange.push(new THREE.TorusGeometry(0.33, 0.07, 8, 18).translate(s * (RX + 0.06), D + 0.8, H - 1.6).rotateY(0))
    // ベンチ（後ろの壁を背に）
    white.push(box(1.9, 0.08, 0.45, s * 2.3, D + 0.45, F.rear + 0.35)); dark.push(box(0.08, 0.42, 0.35, s * 1.5, D + 0.21, F.rear + 0.35), box(0.08, 0.42, 0.35, s * 3.1, D + 0.21, F.rear + 0.35))
  }
  for (let x = -RX; x <= RX + 0.01; x += 0.95) dark.push(box(0.05, 1.0, 0.05, x, D + 0.5, H - 0.3))
  for (const y of [D + 1.0, D + 0.55]) white.push(box(B - 0.24, 0.07, 0.07, 0, y, H - 0.3))
  dark.push(new THREE.CylinderGeometry(0.03, 0.04, 2.6, 6).translate(0, D + 1.3, H - 0.25))
  // 船首の甲板の手すりと係船柱
  for (const s of [-1, 1]) {
    const c = new THREE.QuadraticBezierCurve(new THREE.Vector2(s * (B / 2 - 0.1), -9.6), new THREE.Vector2(s * (B * 0.42 - 0.1), -11.7), new THREE.Vector2(0, -13.35))
    const pts = c.getPoints(7)
    for (const p of pts) dark.push(box(0.05, 0.9, 0.05, p.x, D + 0.45 + 0.3 * (1 - THREE.MathUtils.smoothstep(p.y, -15, -7)), p.y))
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i]!, b = pts[i + 1]!, L = Math.hypot(b.x - a.x, b.y - a.y), y = D + 0.9 + 0.3 * (1 - THREE.MathUtils.smoothstep((a.y + b.y) / 2, -15, -7))
      white.push(new THREE.BoxGeometry(0.06, 0.06, L).rotateY(Math.atan2(b.x - a.x, b.y - a.y)).translate((a.x + b.x) / 2, y, (a.y + b.y) / 2))
    }
    dark.push(new THREE.CylinderGeometry(0.13, 0.15, 0.35, 10).translate(s * 1.6, D + 0.17, -10.2))
  }

  // ---- 客室の中: 床、座席、天井の照明、荷物棚、前の壁のモニター ----
  const floor: THREE.BufferGeometry[] = [box(B - 0.3, 0.04, F.rear - F.front - 0.3, 0, D + 0.01, (F.rear + F.front) / 2 + 0.1)]
  const cloth: THREE.BufferGeometry[] = [], cover: THREE.BufferGeometry[] = [], metal: THREE.BufferGeometry[] = [], lamp: THREE.BufferGeometry[] = []
  const one = seat()
  for (let z = F.seat0 + 0.45; z < F.seat1; z += 0.9) for (const s of [-1, 1]) for (let k = 0; k < 4; k++) {
    const x = s * (F.aisle + 0.3 + k * 0.56)
    for (const [l, out] of [[one.cloth, cloth], [one.cover, cover], [one.metal, metal]] as const) for (const q of l) out.push(q.clone().translate(x, D, z))
  }
  floor.push(box(B - 0.3, 0.04, 2.2, 0, F.ceil - 0.02, -3), box(B - 0.3, 0.04, F.rear - F.front, 0, F.ceil, (F.rear + F.front) / 2)) // 天井
  for (const s of [-1, 1]) {
    lamp.push(box(0.08, 0.02, F.rear - F.front - 3, s * 1.4, F.ceil - 0.03, (F.rear + F.front) / 2 + 1))
    metal.push(box(0.85, 0.04, 1.5, s * (F.half - 0.45), D + 0.9, 6.95), box(0.85, 0.04, 1.5, s * (F.half - 0.45), D + 0.25, 6.95), box(0.04, 1.4, 1.5, s * (F.half - 0.87), D + 0.7, 6.95)) // 荷物棚
  }
  dark.push(box(1.6, 0.9, 0.08, 0, 3.4, rakeZ(3.4) + 0.5)) // 前のモニター
  const screen = [box(1.45, 0.78, 0.02, 0, 3.4, rakeZ(3.4) + 0.55)]
  return {
    hull: merge(hull), white: merge(white), paint: merge(paint), glass: merge(glass), dark: merge(dark), orange: merge(orange),
    cloth: merge(cloth), cover: merge(cover), metal: merge(metal), floor: merge(floor), lamp: merge(lamp), screen: merge(screen),
  }
}

const mats: Record<string, THREE.Material> = {}
const mat = (k: string, f: () => THREE.Material) => (mats[k] ??= f())

/** 高速船の部品（形と材質）。color は船体の帯の色 */
export function ferryParts(color: number): [THREE.BufferGeometry, THREE.Material][] {
  parts ??= build()
  const p = parts
  return [
    // 船体: 白。喫水線から下は濃い紺の船底塗料
    [p.hull, mat('hull', () => patch(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.35 }), {
      key: 'ferryhull', lamps: true,
      color: 'diffuseColor.rgb=mix(vec3(.05,.07,.10),vec3(.86,.87,.86),smoothstep(.06,.16,vWP.y))*(.94+.06*vn(vWP.xz*.8));',
    }))],
    [p.white, mat('white', () => simpleMat(0xeef0ee, 0.38, 0, 'ferry'))],
    [p.paint, mat('p' + color, () => simpleMat(color, 0.32, 0, 'ferry'))],
    [p.dark, mat('dark', () => simpleMat(0x17191b, 0.55, 0, 'ferry'))],
    [p.orange, mat('orange', () => simpleMat(0xe2581d, 0.5, 0, 'ferry'))],
    [p.floor, mat('floor', () => simpleMat(0x5a6470, 0.95, 0, 'ferry'))],
    [p.cloth, mat('cloth', () => simpleMat(0x1f4f8f, 0.9, 0, 'ferry'))],
    [p.cover, mat('cover', () => simpleMat(0xe8e8e2, 0.85, 0, 'ferry'))],
    [p.metal, mat('metal', () => simpleMat(0x9a9fa4, 0.4, 0.5, 'ferry'))],
    [p.lamp, mat('lamp', () => glowMat(0xfff3dc, 1.05))],
    // 前の壁のモニター（航路図の青）
    [p.screen, mat('screen', () => glowMat(0x2f6fa8, 0.75))],
    // 窓: 濃い色の半透明。中の座席がうっすら見え、中からは外が見える
    [p.glass, mat('glass', () => {
      const m = new THREE.MeshStandardMaterial({ color: 0x1b2c33, roughness: 0.05, metalness: 0.3, transparent: true, opacity: 0.4, depthWrite: false, side: THREE.DoubleSide })
      return patch(m, { key: 'ferryglass' })
    })],
  ]
}

/** 動かす船の形。radar はレーダーの回る腕、name は舷の船名 */
export function ferryModel(color: number, name: THREE.Material | null) {
  const g = new THREE.Group()
  for (const [geo, m] of ferryParts(color)) {
    const o = new THREE.Mesh(geo, m)
    o.castShadow = !(m as THREE.Material).transparent
    o.receiveShadow = true
    g.add(o)
  }
  const radar = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.1, 0.22), mats.dark!)
  radar.position.set(0, F.ceil + 0.36 + 2.6, -1.2)
  g.add(radar)
  if (name) for (const s of [-1, 1]) {
    const b = new THREE.Mesh(new THREE.PlaneGeometry(4.2, 0.55), name)
    b.position.set(s * (F.beam / 2 + 0.02), 1.0, -3.6); b.rotation.y = s * Math.PI / 2
    g.add(b)
  }
  return { group: g, radar }
}

/** 舷門に掛けるタラップ（港ごと）: 船側の端 x0（甲板の高さ）から岸側の端 x1（y1）まで。s は掛ける舷（局所 x の符号） */
export interface Plank { s: number; x0: number; x1: number; y1: number }

/** 船内の床の高さ（局所座標）。歩けない所は null */
export function ferryFloor(x: number, z: number, p: Plank | null) {
  const D = F.deck, ax = Math.abs(x)
  if (p && z > F.gate[0] + 0.08 && z < F.gate[1] - 0.08 && x * p.s >= Math.min(p.x0, F.beam / 2 - 0.5)) {
    const u = x * p.s
    if (u > p.x1) return null
    return u <= p.x0 ? D : THREE.MathUtils.lerp(D, p.y1, (u - p.x0) / (p.x1 - p.x0))
  }
  // 客室: 座席の列は通路だけ、後ろの荷物棚の前は空ける
  if (z >= F.front + 0.9 && z <= F.rear - 0.15) {
    if (ax > F.half - 0.22) return null
    if (z > F.seat0 && z < F.seat1 && ax > F.aisle) return null
    if (z > 6.15 && ax > F.half - 0.9) return null
    return D
  }
  // 後ろの壁の扉口
  if (z > F.rear - 0.15 && z < F.rear + 0.15) return ax < 0.6 ? D : null
  // 後部デッキ（後ろの壁の前のベンチは避ける）
  if (z >= F.rear + 0.15 && z <= F.stern) {
    if (ax > F.beam / 2 - 0.45) return null
    if (z < F.rear + 0.65 && ax > 1.4) return null
    return D
  }
  return null
}

/** タラップの形（舷は +x、幅の中心は z = 0）: 滑り止めの板と両側の手すり。急なものは踏み段を付ける */
export function plankGeo(p: Plank) {
  const D = F.deck, dx = p.x1 - p.x0, dy = p.y1 - D, L = Math.hypot(dx, dy), a = Math.atan2(dy, dx), W = 1.1
  const at = (f: number, y: number, z: number) => [p.x0 + dx * f, D + dy * f + y, z] as const
  const along = (w: number, h: number, d: number, y: number, z: number) => { const [x, yy, zz] = at(0.5, y, z); return new THREE.BoxGeometry(w, h, d).rotateZ(a).translate(x, yy, zz) }
  // 船の床の上に置く分（船の中へ 0.3 m）も含めて板を伸ばす
  const l: THREE.BufferGeometry[] = [new THREE.BoxGeometry(L + 0.5, 0.07, W).rotateZ(a).translate(p.x0 + dx / 2 + 0.05, D + dy / 2 - 0.02, 0)]
  if (Math.abs(a) > 0.2) for (let f = 0.06; f < 1; f += 0.24 / L) { const [x, y] = at(f, 0.03, 0); l.push(box(0.06, 0.05, W - 0.1, x, y, 0)) }
  for (const s of [-1, 1]) {
    l.push(along(L, 0.05, 0.05, 1.0, s * (W / 2 + 0.03)), along(L, 0.04, 0.04, 0.55, s * (W / 2 + 0.03)))
    for (const f of [0.02, 0.5, 0.98]) { const [x, y] = at(f, 0.5, s * (W / 2 + 0.03)); l.push(box(0.05, 1.0, 0.05, x, y, s * (W / 2 + 0.03))) }
  }
  return merge(l)
}
