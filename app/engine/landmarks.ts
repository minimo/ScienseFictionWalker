import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { patch, type GlowField } from './atmosphere'
import { lid, parts, walls, type P2, type Part } from './buildings'
import { M4, facadeMaterial, glowMat, hipGeometry, instanced, paveMaterial, simpleMat, tileMaterial } from './city'
import { DOCK, DOCKS, PIER, QUAY, QUAY_RY, STREET_Y, addCollider, height, quaySouth } from './world'

// 主要施設。輪郭は OpenStreetMap、外観は公開写真を見て作ったもので、寸法は見立て。

const unit = new THREE.BoxGeometry(1, 1, 1)
/** 同じ材質の部品をまとめて 1 回で描く */
export class Kit {
  private m = new Map<THREE.Material, Map<THREE.BufferGeometry, THREE.Matrix4[]>>()
  put(mat: THREE.Material, m: THREE.Matrix4, geo: THREE.BufferGeometry = unit) {
    let g = this.m.get(mat)
    if (!g) this.m.set(mat, (g = new Map()))
    const l = g.get(geo)
    if (l) l.push(m)
    else g.set(geo, [m])
  }
  build() { return [...this.m].flatMap(([mat, g]) => [...g].map(([geo, l]) => instanced(geo, mat, l, true))) }
}
/** 向き ry の局所座標（u = 幅方向、v = 奥行き方向）で部品を置く */
export const frame = (cx: number, cz: number, ry: number) => {
  const c = Math.cos(ry), s = Math.sin(ry)
  const at = (u: number, v: number): P2 => [cx + u * c + v * s, cz - u * s + v * c]
  const M = (u: number, y: number, v: number, w: number, h: number, d: number, a = 0, rx = 0, rz = 0) => { const [x, z] = at(u, v); return M4(x, y, z, w, h, d, ry + a, rx, rz) }
  return { at, M, ry }
}
export function textTexture(text: string, w: number, h: number, bg: string, fg: string, size: number) {
  const c = document.createElement('canvas')
  c.width = w; c.height = h
  const g = c.getContext('2d')!
  g.fillStyle = bg; g.fillRect(0, 0, w, h)
  g.fillStyle = fg; g.textAlign = 'center'; g.textBaseline = 'middle'
  g.font = `800 ${size}px "Hiragino Sans","Noto Sans JP",sans-serif`
  g.fillText(text, w / 2, h / 2 + size * 0.04, w * 0.96)
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 8
  return t
}
export const textMat = (t: THREE.Texture) => patch(new THREE.MeshStandardMaterial({ map: t, roughness: 0.7 }), { key: 'board', lamps: true })
export const board = (g: THREE.Group, mat: THREE.Material, m: THREE.Matrix4) => { const o = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat); o.applyMatrix4(m); g.add(o) }

const CREAM = 0xe2ccb2, BLUE = 0x1f6fc4

// ---- 離島ターミナル ----
/** 実際の建物の輪郭 */
const TERMINAL: P2[] = [[93, -42], [98, -5], [99, -3], [144, -9], [165, -14], [188, -16], [231, -22], [225, -61], [199, -57], [197, -60], [193, -61], [189, -60], [186, -58], [184, -55], [178, -54], [177, -62], [165, -60], [109, -52], [110, -44]]
const signedArea = (g: P2[]) => g.reduce((s, p, i) => { const q = g[(i + 1) % g.length]!; return s + p[0] * q[1] - q[0] * p[1] }, 0)
/** x = c で切り、sign 側を残す */
const clip = (g: P2[], c: number, sign: number) => g.flatMap((a, i): P2[] => {
  const b = g[(i + 1) % g.length]!, ia = (a[0] - c) * sign >= 0, ib = (b[0] - c) * sign >= 0
  const cut: P2[] = ia !== ib ? [[c, a[1] + ((b[1] - a[1]) * (c - a[0])) / (b[0] - a[0])]] : []
  return ia ? [a, ...cut] : cut
})

