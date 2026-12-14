import * as THREE from 'three'
import { ROADS } from './roads-data'
import { BLVD, BLVD_LINE, SDF, TOWN, blocked, bytes, coast, height, inTkVillage, inTown, rng, shore } from './world'

// 実際の道路網。描画は地面のシェーダーが行い（地形にそのまま沿う）、街灯・車・歩行者も同じ線分を使う。
/** 種別ごとの車道の半幅（実測値がないため見立て）。0 国道・主要道 1 県道 2 一般道 3 生活道路 4 構内路 5 農道 6 歩道 */
const HALF = [4.8, 4.3, 3.4, 2.4, 1.8, 1.5, 0.9]

export interface Seg { ax: number; az: number; bx: number; bz: number; len: number; hw: number; type: number; way: number; /** 道の始点からの距離 */ u: number; a: number; b: number; /** 海岸通り（市街の外の区間） */ trunk?: boolean }
export const segs: Seg[] = []
/** 節点ごとの、そこに集まる線分 */
const nodes: number[][] = []
/** 海岸通りとトラムの帯か（ここには実際の道路を描かない） */
export const onStrip = (x: number, z: number) => inTown(x) && z - shore(x) < 62

{
  const D = new Int16Array(bytes(ROADS).buffer), id = new Map<string, number>()
  const node = (x: number, z: number) => {
    const k = `${Math.round(x * 10)},${Math.round(z * 10)}`
    let n = id.get(k)
    if (n === undefined) { n = nodes.length; id.set(k, n); nodes.push([]) }
    return n
  }
  for (let i = 0, way = 0; i < D.length; way++) {
    const n = D[i]!, type = D[i + 1]!, x = D[i + 2]!, z = D[i + 3]!
    let u = 0
    for (let k = 1; k < n; k++) {
      const p = i + 4 + k * 2, ax = x + D[p - 2]! / 10, az = z + D[p - 1]! / 10, bx = x + D[p]! / 10, bz = z + D[p + 1]! / 10, len = Math.hypot(bx - ax, bz - az)
      if (len > 0.05 && coast(ax, az) > 0 && coast(bx, bz) > 0) {
        const a = node(ax, az), b = node(bx, bz)
        nodes[a]!.push(segs.length); nodes[b]!.push(segs.length)
        segs.push({ ax, az, bx, bz, len, hw: HALF[type]!, type, way, u, a, b })
      }
      u += len
    }
    i += 4 + n * 2
  }
  // 海岸通りの、市街の外の区間（浜崎の先の曲がり角と、真栄里から空港まで）。両端は実際の交差点の節点につながる
  const B = BLVD_LINE, way = 100000
  let prev = -1
  for (let i = 0; i < B.length; i++) {
    const p = B[i]!
    if (!p.net) { prev = -1; continue }
    if (prev >= 0 && (p.r - B[prev]!.r >= 8 || i === B.length - 1 || !B[i + 1]?.net)) {
      const q = B[prev]!, len = Math.hypot(p.x - q.x, p.z - q.z)
      if (len > 0.05) {
        const a = node(q.x, q.z), b = node(p.x, p.z)
        nodes[a]!.push(segs.length); nodes[b]!.push(segs.length)
        segs.push({ ax: q.x, az: q.z, bx: p.x, bz: p.z, len, hw: BLVD.hw * (p.k + q.k) / 2, type: 0, way, u: q.r, a, b, trunk: true })
      }
      prev = i
    } else if (prev < 0) prev = i
  }
}

