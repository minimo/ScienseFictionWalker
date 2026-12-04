import * as THREE from 'three'
import { patch } from './atmosphere'
import { M4, glowMat, instanced } from './city'
import { textTexture } from './landmarks'
import { Crowd } from './people'
import { BERTHS, STREET_Y, rng } from './world'

/**
 * 連絡艇: 離島ターミナル沖の連絡船発着場と、沖の連絡船の洋上発着場を結ぶホバー艇。
 * 一方向の周回航路を 2 隻が半周ずらして走り、のりばでは発着場の縁に横付けして停まる。
 * 艇の座標は +X が船首、+Y が上。甲板の床が y = 0
 */

type Berth = (typeof BERTHS)[number]
/** のりばに横付けしたときの艇の中心（甲板の高さ）と船首の向き */
const dock = (b: Berth, dir: 1 | -1) => {
  const n = new THREE.Vector2(Math.sin(b.a), Math.cos(b.a)), c = new THREE.Vector3(b.x + n.x * (b.r + 5.6), STREET_Y, b.z + n.y * (b.r + 5.6))
  return { c, t: new THREE.Vector3(n.y * dir, 0, -n.x * dir) }
}

/**
 * 周回航路 [x, 甲板の高さ, z]。のりばの前後は縁に沿って真っすぐ。
 * 往路は LN-057 の脚と光柱の間を抜けて南へ、LN-003 の北側の脚の間から洋上発着場の北の縁へ。
 * 復路は LN-003 の脚の間を西寄りに戻り、LN-057 の 2 本の脚の間を抜けて発着場の北から入る。脚の接地盤（LN-057 は半径約 50m、LN-003 は約 200m）から 40m 以上離す
 */
function route() {
  const A = dock(BERTHS[0]!, 1), B = dock(BERTHS[1]!, 1)
  const at = (d: ReturnType<typeof dock>, k: number, y: number): [number, number, number] => [d.c.x + d.t.x * k, y, d.c.z + d.t.z * k]
  const pts: [number, number, number][] = [
    at(A, 0, STREET_Y), at(A, 60, 6), [330, 20, -650], [3720, 35, -5600], [3710, 22, -6200], [3700, 10, -6450],
    at(B, -60, 6), at(B, 0, STREET_Y), at(B, 60, 6), [4060, 12, -6440], [4250, 25, -6150], [4300, 35, -5600],
    [1100, 32, -1163], [505, 26, -337], [290, 16, -215], [215, 10, -250], at(A, -60, 6),
  ]
  return { pts, stops: [0, 7] }
}

/** 航路を弧長で引けるようにした曲線 */
class Path {
  curve: THREE.CatmullRomCurve3
  len: number
  private s: number[] = []
  /** 各のりばの弧長 */
  stops: number[]
  constructor() {
    const { pts, stops } = route()
    this.curve = new THREE.CatmullRomCurve3(pts.map(p => new THREE.Vector3(...p)), true, 'centripetal')
    const N = 6000, a = new THREE.Vector3(), b = new THREE.Vector3()
    let l = 0
    this.curve.getPoint(0, a)
    for (let i = 0; i <= N; i++) { this.curve.getPoint(i / N, b); l += a.distanceTo(b); a.copy(b); this.s.push(l) }
    this.len = l
    this.stops = stops.map(i => this.s[Math.round((i / pts.length) * N)]!)
  }
  /** 弧長 d の位置（周回するので len で折り返す） */
  at(d: number, o = new THREE.Vector3()) {
    d = ((d % this.len) + this.len) % this.len
    let lo = 0, hi = this.s.length - 1
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (this.s[m]! < d) lo = m; else hi = m }
    const s0 = this.s[lo]!, s1 = this.s[hi]!, t = (lo + (s1 > s0 ? (d - s0) / (s1 - s0) : 0)) / (this.s.length - 1)
    return this.curve.getPoint(t, o)
  }
}

const DWELL = 35, VMAX = 110, ACC = 6
/** 距離 L を止まった状態から止まった状態まで走る時間と、t 秒後に進んだ距離 */
const runTime = (L: number) => L > (VMAX * VMAX) / ACC ? L / VMAX + VMAX / ACC : 2 * Math.sqrt(L / ACC)
const runDist = (L: number, t: number) => {
  const T = runTime(L), v = Math.min(VMAX, Math.sqrt(L * ACC)), ta = v / ACC
  if (t <= 0) return 0
  if (t >= T) return L
  if (t < ta) return 0.5 * ACC * t * t
  if (t > T - ta) { const r = T - t; return L - 0.5 * ACC * r * r }
  return 0.5 * ACC * ta * ta + v * (t - ta)
}

