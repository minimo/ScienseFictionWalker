import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { patch, type GlowField } from './atmosphere'
import { POLYS, RECTS } from './buildings-data'
import { onTerminal } from './airport'
import { nearestRoad } from './roads'
import { townMaterial, wallSeed } from './facade'
import { surfaceY } from './terrain'
import type { House } from './town'
import { makeSupermarket, storeAt } from './supermarket'
import { pierConcrete, tkHouseMaterial, tkRoof } from './taketomi'
import { M4, hipRoofs, instanced, makeSigns, simpleMat, tileMaterial, type Sign } from './city'
import { SDF, VILLAGES, addCollider, bytes, inHoshinoya, inLineBand, inTkPortSite, inTkVillage, rng, taketomiW } from './world'

export type P2 = [number, number]
/** 窓のある壁 1 枚（または箱 1 つ）。s・f は townMaterial の aSeed・aFace */
export interface Part {
  m: THREE.Matrix4; s: [number, number, number, number]; f?: [number, number, number, number]
  /** 描画用の属性の中の位置。玄関とベランダの面は付属物を置くとき（town.ts）に決まるので、あとから書き込む */
  slot?: { a: THREE.InstancedBufferAttribute; i: number }
}
/** 玄関 [面, 柱間] とベランダの面を、壁の絵に伝える */
export function setFace(p: Part, door: number, bay: number, balcony: number) { const { a, i } = p.slot!; a.setXYZ(i, door, bay, balcony) }

/** 輪郭（x-z 平面で面積が正の向き）の各辺に壁を立てる。辺ごとの壁を返す（短すぎる辺は undefined） */
export function walls(g: P2[], y: number, h: number, s: Part['s'], out: Part[]) {
  return g.map(([ax, az], i): Part | undefined => {
    const [bx, bz] = g[(i + 1) % g.length]!, dx = bx - ax, dz = bz - az, L = Math.hypot(dx, dz)
    if (L < 0.05) return
    const ry = Math.atan2(dz, -dx), x = (ax + bx) / 2, z = (az + bz) / 2
    const part: Part = { m: M4(x, y, z, L, h, 1, ry), s, f: [0, 0, 8, i] }
    out.push(part)
    // 壁のすぐ内側に厚みを持たせて、走っても抜けないようにする
    addCollider(x - (dz / L) * 0.6, z + (dx / L) * 0.6, L, 1.2, ry)
    return part
  })
}
/** 輪郭を塞ぐ水平面 */
export function lid(g: P2[], y: number) {
  const v: number[] = []
  for (const f of THREE.ShapeUtils.triangulateShape(g.map(p => new THREE.Vector2(...p)), []))
    for (const k of [f[0]!, f[2]!, f[1]!]) v.push(g[k]![0], y, g[k]![1])
  const q = new THREE.BufferGeometry()
  q.setAttribute('position', new THREE.Float32BufferAttribute(v, 3))
  q.computeVertexNormals()
  return q
}
export const parts = (geo: THREE.BufferGeometry, mat: THREE.Material, l: Part[]) => {
  const q = geo.clone()
  const face = new THREE.InstancedBufferAttribute(new Float32Array(l.flatMap(p => p.f ?? [0, 0, 8, 0])), 4)
  q.setAttribute('aSeed', new THREE.InstancedBufferAttribute(new Float32Array(l.flatMap(p => p.s)), 4))
  q.setAttribute('aFace', face)
  l.forEach((p, i) => { p.slot = { a: face, i } })
  return instanced(q, mat, l.map(p => p.m), true)
}
/** 多角形の建物の陸屋根。防水の塗りに、水たまりの跡と黒ずみ */
const roofMaterial = () => patch(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92 }), {
  key: 'flatroof', lamps: true,
  color: `{ float n=vn(vWP.xz*.55), m=vn(vWP.xz*2.7), s=vn(vWP.xz*13.); vec3 c=mix(vec3(.30,.315,.29),vec3(.43,.42,.395),smoothstep(.3,.7,vn(vWP.xz*.021)))*(.84+.2*n+.12*(s-.5));
    diffuseColor.rgb=mix(c,vec3(.13,.13,.115),smoothstep(.5,.9,n*.55+m*.3+s*.15)*.6); }`,
})