// ---- 格子への登録（CPU・GPU 共用） ----
export const RG = { x0: SDF.x0, z0: SDF.z0, s: 32, w: Math.ceil((SDF.w * SDF.s) / 32), h: Math.ceil((SDF.h * SDF.s) / 32) }
/** 路肩・歩道として線分の外側に描く幅 */
const VERGE = 2.6
const cells: (number[] | undefined)[] = new Array(RG.w * RG.h)
const distTo = (s: Seg, x: number, z: number) => {
  const t = Math.min(1, Math.max(0, ((x - s.ax) * (s.bx - s.ax) + (z - s.az) * (s.bz - s.az)) / (s.len * s.len)))
  return Math.hypot(x - s.ax - (s.bx - s.ax) * t, z - s.az - (s.bz - s.az) * t)
}
segs.forEach((s, k) => {
  const r = s.hw + VERGE + 1, f = (v: number, o: number) => Math.floor((v - o) / RG.s)
  for (let j = f(Math.min(s.az, s.bz) - r, RG.z0); j <= f(Math.max(s.az, s.bz) + r, RG.z0); j++)
    for (let i = f(Math.min(s.ax, s.bx) - r, RG.x0); i <= f(Math.max(s.ax, s.bx) + r, RG.x0); i++) {
      if (distTo(s, RG.x0 + (i + 0.5) * RG.s, RG.z0 + (j + 0.5) * RG.s) > r + RG.s * 0.7072) continue
      const c = j * RG.w + i
      ;(cells[c] ??= []).push(k)
    }
})
const MAX = 24
const cellAt = (x: number, z: number) => cells[Math.floor((z - RG.z0) / RG.s) * RG.w + Math.floor((x - RG.x0) / RG.s)]
/** 車道の縁までの距離（車道の中は負）。近くに道がなければ 9 */
export const roadGap = (x: number, z: number) => (cellAt(x, z) ?? []).reduce((m, k) => Math.min(m, distTo(segs[k]!, x, z) - segs[k]!.hw), 9)
/** 半径 R 以内で最も縁の近い、種別 maxType 以下の道 */
export function nearestRoad(x: number, z: number, R: number, maxType: number) {
  let best: { s: Seg; gap: number; dx: number; dz: number } | null = null
  const seen = new Set<number>()
  for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) for (const k of cellAt(x + i * RG.s, z + j * RG.s) ?? []) {
    if (seen.has(k)) continue
    seen.add(k)
    const s = segs[k]!
    if (s.type > maxType) continue
    const t = Math.min(1, Math.max(0, ((x - s.ax) * (s.bx - s.ax) + (z - s.az) * (s.bz - s.az)) / (s.len * s.len)))
    const dx = s.ax + (s.bx - s.ax) * t - x, dz = s.az + (s.bz - s.az) * t - z, gap = Math.hypot(dx, dz) - s.hw
    if (gap < R && (!best || gap < best.gap)) best = { s, gap, dx, dz }
  }
  return best
}

const tex = (d: Float32Array | Uint16Array, w: number, h: number, f: THREE.PixelFormat, t: THREE.TextureDataType) => {
  const q = new THREE.DataTexture(d, w, h, f, t)
  q.needsUpdate = true
  return q
}
/** grid = 格子ごとの (先頭, 本数)、list = 線分 1 本につき 2 テクセル */
export function makeRoadTextures() {
  const g = new Float32Array(RG.w * RG.h * 2), l: number[] = []
  cells.forEach((c, i) => {
    if (!c) return
    // 多すぎる格子では細い道から省く
    const v = [...c].sort((a, b) => segs[a]!.type - segs[b]!.type).slice(0, MAX)
    g[i * 2] = l.length / 8; g[i * 2 + 1] = v.length
    for (const k of v) { const s = segs[k]!; l.push(s.ax, s.az, s.bx, s.bz, s.hw, s.type, s.u, s.way) }
  })
  const W = 2048, H = Math.ceil(l.length / 4 / W), a = new Float32Array(W * H * 4)
  a.set(l)
  return { grid: tex(g, RG.w, RG.h, THREE.RGFormat, THREE.FloatType), list: tex(a, W, H, THREE.RGBAFormat, THREE.FloatType) }
}
/** 地面シェーダー用: 最寄りの道。x = 縁までの距離、y = ほかの道の縁までの距離、z = 中心線からの横距離、w = 道なりの距離 */
export const ROAD_GLSL = /* glsl */ `
uniform sampler2D uRoadG,uRoadL;
/** 最寄りの道の中心線からの横の距離（道の向きの左が正。海岸通りでは北が正） */
float rdLat;
vec4 road(vec2 p,out float hw,out float type){
  vec4 o=vec4(3.,3.,0.,0.); hw=0.; type=9.; float way=-1.; rdLat=0.;
  ivec2 c=ivec2(floor((p-vec2(${RG.x0}.,${RG.z0}.))/${RG.s}.));
  if(c.x<0||c.y<0||c.x>=${RG.w}||c.y>=${RG.h}) return o;
  vec2 g=texelFetch(uRoadG,c,0).rg; int k0=int(g.x)*2, n=int(g.y);
  for(int i=0;i<n;i++){
    int k=k0+i*2; vec4 s=texelFetch(uRoadL,ivec2(k%2048,k/2048),0), q=texelFetch(uRoadL,ivec2((k+1)%2048,(k+1)/2048),0);
    vec2 e=s.zw-s.xy, v=p-s.xy; float L=length(e), t=clamp(dot(v,e)/(L*L),0.,1.), d=length(v-e*t), sd=d-q.x;
    if(sd<o.x){ if(q.w!=way) o.y=min(o.y,o.x); o.x=sd; o.z=d; o.w=q.z+t*L; hw=q.x; type=q.y; way=q.w; rdLat=(v.x*e.y-v.y*e.x)/L; }
    else if(q.w!=way) o.y=min(o.y,sd);
  }
  return o;
}`