export function makeTerminal(glow: GlowField) {
  const g = new THREE.Group(), k = new Kit(), glass: Part[] = [], Y = STREET_Y, H = 4.8, HALL = 8
  const cream = simpleMat(CREAM, 0.85), white = simpleMat(0xd9d6cc, 0.7), green = simpleMat(0x3f7a52, 0.9), tile = tileMaterial(), blue = simpleMat(BLUE, 0.45), steel = simpleMat(0x8a8d90, 0.45, 0.5), dark = simpleMat(0x3a2f26, 0.8), hip = hipGeometry()
  const ring = signedArea(TERMINAL) > 0 ? TERMINAL : [...TERMINAL].reverse()
  const RY = Math.atan2(19, 132), { at, M } = frame(162, -34, RY)

  // 平屋の本体（中央は街と海を結ぶ通路。ここは実際にも人の通り道）
  const shell: Part[] = []
  for (const s of [-1, 1]) {
    const w = clip(ring, PIER.x + s * HALL, s)
    walls(w, Y, H, [0, 0, 0, 0], shell)
    // 壁から少し浮かせてガラスの出入口と窓を入れる
    w.forEach(([ax, az], i) => {
      const [bx, bz] = w[(i + 1) % w.length]!, dx = bx - ax, dz = bz - az, L = Math.hypot(dx, dz), n = Math.floor(L / 8.5)
      for (let q = 0; q < n; q++) {
        const t = (q + 0.5) / n, big = q % 3 !== 2
        glass.push({ m: M4(ax + dx * t + (dz / L) * 0.07, Y, az + dz * t - (dx / L) * 0.07, big ? 5.6 : 3, 3.6, 1, Math.atan2(dz, -dx)), s: [0.31 + (q % 5) * 0.13, 0.7, 1, 0] })
      }
    })
  }
  for (const p of shell) k.put(cream, p.m.clone().multiply(M4(0, 0.5, -0.1, 1, 1, 0.2)))
  const under = simpleMat(0xb7b2a4, 0.8)
  under.side = THREE.DoubleSide
  g.add(new THREE.Mesh(lid(ring, Y + H), under))
  g.add(parts(new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0), facadeMaterial(), glass))

  // 中央棟: 一段高い平屋根。緑の防水と立ち上がり
  const C = { u: 14, v: -5, w: 66, d: 23, h: 4.6 }
  k.put(cream, M(C.u, Y + H + C.h / 2, C.v, C.w, C.h, C.d))
  k.put(green, M(C.u, Y + H + C.h + 0.03, C.v, C.w - 0.8, 0.06, C.d - 0.8))
  for (const s of [-1, 1]) {
    k.put(cream, M(C.u, Y + H + C.h + 0.35, C.v + s * (C.d / 2 - 0.2), C.w, 0.8, 0.4)); k.put(cream, M(C.u + s * (C.w / 2 - 0.2), Y + H + C.h + 0.35, C.v, 0.4, 0.8, C.d))
    for (let q = 0; q < 12; q++) k.put(dark, M(C.u - C.w / 2 + 3 + q * 5.45, Y + H + 2.9, C.v + s * (C.d / 2 + 0.02), 3.8, 1.3, 0.08))
  }
  // 海側の屋上テラスの日除け
  for (let q = 0; q < 12; q++) k.put(white, M(C.u - 20 + q * 2.2, Y + H + C.h + 3, C.v - 5, 0.25, 0.3, 10))
  for (const u of [-20, -8, 4]) for (const v of [-9.5, -0.5]) k.put(white, M(C.u + u, Y + H + C.h + 1.5, C.v + v, 0.35, 3, 0.35))

  // 東西の棟の赤瓦と、海側の小庇
  for (const [u, v, w, d, h] of [[-43, 0, 46, 37, 5.4], [57, 0, 19, 37, 4.2]] as const) { k.put(tile, M(u, Y + H, v, w, h, d), hip); k.put(white, M(u, Y + H - 0.05, v, w + 0.2, 0.35, d + 0.2)) }
  for (let q = 0; q < 5; q++) k.put(tile, M(-8 + q * 11, Y + H - 0.2, -19.5, 10, 1.7, 6.5), hip)

  // 車寄せ: 丸柱、白い梁に紺の文字、赤瓦
  const P = frame(161, -6.5, RY), col = new THREE.CylinderGeometry(0.42, 0.42, 1, 20)
  for (let q = 0; q < 6; q++) {
    const u = -17 + q * 6.8
    k.put(white, P.M(u, Y + 2.25, 6.4, 1, 4.5, 1), col)
    const [x, z] = P.at(u, 6.4)
    addCollider(x, z, 0.8, 0.8)
  }
  k.put(white, P.M(0, Y + 5.1, 0, 40, 1.2, 15)); k.put(tile, P.M(0, Y + 5.7, 0, 38.5, 4.6, 14), hip)
  // 棟の上の飾り（シーサーを思わせる小さな塊）
  for (const u of [-11, 11]) k.put(simpleMat(0x8a3a22, 0.9), P.M(u, Y + 8.4, 0, 0.7, 1, 0.7))
  const name = textMat(textTexture('石垣港離島ターミナル', 1024, 96, '#dedbd1', '#1c3470', 74))
  board(g, name, P.M(0, Y + 5.1, 7.56, 13, 1.1, 1))
  board(g, name, M(C.u, Y + H + 1.2, C.v - C.d / 2 - 0.05, 17, 1.5, 1, Math.PI))
  for (let q = 0; q < 5; q++) { const [x, z] = P.at(-14 + q * 7, 2); glow.add(x, Y + 4.3, z, 0xffe6c0, 5, 1) }
  for (let z = -18; z > -58; z -= 10) glow.add(PIER.x, Y + H - 0.4, z, 0xffe0b0, 6, 1.2)
  // 前庭の青い街灯
  for (const u of [-58, -38, 34, 54]) { k.put(blue, P.M(u, Y + 3.4, 5, 0.22, 6.8, 0.22)); k.put(white, P.M(u, Y + 6.85, 5, 0.9, 0.16, 0.9)); const [x, z] = P.at(u, 5); glow.add(x, Y + 6.7, z, 0xfff0d8, 7, 1.3); addCollider(x, z, 0.3, 0.3) }

  // ---- 岸壁と、半円アーチの通路 ----
  const arc = new THREE.CylinderGeometry(1, 1, 1, 18, 1, true, -Math.PI / 2, Math.PI).rotateX(-Math.PI / 2).rotateY(Math.PI / 2) // 幅 2・高さ 1・長さ 1（局所 x 方向）
  const film = simpleMat(0xc3c7c6, 0.35, 0.2, 'simple'), art = [0x2e8fb0, 0x3d8f5e, 0xc98a3c].map(c => simpleMat(c, 0.4))
  film.side = THREE.DoubleSide
  for (const a of art) a.side = THREE.DoubleSide
  const E = frame(160, quaySouth(160) + 4.6, QUAY_RY)
  for (let u = -78; u < 96; u += 3) {
    k.put((u + 78) % 24 === 12 ? art[((u + 78) / 24 | 0) % 3]! : film, E.M(u + 1.5, Y + 3, 0, 2.98, 1.1, 2.2), arc)
    if ((u + 78) % 6 === 0) for (const v of [-2, 2]) {
      const [x, z] = E.at(u, v)
      // 連絡船への通路と浮桟橋の入口には柱を立てない
      if (Math.abs(x - PIER.x) < PIER.w || DOCKS.some(d => Math.abs(x - d.x) < DOCK.gw / 2 + 0.6)) continue
      k.put(steel, E.M(u, Y + 1.5, v, 0.12, 3, 0.12)); addCollider(x, z, 0.15, 0.15)
    }
    if ((u + 78) % 12 === 0) { const [x, z] = E.at(u, 0); glow.add(x, Y + 3.2, z, 0xfff0d0, 4, 0.9) }
  }

  // ---- 浮桟橋 ----
  const pole = new THREE.CylinderGeometry(1, 1, 1, 20), deckMat = paveMaterial(), conc = simpleMat(0x6d6a64, 0.95)
  for (const [n, d] of DOCKS.entries()) {
    // u = 岸壁に沿う向き、v = 陸向き。沖へは v が負
    const D = frame(d.x, quaySouth(d.x), QUAY_RY), { gang, len, w, gw } = DOCK, mid = -(gang + len / 2)
    k.put(deckMat, D.M(0, Y - 0.35, mid, w, 0.7, len)); k.put(conc, D.M(0, 1.3, mid, w - 0.3, 4.6, len - 0.4)); k.put(deckMat, D.M(0, Y - 0.2, -gang / 2 + 0.5, gw, 0.38, gang + 1.2))
    for (const s of [-1, 1]) { k.put(blue, D.M(s * gw / 2, Y + 1.05, -gang / 2, 0.1, 0.1, gang)); k.put(blue, D.M(s * gw / 2, Y + 0.55, -gang / 2, 0.08, 0.08, gang)); k.put(blue, D.M(s * gw / 2, Y - 0.6, -gang / 2, 0.35, 0.9, gang)) }
    // 屋根
    k.put(tile, D.M(0, Y + 3.5, mid, w - 0.6, 2.1, len - 5), hip); k.put(tile, D.M(0, Y + 3.3, -gang / 2, gw + 1.4, 1.3, gang - 0.5), hip)
    k.put(dark, D.M(0, Y + 3.4, mid, w - 0.8, 0.24, len - 5.2)); k.put(dark, D.M(0, Y + 3.2, -gang / 2, gw + 1.2, 0.2, gang - 0.7))
    for (const s of [-1, 1]) {
      for (let q = 0; q < 6; q++) { const v = mid - len / 2 + 4 + q * ((len - 8) / 5); k.put(dark, D.M(s * (w / 2 - 1.3), Y + 1.7, v, 0.26, 3.4, 0.26)); const [x, z] = D.at(s * (w / 2 - 1.3), v); addCollider(x, z, 0.3, 0.3) }
      for (const v of [-1, -gang + 1]) k.put(dark, D.M(s * (gw / 2 + 0.25), Y + 1.6, v, 0.2, 3.2, 0.2))
      for (let q = 0; q < 6; q++) k.put(conc, D.M(s * (w / 2 + 0.12), 3.2, mid - 15 + q * 6, 0.3, 0.7, 1.4)) // 防舷材
    }
    // 浮桟橋を留める青い門型の杭
    for (const v of [-gang - 1.6, -gang - len + 1.6]) {
      for (const s of [-1, 1]) { k.put(conc, D.M(s * (w / 2 + 1.5), -1, v, 2.3, 13, 2.3)); k.put(blue, D.M(s * (w / 2 + 1.5), 8, v, 0.85, 7, 0.85), pole) }
      k.put(blue, D.M(0, 10.9, v, 0.6, w + 3, 0.6, 0, 0, Math.PI / 2), pole)
    }
    for (let q = 0; q < 4; q++) { const [x, z] = D.at(0, mid - 14 + q * 9); glow.add(x, Y + 3.2, z, 0xfff0d0, 5, 1) }
    // 高速船（架空の塗色）
    if (n !== 2) ferry(k, D.M, (n % 2 ? -1 : 1) * (w / 2 + 3.4), mid + 1, [0x1d4f9c, 0xc8372d, 0x1d4f9c, 0x1e8a86, 0xd0742a][n]!)
  }

  // 岸壁: 実際の形の台
  const q = QUAY.map(([x, z]): P2 => [x, z]), skirt: number[] = []
  q.forEach(([ax, az], i) => { const [bx, bz] = q[(i + 1) % q.length]!; skirt.push(ax, -6, az, ax, 3.99, az, bx, 3.99, bz, ax, -6, az, bx, 3.99, bz, bx, -6, bz) })
  const side = new THREE.BufferGeometry()
  side.setAttribute('position', new THREE.Float32BufferAttribute(skirt, 3))
  side.computeVertexNormals()
  const sideMat = simpleMat(0x57534e, 0.95)
  sideMat.side = THREE.DoubleSide
  const deck = new THREE.Mesh(lid(q, 3.99), deckMat) // 桟橋の床と重なるのでわずかに下げる
  deck.receiveShadow = true
  g.add(new THREE.Mesh(side, sideMat), deck, ...k.build())
  return g
}

