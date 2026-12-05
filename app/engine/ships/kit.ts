import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { GlowField, patch } from '../atmosphere'
import { M4, glowMat, instanced } from '../city'
import { lerp, rng } from '../world'
import { legPose, type LegRig } from './rig'

export type V3 = [number, number, number]
/** [軸位置, 幅, 上高, 下高, 中心A, 中心B, 超楕円指数] */
export type Station = [number, number, number, number, number, number, number]

/** 単調 3 次補間で断面列をなめらかに繋ぐ */
export function pchip(st: Station[], t: number, c: number) {
  let i = 0
  while (i < st.length - 2 && t > st[i + 1]![0]) i++
  const sl = (k: number) => (st[k + 1]![c]! - st[k]![c]!) / (st[k + 1]![0] - st[k]![0])
  const tan = (k: number) => {
    if (k === 0) return sl(0)
    if (k === st.length - 1) return sl(k - 1)
    const a = sl(k - 1), b = sl(k)
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b)
  }
  const h = st[i + 1]![0] - st[i]![0], s = Math.min(1, Math.max(0, (t - st[i]![0]) / h))
  const s2 = s * s, s3 = s2 * s
  return (2 * s3 - 3 * s2 + 1) * st[i]![c]! + (s3 - 2 * s2 + s) * h * tan(i) + (-2 * s3 + 3 * s2) * st[i + 1]![c]! + (s3 - s2) * h * tan(i + 1)
}

export class Loft {
  /** 装甲板の段差: u0,u1,v0,v1,高さ（v は左右対称に折り返す） */
  plates: [number, number, number, number, number][] = []
  /** 稜線: v 中心, 幅, 高さ */
  ridges: [number, number, number][] = []
  constructor(public st: Station[], public axis: 'x' | 'y' | 'z' = 'x') {}
  /** 断面の最小半径 */
  rad(u: number) {
    const a = this.st[0]![0], b = this.st[this.st.length - 1]![0]
    const t = a + (b - a) * lerp(u, 0.5 - 0.5 * Math.cos(Math.PI * u), 0.75)
    return Math.min(pchip(this.st, t, 1) / 2, pchip(this.st, t, 2), pchip(this.st, t, 3))
  }
  at(u: number, v: number, o = new THREE.Vector3()) {
    const a = this.st[0]![0], b = this.st[this.st.length - 1]![0]
    const t = a + (b - a) * lerp(u, 0.5 - 0.5 * Math.cos(Math.PI * u), 0.75)
    const w = Math.max(0.02, pchip(this.st, t, 1)), top = Math.max(0.01, pchip(this.st, t, 2)), bot = Math.max(0.01, pchip(this.st, t, 3))
    const ca = pchip(this.st, t, 4), cb = pchip(this.st, t, 5), e = 2 / Math.max(0.8, pchip(this.st, t, 6))
    const th = v * Math.PI * 2, c = Math.cos(th), s = Math.sin(th)
    let ex = 0
    if (this.plates.length || this.ridges.length) {
      let m = ((v % 1) + 1) % 1
      m = m > 0.25 && m < 0.75 ? 0.5 - m : m >= 0.75 ? m - 1 : m // -0.25(底) … 0.25(頂)
      const f = (x: number, k: number) => Math.min(1, Math.max(0, x / k))
      for (const p of this.plates) ex = Math.max(ex, p[4] * Math.min(f(u - p[0], 0.006), f(p[1] - u, 0.006), f(m - p[2], 0.008), f(p[3] - m, 0.008)))
      for (const r of this.ridges) ex += r[2] * Math.exp(-(((m - r[0]) / r[1]) ** 2)) * Math.sin(Math.PI * Math.min(1, u * 1.04))
      ex *= Math.min(1, Math.min(w / 2, top, bot) / 18)
    }
    const A = ca + Math.sign(c) * Math.pow(Math.abs(c), e) * (w * 0.5 + ex)
    const B = cb + Math.sign(s) * Math.pow(Math.abs(s), e) * ((s > 0 ? top : bot) + ex)
    return this.axis === 'x' ? o.set(t, B, A) : this.axis === 'z' ? o.set(A, B, t) : o.set(A, t, B)
  }
  normal(u: number, v: number, o = new THREE.Vector3()) {
    const e = 1e-3
    const uu = Math.min(1 - 2 * e, Math.max(2 * e, u))
    const a = this.at(uu + e, v).sub(this.at(uu - e, v)), b = this.at(uu, v + e).sub(this.at(uu, v - e))
    o.crossVectors(a, b).normalize()
    if (this.axis === 'x') o.negate()
    if (this.axis === 'y') o.negate()
    if (this.axis === 'z') o.negate()
    // 中心から外向きに揃える
    const c = this.at(uu, v + 0.5), p = this.at(uu, v)
    if (o.dot(p.sub(c)) < 0) o.negate()
    return Number.isFinite(o.x) && o.lengthSq() > 0.5 ? o : o.set(0, 1, 0)
  }
  geo(segU = 200, segV = 96, offset = 0, around = 24) {
    const pos: number[] = [], nor: number[] = [], uv: number[] = [], idx: number[] = []
    const p = new THREE.Vector3(), n = new THREE.Vector3()
    for (let i = 0; i <= segU; i++) for (let j = 0; j <= segV; j++) {
      const u = i / segU, v = j / segV
      this.at(u, v, p); this.normal(u, v, n)
      p.addScaledVector(n, offset < 0 ? -Math.min(-offset, this.rad(u) * 0.4) : offset)
      pos.push(p.x, p.y, p.z); nor.push(n.x, n.y, n.z)
      uv.push(this.axis === 'x' ? p.x : this.axis === 'y' ? p.y : p.z, v * around)
    }
    const W = segV + 1
    for (let i = 0; i < segU; i++) for (let j = 0; j < segV; j++) {
      const a = i * W + j
      idx.push(a, a + 1, a + W, a + 1, a + W + 1, a + W)
    }
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3))
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
    g.setIndex(idx)
    // 面の向きを法線に合わせる
    const k = Math.floor(segU / 2) * W + Math.floor(segV / 8), v = (q: number) => new THREE.Vector3(pos[q * 3], pos[q * 3 + 1], pos[q * 3 + 2])
    const f = v(k + 1).sub(v(k)).cross(v(k + W).sub(v(k)))
    if (f.dot(new THREE.Vector3(nor[k * 3], nor[k * 3 + 1], nor[k * 3 + 2])) < 0)
      for (let q = 0; q < idx.length; q += 3) { const t = idx[q + 1]!; idx[q + 1] = idx[q + 2]!; idx[q + 2] = t }
    // 両端を塞ぐ（向きは軸方向に合わせる）
    const ax = this.axis === 'x' ? 0 : this.axis === 'y' ? 1 : 2
    for (const i of [0, segU]) {
      const c = [0, 0, 0], base = pos.length / 3, sgn = i ? 1 : -1
      for (let j = 0; j < segV; j++) for (let k = 0; k < 3; k++) c[k]! += pos[(i * W + j) * 3 + k]! / segV
      const nn = [0, 0, 0]; nn[ax] = sgn
      // 端面の外板は平面投影で割り付ける
      const iu = ax === 0 ? 2 : 0, iv = ax === 1 ? 2 : 1
      pos.push(...c); nor.push(...nn); uv.push(c[iu]!, c[iv]! * 0.04)
      for (let j = 0; j <= segV; j++) { const q = (i * W + j) * 3; pos.push(pos[q]!, pos[q + 1]!, pos[q + 2]!); nor.push(...nn); uv.push(pos[q + iu]!, pos[q + iv]! * 0.04) }
      const P = (q: number) => new THREE.Vector3(pos[q * 3], pos[q * 3 + 1], pos[q * 3 + 2])
      const j0 = Math.floor(segV / 8), t = P(base + 1 + j0).sub(P(base)).cross(P(base + 2 + j0).sub(P(base)))
      const ok = t.getComponent(ax) * sgn > 0
      for (let j = 0; j < segV; j++) ok ? idx.push(base, base + 1 + j, base + 2 + j) : idx.push(base, base + 2 + j, base + 1 + j)
    }
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3))
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
    g.setIndex(idx)
    return g
  }
}

/**
 * 外殻の切り欠き（側面投影）: ax,ay,bx,by,ra,rb,光の強さ。
 * ra >= 0 なら a→b の先細りカプセル（半径 ra→rb、両舷を抜く）。
 * ra < 0 なら角丸の四角: a が左下・b が右上の隅、角の半径 -ra、rb は抜く舷（+1 は +Z だけ、-1 は -Z だけ、0 は両舷）
 */
export type Cut = [number, number, number, number, number, number, number]
/** 1 つの切り欠きまでの符号付き距離（負なら内側）。z を省くと舷を問わない */
function cutSd(c: Cut, x: number, y: number, z?: number) {
  if (c[4] < 0) {
    if (z !== undefined && c[5] !== 0 && z * c[5] < 0) return 1e9
    const r = -c[4], qx = Math.abs(x - (c[0] + c[2]) / 2) - ((c[2] - c[0]) / 2 - r), qy = Math.abs(y - (c[1] + c[3]) / 2) - ((c[3] - c[1]) / 2 - r)
    return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r
  }
  const bx = c[2] - c[0], by = c[3] - c[1], px = x - c[0], py = y - c[1]
  const h = Math.min(1, Math.max(0, (px * bx + py * by) / (bx * bx + by * by)))
  return Math.hypot(px - bx * h, py - by * h) - lerp(c[4], c[5], h)
}
/** 切り欠きまでの符号付き距離（負なら切り欠きの内側） */
export function cutDistance(cuts: Cut[], x: number, y: number, z?: number) {
  let m = 1e9
  for (const c of cuts) m = Math.min(m, cutSd(c, x, y, z))
  return m
}
export interface HullOpt {
  color: number
  cuts?: Cut[]
  /** cuts のうち船体を貫く口（乗り入れる格納庫など）。中に機構を敷かず、内側の暗い芯も抜く */
  through?: Cut[]
  trim?: number // 切り欠きの縁の光の色
  panel?: number // パネルの基本寸法(m)
  decal?: THREE.Texture
  /** 各マーキングの枠 [x0,y0,x1,y1]（検査用） */
  marks?: [number, number, number, number][]
  decalRect?: [number, number, number, number] // x0,y0,w,h（側面投影）
  under?: number; underI?: number
  band?: [number, number, number] // 塗装帯 x 開始, 幅, 色
  rough?: number; metal?: number
  dirt?: number
  plates?: number
  windows?: boolean // false で外板の小窓をなくす
}

