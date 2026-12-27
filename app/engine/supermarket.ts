import * as THREE from 'three'
import { patch, type GlowField } from './atmosphere'
import { lid, parts, walls, type P2, type Part } from './buildings'
import { M4, instanced, simpleMat } from './city'
import { proc } from './crossing'
import { Kit, frame, textTexture } from './landmarks'
import { nearestRoad, roadGap } from './roads'
import { townMaterial } from './facade'
import { NO_TREES, PARKED, addCollider, blocked, height, rng } from './world'

// 石垣島のスーパーマーケット。位置と輪郭は OpenStreetMap（店名の付いた点・輪郭と、その場所の建物）、
// サンエー石垣シティは住所（真栄里 301-1、和風亭の隣）から OSM の建物を当てた。外観は郊外型の平屋の店の見立てで、
// 看板は店名の文字だけ（各社のロゴや色は使わない）

export interface Store {
  /** 正面の看板 */ name: string
  /** 道ばたの柱の看板 */ short: string
  /** OSM の建物の基準点（buildings-data の x, z） */ x: number; z: number
  /** 看板の地と文字、帯の色 */ bg: string; fg: string; band: number
}
export const STORES: Store[] = [
  { name: 'サンエー石垣シティ', short: 'サンエー', x: -2576, z: 4, bg: '#f4f2ec', fg: '#b3261e', band: 0xd8d4c8 },
  { name: 'マックスバリュ やいま店', short: 'マックスバリュ', x: -2454, z: -124, bg: '#f4f2ec', fg: '#2a3f8f', band: 0xc9cdd4 },
  { name: 'マックスバリュ 石垣店', short: 'マックスバリュ', x: -1341, z: -147, bg: '#f4f2ec', fg: '#2a3f8f', band: 0xc9cdd4 },
  { name: 'タウンプラザかねひで', short: 'かねひで', x: -1263, z: 28, bg: '#f4f2ec', fg: '#1d6b3a', band: 0xd2d6cc },
  { name: 'マックスバリュ', short: 'マックスバリュ', x: 986, z: 1182, bg: '#f4f2ec', fg: '#2a3f8f', band: 0xc9cdd4 },
  { name: 'ゆらてぃく市場', short: 'JA ゆらてぃく市場', x: 298, z: 476, bg: '#2f6b35', fg: '#f6f3e8', band: 0x9a7a52 },
]
/** 建物の基準点がスーパーの建物か */
/** 作った店の正面（入口の前の中央と、外向きの向き）。視点の案内に使う */
export const FRONTS: { name: string; x: number; z: number; ry: number; depth: number }[] = []
if (import.meta.dev) (globalThis as { __fronts?: typeof FRONTS }).__fronts = FRONTS
export const storeAt = (x: number, z: number) => STORES.find(s => Math.abs(s.x - x) < 1.5 && Math.abs(s.z - z) < 1.5)

/** 夜は文字と地が光る看板 */
const signMat = (t: THREE.Texture) => patch(new THREE.MeshStandardMaterial({ map: t, roughness: 0.5 }), { key: 'smsign', lamps: true, emis: 'totalEmissiveRadiance+=sampledDiffuseColor.rgb*mix(.03,.95,uNight);' })
const plane = new THREE.PlaneGeometry(1, 1), ub = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0)