// ---- 街灯 ----
export interface Lamp { x: number; y: number; z: number; ry: number }
export const REACH = 3.8
/** 街灯の柱を伴わない灯り（アーケードなど。施設側が追加する） */
export const EXTRA_LAMPS: { x: number; y: number; z: number }[] = []
/** 宅地の道沿いに街灯を置く。灯りの位置は 1 格子 1 灯のテクスチャにも書き、地面や壁を照らすのに使う */
export function placeLamps(density: (x: number, z: number) => number) {
  const l: Lamp[] = [], t = new Uint16Array(RG.w * RG.h * 4), used = new Set<number>(), H = THREE.DataUtils.toHalfFloat
  for (const { x, y, z } of EXTRA_LAMPS) {
    const i = Math.floor((x - RG.x0) / RG.s), j = Math.floor((z - RG.z0) / RG.s), c = j * RG.w + i
    if (used.has(c)) continue
    used.add(c)
    t.set([H(x - RG.x0 - i * RG.s), H(y), H(z - RG.z0 - j * RG.s), H(1)], c * 4)
  }
  for (const s of segs) {
    if (s.type > 3) continue
    // 海岸通りは市街と同じく海側の歩道に 32 m ごと
    const gap = s.trunk ? 32 : s.type < 2 ? 30 : 36, ux = (s.bx - s.ax) / s.len, uz = (s.bz - s.az) / s.len
    for (let q = Math.ceil(s.u / gap); q * gap < s.u + s.len; q++) {
      const t0 = q * gap - s.u, sd = s.trunk ? -1 : q % 2 ? 1 : -1, o = s.hw + 0.8
      const x = s.ax + ux * t0 + uz * sd * o, z = s.az + uz * t0 - ux * sd * o
      if ((!s.trunk && density(x, z) < (s.type < 2 ? 0.3 : 0.75)) || onStrip(x, z) || roadGap(x, z) < 0.4 || blocked(x, z, 0.35) || inTkVillage(x, z) > 0.3) continue // 竹富の集落に街灯はない
      const ry = Math.atan2(-uz * sd, ux * sd), lx = x + Math.sin(ry) * REACH, lz = z + Math.cos(ry) * REACH
      const i = Math.floor((lx - RG.x0) / RG.s), j = Math.floor((lz - RG.z0) / RG.s), c = j * RG.w + i
      if (used.has(c)) continue
      used.add(c)
      const y = height(x, z)
      l.push({ x, y, z, ry })
      t.set([H(lx - RG.x0 - i * RG.s), H(y + 8.6), H(lz - RG.z0 - j * RG.s), H(1)], c * 4)
    }
  }
  return { lamps: l, texture: tex(t, RG.w, RG.h, THREE.RGBAFormat, THREE.HalfFloatType) }
}