const SHADOW_GLSL = /* glsl */ `
uniform float uS,uRev,uVH; uniform vec3 uV0,uV1; uniform sampler2D uShMap;
bool inVoid(vec3 p){ return all(greaterThan(p,uV0))&&all(lessThan(p,uV1)); }
float shTex(vec2 p){ float d=texture2D(uShMap,p).r; return uRev>.5?1.-d:d; } uniform mat4 uShMat; uniform float uShBias; varying vec3 vOP;
float shipShadow(){
  vec4 q=uShMat*vec4(vOP,1.); if(q.x<0.||q.x>1.||q.y<0.||q.y>1.) return 1.;
  float s=0.; float a=fract(52.98*fract(dot(gl_FragCoord.xy,vec2(.0671,.00584))))*1.57; vec2 e=vec2(cos(a),sin(a))/1500.; s+=step(q.z-uShBias,shTex(q.xy+e))+step(q.z-uShBias,shTex(q.xy-e))+step(q.z-uShBias,shTex(q.xy+vec2(-e.y,e.x)))+step(q.z-uShBias,shTex(q.xy+vec2(e.y,-e.x))); return s/4.;
}`
/** 高度 5km から霞み始め、23km で完全に消える */
const SKY_FADE = 'diffuseColor.a*=1.-smoothstep(5000.,23000.,vWP.y); if(diffuseColor.a<.003) discard;'
const VERT_OP = `{ vec4 o4=vec4(transformed,1.);
#ifdef USE_INSTANCING
o4=instanceMatrix*o4;
#endif
vOP=o4.xyz; }`

/** 展望ドームを持つ船の船体を置く描画レイヤー（船ごとに HULL_LAYER から順に HULL_LAYERS 枚）。ドームの中にいる間は、その船のレイヤーだけカメラから外す */
export const HULL_LAYER = 3, HULL_LAYERS = 8
type Tag = 'main' | 'thr' | 'leg' | 'beam' | 'head'
const q4 = new THREE.Matrix4()
/** 可動部: 頂点ごとの部品番号で姿勢行列を選ぶ */
const rigPars = (n: number) => `attribute float part; uniform mat4 uPose[${n}];`
const RIG_POS = 'transformed=(uPose[int(part+.5)]*vec4(transformed,1.)).xyz;'

const noWin = (g: THREE.BufferGeometry) => {
  const uv = g.attributes.uv!
  for (let i = 0; i < uv.count; i++) uv.setXY(i, -9, -9)
  return g
}
const zeroUV = (g: THREE.BufferGeometry) => { g.attributes.uv!.array.fill(0); return g }
const indexed = (g: THREE.BufferGeometry) => {
  if (!g.index) g.setIndex(Array.from({ length: g.attributes.position!.count }, (_, i) => i))
  return g
}

export function numberTexture(draw: (g: CanvasRenderingContext2D, w: number, h: number) => void, w = 1024, h = 512) {
  const c = document.createElement('canvas')
  c.width = w; c.height = h
  draw(c.getContext('2d')!, w, h)
  const t = new THREE.CanvasTexture(c)
  t.anisotropy = 8
  t.generateMipmaps = true
  t.minFilter = THREE.LinearMipmapLinearFilter
  return t
}
const blank = () => numberTexture(g => g.clearRect(0, 0, 4, 4), 4, 4)