/** 輪郭 ring（面積が正の向き）、地面の低い所 lo と高い所 hi、地面からの高さ h */
export function makeSupermarket(st: Store, ring: P2[], lo: number, hi: number, h: number, glow: GlowField) {
  const g = new THREE.Group(), k = new Kit(), r = rng(Math.abs(st.x * 31 + st.z))
  const H = Math.min(8, Math.max(6.6, h)), top = hi + H
  // 外壁: 目地の入った白い押出成形セメント板に、雨だれの筋
  const wallMat = proc('smwall', 0.88, '', `{ vec3 n=abs(normalize(cross(dFdx(vWP),dFdy(vWP)))); float a=n.z>n.x?vWP.x:vWP.z;
    float d=abs(fract(a/.9+.5)-.5)*.9, fw=fwidth(a), st=vn(vec2(a*3.1,vWP.y*.16))*.6+vn(vec2(a*9.,vWP.y*.4))*.4;
    vec3 c=vec3(.70,.69,.66)*(.92+.1*vn(vec2(a,vWP.y)*1.3))*(1.-.3*(1.-smoothstep(.008,.02+fw,d)));
    diffuseColor.rgb=mix(c,c*vec3(.6,.58,.54),smoothstep(.6,.86,st)*.8*step(n.y,.6)); }`)
  const band = simpleMat(st.band, 0.6), roof = simpleMat(0x86837c, 0.95), alu = simpleMat(0xb9bcbe, 0.4, 0.4), grey = simpleMat(0x9a9c9a, 0.7)
  const asphalt = simpleMat(0x37383a, 0.93), paint = simpleMat(0xb8b7b0, 0.85), walk = simpleMat(0x8f8c85, 0.92), dark = simpleMat(0x2c2e30, 0.6)
  const shutter = simpleMat(0x8d918f, 0.55, 0.2), unit = simpleMat(0xd8d8d2, 0.6), cart = simpleMat(0x8e9496, 0.5, 0.4)
  for (const m of [asphalt, paint, walk]) { m.polygonOffset = true; m.polygonOffsetFactor = m.polygonOffsetUnits = m === paint ? -4 : -2 }

  // ---- 箱 ----
  const wl: Part[] = []
  walls(ring, lo, top - lo, [0, 0, 0, 0], wl)
  g.add(instanced(new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0), wallMat, wl.map(p => p.m), true))
  const rm = new THREE.Mesh(lid(ring, top), roof); rm.receiveShadow = true; g.add(rm)
  // 上の縁を回る帯（パラペット）
  ring.forEach(([ax, az], i) => {
    const [bx, bz] = ring[(i + 1) % ring.length]!, L = Math.hypot(bx - ax, bz - az)
    if (L < 0.3) return
    const ry = Math.atan2(bz - az, -(bx - ax)), nx = (bz - az) / L, nz = -(bx - ax) / L
    k.put(band, M4((ax + bx) / 2 + nx * 0.1, top - 1.1, (az + bz) / 2 + nz * 0.1, L + 0.2, 1.9, 0.3, ry), ub)
  })

  // ---- 正面: 駐車場を広く取れる長い辺（同じくらいなら道に近い方） ----
  /** 辺 i の外側の局所座標と、建物や道にぶつからずに空いている奥行き */
  const side = (i: number) => {
    const [ax, az] = ring[i]!, [bx, bz] = ring[(i + 1) % ring.length]!, L = Math.hypot(bx - ax, bz - az)
    const F = frame((ax + bx) / 2, (az + bz) / 2, Math.atan2((bz - az) / L, -(bx - ax) / L)), lotW = Math.min(L + 10, 90)
    const clear = (v: number) => [-0.5, -0.25, 0, 0.25, 0.5].every(t => { const [x, z] = F.at(t * lotW, v); return !blocked(x, z, 1.2) && roadGap(x, z) > 1 })
    let D = 5
    while (D < 48 && clear(D + 1)) D += 1
    return { F, L, lotW, D }
  }
  let best = { i: 0, s: -Infinity }
  ring.forEach(([ax, az], i) => {
    const [bx, bz] = ring[(i + 1) % ring.length]!
    if (Math.hypot(bx - ax, bz - az) < 12) return
    const o = side(i), q = nearestRoad(...o.F.at(0, o.D + 2), 30, 9)
    const s = Math.min(o.D, 36) + (q ? 8 - q.gap * 0.2 : 0) + o.L * 0.1
    if (s > best.s) best = { i, s }
  })
  const { F, L, lotW, D } = side(best.i)
  FRONTS.push({ name: st.name, x: F.at(0, 0)[0], z: F.at(0, 0)[1], ry: F.ry, depth: D })
  const gy = (u: number, v: number) => height(...F.at(u, v))
  const y0 = Math.max(gy(0, 1), lo + 0.3) + 0.12 // 店の床
  const box = (m: THREE.Material, u: number, y: number, v: number, w: number, hh: number, d: number) => k.put(m, F.M(u, y, v, w, hh, d), ub)

  // 入口のガラス面と風除室、庇
  const GW = Math.min(20, L * 0.42), gu = (r() - 0.5) * (L - GW - 6) * 0.5
  const glass: Part[] = []
  for (let n = Math.max(2, Math.round(GW / 3.4)), i = 0; i < n; i++) glass.push({ m: F.M(gu - GW / 2 + ((i + 0.5) * GW) / n, y0, 0.05, GW / n, 3.1, 1), s: [r(), 0.7, 1, 0] })
  for (let u = -GW / 2; u <= GW / 2 + 0.01; u += GW / Math.max(2, Math.round(GW / 3.4))) box(alu, gu + u, y0, 0.12, 0.09, 3.1, 0.1)
  box(alu, gu, y0 + 3.05, 0.12, GW, 0.12, 0.12)
  // 風除室（自動ドアの小さな張り出し）
  const vu = gu + (r() < 0.5 ? -1 : 1) * GW * 0.25
  for (const s of [-1, 1]) glass.push({ m: F.M(vu + s * 2.3, y0, 1.25, 2.5, 2.6, 1, (s * Math.PI) / 2), s: [r(), 0.7, 1, 0] })
  glass.push({ m: F.M(vu, y0, 2.5, 4.6, 2.6, 1), s: [r(), 0.7, 1, 0] })
  box(alu, vu, y0 + 2.6, 1.25, 4.8, 0.3, 2.6); box(dark, vu, y0 - 0.02, 1.4, 1.6, 0.03, 0.4) // 足拭きマット
  // 庇（両端に柱、下面に照明）
  const CW = GW + 5, CD = 4.6
  box(band, gu, y0 + 3.45, CD / 2, CW, 0.45, CD); box(grey, gu, y0 + 3.42, CD / 2, CW - 0.2, 0.04, CD - 0.2)
  for (const s of [-1, 1]) { box(alu, gu + s * (CW / 2 - 0.3), gy(gu + s * (CW / 2 - 0.3), CD - 0.3) - 0.2, CD - 0.3, 0.3, y0 + 3.45 - gy(gu + s * (CW / 2 - 0.3), CD - 0.3) + 0.2, 0.3); addCollider(...F.at(gu + s * (CW / 2 - 0.3), CD - 0.3), 0.4, 0.4, F.ry) }
  for (let u = -CW / 2 + 2; u < CW / 2 - 1; u += 3.5) { const [x, z] = F.at(gu + u, CD / 2); glow.add(x, y0 + 3.3, z, 0xfff2dc, 5, 0.8) }
  // 正面の大きな看板（庇の上から帯にかけて）
  const SW = Math.min(L * 0.55, 26), SH = SW / 6.4
  const sm = signMat(textTexture(st.name, 1024, 160, st.bg, st.fg, 112))
  const sb = new THREE.Mesh(plane, sm); sb.applyMatrix4(F.M(gu, Math.max(top - 1.1, y0 + 3.9 + SH / 2), 0.42, SW, SH, 1)); g.add(sb)
  box(grey, gu, Math.max(top - 1.1, y0 + 3.9 + SH / 2) - SH / 2 - 0.08, 0.3, SW + 0.3, SH + 0.16, 0.2)
  { const [x, z] = F.at(gu, 3); glow.add(x, top - 1, z, st.fg === '#f6f3e8' ? 0xd8f0d0 : 0xfff6ea, 9, 0.6) }
  // ほかの壁の小さな出入口と、搬入口のシャッター
  ring.forEach(([px, pz], i) => {
    if (i === best.i) return
    const [qx, qz] = ring[(i + 1) % ring.length]!, l = Math.hypot(qx - px, qz - pz)
    if (l < 14 || r() < 0.4) return
    const ex = (qz - pz) / l, ez = -(qx - px) / l, ry = Math.atan2(ex, ez), t = 0.3 + r() * 0.4, x = px + (qx - px) * t + ex * 0.06, z = pz + (qz - pz) * t + ez * 0.06
    const y = Math.max(height(x, z), lo + 0.3)
    for (let n = 0; n < 2; n++) k.put(shutter, M4(x + Math.cos(ry) * n * 4.2, y, z - Math.sin(ry) * n * 4.2, 3.6, 3.8, 0.12, ry), ub)
  })

  // ---- 屋上の室外機と冷凍機 ----
  const cx = ring.reduce((a, p) => a + p[0], 0) / ring.length, cz = ring.reduce((a, p) => a + p[1], 0) / ring.length
  const inside = (x: number, z: number) => ring.reduce((c, [px, pz], i) => { const [qx, qz] = ring[(i + 1) % ring.length]!; return pz > z !== qz > z && x < px + ((qx - px) * (z - pz)) / (qz - pz) ? !c : c }, false)
  const R = frame(cx, cz, F.ry)
  for (let i = 0; i < 14; i++) {
    const u = (r() - 0.5) * L * 0.7, v = -4 - r() * 18, [x, z] = R.at(u, v)
    if (!inside(x, z) || !inside(...R.at(u + 2, v + 2)) || !inside(...R.at(u - 2, v - 2))) continue
    if (i < 3) k.put(grey, R.M(u, top, v, 3.2, 2, 2.2), ub)
    else for (let j = 0; j < 3; j++) k.put(unit, R.M(u + j * 1.05, top, v, 0.95, 1.25, 0.8), ub)
  }

  // ---- 店先の歩道と駐車場 ----
  const drape = (m: THREE.Material, u0: number, u1: number, v0: number, v1: number, dy: number) => {
    const nu = Math.max(1, Math.ceil((u1 - u0) / 4)), nv = Math.max(1, Math.ceil((v1 - v0) / 4)), p: number[] = [], ix: number[] = []
    for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) { const u = u0 + ((u1 - u0) * i) / nu, v = v0 + ((v1 - v0) * j) / nv, [x, z] = F.at(u, v); p.push(x, Math.max(height(x, z), v < 4.8 ? y0 - 0.1 : -1e9) + dy, z) }
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { const a = j * (nu + 1) + i, b = a + 1, c = a + nu + 1, d = c + 1; ix.push(a, c, b, b, c, d) }
    const q = new THREE.BufferGeometry(); q.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); q.setIndex(ix); q.computeVertexNormals()
    const o = new THREE.Mesh(q, m); o.receiveShadow = true; g.add(o)
  }
  drape(walk, -L / 2, L / 2, 0, Math.min(D, 4.8), 0.06)
  if (D > 12) {
    drape(asphalt, -lotW / 2, lotW / 2, 4.8, D, 0.04)
    // 2 列 1 組（頭合わせ）と通路 6 m。建物の前は 6 m の通路
    for (let v = 4.8 + 6 + 2.5, row = 0; v + 2.5 < D; v += row % 2 ? 11 : 5, row++) for (let u = -lotW / 2 + 1.3; u < lotW / 2 - 1.2; u += 2.6) {
      const [x, z] = F.at(u, v)
      if (blocked(x, z, 2.4) || roadGap(x, z) < 3) continue
      for (const s of [-1.3, 1.3]) k.put(paint, F.M(u + s, gy(u + s, v) + 0.045, v, 0.1, 0.03, 4.8), ub)
      if (r() < 0.62) PARKED.push({ x, z, a: F.ry + (row % 2 ? 0 : Math.PI) })
    }
    // 通路の矢印と停止線の代わりに、通路の中央線
    for (let u = -lotW / 2 + 2; u < lotW / 2 - 2; u += 4) k.put(paint, F.M(u, gy(u, 7.8) + 0.045, 7.8, 2, 0.03, 0.12), ub)
    // 道ばたの柱の看板
    const pu = (r() < 0.5 ? -1 : 1) * (lotW / 2 - 2), pv = D - 1.2, py = gy(pu, pv), [px, pz] = F.at(pu, pv)
    if (!blocked(px, pz, 1)) {
      box(grey, pu, py, pv, 0.45, 8.4, 0.45); addCollider(px, pz, 0.6, 0.6, F.ry)
      box(alu, pu, py + 8.2, pv, 5.2, 2.6, 0.7)
      const pm = signMat(textTexture(st.short, 512, 256, st.bg, st.fg, st.short.length > 8 ? 62 : 96))
      for (const s of [-1, 1]) { const o = new THREE.Mesh(plane, pm); o.applyMatrix4(F.M(pu, py + 9.5, pv + s * 0.36, 5, 2.4, 1, s > 0 ? 0 : Math.PI)); g.add(o) }
      glow.add(px, py + 9.5, pz, 0xfff6ea, 6, 0.6)
    }
    // 外灯
    for (const u of [-lotW / 4, lotW / 4]) { const v = (D + 10) / 2, [x, z] = F.at(u, v); if (blocked(x, z, 1)) continue; box(grey, u, gy(u, v), v, 0.18, 7.5, 0.18); box(alu, u, gy(u, v) + 7.4, v, 0.5, 0.2, 1.1); glow.add(x, gy(u, v) + 7.2, z, 0xfff0d8, 14, 0.7) }
  }
  NO_TREES.push({ x: F.at(0, D / 2)[0], z: F.at(0, D / 2)[1], r: Math.max(lotW, D) / 2 + 4 })
  // カート置き場
  {
    const u = gu + (vu > gu ? -1 : 1) * (GW / 2 - 1.5), v = 3.6
    box(alu, u, y0 + 2.3, v, 2.6, 0.08, 1.8)
    for (const s of [-0.6, 0.6]) box(cart, u + s, y0, v, 0.55, 0.95, 1.4 + r() * 0.8)
  }
  g.add(parts(new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0), townMaterial(true), glass))
  for (const m of k.build()) { if (m.material === paint) m.castShadow = false; g.add(m) }
  return g
}