let hullGeo: THREE.BufferGeometry | undefined, cabinGeo: THREE.BufferGeometry | undefined
/** 高速船（約 26m）。船首は沖（局所 -v）へ向ける */
function ferry(k: Kit, M: ReturnType<typeof frame>['M'], u: number, v: number, color: number) {
  // 平面形を上下に積む: x = 幅、y = 船首方向
  const slab = (w: number, aft: number, fore: number, tip: number, y: number, h: number) => {
    const s = new THREE.Shape()
    s.moveTo(-w / 2, aft); s.lineTo(w / 2, aft); s.lineTo(w / 2, fore); s.quadraticCurveTo(w / 2 * 0.9, (fore + tip) / 2 + 1, 0, tip); s.quadraticCurveTo(-w / 2 * 0.9, (fore + tip) / 2 + 1, -w / 2, fore)
    return new THREE.ExtrudeGeometry(s, { depth: h, bevelEnabled: false }).rotateX(-Math.PI / 2).translate(0, y, 0)
  }
  hullGeo ??= mergeGeometries([slab(5.4, -13, 5, 12.4, -0.9, 1.7)])
  cabinGeo ??= mergeGeometries([slab(5.6, -13, 5, 13.2, 0.8, 0.9), slab(4.7, -11, 4, 8.6, 1.7, 1.9), slab(3.6, -4, 2, 4.6, 3.6, 1.6)])
  const white = (ferryMats.white ??= simpleMat(0xbfc1c1, 0.4)), glass = (ferryMats.glass ??= simpleMat(0x0c1218, 0.12, 0.3))
  k.put(simpleMat(color, 0.4), M(u, 0, v, 1, 1, 1), hullGeo); k.put(white, M(u, 0, v, 1, 1, 1), cabinGeo)
  k.put(glass, M(u, 2.75, v + 3.6, 4.78, 0.8, 14)); k.put(glass, M(u, 4.6, v + 0.4, 3.68, 0.7, 4.4)); k.put(white, M(u, 6.4, v + 2, 0.12, 2.6, 0.12)); k.put(white, M(u, 6.2, v + 2, 2, 0.1, 0.1))
}
const ferryMats: { white?: THREE.Material; glass?: THREE.Material } = {}