export class Ship {
  group = new THREE.Group()
  r: () => number
  private dark: THREE.BufferGeometry[] = []
  private white: THREE.BufferGeometry[] = []
  private glows = new Map<string, { c: number; p: number; g: THREE.BufferGeometry[]; thr: boolean }>()
  private nur: THREE.Matrix4[][] = [[], [], [], []]
  private additive: THREE.Object3D[] = []
  /** 光柱などの演出用メッシュか */
  isEffect(o: THREE.Object3D) { return this.additive.includes(o) }
  /** 機械部品の詳細度: full は大きい順の詳細形状、lite は簡易形状（src は大きい順の全行列。描く範囲 [lo, hi) を先頭へ詰めて描く） */
  private lods: { full: THREE.InstancedMesh; lite: THREE.InstancedMesh; size: Float32Array; src: Float32Array; lo: number; hi: number }[] = []
  private inner: THREE.Object3D[] = []
  private worldBox = new THREE.Box3()
  /** 距離に応じて機械部品の詳細度を切り替える。pxRad は 1 ラジアンあたりの画素数 */
  updateLod(cam: THREE.Vector3, pxRad: number) {
    if (this.worldBox.isEmpty()) this.worldBox.setFromObject(this.group)
    const d = Math.max(1, this.worldBox.distanceToPoint(this.away ? cam.clone().applyMatrix4(this.deltaInv) : cam)), k = (this.scale * pxRad) / d
    for (const o of this.inner) o.visible = d < 4500
    // 大きい順に並んだ size から、画面上の大きさが px を超えるものの数
    const over = (size: Float32Array, px: number) => {
      let lo = 0, hi = size.length
      while (lo < hi) { const m = (lo + hi) >> 1; if (size[m]! * 0.5 * k > px) lo = m + 1; else hi = m }
      return lo
    }
    for (const l of this.lods) {
      // 画面上で約 30px 以上は詳細形状、1.5px 以上は簡易形状、それより小さいものは描かない
      const lo = over(l.size, 30), hi = over(l.size, 1.5)
      l.full.count = lo; l.full.visible = lo > 0
      if (lo !== l.lo || hi !== l.hi) {
        l.lo = lo; l.hi = hi
        ;(l.lite.instanceMatrix.array as Float32Array).set(l.src.subarray(lo * 16, hi * 16))
        l.lite.instanceMatrix.needsUpdate = true
      }
      l.lite.count = hi - lo; l.lite.visible = l.lite.count > 0
    }
  }
  /** 船内の展望ドーム（lounge.ts）。spawn は乗船して出てくる場所、has は船の座標の点がドームの中か、shade はドームの中の影の有無、tick は毎フレームの更新（p は立っている船の座標。この船にいなければ null） */
  /**
   * 連絡艇が乗り入れる格納庫（船の座標）。stop は艇の着く甲板の点（艇は +Z / -Z どちらかを向いて止まる）。
   * inn は外から stop の手前までの進入路、out は stop を出てから外へ抜ける経路（甲板の高さで指す）。
   * slow なら艇は格納庫の中で速さを落とす。inside は格納庫の中か、open(0〜1) で扉を開く。hidden の間は中に停まった艇を描かない（展望室から乗船口を描いていないとき）
   */
  hangar?: { name: string; stop: THREE.Vector3; inn: THREE.Vector3[]; out: THREE.Vector3[]; slow?: boolean; inside: (q: THREE.Vector3) => boolean; open: (k: number) => void; hidden?: boolean }
  /**
   * 船内の部屋を通すために、内側の構造（機械部の芯と外殻の厚み）を描かず当たり判定からも外す箱（船の座標）。
   * 機械部は box ごと、外殻の厚みは z < hullZ の部分だけ（外板そのものは切り欠きで抜く）
   */
  voids: { box: THREE.Box3; hullZ: number }[] = []
  /** 船体を置く描画レイヤー（展望室を持つ船は hullLayer() が船ごとに決める） */
  layer = 0
  lounge?: { name: string; spawn: THREE.Vector3; look?: THREE.Vector3; has: (p: THREE.Vector3) => boolean; shade: (on: boolean) => void; tick?: (p: THREE.Vector3 | null, inside: boolean, dt: number) => void; ticker: { update: (dt: number, stage: string) => void } }
  /** 船内の内装。直射光には船の自己影が掛かる（船体の中にあるので、ふだんは日が当たらない） */
  roomMat(color: number, rough = 0.7, metal = 0, pattern = '') {
    return patch(new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, side: THREE.DoubleSide }), {
      key: `room${[...pattern].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7)}`, direct: 'shipShadow()', lamps: true, uniforms: { ...this.su },
      vertPars: 'varying vec3 vOP;', vert: VERT_OP, fragPars: SHADOW_GLSL, color: pattern,
    })
  }
  /** 船底の光柱（船の座標）。停泊中は乗船口になる */
  beams: { x: number; y: number; z: number; y2: number; r: number }[] = []
  /** 反射では省略する小物 */
  small: THREE.Object3D[] = []
  /**
   * 船内の部屋の部品（外から見える userData.hide・outside を除く）。船体に囲まれて外からは見えないので、乗っている間か、
   * 格納庫の扉が開いていて近くにいる間だけ描く（showRooms）。userData.managed の部品は表示を別の仕組み（電光掲示板・乗船口の出し入れ）が決める
   */
  rooms: THREE.Object3D[] = []
  /** 格納庫の扉の開き具合 0〜1（Tenders が書く） */
  hangarOpen = 0
  private roomsOn = true
  showRooms(on: boolean) {
    if (on === this.roomsOn && on) return
    this.roomsOn = on
    // 隠すのは毎回（掲示板などが表示を戻すため）。出すときは自前で表示を決める部品だけ戻す
    for (const o of this.rooms) if (!on) o.visible = false; else if (!o.userData.managed) o.visible = true
  }
  halos: [V3, number, number, number, number, Tag][] = []
  // ---- 出航する船だけの仕組み ----
  /** 脚の格納・機関の出力・噴流を持つ船か */
  flight = false
  /** 船首の向き: +X なら 1、-X なら -1 */
  nose = 1
  /** 停泊位置から離れているか */
  away = false
  /** 停泊時の姿勢からの移動量（ワールド座標）とその逆 */
  delta = new THREE.Matrix4(); deltaInv = new THREE.Matrix4()
  home = new THREE.Matrix4()
  fx = { uBeam: { value: 1 }, uDrop: { value: 0 }, uThr: { value: 0 }, uHead: { value: 0 } }
  private tag: Tag = 'main'
  private fields: Partial<Record<Tag, GlowField>> = {}
  private thrMats: { m: THREE.MeshBasicMaterial; base: THREE.Color }[] = []
  private plumes: THREE.Mesh[] = []
  private heads: THREE.Mesh[] = []
  private rig: { g: THREE.BufferGeometry; c?: number; p?: number; tag?: Tag; white?: boolean }[] = []
  private poses: THREE.Matrix4[] = []
  private legs: LegRig[] = []
  private fans: { i: number; m: THREE.Matrix4; inv: THREE.Matrix4; sp: number }[] = []
  private rigMeshes: THREE.Mesh[] = []
  fold = 0; private fanA = 0
  /** 可動部品として登録する。i は姿勢行列の番号 */
  private move(i: number, g: THREE.BufferGeometry, c?: number, p?: number, tag?: Tag, white = false) {
    indexed(g).setAttribute('part', new THREE.BufferAttribute(new Float32Array(g.attributes.position!.count).fill(i), 1))
    this.rig.push({ g, c, p, tag, white })
  }
  /** 脚の格納 0（接地）〜 1（格納） */
  setFold(k: number) {
    if (k === this.fold) return
    this.fold = k
    for (const l of this.legs) legPose(l, k, this.poses)
    const h = this.fields.leg
    if (h) h.gain.value = Math.max(0, 1 - k * 8)
  }
  /** 機関の出力 0（停止）〜 1（全開）。ファンは dt だけ進める */
  setThrust(t: number, dt: number) {
    this.fx.uThr.value = t
    for (const { m, base } of this.thrMats) m.color.copy(base).multiplyScalar(0.3 + 1.5 * t)
    if (this.fields.thr) this.fields.thr.gain.value = 0.25 + 2.2 * t
    for (const p of this.plumes) p.visible = t > 0.02
    this.fanA += dt * (0.05 + t * 1.6)
    const r = new THREE.Matrix4()
    for (const f of this.fans) this.poses[f.i]!.copy(f.m).multiply(r.makeRotationZ(this.fanA * f.sp)).multiply(f.inv)
  }
  /** 船底の光柱。drop は海面まで伸ばす長さ(m) */
  setBeam(gain: number, drop: number) {
    this.fx.uBeam.value = gain; this.fx.uDrop.value = drop / this.scale
    const b = this.fields.beam
    if (b) { b.gain.value = gain; b.points.position.y = -drop / this.scale }
  }
  /** 前照灯 0（消灯）〜 1。haze は光芒の見え方（真空では見えない） */
  setHead(k: number, haze = 1) {
    this.fx.uHead.value = k * haze
    for (const o of this.heads) o.visible = k * haze > 0.005
    const h = this.fields.head
    if (h) h.gain.value = k
  }
  /** 停泊位置から (dx, dy, dz) 動かし、船首を pitch だけ上げる */
  pose(dx: number, dy: number, dz: number, pitch: number) {
    const g = this.group, q = new THREE.Vector3().setFromMatrixPosition(this.home)
    g.position.set(q.x + dx, q.y + dy, q.z + dz)
    g.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), this.ry).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), pitch * this.nose))
    g.updateMatrixWorld(true)
    this.delta.copy(g.matrixWorld).multiply(q4.copy(this.home).invert())
    this.deltaInv.copy(this.delta).invert()
    this.away = dx !== 0 || dy !== 0 || dz !== 0 || pitch !== 0
  }
  private ry = 0
  su = {
    uShMap: { value: null as THREE.Texture | null }, uShMat: { value: new THREE.Matrix4() }, uShBias: { value: 0.004 },
    /** 船の拡大率。窓や外板の割付を実寸に保つために使う */
    uS: { value: 1 }, uRev: { value: 0 },
    uWarm: { value: new THREE.Color(0xffa45a) }, uWin: { value: 0.1 },
    /** voids の 1 つ目（なければ空の箱）。uVH は外殻の厚みを抜く z の上限 */
    uV0: { value: new THREE.Vector3(1e9, 1e9, 1e9) }, uV1: { value: new THREE.Vector3(-1e9, -1e9, -1e9) }, uVH: { value: -1e9 },
  }
  /** 内側の構造を抜く箱を足す（描画は 1 つ目だけ） */
  carve(box: THREE.Box3, hullZ: number) {
    this.voids.push({ box, hullZ })
    if (this.voids.length === 1) { this.su.uV0.value.copy(box.min); this.su.uV1.value.copy(box.max); this.su.uVH.value = hullZ }
  }
  constructor(public name: string, seed: number, public radius: number, public scale = 1) { this.r = rng(seed) }

  // ---- マテリアル ----
  hullMat(o: HullOpt, rig = 0) {
    const cuts = o.cuts || [], n = 8
    const A: THREE.Vector4[] = [], B: THREE.Vector3[] = []
    for (let i = 0; i < n; i++) {
      const c = cuts[i]
      A.push(c ? new THREE.Vector4(c[0], c[1], c[2], c[3]) : new THREE.Vector4(0, 1e6, 1, 1e6))
      B.push(c ? new THREE.Vector3(c[4], c[5], c[6]) : new THREE.Vector3(0, 0, 0))
    }
    const band = o.band || [1e6, 1, 0]
    const mat = patch(new THREE.MeshStandardMaterial({ color: o.color, roughness: o.rough ?? 0.36, metalness: o.metal ?? 0.25 }), {
      key: `hull${rig}`, direct: 'shipShadow()',
      uniforms: {
        ...this.su, uPose: { value: this.poses }, uCA: { value: A }, uCB: { value: B }, uTrim: { value: new THREE.Color(o.trim ?? 0xffa050) },
        uPanel: { value: o.panel ?? 22 }, uDecal: { value: o.decal ?? blank() }, uDR: { value: new THREE.Vector4(...(o.decalRect ?? [1e6, 0, 1, 1])) },
        uUnder: { value: new THREE.Color(o.under ?? 0xff9a50).multiplyScalar(o.underI ?? 0) },
        uBand: { value: new THREE.Vector2(band[0], band[1]) }, uBandC: { value: new THREE.Color(band[2]) }, uDirt: { value: o.dirt ?? 1 }, uPorts: { value: o.windows === false ? 0 : 1 },
      },
      vertPars: `attribute float hot; varying float vHot; varying vec3 vOP; varying vec3 vON; varying vec2 vPU; ${rig ? rigPars(rig) : ''}`,
      vertPre: rig ? RIG_POS + 'vNormal=normalize(normalMatrix*(mat3(uPose[int(part+.5)])*objectNormal));' : '',
      vert: (rig ? 'vOP=position;' : VERT_OP) + 'vHot=hot; vPU=uv; vON=normal;',
      fragPars: /* glsl */ `${SHADOW_GLSL}
        varying float vHot; varying vec3 vON; varying vec2 vPU; uniform vec4 uCA[8]; uniform vec3 uCB[8]; uniform vec3 uTrim,uUnder,uBandC; uniform float uPanel,uDirt,uPorts;
        uniform sampler2D uDecal,uNoise; uniform vec4 uDR; uniform vec2 uBand; vec3 hE; float hR; vec3 hT;
        // x=線, y=パネル毎の乱数
        vec2 panels(vec2 p,float seed){ float row=floor(p.y); p.x+=h11(row*7.3+seed)*9.; float s=1.; float c=floor(p.x/3.); if(h21(vec2(c,row)+seed)<.5) s=3.; else s=1.5;
          float f=fract(p.x/s)*s; vec2 w=fwidth(p)*.75+1e-4; float lx=min(f,s-f), ly=min(fract(p.y),1.-fract(p.y));
          float l=max((1.-smoothstep(.006,.006+w.x*1.3,lx))*min(1.,.02/w.x),(1.-smoothstep(.008,.008+w.y*1.3,ly))*min(1.,.03/w.y));
          return vec2(l,h21(vec2(floor(p.x/s)*s+seed,row))); }`,
      color: /* glsl */ `{
        float sd=1e6,gi=0.;
        for(int i=0;i<8;i++){ vec2 a=uCA[i].xy,b=uCA[i].zw; float d;
          if(uCB[i].x<0.){ // 角丸の四角（片舷だけ抜ける）
            float r=-uCB[i].x; vec2 q=abs(vOP.xy-(a+b)*.5)-((b-a)*.5-r); d=length(max(q,0.))+min(max(q.x,q.y),0.)-r;
            if(uCB[i].y!=0.&&vOP.z*uCB[i].y<0.) d=1e6;
          } else { vec2 pa=vOP.xy-a,ba=b-a; float h=clamp(dot(pa,ba)/dot(ba,ba),0.,1.); d=length(pa-ba*h)-mix(uCB[i].x,uCB[i].y,h); }
          if(d<sd){ sd=d; gi=uCB[i].z; } }
        if(sd<0.||(inVoid(vOP)&&vOP.z<uVH)) discard;
        vec3 Nn=normalize(vON);
        vec2 q=vPU/vec2(uPanel,1.)*max(1.,floor(uS+.5)); vec2 p1=panels(q,1.), p2=panels(q*vec2(3.1,3.)+.37,5.), p3=panels(q*vec2(9.,8.)+.2,9.);
        float sub=step(.62,p1.y), sub2=step(.8,p2.y);
        float ln=max(p1.x*.75,max(p2.x*sub*.6,p3.x*sub2*.5));
        float tone=1.+(p1.y-.5)*.14+(p2.y-.5)*.12*sub+(p3.y-.5)*.12*sub2;
        float st=texture2D(uNoise,vec2(vPU.x*.011,vPU.y*.09)).a*.55+texture2D(uNoise,vec2(vPU.x*.05,vPU.y*.05+.3)).a*.55; float big=texture2D(uNoise,vOP.xz*.0009+vOP.y*.0006).a*1.05;
        float dirt=smoothstep(.45,.95,st)*.3+smoothstep(.45,.8,big)*.28;
        vec3 c=diffuseColor.rgb; float bx=aaB(vOP.x,uBand); c=mix(c,uBandC,bx*.85);
        vec2 dq=(vOP.xy-uDR.xy)/uDR.zw; vec4 dc=texture2D(uDecal,vec2(dq.x,clamp(dq.y,.002,.998)*.5+(Nn.z>0.?.5:0.))); // 上半分が右舷、下半分が左舷
        float din=step(0.,min(dq.x,dq.y))*step(max(dq.x,dq.y),1.)*step(.2,abs(Nn.z));
        c=mix(c,dc.rgb,dc.a*din*(.86-.3*smoothstep(.6,.9,st)));
        c*=tone*(1.-dirt*uDirt)*(1.-ln*.62);
        c*=mix(.58,1.,smoothstep(-.8,.15,Nn.y));
        float lip=smoothstep(uPanel*.16,0.,sd); c*=1.-lip*.5;
        if(!gl_FrontFacing) c*=.18;
        diffuseColor.rgb=c;
        // 甲板を歩く距離でだけ見える細部: 2.4m 幅の外板の継ぎ目・鋲・表面のざらつき
        float nd=length(cameraPosition-vWP), nk=smoothstep(90.,12.,nd), nr=0.;
        if(nk>0.){
          vec2 g=(abs(Nn.y)>.6?vOP.xz:vOP.xy)*uS; vec2 k=g/vec2(4.8,2.4); vec2 fw=fwidth(k); k.x+=.5*step(.5,fract(k.y*.5)); vec2 e=.5-abs(fract(k)-.5);
          float sm=max(smoothstep(.004+fw.x,.0,e.x),smoothstep(.008+fw.y,.0,e.y))*smoothstep(.4,.1,max(fw.x,fw.y));
          vec2 rv=abs(fract(g/.3)-.5)*.3; float rivet=smoothstep(.03,.02,length(rv))*step(e.y*2.4,.16)*step(.05,e.y*2.4)*smoothstep(22.,8.,nd);
          vec4 n1=texture2D(uNoise,g*.11), n2=texture2D(uNoise,g*.017);
          c*=1.+nk*((n1.b-.45)*.35+(n2.a-.5)*.4+(h21(floor(k))-.5)*.10-sm*.5-rivet*.25);
          nr=nk*((n1.a-.4)*.5+.16);
          diffuseColor.rgb=c;
        }
        hR=nr+.30+.16*p1.y+.1*p2.y*sub+dirt*.5+ln*.3; hT=(vec3(p1.y,h11(p1.y*91.),h11(p1.y*37.))-.5)*.022+(vec3(p2.y,h11(p2.y*91.),h11(p2.y*37.))-.5)*.03*sub;
        // 縁の光条
        float tw=uPanel*.045, px_=fwidth(sd); float brk=smoothstep(.36,.52,vn(vec2(vOP.x*.021,vOP.y*.05+uPanel)));
        hE=uTrim*gi*(clamp((tw+px_*.5-sd)/px_,0.,1.)*min(1.,tw/px_+.15)*2.4*brk+exp(-sd/(uPanel*.55))*.13*(.35+.65*brk));
        // 船体表面の小窓。甲板は水平に重なるので、列は高さの実寸（甲板 3.4m おき）で割り付ける
        vec2 wq=vec2(vPU.x,vOP.y)*uS/vec2(3.6,3.4); vec2 wc=floor(wq); float gz=step(.955,h21(floor(vec2(vPU.x/(uPanel*2.),vPU.y*1.)+.5)))*step(.6,h21(vec2(wc.y,floor(vPU.x/(uPanel*2.)+.5))));
        vec2 ww=fwidth(wq); float wm=smoothstep(.7,.35,abs(fract(wq.x)-.5)*2.)*smoothstep(.5,.2,abs(fract(wq.y)-.5)*2.);
        wm=mix(wm,.16,smoothstep(.3,1.,max(ww.x,ww.y)));
        hE+=uPorts*step(vHot,.01)*(1.-din)*gz*wm*step(h21(wc+3.),.6)*vec3(1.,.72,.42)*2.2*step(abs(Nn.y),.8);
        hE+=c*uUnder*smoothstep(.25,-.9,Nn.y); if(!gl_FrontFacing) hE*=.4;
      }`.replace('aaB(vOP.x,uBand)', '(step(uBand.x,vOP.x)*step(vOP.x,uBand.x+uBand.y))'),
      rough: 'roughnessFactor=clamp(hR+roughness-.36,.12,1.);',
      normal: 'normal=normalize(normal+mat3(viewMatrix)*hT);',
      emis: 'totalEmissiveRadiance+=hE*mix(.75,1.,uNight);',
    })
    mat.userData.hull = o // glTF 書き出し用
    return mat
  }

  /** 機械部: 窓明かりと細かな面割りを持つ暗色金属 */
  /** fade: 高度とともに空へ溶ける版（軌道塔用） */
  private makeDark(fade = false, rig = 0) {
    return patch(new THREE.MeshStandardMaterial({ color: 0x2b2e34, roughness: 0.5, metalness: 0.55, side: fade ? THREE.FrontSide : THREE.DoubleSide, transparent: fade }), {
    key: fade ? 'shipdark-fade' : `shipdark${rig}`, direct: 'shipShadow()', uniforms: { ...this.su, uPose: { value: this.poses } },
    vertPars: `attribute float hot; varying float vHot; varying vec3 vOP; varying float vNoW; ${rig ? rigPars(rig) : ''}`,
    vertPre: rig ? RIG_POS + 'vNormal=normalize(normalMatrix*(mat3(uPose[int(part+.5)])*objectNormal));' : '',
    // 可動部の模様と影は停泊時の位置で決める（動かしても表面で滑らない）
    vert: (rig ? 'vOP=position;' : VERT_OP) + 'vHot=hot; vNoW=step(uv.x,-5.);',
    fragPars: `${SHADOW_GLSL} uniform sampler2D uNoise; uniform vec3 uWarm; uniform float uWin; varying float vNoW,vHot; vec3 dE; float dR;`,
    color: /* glsl */ `{
      if(inVoid(vOP)) discard;
      vec3 fn=abs(normalize(cross(dFdx(vOP),dFdy(vOP)))); vec2 q=(fn.y>.6?vOP.xz:(fn.x>fn.z?vOP.zy:vOP.xy))*uS;
      vec2 a=floor(q/vec2(17.,9.)), b=floor(q/vec2(6.,4.)+.3); float ha=h21(a),hb=h21(b);
      vec2 fa=abs(fract(q/vec2(17.,9.))-.5); vec2 wa=fwidth(q/vec2(17.,9.)); float l=max(smoothstep(.5-wa.x-.02,.5,fa.x),smoothstep(.5-wa.y-.03,.5,fa.y))*smoothstep(.6,.1,max(wa.x,wa.y));
      diffuseColor.rgb*=(.55+.75*ha)*(.75+.5*hb)*(1.-.5*l);
      dR=.28+.5*hb;
      dE=vec3(0.);
      float clu=smoothstep(.42,.68,texture2D(uNoise,vec2(vOP.x*.0013,vOP.y*.003)+q*.0006+uWin*4.).a*1.06);
      if(fn.y<.6&&vNoW<.5&&vHot<.01){
        // 甲板ごとに連なる窓
        vec2 wq=q/vec2(2.1,3.4); vec2 c=floor(wq),f=fract(wq),w=fwidth(wq);
        float grp=step(1.-uWin*(.35+3.4*clu),h21(vec2(floor(c.x/(5.+14.*h11(c.y+3.))+h11(c.y)*5.),c.y)));
        float on=step(h21(c),.68)*grp; float m=smoothstep(.44,.3,abs(f.x-.5))*smoothstep(.26,.14,abs(f.y-.5));
        float far_=smoothstep(.35,1.1,max(w.x,w.y)); float v=mix(on*m,grp*.11,far_);
        float t=h21(floor(c/vec2(9.,2.))+7.); vec3 wc=t<.74?uWarm:t<.9?vec3(1.,.86,.68):vec3(.6,.82,1.);
        dE+=wc*v*3.2*(.4+.6*clu);
        // まばらな投光
        vec2 sq=q/vec2(38.,23.); vec2 sc=floor(sq),sf=fract(sq)-.5; float so=step(.94,h21(sc+11.));
        dE+=uWarm*so*smoothstep(.12,.0,length(sf*vec2(1.6,1.)))*7.;
      }
      // 機関の近く: 窓の代わりに放熱ルーバー・配管・補強板
      if(vHot>.01){
        vec2 mc=q/vec2(34.,20.); vec2 mi=floor(mc), mf=fract(mc); float ty=h21(mi+31.), mw=max(fwidth(q.x),fwidth(q.y));
        float edge=smoothstep(.5-fwidth(mc.x)-.012,.5,abs(mf.x-.5))+smoothstep(.5-fwidth(mc.y)-.02,.5,abs(mf.y-.5)), pt=1.;
        if(ty<.38) pt=mix(.5+.75*smoothstep(.15,.6,abs(fract(q.y/2.2)-.5)*2.),.95,smoothstep(.5,1.6,mw));      // ルーバー
        else if(ty<.64) pt=mix(.45+.95*sqrt(max(0.,1.-pow(fract(q.x/4.2)*2.-1.,2.))),1.,smoothstep(1.,3.,mw)); // 配管
        else if(ty<.80) pt=1.15-.45*smoothstep(1.+mw,.5,abs(abs(mf.x-.5)*34.-abs(mf.y-.5)*20.));               // 筋交い
        else pt=1.1-.3*smoothstep(.7,.4,length((fract(q/4.)-.5)*4.))*smoothstep(1.5,.4,mw);                    // 鋲打ち板
        diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.085,.088,.095)*(.75+.5*h21(mi+5.)),.7)*pt*(1.-.45*min(edge,1.));
        dR=.42+.25*ty;
      }
      // 開口部奥からの照り返し
      float g=texture2D(uNoise,vOP.xy*.0017+.4).a*1.05; dE+=diffuseColor.rgb*uWarm*smoothstep(.5,.8,g)*2.2*uWin*5.;
    }` + (fade ? SKY_FADE : ''),
    rough: 'roughnessFactor=dR;',
    emis: 'totalEmissiveRadiance+=dE*mix(.7,1.,uNight);',
    })
  }
  darkMat = this.makeDark()
  whiteMat = this.hullMat({ color: 0xc9c9cc, panel: 12 })

  // ---- 形状 ----
  /** 外殻 + 内側構造。cuts 部分に機構を敷き詰める */
  hull(l: Loft, o: HullOpt, x: { depth?: number; greeble?: number; segU?: number; segV?: number; core?: boolean; grow?: number; around?: number } = {}) {
    for (let i = 0; i < (o.plates ?? 18); i++) {
      const u0 = 0.06 + this.r() * 0.72, v0 = -0.2 + this.r() * 0.38
      l.plates.push([u0, Math.min(0.93, u0 + 0.05 + this.r() * 0.2), v0, v0 + 0.03 + this.r() * 0.1, (o.panel ?? 20) * (0.04 + this.r() * 0.09)])
    }
    if (o.through?.length) this.through.push(...o.through)
    const depth = x.depth ?? 10, mat = this.hullMat(o), su = x.segU ?? 220, sv = x.segV ?? 112, ar = x.around ?? 20
    const outer = new THREE.Mesh(l.geo(su, sv, 0, ar), mat)
    outer.userData.outer = true
    this.group.add(outer)
    if (o.cuts?.length) for (const k of [0.16, 0.34]) { const o = new THREE.Mesh(l.geo(su >> 1, sv >> 1, -depth * k, ar), mat); this.inner.push(o); this.group.add(o) } // 外殻の厚み
    if (x.core !== false && o.cuts?.length) {
      const core = zeroUV(l.geo(su >> 1, sv >> 1, -depth, 1)), th = o.through
      if (th?.length) {
        // 貫く口の中を通る芯の面を抜く
        const pa = core.attributes.position!, ix = core.index!.array, keep: number[] = []
        for (let i = 0; i < ix.length; i += 3) {
          const a = ix[i]!, b = ix[i + 1]!, c = ix[i + 2]!
          // 頂点が 1 つでも口の中にあれば抜く（口の縁をまたぐ大きな三角形を残さない）
          if ([a, b, c].every(v => cutDistance(th, pa.getX(v), pa.getY(v), pa.getZ(v)) > 0)) keep.push(a, b, c)
        }
        core.setIndex(keep)
      }
      this.dark.push(core)
      const n = x.greeble ?? 1500, p = new THREE.Vector3(), nn = new THREE.Vector3()
      for (let i = 0, k = 0; i < n * 14 && k < n; i++) {
        const u = this.r(), v = this.r()
        l.at(u, v, p)
        const sd = cutDistance(o.cuts, p.x, p.y, p.z)
        if (sd > -depth * 0.25 || l.rad(u) < depth * 2) continue
        if (o.through?.length && cutDistance(o.through, p.x, p.y, p.z) < depth * 0.5) continue
        k++
        l.normal(u, v, nn)
        p.addScaledVector(nn, -depth)
        if (o.through?.length && cutDistance(o.through, p.x, p.y, p.z) < depth * 1.5) continue
        this.put(p, nn, depth * (0.25 + this.r() * (x.grow ?? 0.6)))
      }
    }
    return mat
  }
  /** 船体を貫く口（HullOpt.through）。機器を置かない */
  private through: Cut[] = []
  /** 向き付きグリーブル 1 個 */
  put(p: THREE.Vector3, n: THREE.Vector3, h: number, kind = Math.floor(this.r() * 4)) {
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), n)
    const w = h * (0.6 + this.r() * 1.8), long = this.r() < 0.35 ? 2.6 : 1
    // 船軸に揃える
    const ax = new THREE.Vector3(1, 0, 0).applyQuaternion(q), t = new THREE.Vector3(1, 0, 0).addScaledVector(n, -n.x)
    if (t.lengthSq() > 0.01) { t.normalize(); q.premultiply(new THREE.Quaternion().setFromUnitVectors(ax, t)) }
    // 船体を貫く口の中には置かない（乱数の消費は変えない）
    if (this.through.length && cutDistance(this.through, p.x, p.y, p.z) < h + w * long) return
    this.nur[kind]!.push(new THREE.Matrix4().compose(p, q, new THREE.Vector3(w * long, h, w)))
  }
  /** ロフト表面の範囲に機器を散布（v: 0.25 が上面、0.75 が下面） */
  scatter(l: Loft, u0: number, u1: number, v0: number, v1: number, n: number, hMin: number, hMax: number, off = 0) {
    const p = new THREE.Vector3(), nn = new THREE.Vector3()
    for (let i = 0; i < n; i++) {
      const u = lerp(u0, u1, this.r()), v = lerp(v0, v1, this.r())
      l.at(u, v, p); l.normal(u, v, nn)
      p.addScaledVector(nn, off)
      this.put(p, nn, lerp(hMin, hMax, Math.pow(this.r(), 2.2)))
    }
  }
  loftDark(l: Loft, su = 80, sv = 48) { this.dark.push(zeroUV(l.geo(su, sv, 0, 1))) }
  box(x: number, y: number, z: number, w: number, h: number, d: number, e: V3 = [0, 0, 0], white = false) {
    const g = new THREE.BoxGeometry(w, h, d).applyMatrix4(M4(x, y, z, 1, 1, 1, e[1], e[0], e[2]))
    ;(white ? this.white : this.dark).push(g)
  }
  cyl(a: V3, b: V3, r0: number, r1 = r0, white = false, seg = 14) {
    const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), d = B.clone().sub(A), L = d.length()
    const g = new THREE.CylinderGeometry(r1, r0, L, seg, 1)
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()))
    g.translate((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2)
    if (!white) noWin(g)
    ;(white ? this.white : this.dark).push(g)
  }
  sphere(x: number, y: number, z: number, r: number, white = true) {
    ;(white ? this.white : this.dark).push(new THREE.SphereGeometry(r, 28, 20).translate(x, y, z))
  }
  glow(g: THREE.BufferGeometry, c: number, p: number) {
    const thr = this.tag === 'thr', k = `${c}_${p}_${thr}`
    if (!this.glows.has(k)) this.glows.set(k, { c, p, g: [], thr })
    this.glows.get(k)!.g.push(g)
  }
  glowBox(x: number, y: number, z: number, w: number, h: number, d: number, c: number, p: number) { this.glow(new THREE.BoxGeometry(w, h, d).translate(x, y, z), c, p) }
  halo(p: V3, c: number, size: number, power: number, blink = 0) { this.halos.push([p, c, size, power, blink, this.tag]) }
  /** f の中で作る発光を、機関の出力に連動させる（出航する船のみ） */
  thrust(f: () => void) { const t = this.tag; if (this.flight) this.tag = 'thr'; f(); this.tag = t }
  antenna(x: number, y: number, z: number, h: number) {
    this.cyl([x, y, z], [x, y + h * 0.4, z], h * 0.014, h * 0.011, false, 6)
    this.cyl([x, y + h * 0.4, z], [x, y + h, z], h * 0.006, h * 0.003, false, 5)
    this.box(x, y + h * 0.3, z, h * 0.07, h * 0.03, h * 0.05)
    if (this.r() < 0.6) this.halo([x, y + h, z], 0xff4020, h * 0.14, 2.4, 1.2 + this.r())
  }
  /** 船軸方向 x より後ろにある機械部品を取り除く */
  trimAft(x: number) { this.trimIf(px => px < x) }
  /** 船軸方向 x より前にある機械部品を取り除く */
  trimParts(x: number) { this.trimIf(px => px > x) }
  /** 回転体の筒に船体と同じ外板を張る（継ぎ目は軸方向 = 実寸、周方向 = 船体と同じ幅） */
  private skinLathe(g: THREE.BufferGeometry, rows: number, r: number, o: HullOpt) {
    const p = g.attributes.position!, n = g.attributes.normal!, uv = g.attributes.uv!, ix = g.index!, around = Math.max(4, Math.round((r * 7.5) / 45))
    const v = (i: number) => new THREE.Vector3(p.getX(i), p.getY(i), p.getZ(i))
    for (let i = 0; i < p.count; i += rows) for (let k = 0, len = 0; k < rows; k++) {
      if (k) len += v(i + k).distanceTo(v(i + k - 1))
      uv.setXY(i + k, len, uv.getX(i + k) * around)
    }
    // 面の向きを外向きに揃える
    let s = 0
    for (let k = 0; k < ix.count; k += 3) {
      const a = v(ix.getX(k))
      s += v(ix.getX(k + 1)).sub(a).cross(v(ix.getX(k + 2)).sub(a)).dot(new THREE.Vector3(n.getX(ix.getX(k)), n.getY(ix.getX(k)), n.getZ(ix.getX(k))))
    }
    if (s < 0) for (let k = 0; k < ix.count; k += 3) { const t = ix.getX(k + 1); ix.setX(k + 1, ix.getX(k + 2)); ix.setX(k + 2, t) }
    this.group.add(new THREE.Mesh(g, this.hullMat(o)))
  }
  /** 条件に合う機械部品だけを取り除く（船体座標） */
  trimIf(f: (x: number, y: number, z: number) => boolean) {
    const keep = (m: THREE.Matrix4) => !f(m.elements[12]!, m.elements[13]!, m.elements[14]!)
    this.nur = this.nur.map(l => l.filter(keep))
  }
  /** 放熱フィン列（機関まわりの機械装飾） */
  radiators(x: number, y: number, w: number, h: number, d: number, n: number) {
    this.box(x, y + h * 0.12, 0, w, h * 0.24, d)
    for (let i = 0; i < n; i++) this.box(x + ((i + 0.5) / n - 0.5) * w * 0.94, y + h * 0.5, 0, (w / n) * 0.28, h * (0.8 + 0.2 * Math.sin(((i + 0.5) / n) * Math.PI)), d * 0.88)
    for (const s of [-1, 1]) this.cyl([x - w * 0.48, y + h * 0.3, s * d * 0.5], [x + w * 0.48, y + h * 0.3, s * d * 0.5], h * 0.16, h * 0.16)
  }
  /** 乱数列だけ進めて形状は捨てる（撤去した構造の後に続く部品の配置を変えないため） */
  discard(f: () => void) {
    const d = this.dark.length, w = this.white.length, wl = this.whiteLeg.length, h = this.halos.length, n = this.nur.map(l => l.length)
    const rg = this.rig.length, ps = this.poses.length, lg = this.legs.length
    const gl = new Map([...this.glows].map(([k, v]) => [k, v.g.length]))
    f()
    this.white.length = w; this.whiteLeg.length = wl
    for (const [k, v] of this.glows) { v.g.length = gl.get(k) ?? 0; if (!v.g.length) this.glows.delete(k) }
    this.nur.forEach((l, i) => (l.length = n[i]!))
    this.dark.length = d
    this.halos.length = h
    this.rig.length = rg; this.poses.length = ps; this.legs.length = lg
  }
  /** 艦橋状の積層構造 */
  citadel(x: number, y: number, z: number, w: number, h: number, d: number, n = 46) {
    for (let i = 0; i < n; i++) {
      const t = Math.pow(this.r(), 1.4), s = Math.pow(1 - t, 0.9) * 0.9 + 0.07
      const bw = w * s * (0.35 + this.r() * 0.6), bd = d * s * (0.4 + this.r() * 0.6), bh = h * (0.03 + this.r() * 0.10)
      this.box(x + (this.r() - 0.5) * (w * s - bw) * 1.1, y + t * h, z + (this.r() - 0.5) * (d * s - bd), bw, bh, bd)
    }
    this.box(x, y + h * 0.45, z, w * 0.12, h * 0.9, d * 0.16)
    this.box(x, y + h * 0.86, z, w * 0.2, h * 0.07, d * 0.3)
    this.box(x + w * 0.02, y + h * 0.96, z, w * 0.1, h * 0.06, d * 0.2)
    for (let i = 0; i < 4; i++) this.antenna(x + (this.r() - 0.5) * w * 0.5, y + h * (0.5 + this.r() * 0.4), z + (this.r() - 0.5) * d * 0.4, h * (0.4 + this.r() * 0.6))
  }
  private hots: { p: THREE.Vector3; d: THREE.Vector3; r: number; depth: number }[] = []
  /** 高温域: 機関の周囲と前方、後方へ広がる噴流。この中は居住部を置かず、機械の表面にする */
  heat(p: V3, dir: V3, r: number, depth: number) {
    this.hots.push({ p: new THREE.Vector3(...p), d: new THREE.Vector3(...dir).normalize(), r, depth })
  }
  private isHot(x: number, y: number, z: number) {
    for (const h of this.hots) {
      const a = x - h.p.x, b = y - h.p.y, c = z - h.p.z, t = a * h.d.x + b * h.d.y + c * h.d.z
      if (t < -h.depth * 1.1 - h.r * 1.2 || t > h.r * 7) continue
      const R = Math.max(h.r * 2.2, Math.min(h.r + 40, h.r * 4)) + Math.max(0, t) * 0.25
      if (a * a + b * b + c * c - t * t < R * R) return 1
    }
    return 0
  }
  /** 高温域フラグを頂点（機械部品は個体ごと）に書き込む */
  private markHot() {
    if (!this.hots.length) return
    for (const o of this.group.children) {
      if (!(o instanceof THREE.Mesh) || this.isEffect(o) || o.material instanceof THREE.MeshBasicMaterial) continue
      if (o instanceof THREE.InstancedMesh) {
        const e = o.instanceMatrix.array, N = e.length / 16, f = new Float32Array(N)
        for (let i = 0; i < N; i++) f[i] = this.isHot(e[i * 16 + 12]!, e[i * 16 + 13]!, e[i * 16 + 14]!)
        o.geometry = o.geometry.clone()
        o.geometry.setAttribute('hot', new THREE.InstancedBufferAttribute(f, 1))
      } else {
        const q = o.geometry.attributes.position!, f = new Float32Array(q.count)
        for (let i = 0; i < q.count; i++) f[i] = this.isHot(q.getX(i), q.getY(i), q.getZ(i))
        o.geometry.setAttribute('hot', new THREE.BufferAttribute(f, 1))
      }
    }
  }
  /** 推進リング。dir はリングの向き（法線） */
  engine(p: V3, r: number, dir: V3, c: number, o: { power?: number; depth?: number; funnel?: boolean; white?: boolean; ring?: number; skin?: HullOpt } = {}) { this.thrust(() => this.engine_(p, r, dir, c, o)) }
  private engine_(p: V3, r: number, dir: V3, c: number, o: { power?: number; depth?: number; funnel?: boolean; white?: boolean; ring?: number; skin?: HullOpt }) {
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(...dir).normalize())
    const m = new THREE.Matrix4().compose(new THREE.Vector3(...p), q, new THREE.Vector3(1, 1, 1))
    this.heat(p, dir, r, o.depth ?? r * 1.4)
    const dp = o.depth ?? r * 1.4, pw = o.power ?? 5
    const lathe = (pts: [number, number][], seg = 72) => new THREE.LatheGeometry(pts.map(a => new THREE.Vector2(a[0] * r, a[1] * r)), seg).rotateX(Math.PI / 2).applyMatrix4(m)
    const D = dp / r
    const outer: [number, number][] = [[0.0, -D], [0.72, -D], [1.0, -D * 0.82], [1.16, -D * 0.4], [1.2, -0.12], [1.16, 0.03], [1.05, 0.08], [0.98, 0.02]]
    const parts = this.nur.map(l => l.length)
    if (o.skin) {
      // 船体と同じ外板。輪郭は曲線で補間する
      const c = new THREE.SplineCurve(outer.slice(1).map(a => new THREE.Vector2(a[0], a[1]))).getPoints(36).map(v => [v.x, v.y] as [number, number])
      this.skinLathe(lathe([outer[0]!, ...c], 120), c.length + 1, r, o.skin)
    }
    else (o.white ? this.white : this.dark).push(lathe(outer))
    this.dark.push(lathe([[0.985, 0.02], [0.94, -0.2], [0.8, -0.4], [0.5, -0.52], [0.0, -0.56]]))
    this.dark.push(lathe([[0.0, 0.0], [0.1, -0.03], [0.24, -0.16], [0.3, -0.5]], 32))
    this.glow(lathe([[0.975, 0.0], [0.9, -0.1], [0.83 - (o.ring ?? 0), -0.19]], 96), c, pw)
    this.glow(new THREE.TorusGeometry(r * 0.56, r * 0.014, 6, 72).translate(0, 0, -r * 0.4).applyMatrix4(m), c, pw * 0.7)
    const blades = r * this.scale > 60 ? 72 : 36
    const fan = this.poses.length
    if (this.flight) {
      this.poses.push(new THREE.Matrix4())
      this.fans.push({ i: fan, m, inv: m.clone().invert(), sp: 50 / r })
      this.plume(p, dir, r * 0.86, r * 0.86, r * 15, c)
    }
    for (let i = 0; i < blades; i++) {
      const a = (i / blades) * 6.2832
      const blade = new THREE.BoxGeometry(r * 0.5, r * 0.35 / blades, r * 0.04).translate(r * 0.55, 0, -r * 0.33).rotateZ(a).applyMatrix4(m)
      const lit = o.funnel && new THREE.BoxGeometry(r * 0.46, r * 0.5 / blades, r * 0.02).translate(r * 0.56, 0, -r * 0.3).rotateZ(a + 3.14 / blades).applyMatrix4(m)
      if (this.flight) { this.move(fan, blade); if (lit) this.move(fan, lit, c, pw * 0.8, 'thr') }
      else { this.dark.push(blade); if (lit) this.glow(lit, c, pw * 0.8) }
    }
    for (let i = 0; i < 16; i++) {
      const a = this.r() * 6.283, v = new THREE.Vector3(Math.cos(a) * r * 1.17, Math.sin(a) * r * 1.17, -dp * (0.2 + this.r() * 0.2)).applyMatrix4(m)
      this.put(v, new THREE.Vector3(Math.cos(a), Math.sin(a), 0).applyQuaternion(q), r * (0.05 + this.r() * 0.1))
    }
    if (o.skin) this.nur.forEach((l, k) => (l.length = parts[k]!)) // 外板の上に黒い部品を載せない
    const f = new THREE.Vector3(0, 0, r * 0.1).applyMatrix4(m)
    this.glow(new THREE.RingGeometry(r * 0.3, r * 0.82, 64, 1).translate(0, 0, -r * 0.47).applyMatrix4(m), new THREE.Color(c).multiplyScalar(0.5).getHex(), 0.42)
    this.halo([f.x, f.y, f.z], c, r * 4.2, pw * 0.05)
  }
  /** 噴流。p から dir へ長さ len。ry, rz は断面の半径（dir が X 軸のとき縦と横） */
  plume(p: V3, dir: V3, ry: number, rz: number, len: number, c: number) {
    if (!this.flight) return
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(1, 0, 0), new THREE.Vector3(...dir).normalize())
    for (const [k, l, pw] of [[1, 1, 0.5], [0.55, 0.62, 1.5]] as const) {
      const N = 28, S = 40, pos: number[] = [], nor: number[] = [], uv: number[] = [], idx: number[] = []
      for (let i = 0; i <= N; i++) for (let j = 0; j <= S; j++) {
        const t = i / N, a = (j / S) * Math.PI * 2, w = k * (1 + 0.16 * Math.sin(Math.min(1, t * 4) * Math.PI) - 0.62 * t * t)
        pos.push(t * len * l, Math.sin(a) * ry * w, Math.cos(a) * rz * w); nor.push(0, Math.sin(a) / ry, Math.cos(a) / rz); uv.push(j / S, t)
      }
      for (let i = 0; i < N; i++) for (let j = 0; j < S; j++) { const a = i * (S + 1) + j; idx.push(a, a + 1, a + S + 1, a + 1, a + S + 2, a + S + 1) }
      const g = new THREE.BufferGeometry().setIndex(idx)
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
      g.normalizeNormals()
      g.applyQuaternion(q).translate(...p)
      const ax = new THREE.Vector3(...dir).normalize().multiplyScalar(len * l)
      const m = patch(new THREE.MeshBasicMaterial({ color: new THREE.Color(c).lerp(new THREE.Color(0xffffff), k < 1 ? 0.45 : 0.1).multiplyScalar(pw), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }), {
        key: 'plume', additive: true, uniforms: { uThr: this.fx.uThr, uAx: { value: ax } },
        vertPars: 'uniform float uThr; uniform vec3 uAx; varying vec2 vBU; varying vec3 vBN; varying vec3 vBV;',
        // 出力が低いほど短い
        vertPre: 'transformed-=uAx*uv.y*(1.-mix(.12,1.,uThr));',
        vert: 'vBU=uv; vBN=mat3(modelMatrix)*normal; vBV=cameraPosition-vWP;',
        fragPars: 'uniform float uThr; varying vec2 vBU; varying vec3 vBN; varying vec3 vBV;',
        color: `float bf=min(1.,abs(dot(normalize(vBN),normalize(vBV)))), s=clamp(vBU.y,0.,1.);
          float fl=.75+.5*vn(vec2(vBU.x*14.,s*9.-uTime*7.))*(.6+.4*vn(vec2(s*30.-uTime*23.,3.)));
          float dia=1.+.5*pow(.5+.5*cos(s*44.),6.)*(1.-s);
          diffuseColor.rgb*=pow(bf,1.6)*pow(max(1.-s,0.),1.8)*smoothstep(0.,.015,s)*fl*dia*uThr*(.4+.6*uThr);`,
      })
      const o = new THREE.Mesh(g, m)
      o.renderOrder = 6; o.visible = false
      this.additive.push(o); this.plumes.push(o); this.group.add(o)
    }
  }
  /** 着水脚 */
  leg(a: V3, k: V3, f: V3, r: number, white = false) {
    if (!this.flight) { const w = this.white.length; this.leg_(a, k, f, r, white); this.whiteLeg.push(...this.white.splice(w)); return }
    // 作った部品を関節ごとに分けて可動部へ移す: 0 腿, 1 脛, 2 接地盤, 3 張出し, 4-5 支柱
    const base = this.poses.length, t = this.tag
    for (let i = 0; i < 6; i++) this.poses.push(new THREE.Matrix4())
    this.tag = 'leg'
    const d = this.dark.length
    this.legPart = (i, g, c, p, w) => this.move(base + i, g, c, p, 'leg', w)
    this.leg_(a, k, f, r, white)
    this.legPart = null
    this.dark.length = d
    this.tag = t
    this.legs.push({ base, a, k, f, r, a1: [...a], f1: [...f] })
  }
  /** 動かない白い脚の外板。小窓のない材質で描く */
  private whiteLeg: THREE.BufferGeometry[] = []
  private legPart: ((i: number, g: THREE.BufferGeometry, c?: number, p?: number, white?: boolean) => void) | null = null
  /** 直前に dark（white なら白い外板）へ積んだ 1 個を関節 i に移す。脚には窓を描かない */
  private toLeg(i: number, white = false) { const l = white ? this.white : this.dark; if (!white) noWin(l[l.length - 1]!); if (this.legPart) this.legPart(i, l.pop()!, undefined, undefined, white) }
  private leg_(a: V3, k: V3, f: V3, r: number, white = false) {
    const seg = (p: V3, q: V3, r0: number, r1: number, w: boolean) => {
      const P = new THREE.Vector3(...p), Q = new THREE.Vector3(...q), d = Q.clone().sub(P), L = d.length()
      const l = new Loft([[0, r0 * 1.5, r0 * 0.8, r0 * 0.8, 0, 0, 3.4], [L * 0.2, r0 * 2.3, r0 * 1.15, r0 * 1.15, 0, 0, 3.6], [L * 0.7, r1 * 2.0, r1 * 1.05, r1 * 1.05, 0, 0, 3.6], [L, r1 * 1.5, r1 * 0.8, r1 * 0.8, 0, 0, 3.4]], 'y')
      const g = l.geo(20, 28, 0, 6)
      g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize())).translate(...p)
      if (!w) noWin(g)
      ;(w ? this.white : this.dark).push(g)
    }
    seg(a, k, r * 1.25, r, white); this.toLeg(0, white)
    seg(k, f, r * 0.95, r * 0.65, false); this.toLeg(1)
    this.cyl([k[0], k[1], k[2] - r * 1.5], [k[0], k[1], k[2] + r * 1.5], r * 0.95, r * 0.95, false, 24); this.toLeg(0)
    for (const s of [-1, 1]) {
      const o = r * 0.8 * s
      this.cyl([a[0] + o, a[1], a[2] + o], [lerp(k[0], f[0], 0.35) + o, lerp(k[1], f[1], 0.35), lerp(k[2], f[2], 0.35) + o], r * 0.22); this.toLeg(s < 0 ? 4 : 5)
      this.cyl([k[0] + o, k[1], k[2] - o], [f[0] + o * 1.6, f[1] + r * 0.5, f[2] - o * 1.6], r * 0.17); this.toLeg(1)
    }
    // 脚には建屋のような機械部品を載せない。乱数列だけ進めて、後に続く部品の配置を変えない
    const nn = this.nur.map(l => l.length)
    for (let i = 0; i < 8; i++) {
      const t = this.r()
      this.put(new THREE.Vector3(lerp(a[0], k[0], t), lerp(a[1], k[1], t), lerp(a[2], k[2], t) + r * (this.r() < 0.5 ? -1 : 1)), new THREE.Vector3(0, 0, 1), r * (0.3 + this.r() * 0.5))
    }
    this.nur.forEach((l, i) => (l.length = nn[i]!))
    // 接地パッド
    const pad = new THREE.CylinderGeometry(r * 1.5, r * 2.3, r * 0.7, 10).translate(f[0], f[1], f[2])
    this.dark.push(noWin(pad)); this.toLeg(2)
    for (let i = 0; i < 5; i++) {
      const an = i / 5 * 6.283 + 0.4
      this.box(f[0] + Math.cos(an) * r * 2.6, f[1] - r * 0.1, f[2] + Math.sin(an) * r * 2.6, r * 2.8, r * 0.3, r * 0.8, [0, -an, 0]); this.toLeg(3)
      if (i % 2 === 0) {
        for (let k = 0; k < 7; k++) {
          const q = r * (1.9 + k * 0.33)
          if (this.legPart) this.legPart(3, new THREE.BoxGeometry(r * 0.1, r * 0.05, r * 0.1).translate(f[0] + Math.cos(an) * q, f[1] + r * 0.16, f[2] + Math.sin(an) * q), 0xffa050, 9)
          else this.glowBox(f[0] + Math.cos(an) * q, f[1] + r * 0.16, f[2] + Math.sin(an) * q, r * 0.1, r * 0.05, r * 0.1, 0xffa050, 9)
        }
        this.halo([f[0] + Math.cos(an) * r * 3, f[1] + r * 0.4, f[2] + Math.sin(an) * r * 3], 0xffa050, r * 3.4, 0.6)
      }
    }
  }
  private tall: THREE.BufferGeometry[] = []
  private tallGlow: THREE.BufferGeometry[] = []
  /** 宇宙まで伸びる構造。上へ行くほど空に溶け、天辺は見えない */
  tallBox(x: number, y: number, z: number, w: number, h: number, d: number, glow = false) {
    (glow ? this.tallGlow : this.tall).push(new THREE.BoxGeometry(w, h, d).translate(x, y, z))
  }
  /** 船底から海面へ降りる光柱 */
  beam(x: number, y: number, z: number, y2: number, r: number, c: number, p = 0.5) {
    this.beams.push({ x, y, z, y2, r })
    const g = new THREE.CylinderGeometry(r * 0.7, r * 1.25, y - y2, 20, 1, true).translate(x, (y + y2) / 2, z)
    const m = patch(new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(p), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }), {
      key: 'beam', additive: true, uniforms: { uBeam: this.fx.uBeam, uDrop: this.fx.uDrop }, vertPre: 'transformed.y-=uDrop*(1.-uv.y);', vertPars: 'uniform float uDrop; varying vec2 vBU; varying vec3 vBN; varying vec3 vBV;',
      vert: 'vBU=uv; vBN=normalize(mat3(modelMatrix)*normal); vBV=normalize(cameraPosition-vWP);',
      fragPars: 'uniform float uBeam; varying vec2 vBU; varying vec3 vBN; varying vec3 vBV;',
      color: 'float bf=abs(dot(normalize(vBN),normalize(vBV))); diffuseColor.rgb*=uBeam*pow(bf,2.5)*(.35+.65*vBU.y)*(.8+.2*sin(vBU.y*40.+uTime*3.));',
    })
    const o = new THREE.Mesh(g, m)
    o.renderOrder = 5
    o.frustumCulled = !this.flight
    this.additive.push(o)
    this.group.add(o)
    if (this.flight) this.tag = 'beam'
    this.halo([x, y2 + 2, z], c, r * 9, p * 0.8)
    this.tag = 'main'
    this.glow(new THREE.CylinderGeometry(r * 0.7, r * 0.7, 1.5, 20).translate(x, y, z), c, 5)
  }

  /** 船首から前方へ照らす前照灯。len は光芒の長さ（船の座標） */
  headlight(p: V3, r: number, len: number, c: number, pw = 0.5) {
    const g = new THREE.CylinderGeometry(r, r + len * 0.12, len, 28, 1, true)
      .translate(0, -len / 2, 0).rotateZ(this.nose * (Math.PI / 2 - 0.03)).translate(p[0], p[1], p[2])
    const m = patch(new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(pw), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }), {
      key: 'head', additive: true, uniforms: { uHead: this.fx.uHead },
      vertPars: 'varying vec2 vBU; varying vec3 vBN; varying vec3 vBV;',
      vert: 'vBU=uv; vBN=normalize(mat3(modelMatrix)*normal); vBV=normalize(cameraPosition-vWP);',
      fragPars: 'uniform float uHead; varying vec2 vBU; varying vec3 vBN; varying vec3 vBV;',
      color: 'float bf=abs(dot(normalize(vBN),normalize(vBV))); float a=clamp(vBU.y,0.,1.); diffuseColor.rgb*=uHead*(.25+.75*pow(bf,1.6))*a*a*(.9+.1*sin(a*30.-uTime*2.));',
    })
    const o = new THREE.Mesh(g, m)
    o.renderOrder = 5
    o.frustumCulled = false
    o.visible = false
    this.additive.push(o); this.heads.push(o)
    this.group.add(o)
    this.tag = 'head'
    this.halo(p, c, r * 26, 1.6)
    this.halo(p, 0xffffff, r * 7, 3)
    this.tag = 'main'
  }

  finish() {
    const clean = (l: THREE.BufferGeometry[]) => mergeGeometries(l.map((g) => {
      const q = indexed(g)
      for (const k of Object.keys(q.attributes)) if (!['position', 'normal', 'uv', 'part'].includes(k)) q.deleteAttribute(k)
      return q
    }))
    if (this.dark.length) this.group.add(new THREE.Mesh(clean(this.dark), this.darkMat))
    if (this.white.length) {
      const g = clean(this.white), p = g.attributes.position!, uv = g.attributes.uv!
      for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) + p.getZ(i), p.getY(i) * 0.08)
      this.group.add(new THREE.Mesh(g, this.whiteMat))
    }
    if (this.whiteLeg.length) {
      const g = clean(this.whiteLeg), p = g.attributes.position!, uv = g.attributes.uv!
      for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) + p.getZ(i), p.getY(i) * 0.08)
      this.group.add(new THREE.Mesh(g, this.hullMat({ ...(this.whiteMat.userData.hull as HullOpt), windows: false })))
    }
    for (const { c, p, g, thr } of this.glows.values()) {
      if (!g.length) continue
      const m = glowMat(c, p)
      m.side = THREE.DoubleSide
      if (thr) this.addThr(m)
      this.group.add(new THREE.Mesh(clean(g), m))
    }
    if (this.tall.length) {
      const body = new THREE.Mesh(clean(this.tall), this.makeDark(true))
      body.userData.tall = true
      const m = patch(new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffc890).multiplyScalar(1.5), transparent: true }), { key: 'glow-fade', color: SKY_FADE })
      this.group.add(body, new THREE.Mesh(clean(this.tallGlow), m))
    }
    const kits = greebleKits()
    this.nur.forEach((l, i) => {
      if (!l.length) return
      // 大きい順に並べ、画面上で大きいものは詳細形状、小さいものは簡易形状で描く（updateLod）
      const size = (m: THREE.Matrix4) => Math.hypot(m.elements[4]!, m.elements[5]!, m.elements[6]!) + Math.hypot(m.elements[0]!, m.elements[1]!, m.elements[2]!)
      l.sort((a, b) => size(b) - size(a))
      const full = instanced(kits[i]!, this.darkMat, l), lite = instanced(liteKit(), this.darkMat, l)
      full.userData.full = l.length
      lite.userData.lite = true
      lite.count = 0
      this.lods.push({ full, lite, size: Float32Array.from(l, size), src: Float32Array.from(lite.instanceMatrix.array), lo: -1, hi: -1 })
      this.small.push(full, lite)
      this.group.add(full, lite)
    })
    if (this.rig.length) {
      const N = this.poses.length, sets = new Map<string, typeof this.rig>()
      for (const q of this.rig) { const k = `${q.c}_${q.p}_${q.tag}`; sets.set(k, [...(sets.get(k) ?? []), q]) }
      // 脚とファンは別メッシュにし、脚だけ当たり判定と影から外せるようにする
      const fans = new Set(this.fans.map(f => f.i)), dark = this.rig.filter(q => q.c === undefined && !q.white), white = this.rig.filter(q => q.white)
      const add = (l: typeof this.rig, m: THREE.Material, leg: boolean) => {
        if (!l.length) return
        const o = new THREE.Mesh(clean(l.map(q => q.g)), m)
        o.userData.rig = true; o.userData.leg = leg
        o.frustumCulled = false
        this.rigMeshes.push(o); this.group.add(o)
      }
      const part = (q: { g: THREE.BufferGeometry }) => q.g.attributes.part!.getX(0)
      const dm = this.makeDark(false, N)
      add(dark.filter(q => !fans.has(part(q))), dm, true)
      add(dark.filter(q => fans.has(part(q))), dm, false)
      // 白い外板の脚: 固定部と同じ割付で外板を張る
      for (const q of white) { const p = q.g.attributes.position!, uv = q.g.attributes.uv!; for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) + p.getZ(i), p.getY(i) * 0.08) }
      add(white, this.hullMat({ ...(this.whiteMat.userData.hull as HullOpt), windows: false }, N), true)
      sets.forEach((l) => {
        const { c, p, tag } = l[0]!
        if (c === undefined) return
        const m = patch(new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(p!) }), { key: `glow-rig${N}`, uniforms: { uPose: { value: this.poses } }, vertPars: rigPars(N), vertPre: RIG_POS })
        if (tag === 'thr') this.addThr(m)
        add(l, m, tag === 'leg')
      })
      this.seatLegs()
    }
    this.dark = []; this.white = []; this.whiteLeg = []; this.glows.clear(); this.rig = []
    this.markHot()
    return this
  }
  private addThr(m: THREE.MeshBasicMaterial) { this.thrMats.push({ m, base: m.color.clone() }); m.userData.base = m.color.clone() }
  /** 格納位置を決める: 接地盤がそのまま船底の蓋になる高さ */
  private seatLegs() {
    const rc = new THREE.Raycaster(), solid = this.group.children.filter(o => o instanceof THREE.Mesh && !(o instanceof THREE.InstancedMesh) && !o.userData.rig && !this.isEffect(o) && !(o.material instanceof THREE.MeshBasicMaterial))
    for (const l of this.legs) {
      const x = l.a[0] + l.r * 1.8, z = Math.sign(l.f[2]) * l.r * 3.6
      let y = l.a[1]
      for (const [dx, dz] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        rc.set(new THREE.Vector3(x + dx * l.r * 1.8, -500, z + dz * l.r * 1.8), new THREE.Vector3(0, 1, 0))
        const h = rc.intersectObjects(solid, false)[0]
        if (h) y = Math.min(y, h.point.y)
      }
      l.f1 = [x, y - l.r * 0.1, z]
      l.a1 = [l.a[0], Math.max(l.a[1], y + l.r * 5.2), l.a[2]]
    }
  }
  place(x: number, y: number, z: number, ry: number) {
    const g = this.group
    g.position.set(x, y, z); g.rotation.y = ry; g.scale.setScalar(this.scale)
    this.su.uS.value = this.scale
    g.updateMatrixWorld(true)
    this.ry = ry
    this.home.copy(g.matrixWorld)
    // 灯りのにじみは船と一緒に動くよう船ごとに持つ
    for (const [p, c, s, pw, b, t] of this.halos) (this.fields[t] ??= new GlowField()).add(p[0], p[1], p[2], c, s * this.scale, pw, b)
    for (const f of Object.values(this.fields)) { const o = f.build(); this.additive.push(o); g.add(o) }
    if (this.flight) { this.setThrust(0, 0); this.setHead(0) }
    return this
  }
  /** 太陽方向からの自己影を焼く（プリセット変更時のみ） */
  bakeShadow(r: THREE.WebGLRenderer, sun: THREE.Vector3) {
    const S = 2048
    const rt = this.shRT ??= (() => {
      const t = new THREE.WebGLRenderTarget(S, S, { depthTexture: new THREE.DepthTexture(S, S, THREE.UnsignedIntType), minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter })
      return t
    })()
    const R = this.radius * this.scale, cam = new THREE.OrthographicCamera(-R, R, R, -R, 1, R * 4)
    cam.layers.enableAll() // 展望ドームの中で隠している船体も影に入れる
    const c = this.group.position.clone()
    c.y += R * 0.1
    cam.position.copy(c).addScaledVector(sun, R * 2)
    cam.lookAt(c)
    cam.updateMatrixWorld()
    const proj = cam.projectionMatrix.clone() // 描画時に逆転深度へ書き換わる前の行列を使う
    this.su.uRev.value = r.capabilities.reversedDepthBuffer ? 1 : 0
    const sc = new THREE.Scene(), parent = this.group.parent
    sc.overrideMaterial = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide })
    const vis = this.additive.map(o => o.visible), rv = this.rooms.map(o => o.visible)
    this.additive.forEach(o => (o.visible = false))
    // 船内の部屋は描いていない間も、焼く影には入れる（乗ったときに影が変わらないように）
    this.rooms.forEach(o => (o.visible ||= !o.userData.ticker))
    // 影は停泊時の形で焼くので、格納中の脚は外す
    this.rigMeshes.forEach(o => (o.visible = !o.userData.leg || this.fold < 0.5))
    sc.add(this.group)
    this.su.uShMap.value = null
    r.setRenderTarget(rt); r.clear(); r.render(sc, cam); r.setRenderTarget(null)
    parent?.add(this.group)
    this.additive.forEach((o, i) => (o.visible = vis[i]!))
    this.rooms.forEach((o, i) => (o.visible = rv[i]!))
    this.rigMeshes.forEach(o => (o.visible = true))
    this.su.uShMap.value = rt.depthTexture
    this.su.uShBias.value = (16 * this.scale) / (R * 4)
    this.su.uShMat.value.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1)
      .multiply(proj).multiply(cam.matrixWorldInverse).multiply(this.group.matrixWorld)
  }
  private shRT?: THREE.WebGLRenderTarget
}