/** 艇の形。甲板（後ろ半分）は手すりで囲んだ見晴らし甲板、前は操縦室 */
function model() {
  const g = new THREE.Group(), r = rng(57)
  const mat = (c: number, rough: number, metal = 0, extra: THREE.MeshStandardMaterialParameters = {}) => patch(new THREE.MeshStandardMaterial({ color: c, roughness: rough, metalness: metal, ...extra }), { key: 'plain' })
  const hull = mat(0xe4e1db, 0.38, 0.15), band = mat(0x2f6fb4, 0.4, 0.2), deckM = mat(0x9b7653, 0.7), dark = mat(0x22252a, 0.5, 0.6), seat = mat(0x3a4250, 0.6)
  const glass = patch(new THREE.MeshStandardMaterial({ color: 0xa8c4d8, roughness: 0.05, metalness: 0.3, transparent: true, opacity: 0.25, depthWrite: false, side: THREE.DoubleSide }), { key: 'dome-glass' })
  // 平面形: 尖った船首と丸い船尾（x: -16〜18、幅 ±4.6）
  const plan = (k: number) => {
    const s = new THREE.Shape()
    s.moveTo(-16 * k, 0); s.bezierCurveTo(-16 * k, 4.6 * k, -14 * k, 4.6 * k, -12 * k, 4.6 * k)
    s.lineTo(6 * k, 4.6 * k); s.bezierCurveTo(12 * k, 4.6 * k, 16 * k, 2.4 * k, 18 * k, 0)
    s.bezierCurveTo(16 * k, -2.4 * k, 12 * k, -4.6 * k, 6 * k, -4.6 * k); s.lineTo(-12 * k, -4.6 * k)
    s.bezierCurveTo(-14 * k, -4.6 * k, -16 * k, -4.6 * k, -16 * k, 0)
    return s
  }
  const slab = (k: number, h: number, bevel: number) => new THREE.ExtrudeGeometry(plan(k), { depth: h, bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 3, curveSegments: 16 }).rotateX(-Math.PI / 2)
  const add = (geo: THREE.BufferGeometry, m: THREE.Material, cast = true) => { const o = new THREE.Mesh(geo, m); o.castShadow = cast; o.receiveShadow = true; g.add(o); return o }
  add(slab(1, 2.0, 0.45).translate(0, -2.7, 0), hull)
  add(slab(1.005, 0.35, 0).translate(0, -1.45, 0), band)
  add(slab(0.97, 0.1, 0).translate(0, -0.1, 0), deckM)
  // 船底の浮上装置の光と、船尾の推進器
  for (const x of [-10, 0, 10]) for (const z of [-2.6, 2.6]) add(new THREE.CircleGeometry(1.5, 24).rotateX(Math.PI / 2).translate(x, -3.17, z), glowMat(0x9fc4ff, 2.6), false)
  for (const z of [-3, 3]) {
    add(new THREE.CylinderGeometry(1.25, 1.1, 5, 20).rotateZ(Math.PI / 2).translate(-15.5, -1.2, z), dark)
    add(new THREE.CircleGeometry(1.0, 20).rotateY(-Math.PI / 2).translate(-18.02, -1.2, z), glowMat(0xa8c8ff, 4), false)
  }
  // 操縦室: ガラスの側面と白い屋根
  add(new THREE.BoxGeometry(8, 2.6, 7.6).translate(10, 1.3, 0), glass, false).renderOrder = 4
  add(new THREE.BoxGeometry(8.6, 0.3, 8.0).translate(10, 2.75, 0), hull)
  // 操縦室の後ろの壁もガラスにして、甲板から前が見えるようにする（細い枠だけ）
  for (const z of [-3.7, -1.2, 1.2, 3.7]) add(new THREE.BoxGeometry(0.16, 2.6, 0.16).translate(5.95, 1.3, z), dark)
  for (const z of [-3.8, 3.8]) for (const x of [6.05, 13.95]) add(new THREE.BoxGeometry(0.16, 2.6, 0.16).translate(x, 1.3, z), dark)
  add(new THREE.BoxGeometry(1.2, 1.0, 1.6).translate(12.5, 0.5, 0), dark)
  // 見晴らし甲板の手すり（ガラスの腰壁と笠木）。乗り降りの口は両舷の中ほど
  const rail = (x0: number, x1: number, z: number) => {
    add(new THREE.BoxGeometry(x1 - x0, 1.0, 0.04).translate((x0 + x1) / 2, 0.5, z), glass, false).renderOrder = 4
    add(new THREE.BoxGeometry(x1 - x0, 0.07, 0.1).translate((x0 + x1) / 2, 1.03, z), dark)
  }
  for (const z of [-4.35, 4.35]) { rail(-14, -6, z); rail(-2, 5.8, z) }
  add(new THREE.BoxGeometry(0.04, 1.0, 7.4).translate(-15.2, 0.5, 0), glass, false).renderOrder = 4
  add(new THREE.BoxGeometry(0.1, 0.07, 7.4).translate(-15.2, 1.03, 0), dark)
  // 背中合わせの長椅子（外を向く）
  const unit = new THREE.BoxGeometry(1, 1, 1), seats: THREE.Matrix4[] = [], frames: THREE.Matrix4[] = []
  for (const x of [-11, -5.5, 0]) for (const z of [-1, 1]) {
    seats.push(M4(x, 0.42, z * 0.75, 4.4, 0.1, 0.55), M4(x, 0.8, z * 0.42, 4.4, 0.65, 0.08))
    frames.push(M4(x, 0.2, z * 0.7, 4.0, 0.4, 0.4))
  }
  g.add(instanced(unit, seat, seats, true), instanced(unit, dark, frames, true))
  // 航海灯（左舷赤・右舷緑）と船名
  add(new THREE.SphereGeometry(0.18, 10, 8).translate(14, 0.4, -3.3), glowMat(0xff3030, 4), false)
  add(new THREE.SphereGeometry(0.18, 10, 8).translate(14, 0.4, 3.3), glowMat(0x30ff70, 4), false)
  add(new THREE.SphereGeometry(0.2, 10, 8).translate(10, 3.2, 0), glowMat(0xffffff, 4), false)
  const name = patch(new THREE.MeshBasicMaterial({ map: textTexture('連絡艇 はやて', 768, 128, '#e4e1db', '#2f6fb4', 80), color: new THREE.Color(0.9, 0.9, 0.9) }), { key: 'sign' })
  for (const z of [-1, 1]) add(new THREE.PlaneGeometry(6, 1).rotateY(z > 0 ? 0 : Math.PI).translate(2, -2.0, z * 4.66), name, false)
  // 乗客と操縦士
  const stand: THREE.Matrix4[] = []
  for (const [x, z, a] of [[-13.5, 3.4, 0.3], [-13.2, -3.5, 2.9], [-9.5, 3.6, 0.1], [-10.5, -3.5, 3.1], [3, 3.5, -0.2], [11.5, 1.4, -Math.PI / 2]] as const) stand.push(M4(x, 0, z, 1, 0.92 + r() * 0.1, 1, a))
  g.add(new Crowd('stand', stand, { env: 0.6, still: true }).group)
  return g
}