// ---- バスターミナル ----
/** 乗り場の輪郭（OpenStreetMap の bus_station） */
const BUS_YARD: P2[] = [[53.3, 83.8], [51.8, 89.4], [40.4, 91.2], [41.5, 102.7], [-16.2, 111.9], [-30, 94.7], [-27.4, 89.6], [52.8, 77.1]]

export function makeBusTerminal(glow: GlowField) {
  const g = new THREE.Group(), k = new Kit(), Y = height(72, 86), W = 20.3, D = 19, H = 11.4, F1 = 3.9
  const conc = simpleMat(0xa19c92, 0.95), cream = simpleMat(0xe4d0b4, 0.85), yellow = simpleMat(0xc9a94e, 0.8), dark = simpleMat(0x2a211b, 0.4), white = simpleMat(0xd6d4cc, 0.7)
  // u = 西向き、v = 北向き。乗り場は東（-u）、バルコニーは北（+v）の面
  const RY = Math.atan2(3.2, 20.1), { at, M } = frame(71.95, 86.1, RY)
  // 1 階は乗り場側を奥へ引っ込め、2・3 階を載せる
  k.put(conc, M(1.6, Y + F1 / 2, 0, W - 3.4, F1, D - 0.6)); k.put(conc, M(0, Y + (F1 + H) / 2, 0, W - 0.8, H - F1, D - 0.8))
  { const [x, z] = at(1.6, 0); addCollider(x, z, W - 3.4, D - 0.6, RY) }

  // 外壁 1 面: 両端が隅へ向かって尖って立ち上がる。arches は 1 階の五角形の開口の数
  const face = (w: number, arches: number, y0: number) => {
    const s = new THREE.Shape(), h = w / 2
    s.moveTo(-h, y0); s.lineTo(h, y0); s.lineTo(h, H + 3.8); s.lineTo(h - 4.4, H + 0.9); s.lineTo(h - 4.4, H + 0.2); s.lineTo(-h + 4.4, H + 0.2); s.lineTo(-h + 4.4, H + 0.9); s.lineTo(-h, H + 3.8)
    if (arches) {
      const p = (w - 3) / arches
      for (let i = 0; i < arches; i++) { const c = -w / 2 + 1.5 + p * (i + 0.5), a = p / 2 - 0.45, q = new THREE.Path(); q.moveTo(c - a, 0.02); q.lineTo(c - a, 2.5); q.lineTo(c, 3.5); q.lineTo(c + a, 2.5); q.lineTo(c + a, 0.02); s.holes.push(q) }
    }
    return new THREE.ExtrudeGeometry(s, { depth: 0.5, bevelEnabled: false }).translate(0, 0, -0.5)
  }
  k.put(conc, M(-W / 2, Y, 0, 1, 1, 1, -Math.PI / 2), face(D, 4, 0)); k.put(conc, M(W / 2, Y, 0, 1, 1, 1, Math.PI / 2), face(D, 0, 0))
  const long = face(W, 0, 0)
  k.put(conc, M(0, Y, D / 2, 1, 1, 1), long); k.put(conc, M(0, Y, -D / 2, 1, 1, 1, Math.PI), long)
  for (let i = 0; i <= 4; i++) { const [x, z] = at(-W / 2 + 0.25, -D / 2 + 1.5 + (i * (D - 3)) / 4); addCollider(x, z, 0.5, 0.9, RY) }

  // 隅のクリーム色の柱と山形模様、色付きの小窓
  const penta = new THREE.ExtrudeGeometry(new THREE.Shape([[-1.25, 0], [1.25, 0], [1.25, H + 0.4], [0, H + 2.4], [-1.25, H + 0.4]].map(p => new THREE.Vector2(p[0], p[1]))), { depth: 0.14, bevelEnabled: false })
  const chev = new THREE.ExtrudeGeometry(new THREE.Shape([[-0.7, 0], [0, 0.8], [0.7, 0], [0.7, 0.55], [0, 1.35], [-0.7, 0.55]].map(p => new THREE.Vector2(p[0], p[1]))), { depth: 0.06, bevelEnabled: false })
  const dots = [0x8c2a2a, 0x24508c, 0x2f2a26].map(c => simpleMat(c, 0.5))
  for (const [a, w, d] of [[-Math.PI / 2, D, W], [Math.PI / 2, D, W], [0, W, D], [Math.PI, W, D]] as const) for (const s of [-1, 1]) {
    // 面の局所座標（t = 面に沿う、n = 外向き）を建物の座標へ
    const on = (t: number, y: number, n: number, sx = 1, sy = 1, sz = 1) => M(t * Math.cos(a) + n * Math.sin(a), Y + y, -t * Math.sin(a) + n * Math.cos(a), sx, sy, sz, a)
    const t = s * (w / 2 - 1.3), n = d / 2 + 0.01
    k.put(cream, on(t, 0, n), penta); k.put(yellow, on(t, 4, n + 0.16, 1.1, 6.2, 0.05))
    for (const y of [8.2, 9.5]) k.put(yellow, on(t, y, n + 0.14), chev)
    for (let q = 0; q < 6; q++) k.put(dots[q % 3]!, on(s * (w / 2 - 3), 5 + (q % 3) * 0.75 + (q > 2 ? 3.8 : 0), n + 0.02, 0.35, 0.4, 0.06))
  }

  // 窓（夜は室内の灯りが見える）
  const win: Part[] = [], pane = (u: number, y: number, v: number, w: number, h: number, a: number, s: number) => win.push({ m: M(u, Y + y, v, w, h, 1, a), s: [s, 0.3, 0, 0] })
  for (const [e, a] of [[-1, -Math.PI / 2], [1, Math.PI / 2]] as const) for (const y of [4.9, 8.4]) for (const [t, w] of [[-4.6, 2.4], [0, 5], [4.6, 2.4]] as const) {
    pane(e * (W / 2 + 0.03), y, t, w, 2.2, a, 0.2 + y * 0.05 + t * 0.03)
    k.put(conc, M(e * (W / 2 + 0.12), Y + 7.6, t + (w + 1) / 2, 0.5, 7.6, 0.5))
  }
  for (const y of [4.9, 8.4]) for (const t of [-5, 0, 5]) pane(t, y, -D / 2 - 0.03, 3.4, 2.2, Math.PI, 0.4 + t * 0.05)
  win.push({ m: M(-0.1 - W / 2 + 3.25, Y, 0, D - 4, 3.6, 1, -Math.PI / 2), s: [0.62, 0.7, 1, 0] }) // 乗り場の奥の待合室
  // 北面のバルコニーと横断幕
  for (const y of [F1, F1 + 3.7, H]) k.put(conc, M(0, Y + y, D / 2 + 1, W - 6, 0.3, 2))
  for (let q = 0; q < 5; q++) k.put(conc, M(-W / 2 + 3.4 + q * ((W - 6.8) / 4), Y + (F1 + H) / 2, D / 2 + 1.8, 0.45, H - F1, 0.45))
  for (const y of [F1 + 0.6, F1 + 4.3]) { k.put(conc, M(0, Y + y, D / 2 + 1.92, W - 6, 0.9, 0.14)); for (const t of [-4, 0, 4]) pane(t, y + 0.2, D / 2 + 0.03, 3, 2, 0, 0.5 + t * 0.04) }
  const bn = (t: string, y: number) => board(g, textMat(textTexture(t, 1024, 96, '#d9b93c', '#22356e', 62)), M(0, Y + y, D / 2 + 2.06, W - 6, 1.05, 1))
  bn('空港線　川平・米原方面　のりば', H - 0.55); bn('島めぐり　定期観光バス', F1 + 3.35)
  board(g, textMat(textTexture('バスターミナル', 640, 96, '#d6d4cc', '#22356e', 72)), M(-W / 2 - 0.1, Y + 4.25, 0, 6.2, 0.75, 1, -Math.PI / 2))
  g.add(parts(new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0), facadeMaterial(), win))
  for (let q = 0; q < 4; q++) { const [x, z] = at(-W / 2 + 1.6, -6 + q * 4); glow.add(x, Y + 3.3, z, 0xfff0d0, 4, 1) }

  // 乗り場: 実際の輪郭の屋根（柱と高さは見立て）
  const yard = signedArea(BUS_YARD) > 0 ? BUS_YARD : [...BUS_YARD].reverse(), y0 = Math.max(...yard.map(p => height(...p))), T = y0 + 4.6
  const roofMat = simpleMat(0xa9a69e, 0.9), floor = simpleMat(0x3c3c3b, 0.9)
  roofMat.side = THREE.DoubleSide
  floor.polygonOffset = true; floor.polygonOffsetFactor = floor.polygonOffsetUnits = -2
  // 建物のまわりまで続く舗装（範囲は見立て）
  const apron: P2[] = [[-28, 86.5], [88, 68], [92, 101], [-14, 117], [-29, 95]]
  const top = new THREE.Mesh(lid(yard, T + 0.45), roofMat), slab = new THREE.Mesh(lid(yard, T), roofMat), ground = new THREE.Mesh(lid(apron, y0 + 0.05), floor)
  top.castShadow = ground.receiveShadow = true
  g.add(top, slab, ground)
  yard.forEach(([ax, az], i) => {
    const [bx, bz] = yard[(i + 1) % yard.length]!, dx = bx - ax, dz = bz - az, L = Math.hypot(dx, dz), a = Math.atan2(dz, -dx), n = Math.floor(L / 11)
    k.put(white, M4((ax + bx) / 2, T + 0.22, (az + bz) / 2, L, 0.5, 0.16, a))
    for (let q = 0; q < n; q++) {
      const t = (q + 0.5) / n, x = ax + dx * t - (dz / L) * 0.7, z = az + dz * t + (dx / L) * 0.7
      k.put(conc, M4(x, y0 + 2.3, z, 0.45, 4.6, 0.45, a)); addCollider(x, z, 0.45, 0.45, a)
    }
  })
  // バス（単色の架空の塗り）と区画線。11m の柱間に 2 台ずつ
  const B = frame(8, 95, Math.atan2(9.2, 57.7)), bays = [-26, -20.5, -15, -9.5, -4, 1.5, 7, 12.5, 18, 23.5]
  bays.forEach((u, i) => {
    k.put(white, B.M(u - 2.75, y0 + 0.06, 1.5, 0.12, 0.06, 11))
    if (i % 5 === 3) return
    bus(k, B.M, u, y0 + 0.05, 1.2, [0x2a78c8, 0x4fae3c, 0xd77aa0, 0xdfe0dc, 0xb8322c][i % 5]!)
    const [x, z] = B.at(u, 1.2)
    addCollider(x, z, 2.6, 10.6, Math.atan2(9.2, 57.7))
  })
  for (let q = 0; q < 6; q++) { const [x, z] = B.at(-25 + q * 10, 2); glow.add(x, T - 0.2, z, 0xf4f0e0, 6, 1.1) }
  k.put(dark, M(0, Y + H + 0.25, 0, W - 1.2, 0.05, D - 1.2))
  g.add(...k.build())
  return g
}