/** 取付面で隠れる底面を除いた箱 */
function openBox(x: number, y: number, z: number, w: number, h: number, d: number) {
  const g = new THREE.BoxGeometry(w, h, d).translate(x, y, z), i = Array.from(g.index!.array)
  i.splice(18, 6) // -Y 面
  g.setIndex(i)
  g.clearGroups()
  return g
}
const liteKit = () => mergeGeometries([openBox(0, 0.22, 0, 1, 0.44, 0.85), openBox(0.12, 0.6, 0.05, 0.45, 0.4, 0.42)])
let kitCache: THREE.BufferGeometry[] | null = null
function greebleKits() {
  if (kitCache) return kitCache
  const r = rng(99)
  const mk = (f: () => THREE.BufferGeometry[]) => mergeGeometries(f())
  const bx = openBox
  kitCache = [
    mk(() => [bx(0, 0.25, 0, 1, 0.5, 1), ...Array.from({ length: 4 }, () => bx((r() - 0.5) * 0.7, 0.5 + r() * 0.2, (r() - 0.5) * 0.7, 0.1 + r() * 0.3, 0.2 + r() * 0.6, 0.1 + r() * 0.3))]),
    mk(() => [bx(0, 0.2, 0, 1, 0.4, 0.6), bx(0.2, 0.5, 0, 0.5, 0.5, 0.4), new THREE.CylinderGeometry(0.12, 0.12, 1, 6, 1, true).rotateZ(Math.PI / 2).translate(0, 0.4, 0.4), new THREE.CylinderGeometry(0.08, 0.08, 1, 5, 1, true).rotateZ(Math.PI / 2).translate(0, 0.3, -0.42)]),
    mk(() => [new THREE.CylinderGeometry(0.4, 0.5, 0.5, 9).translate(0, 0.25, 0), new THREE.CylinderGeometry(0.25, 0.25, 0.9, 8).translate(0, 0.45, 0), bx(0.4, 0.2, 0.2, 0.4, 0.4, 0.2)]),
    mk(() => [...Array.from({ length: 5 }, (_, i) => bx(-0.4 + i * 0.2, 0.25 + (i % 2) * 0.1, 0, 0.12, 0.5 + (i % 2) * 0.2, 0.95)), bx(0, 0.1, 0, 1.05, 0.2, 0.8)]),
  ]
  return kitCache
}