/** 歩ける甲板（艇の座標）。長椅子の列は避ける */
export const DECK = { x0: -14.6, x1: 5.4, z: 3.9, bench: { x0: -13.4, x1: 2.4, z: 1.15 } }

export class Tender {
  group: THREE.Group
  /** 周回の中での時刻（秒） */
  t: number
  private prevYaw = 0
  constructor(private path: Path, private legs: { from: number; to: number; T: number }[], public cycle: number, t0: number) {
    this.group = model()
    this.t = t0
    this.update(0)
  }
  /** 今どこにいるか: 停泊中ならそののりば、走っていれば次ののりばと到着までの秒数 */
  state() {
    let t = ((this.t % this.cycle) + this.cycle) % this.cycle
    for (let i = 0; i < this.legs.length; i++) {
      const L = this.legs[i]!
      if (t < DWELL) return { at: i, next: (i + 1) % this.legs.length, eta: 0, wait: DWELL - t, run: 0 }
      t -= DWELL
      if (t < L.T) return { at: -1, next: (i + 1) % this.legs.length, eta: L.T - t, wait: 0, run: t, leg: i }
      t -= L.T
    }
    return { at: 0, next: 1, eta: 0, wait: 0, run: 0 }
  }
  update(dt: number) {
    this.t += dt
    const s = this.state(), p = new THREE.Vector3(), q = new THREE.Vector3()
    let d: number
    if (s.at >= 0) d = this.legs[s.at]!.from
    else { const L = this.legs[s.leg!]!; d = L.from + runDist(L.to - L.from, s.run) }
    this.path.at(d, p); this.path.at(d + 2, q)
    const dir = q.sub(p), yaw = Math.atan2(-dir.z, dir.x)
    // 停泊中はわずかに上下する。走っている間は曲がる向きへ傾く
    if (s.at >= 0) p.y += Math.sin(this.t * 1.3) * 0.04
    let turn = yaw - this.prevYaw
    turn = Math.atan2(Math.sin(turn), Math.cos(turn))
    this.prevYaw = yaw
    const bank = dt > 0 ? THREE.MathUtils.clamp((-turn / dt) * 0.6, -0.25, 0.25) : 0
    const o = this.group
    o.position.copy(p)
    o.rotation.set(0, yaw, 0, 'YXZ')
    o.rotation.x = THREE.MathUtils.lerp(o.userData.bank ?? 0, bank, 1 - Math.exp(-dt * 2))
    o.userData.bank = o.rotation.x
    o.rotation.z = Math.atan2(dir.y, Math.hypot(dir.x, dir.z)) * 0.6
    o.updateMatrixWorld(true)
  }
}