let wheel: THREE.BufferGeometry | undefined
/** 路線バス（10.5m）。前は道路側（局所 -v） */
function bus(k: Kit, M: ReturnType<typeof frame>['M'], u: number, y: number, v: number, color: number) {
  wheel ??= new THREE.CylinderGeometry(0.48, 0.48, 0.3, 20).rotateZ(Math.PI / 2)
  const m = busMats
  m.white ??= simpleMat(0xdcdcd8, 0.4); m.glass ??= simpleMat(0x0c1116, 0.1, 0.3); m.tire ??= simpleMat(0x0a0a0b, 0.9); m.lamp ??= glowMat(0xfff2dc, 1.5)
  k.put(simpleMat(color, 0.4), M(u, y + 1.75, v, 2.48, 2.5, 10.5)); k.put(m.white, M(u, y + 0.75, v, 2.5, 0.5, 10.52)); k.put(m.white, M(u, y + 3.05, v + 0.6, 1.7, 0.25, 4))
  for (const s of [-1, 1]) { for (let q = 0; q < 6; q++) k.put(m.glass, M(u + s * 1.245, y + 2.15, v - 4.1 + q * 1.65, 0.04, 1.05, 1.5)); for (const w of [-2.9, 2.7]) k.put(m.tire, M(u + s * 1.12, y + 0.48, v + w, 1, 1, 1), wheel); k.put(m.lamp, M(u + s * 0.9, y + 0.85, v - 5.28, 0.35, 0.18, 0.04)) }
  k.put(m.glass, M(u, y + 2.0, v - 5.26, 2.3, 1.5, 0.04)); k.put(m.glass, M(u, y + 2.3, v + 5.26, 2, 0.9, 0.04))
}
const busMats: { white?: THREE.Material; glass?: THREE.Material; tire?: THREE.Material; lamp?: THREE.Material } = {}