/** 実際の輪郭による島じゅうの建物。視界の判定ができるよう区画ごとにまとめる */
export function makeBuildings(glow: GlowField) {
  const g = new THREE.Group(), r = rng(417), CHUNK = 2500
  /** 宅地の度合い（海岸距離と同じ格子）。建物から 1 格子ぶん広げる */
  const yards = new Float32Array(SDF.w * SDF.h)
  const yard = (x: number, z: number) => {
    const i = Math.round((x - SDF.x0) / SDF.s), j = Math.round((z - SDF.z0) / SDF.s)
    for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) yards[(j + b) * SDF.w + i + a]! += a || b ? 0.12 : 0.35
  }
  interface Chunk { box: Part[]; wall: Part[]; roof: THREE.BufferGeometry[]; hip: THREE.Matrix4[]; tkHip: THREE.Matrix4[]; foot: THREE.Matrix4[]; green: THREE.Matrix4[]; tk: THREE.Matrix4[] }
  const chunks = new Map<string, Chunk>()
  /** 星のや竹富島の敷地と竹富港の待合所・ゆがふ館、空港へ延びる高架と海岸通りの帯の建物は捨てる（乱数は同じだけ使って、ほかの建物の見た目を変えない） */
  const trash: Chunk = { box: [], wall: [], roof: [], hip: [], tkHip: [], foot: [], green: [], tk: [] }
  const at = (x: number, z: number) => {
    if (inHoshinoya(x, z) || inTkPortSite(x, z) || inLineBand(x, z, 10) || storeAt(x, z)) return trash
    const k = `${Math.floor(x / CHUNK)},${Math.floor(z / CHUNK)}`
    let c = chunks.get(k)
    if (!c) chunks.set(k, (c = { box: [], wall: [], roof: [], hip: [], tkHip: [], foot: [], green: [], tk: [] }))
    return c
  }
  /** 中層は窓の大きい外壁も混ぜる。shop は 1 階を店にする */
  const seed = (h: number, shop: boolean): Part['s'] => [wallSeed(r()), h > 12 && r() < 0.35 ? (r() < 0.5 ? 0.3 : 0.7) : r() < 0.55 ? 0.9 : r() < 0.75 ? 0.1 : 0.5, shop ? 1 : 0, 0]
  const signs: Sign[] = [], awn: THREE.Matrix4[] = [], houses: House[] = []
  const CORE = { x: 120, z: 330 } // 美崎町・大川・730 交差点のあたり
  const shopRoad = (x: number, z: number, reach: number) => (Math.hypot(x - CORE.x, z - CORE.z) < 750 ? nearestRoad(x, z, reach, 3) : null)
  /** 輪郭に沿って、描いている地形の面を調べる。壁は低い所 lo（0.5 m 埋める）から立て、床は一番高い所 hi より上に置く。
   *  間は基礎と擁壁になるので、斜面でも窓や戸が地面に埋まらない */
  const ground = (g: P2[]) => {
    let lo = Infinity, hi = -Infinity
    g.forEach(([ax, az], i) => {
      const [bx, bz] = g[(i + 1) % g.length]!, n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 4))
      for (let k = 0; k < n; k++) { const y = surfaceY(ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n); lo = Math.min(lo, y); hi = Math.max(hi, y) }
    })
    return { lo: lo - 0.5, hi }
  }
  /** 地面の一番高い所から 1 階の床までの高さ: 店はほぼ道の高さ、物置は低い土間、家は床下のある基礎 */
  const plinth = (h: number, shop: boolean) => (shop ? 0.15 : h < 3 ? 0.12 : 0.42)
  /** 竹富島の集落（保存地区）は平屋だけ、ほかも 2 階まで（島じゅうの乱数列をずらさないよう、乱数を使う判断は元の高さ h0 で行い、高さの揺らぎは位置で決める） */
  const tkHeight = (x: number, z: number, h: number, vil: boolean) => vil ? Math.min(h, 3.2 + 0.4 * (((Math.imul(x | 0, 73856093) ^ Math.imul(z | 0, 19349663)) >>> 0) % 997) / 997) : taketomiW(x, z) > 0.5 ? Math.min(h, 7) : h
  /** 赤瓦の割合（竹富島はほぼ全戸、集落は 3 割強、ほかは 2 割弱。実データがないので見立て） */
  const tiled = (x: number, z: number) => {
    const v = VILLAGES.find(v => Math.hypot(v.x - x, v.z - z) < 900)
    return !v ? 0.16 : v.name === '竹富島' ? 0.95 : 0.35
  }

  const R = new Int16Array(bytes(RECTS).buffer)
  for (let i = 0; i < R.length; i += 6) {
    const x = R[i]!, z = R[i + 1]!, w = R[i + 2]! / 10, d = R[i + 3]! / 10, ry = R[i + 4]! / 10000, kind = R[i + 5]! & 1
    const vil = inTkVillage(x, z) > 0.5, h0 = (R[i + 5]! >> 1) / 10, h = tkHeight(x, z, h0, vil)
    if (onTerminal(x, z)) continue
    const c = Math.cos(ry), s = Math.sin(ry), o = at(x, z), keep = o !== trash
    const road = kind || h < 3.5 ? null : shopRoad(x, z, Math.max(w, d) / 2 + 7)
    // アーケード沿いも 1 階は店（看板と庇はアーケード側で作る）
    const mall = !kind && h >= 3.5 && Math.hypot(x + 95, z - 245) < 85 && !!nearestRoad(x, z, Math.max(w, d) / 2 + 5, 6)
    const { lo, hi } = ground(([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([a, b]): P2 => [x + (a * w * c + b * d * s) / 2, z + (-a * w * s + b * d * c) / 2]))
    if (keep) addCollider(x, z, w, d, ry)
    const store = storeAt(x, z)
    if (store) { yard(x, z); g.add(makeSupermarket(store, ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([a, b]): P2 => [x + (a * w * c + b * d * s) / 2, z + (-a * w * s + b * d * c) / 2]), lo, hi, h, glow)) }
    if (!kind && keep) yard(x, z)
    const m = M4(x, lo, z, w, hi - lo + h, d, ry)
    if (kind) { o.green.push(m); continue }
    const s4 = seed(h0, !!road || mall), fl = hi + plinth(h, s4[2] > 0)
    s4[3] = fl - lo
    const part: Part = { m, s: s4 }, b: House = { x, z, w, d, ry, lo, hi, fl, h, s: s4, hip: false, cut: [part] }
    if (vil) { o.tk.push(M4(x, hi - 0.05, z, w, h + 0.05, d, ry)); if (hi - lo > 0.6) o.foot.push(M4(x, lo, z, w + 0.5, hi - lo + 0.02, d + 0.5, ry)) } // 竹富の集落は板張りの家。斜面では石積みの基壇に載せる
    else o.box.push(part)
    if (keep) houses.push(b)
    if (road) {
      // 道に面した側に庇と看板
      const lx = road.dx * c - road.dz * s, lz = road.dx * s + road.dz * c, side = Math.abs(lx) / w > Math.abs(lz) / d
      const n = side ? ry + (lx > 0 ? Math.PI / 2 : -Math.PI / 2) : ry + (lz > 0 ? 0 : Math.PI), dep = (side ? w : d) / 2, wid = side ? d : w
      b.side = n
      const on = (u: number, v: number, y: number, sx: number, sy: number, sz: number, a = 0) => M4(x + Math.cos(n) * u + Math.sin(n) * (dep + v), hi + y, z - Math.sin(n) * u + Math.cos(n) * (dep + v), sx, sy, sz, n + a)
      if (wid > 4 && r() < 0.6 && keep) awn.push(on(0, 0.55, 3.0, wid * 0.8, 0.12, 1.1))
      if (wid > 8 && h > 6 && r() < 0.45 && keep) signs.push({ m: on((r() - 0.5) * (wid - 7.5), 0.15, 4.6, 6.4, 1.6, 1), k: Math.floor(r() * 8) })
      if (h > 8 && r() < 0.5 && keep) signs.push({ m: on((r() < 0.5 ? -1 : 1) * (wid / 2 - 0.4), 0.8, 6, 1.1, 4, 1, Math.PI / 2), k: 8 + Math.floor(r() * 8) })
    }
    if ((h0 < 7.2 && Math.min(w, d) > 4.5 && Math.max(w, d) < 22 && r() < tiled(x, z)) || (vil && Math.min(w, d) > 2.8 && Math.max(w, d) < 22)) { b.hip = true; (vil ? o.tkHip : o.hip).push(vil ? tkRoof(x, z, w, d, ry, hi + h).m : M4(x, hi + h, z, w + 1.2, Math.min(w, d) * 0.27, d + 1.2, ry)) } // 竹富は軒が深く（表はアマハジ）、屋根も高い
    if (r() < 0.13 && keep) glow.add(x, hi + h, z, 0xffb060, 4, 0.8)
  }
  const Q = new Int16Array(bytes(POLYS).buffer)
  for (let i = 0; i < Q.length;) {
    const n = Q[i]!, x = Q[i + 2]!, z = Q[i + 3]!, h0 = (Q[i + 1]! >> 1) / 10, h = tkHeight(x, z, h0, inTkVillage(x, z) > 0.5), o = at(x, z)
    const p = Array.from({ length: n }, (_, k): P2 => [x + Q[i + 4 + k * 2]! / 10, z + Q[i + 5 + k * 2]! / 10])
    i += 4 + n * 2
    if (onTerminal(p.reduce((a, q) => a + q[0], 0) / n, p.reduce((a, q) => a + q[1], 0) / n)) continue
    if (o === trash) {
      seed(h0, h0 > 3.5 && !!shopRoad(x, z, 22))
      const store = storeAt(x, z)
      if (store) { yard(x, z); const { lo, hi } = ground(p); g.add(makeSupermarket(store, p, lo, hi, h, glow)) }
      continue
    }
    yard(x, z)
    const { lo, hi } = ground(p)
    const sd = seed(h0, h0 > 3.5 && !!shopRoad(x, z, 22)), fl = hi + plinth(h, sd[2] > 0)
    sd[3] = fl - lo
    const cut = walls(p, lo, hi - lo + h, sd, o.wall)
    houses.push({ x, z, w: 0, d: 0, ry: 0, lo, hi, fl, h, s: sd, hip: false, ring: p, cut })
    o.roof.push(lid(p, hi + h))
  }

  const fm = townMaterial(), tile = tileMaterial(), roof = roofMaterial(), vinyl = simpleMat(0xaab6b4, 0.5), tkm = tkHouseMaterial()
  const box = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), wall = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0), stone = pierConcrete()
  for (const c of chunks.values()) {
    if (c.box.length) g.add(parts(box, fm, c.box))
    if (c.wall.length) g.add(parts(wall, fm, c.wall))
    if (c.hip.length) g.add(hipRoofs(c.hip, tile, true))
    if (c.tkHip.length) g.add(hipRoofs(c.tkHip, tile, false))
    if (c.foot.length) g.add(instanced(box, stone, c.foot, true))
    if (c.green.length) g.add(instanced(box, vinyl, c.green, true))
    if (c.tk.length) g.add(instanced(box, tkm, c.tk, true))
    if (c.roof.length) { const m = new THREE.Mesh(mergeGeometries(c.roof), roof); m.receiveShadow = true; g.add(m) }
  }
  g.add(makeSigns(signs, glow), instanced(new THREE.BoxGeometry(1, 1, 1), simpleMat(0x4a2a20, 0.9), awn, true))
  const density = (x: number, z: number) => yards[Math.round((z - SDF.z0) / SDF.s) * SDF.w + Math.round((x - SDF.x0) / SDF.s)]!
  return { group: g, yards, density, houses }
}