/** 連絡艇の運航（2 隻）とのりば */
export class Tenders {
  group = new THREE.Group()
  boats: Tender[] = []
  berths = BERTHS
  private legs: { from: number; to: number; T: number }[]
  constructor() {
    const path = new Path(), [a, b] = path.stops as [number, number]
    const legs = (this.legs = [{ from: a, to: b }, { from: b, to: a + path.len }].map(l => ({ ...l, T: runTime(l.to - l.from) })))
    const cycle = legs.reduce((k, l) => k + DWELL + l.T, 0)
    for (let i = 0; i < 2; i++) { const t = new Tender(path, legs, cycle, (cycle * i) / 2 + 20); this.boats.push(t); this.group.add(t.group) }
    this.group.add(berthSigns())
  }
  update(dt: number) { for (const b of this.boats) b.update(dt) }
  /** のりば i に停泊中の艇 */
  docked(i: number) { return this.boats.find(b => b.state().at === i) }
  /** のりば i に次に着くまでの秒数 */
  eta(i: number) {
    return Math.min(...this.boats.map((b) => {
      const s = b.state()
      if (s.at === i) return 0
      if (s.at >= 0) return s.wait + this.legs[s.at]!.T // 反対ののりばに停泊中
      return s.next === i ? s.eta : s.eta + DWELL + this.legs[s.next]!.T
    }))
  }
  /** (x, z) がのりば i の口の前（発着場の上）か */
  near(x: number, z: number) {
    return this.berths.findIndex((b) => {
      const ex = b.x + Math.sin(b.a) * (b.r - 4), ez = b.z + Math.cos(b.a) * (b.r - 4)
      return Math.hypot(x - ex, z - ez) < 14
    })
  }
  /** のりば i で降りたときに立つ位置 */
  landing(i: number) {
    const b = this.berths[i]!
    return new THREE.Vector3(b.x + Math.sin(b.a) * (b.r - 4), STREET_Y, b.z + Math.cos(b.a) * (b.r - 4))
  }
  dest(i: number) { return this.berths[(i + 1) % this.berths.length]!.name }
}

/** のりばの口の内側に立てる案内板（行き先） */
function berthSigns() {
  const g = new THREE.Group(), posts: THREE.Matrix4[] = []
  BERTHS.forEach((b, i) => {
    const to = BERTHS[(i + 1) % BERTHS.length]!.name, n = [Math.sin(b.a), Math.cos(b.a)] as const, r = b.r - 8
    const x = b.x + n[0] * r, z = b.z + n[1] * r, ry = b.a
    const m = patch(new THREE.MeshBasicMaterial({ map: textTexture(`連絡艇のりば　${to} 行き`, 1536, 180, '#14171c', '#ffd9a8', 92), color: new THREE.Color(1.4, 1.4, 1.4) }), { key: 'sign' })
    for (const f of [0, Math.PI]) {
      const p = new THREE.Mesh(new THREE.PlaneGeometry(10, 1.2), m)
      p.rotation.y = ry + f
      p.position.set(x + n[0] * (f ? -0.07 : 0.07), STREET_Y + 3.6, z + n[1] * (f ? -0.07 : 0.07))
      g.add(p)
    }
    for (const k of [-1, 1]) posts.push(M4(x + n[1] * k * 5.3, STREET_Y + 2.1, z - n[0] * k * 5.3, 0.25, 4.2, 0.25, ry))
    posts.push(M4(x, STREET_Y + 3.6, z, 10.8, 1.4, 0.1, ry))
  })
  g.add(instanced(new THREE.BoxGeometry(1, 1, 1), patch(new THREE.MeshStandardMaterial({ color: 0x24272b, roughness: 0.5, metalness: 0.7 }), { key: 'plain' }), posts, true))
  return g
}