// ---- 道路網の上を動くもの ----
const town = (s: Seg) => [[s.ax, s.az], [s.bx, s.bz]].every(([x, z]) => x! > -3000 && x! < 2300 && z! < 3000 && !onStrip(x!, z!))
/** 市街の道路。車は生活道路まで、人は歩道も含む */
const nets = { car: segs.map(s => s.type <= 3 && town(s) && !s.trunk), walk: segs.map(s => s.type !== 5 && town(s) && !s.trunk) }
export class Mover {
  x = 0; z = 0; /** 進行方位（+Z から +X へ） */ a = 0
  private s: number; private t: number; private d: 1 | -1
  /** off: 進行方向の左への偏り */
  constructor(private r: () => number, private net: 'car' | 'walk', readonly v: number, private off: (s: Seg) => number, center: { x: number; z: number; r: number }) {
    const ok = nets[net]
    let k = 0
    for (let i = 0; i < 4000; i++) {
      k = Math.floor(r() * segs.length)
      const s = segs[k]!
      if (ok[k] && s.len > 8 && Math.hypot(s.ax - center.x, s.az - center.z) < center.r * (0.15 + r())) break
    }
    this.s = k; this.t = r() * segs[k]!.len; this.d = r() < 0.5 ? 1 : -1
    this.step(0, true)
  }
  step(dt: number, snap = false) {
    this.t += this.v * dt
    let s = segs[this.s]!
    for (let i = 0; i < 4 && this.t > s.len; i++) {
      this.t -= s.len
      const n = this.d > 0 ? s.b : s.a, hx = ((s.bx - s.ax) / s.len) * this.d, hz = ((s.bz - s.az) / s.len) * this.d
      // 直進を優先しつつ、ときどき曲がる。行き止まりは引き返す
      let best = -1, score = -9, dir: 1 | -1 = 1
      for (const k of nodes[n]!) {
        if (k === this.s || !nets[this.net][k]) continue
        const q = segs[k]!, e = q.a === n ? 1 : -1, c = (((q.bx - q.ax) * hx + (q.bz - q.az) * hz) / q.len) * e + this.r() * 1.3 - q.type * 0.12
        if (c > score) { score = c; best = k; dir = e }
      }
      if (best < 0) this.d = this.d > 0 ? -1 : 1
      else { this.s = best; this.d = dir }
      s = segs[this.s]!
    }
    const hx = ((s.bx - s.ax) / s.len) * this.d, hz = ((s.bz - s.az) / s.len) * this.d, o = this.off(s), f = this.d > 0 ? this.t / s.len : 1 - this.t / s.len
    const tx = s.ax + (s.bx - s.ax) * f + hz * o, tz = s.az + (s.bz - s.az) * f - hx * o
    if (snap) { this.x = tx; this.z = tz; this.a = Math.atan2(hx, hz); return }
    // 曲がり角は滑らかに追従させる
    const k = 1 - Math.exp(-dt * 3.5)
    this.x += (tx - this.x) * k; this.z += (tz - this.z) * k
    const da = Math.atan2(hx, hz) - this.a
    this.a += Math.atan2(Math.sin(da), Math.cos(da)) * k
  }
}

/** 道端の駐車位置 */
export function parkingSpots(n: number) {
  const r = rng(808), l: { x: number; z: number; a: number }[] = []
  for (let i = 0; i < n * 60 && l.length < n; i++) {
    const s = segs[Math.floor(r() * segs.length)]!
    if (s.type < 2 || s.type > 4 || s.len < 12 || !town(s)) continue
    const t = 0.15 + r() * 0.7, hx = (s.bx - s.ax) / s.len, hz = (s.bz - s.az) / s.len, sd = r() < 0.5 ? 1 : -1, o = s.hw + 1.15
    const x = s.ax + (s.bx - s.ax) * t + hz * o * sd, z = s.az + (s.bz - s.az) * t - hx * o * sd
    if (blocked(x, z, 2.5) || roadGap(x, z) < 0.9 || roadGap(x + hx * 2.5, z + hz * 2.5) < 0.9 || roadGap(x - hx * 2.5, z - hz * 2.5) < 0.9) continue
    if (l.some(p => Math.hypot(p.x - x, p.z - z) < 6)) continue
    l.push({ x, z, a: Math.atan2(hx * sd, hz * sd) })
  }
  return l
}
/** 市街の奥行き（地名の表示に使う） */
export const isDowntown = (x: number, z: number) => x > TOWN.x0 && x < 1500 && z < 2100
