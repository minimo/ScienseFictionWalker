import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { patch, type GlowField } from './atmosphere'
import { lid, parts, type P2, type Part } from './buildings'
import { glowMat, simpleMat } from './city'
import { townMaterial } from './facade'
import { coralMat, proc } from './crossing'
import { Kit, board, frame, textMat, textTexture } from './landmarks'
import { EXTRA_LAMPS } from './roads'
import { CROWD, MARKET, MARKET_STAIR as ST, NO_TREES, STREET_Y as Y, addCollider, blocked, rng } from './world'

// 公設市場と、それを挟む 2 本のアーケード。市場の輪郭と通りの位置は OpenStreetMap、外観は公開写真を見て作ったもの。
// 通りの中心線は両側の建物のすき間の中央へ寄せた（scripts/build-island.py の WAY_FIX と同じ値）。
const LANES: P2[][] = [
  [[-43.8, 284.2], [-95.2, 217.5], [-127.3, 176.5]],
  [[-77.8, 313.4], [-104, 276.8], [-120.9, 252], [-145.6, 212]],
]
const SPAN = 5, COL = 2.5

const GOODS = [0xc8372d, 0xe0a02a, 0x3f9a3c, 0x2d74b8, 0xe6e2d4, 0xd8699a, 0x7a3c86, 0xe07a2c]
const mats = new Map<number, THREE.Material>()
const col = (c: number) => { let m = mats.get(c); if (!m) mats.set(c, (m = simpleMat(c, 0.7))); return m }
/** 段ボールや籠に載せた品物の台（幅 w × 奥行き d） */
function stall(k: Kit, M: ReturnType<typeof frame>['M'], u: number, v: number, w: number, d: number, r: () => number) {
  for (let a = 0.3; a < w; a += 0.62) for (let b = 0.3; b < d; b += 0.62) {
    const h = 0.42 + (1 - b / d) * 0.4 + r() * 0.08, x = u - w / 2 + a, z = v - d / 2 + (d - b), c = GOODS[Math.floor(r() * 8)]!
    k.put(col(r() < 0.6 ? 0x8d6a42 : r() < 0.5 ? 0xd8a21e : 0x2e7f46), M(x, Y + h / 2, z, 0.56, h, 0.56))
    // 籠ごとに、丸い果物・袋・箱のどれかを 3 × 3 で並べる
    const kind = r()
    for (let q = 0; q < 9; q++) {
      const gx = x + ((q % 3) - 1) * 0.165, gz = z + (Math.floor(q / 3) - 1) * 0.165, m = col(r() < 0.82 ? c : GOODS[Math.floor(r() * 8)]!)
      if (kind < 0.4) k.put(m, M(gx, Y + h + 0.05, gz, 0.085, 0.08, 0.085), ball)
      else if (kind < 0.7) k.put(m, M(gx, Y + h + 0.07, gz, 0.15, 0.05, 0.13, r(), 0.5))
      else k.put(m, M(gx, Y + h + 0.06 + r() * 0.04, gz, 0.1, 0.2, 0.1, r()))
    }
  }
}

export function makeMarket(glow: GlowField) {
  const g = new THREE.Group(), k = new Kit(), glass: Part[] = [], r = rng(611), noCast = new Set<THREE.Material>()
  arcade(g, k, glow, r, noCast)
  market(g, k, glow, r, glass)
  g.add(parts(new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0), townMaterial(true), glass))
  const built = k.build()
  for (const m of built) if (noCast.has(m.material as THREE.Material)) m.castShadow = false
  g.add(...built)
  return g
}

function market(g: THREE.Group, k: Kit, glow: GlowField, r: () => number, glass: Part[]) {
  // u = 正面から見て右、v = 正面（アーケード側）
  const F = frame(MARKET.x, MARKET.z, MARKET.ry), { M, at } = F, W = 26.7, D = 29.8, H = 11.4, w2 = W / 2, d2 = D / 2, F2 = ST.h
  // 打放しの目地と、白いタイルの横帯
  const uv = 'vec3 n=abs(normalize(cross(dFdx(vWP),dFdy(vWP)))); vec2 q=n.y>.7?vWP.xz:vec2(n.z>n.x?vWP.x:vWP.z,vWP.y-4.);'
  const CONC = 'vec3 c=vec3(.30,.28,.255)*(.72+.4*vn(q*vec2(1.7,.6))+.15*vn(q*19.)); vec2 f=abs(fract(q/vec2(1.8,.9))-.5); c*=1.-.35*smoothstep(.485,.497,max(f.x,f.y))*exp(-length(cameraPosition-vWP)*.03);'
  const conc = proc('mconc', 0.95, '', `{ ${uv} ${CONC} diffuseColor.rgb=c; }`)
  const band = proc('mband', 0.9, '', `{ ${uv} ${CONC} diffuseColor.rgb=mix(c,vec3(.56,.54,.51)*(.85+.2*vn(q*7.)),step(.5,fract(q.y/1.3))*step(n.y,.6)); }`)
  const purple = simpleMat(0x64508a, 0.85), coral = coralMat(), wood = simpleMat(0xb0702c, 0.6), steel = simpleMat(0x9a9d9f, 0.4, 0.5), dark = simpleMat(0x1c1a18, 0.8), floor = simpleMat(0x7a5a48, 0.85)
  const box = (m: THREE.Material, u0: number, u1: number, y0: number, y1: number, v0: number, v1: number) => k.put(m, M((u0 + u1) / 2, Y + (y0 + y1) / 2, (v0 + v1) / 2, u1 - u0, y1 - y0, v1 - v0))
  const solid = (u0: number, u1: number, v0: number, v1: number) => { const [x, z] = at((u0 + u1) / 2, (v0 + v1) / 2); addCollider(x, z, u1 - u0, v1 - v0, F.ry) }
  const P0 = -6.9, P1 = -3.1 // 通り抜けの通路

  // ---- 躯体 ----
  box(conc, P1, w2, 0, H, -d2, d2); solid(P1, w2, -d2, d2)
  box(conc, -w2, P0, 0, H, -d2, ST.v1 - ST.land); solid(-w2, P0, -d2, ST.v1 - ST.land)
  box(conc, P0, P1, 3.3, H, -d2, d2)
  box(conc, -w2, P0, 8.4, H, ST.v1 - ST.land, d2) // 階段の上の 3 階
  box(band, -w2, -w2 + 0.5, 0, 8.4, ST.v1 - ST.land, d2); solid(-w2, -w2 + 0.5, ST.v1 - ST.land, d2)
  box(band, P0 - 0.5, P0, 0, 8.4, ST.v1 - ST.land, d2); solid(P0 - 0.5, P0, ST.v1 - ST.land, d2)
  box(band, -w2 - 0.1, w2 + 0.1, H - 0.2, H + 0.8, -d2 - 0.1, d2 + 0.1)
  box(floor, P0, P1, 0, 0.05, -d2 - 0.5, d2 + 4)

  // ---- 大階段 ----
  const n = 26, step = (ST.v0 - ST.v1) / n
  for (let i = 0; i < n; i++) { box(conc, ST.u0, ST.u1, 0, ((i + 1) / n) * F2, ST.v0 - (i + 1) * step, ST.v0 - i * step); if (i % 5 === 2) box(col(0xe3b81f), -11.4, -8.8, ((i + 1) / n) * F2 - 0.13, ((i + 1) / n) * F2 - 0.02, ST.v0 - i * step, ST.v0 - i * step + 0.015) }
  box(conc, ST.u0, ST.u1, 0, F2, ST.v1 - ST.land, ST.v1)
  glass.push({ m: M((ST.u0 + ST.u1) / 2, Y + F2, ST.v1 - ST.land + 0.05, 4.4, 2.9, 1), s: [0.47, 0.7, 1, 0] })
  for (const u of [ST.u0 - 0.2, ST.u1 + 0.2]) {
    for (let i = 0; i < 9; i++) { const v = ST.v0 - (i + 0.5) * ((ST.v0 - d2) / 9); box(coral, u - 0.2, u + 0.2, 0, ((ST.v0 - v) / (ST.v0 - ST.v1)) * F2 + 0.95, v - 0.26, v + 0.26) }
    solid(u - 0.2, u + 0.2, d2, ST.v0)
  }
  { const L = Math.hypot(ST.v0 - ST.v1, F2); k.put(steel, M((ST.u0 + ST.u1) / 2, Y + F2 / 2 + 0.9, (ST.v0 + ST.v1) / 2, 0.06, 0.06, L, 0, Math.atan2(F2, ST.v0 - ST.v1))) }
  for (let i = 0; i < 6; i++) { const t = (i + 0.5) / 6; box(steel, (ST.u0 + ST.u1) / 2 - 0.025, (ST.u0 + ST.u1) / 2 + 0.025, t * F2, t * F2 + 0.9, ST.v0 - t * (ST.v0 - ST.v1) - 0.025, ST.v0 - t * (ST.v0 - ST.v1) + 0.025) }

  // ---- 入口 ----
  box(band, P0 - 0.5, P1 + 0.5, 3.3, 4.5, d2, d2 + 0.6); box(band, P0 - 0.5, P1 + 0.5, 6.7, 8.2, d2, d2 + 2.2); box(wood, P0, P1, 3.22, 3.3, -d2, d2)
  const wb = textTexture('公設市場', 512, 256, '#c98532', '#2a1a0c', 104), wg = (wb.image as HTMLCanvasElement).getContext('2d')!
  wg.fillStyle = '#c98532'; wg.fillRect(0, 0, 512, 256); wg.fillStyle = '#2a1a0c'; wg.font = '700 62px "Hiragino Mincho ProN","Noto Serif JP",serif'; wg.fillText('石垣市', 256, 72); wg.font = '700 100px "Hiragino Mincho ProN","Noto Serif JP",serif'; wg.fillText('公設市場', 256, 172)
  board(g, textMat(wb), M(-5, Y + 4.0, d2 + 0.66, 2.3, 1.15, 1))
  const holes = document.createElement('canvas')
  holes.width = holes.height = 256
  const hg = holes.getContext('2d')!
  hg.fillStyle = '#a9a49b'; hg.fillRect(0, 0, 256, 256); hg.fillStyle = '#1c1a1a'
  for (let i = 0; i < 49; i++) { hg.beginPath(); hg.arc(18 + (i % 7) * 36.6, 18 + Math.floor(i / 7) * 36.6, 13, 0, 7); hg.fill() }
  const ht = new THREE.CanvasTexture(holes)
  ht.colorSpace = THREE.SRGBColorSpace
  board(g, textMat(ht), M(-5.9, Y + 5.6, d2 + 0.03, 1.9, 1.9, 1)); board(g, textMat(ht), M(-w2 + 0.53, Y + 6.2, 13, 1.5, 3.4, 1, Math.PI / 2))
  for (let q = 0; q < 5; q++) { k.put(bulb, M(P0 + 0.5 + q * 0.7, Y + 3.15, d2 + 0.3, 0.11, 0.11, 0.11), ball) }
  // 縦の行灯
  box(steel, P1 + 0.3, P1 + 0.46, 0, 2.2, 17, 17.16); box(glowBox, P1 + 0.26, P1 + 0.5, 2.2, 4.4, 16.96, 17.2); solid(P1 + 0.2, P1 + 0.5, 16.9, 17.2)
  // 通路の片側は売り場のガラス、反対側に台
  for (let v = -11; v < 14; v += 5) { glass.push({ m: M(P1 - 0.05, Y, v, 4.6, 3.1, 1, -Math.PI / 2), s: [(v * 0.137 + 3) % 1, 0.7, 1, 0] }); const [x, z] = at(-5, v); glow.add(x, Y + 3.1, z, 0xffdca0, 4, 0.9) }
  const S2 = frame(...at(P0 + 0.45, -4), F.ry + Math.PI / 2)
  stall(k, S2.M, 0, 0, 14, 0.75, r); solid(P0, P0 + 0.85, -11, 3)

  // ---- 正面右: 縞の柱と縦長の窓 ----
  for (let i = 0; i < 9; i++) {
    const u = P1 + 1 + i * 1.9
    if (u < w2) box(band, u - 0.3, u + 0.3, 0, H, d2, d2 + 0.75)
    if (u + 1 > w2) continue
    glass.push({ m: M(u + 0.95, Y + 0.9, d2 + 0.06, 1.25, 2.1, 1), s: [(0.21 + i * 0.37) % 1, 0.7, 1, 0] }, { m: M(u + 0.95, Y + 4.7, d2 + 0.06, 1.2, 2.2, 1), s: [(0.55 + i * 0.29) % 1, 0.3, 0, 0] }, { m: M(u + 0.95, Y + 8.3, d2 + 0.06, 1.2, 1.5, 1), s: [(0.15 + i * 0.43) % 1, 0.3, 0, 0] })
  }
  solid(P1 + 0.7, w2, d2, d2 + 0.75)
  // 側面と裏（写真がないため、正面に合わせた創作）
  for (const [a, len, dep] of [[Math.PI / 2, D, w2], [-Math.PI / 2, D, w2], [Math.PI, W, d2]] as const) for (let t = -len / 2 + 1; t < len / 2 - 0.9; t += 3.8) {
    const on = (q: number, y: number, o: number, sx: number, sy: number, sz: number) => M(q * Math.cos(a) + (dep + o) * Math.sin(a), Y + y, -q * Math.sin(a) + (dep + o) * Math.cos(a), sx, sy, sz, a)
    const pu = -t // 裏面の u 座標
    if (a === Math.PI && pu > P0 - 0.6 && pu < P1 + 0.6) continue
    k.put(band, on(t, H / 2, 0.15, 0.6, H, 0.5))
    if (a === Math.PI && -(t + 1.9) > P0 - 1.4 && -(t + 1.9) < P1 + 1.4) continue
    if (a === -Math.PI / 2 && t + 1.9 > 8) continue // 階段室の側
    if (t + 3 < len / 2) for (const y of [4.7, 8.2]) glass.push({ m: on(t + 1.9, y, 0.05, 2.2, 1.8, 1), s: [Math.abs(t * 0.171 + y * 0.31 + a) % 1, 0.3, 0, 0] })
  }

  // ---- 前庭の格子梁の庇と、紫の切妻 ----
  const C0 = d2 + 0.6, C1 = 21.3, CY = 7.3
  for (const [a, b] of [[-w2, -7.6], [-2.4, 7.2]] as const) {
    for (let u = a; u <= b + 0.01; u += (b - a) / Math.round((b - a) / 1.35)) box(conc, u - 0.08, u + 0.08, CY, CY + 0.75, C0, C1)
    for (let v = C0 + 1; v < C1; v += 1.35) box(conc, a, b, CY + 0.02, CY + 0.73, v - 0.08, v + 0.08)
    box(conc, a, b, CY, CY + 0.95, C1 - 0.2, C1 + 0.1)
  }
  const gable = new THREE.Shape(([[-2.6, 0], [2.6, 0], [2.6, 1.5], [0, 3.1], [-2.6, 1.5]] as P2[]).map(p => new THREE.Vector2(...p)))
  gable.holes.push(new THREE.Path(([[-1, 0.7], [1, 0.7], [1, 1.2], [0, 1.85], [-1, 1.2]] as P2[]).map(p => new THREE.Vector2(...p))))
  const gg = new THREE.ExtrudeGeometry(gable, { depth: 0.25, bevelEnabled: false })
  k.put(purple, M(-5, Y + CY, C1 - 0.1, 1, 1, 1), gg); k.put(purple, M(-5, Y + CY, d2 + 2.3, 1, 1, 1), gg)
  for (const s of [-1, 1]) { box(purple, -5 + s * 2.6 - 0.1, -5 + s * 2.6 + 0.1, CY, CY + 1.5, d2 + 2.3, C1); k.put(purple, M(-5 + s * 1.3, Y + CY + 2.3, (d2 + 2.3 + C1) / 2, 3.1, 0.14, C1 - d2 - 2.3, 0, 0, -s * Math.atan2(1.6, 2.6))) }
  for (const u of [-w2 + 0.3, -7.2, -2.1, 7]) { box(band, u - 0.28, u + 0.28, 0, CY, C1 - 0.5, C1 + 0.06); solid(u - 0.28, u + 0.28, C1 - 0.5, C1 + 0.06) }

  // ---- 軒先の青果と特産品 ----
  for (const [u, w] of [[0.6, 4.2], [5.5, 4.2], [10.4, 4.2]] as const) { stall(k, M, u, 17.9, w, 2.6, r); solid(u - w / 2, u + w / 2, 16.6, 19.2) }
  for (let u = -1; u < 13; u += 2.2) { k.put(bulb, M(u, Y + 3.6, 17.6, 0.1, 0.13, 0.1), ball); const [x, z] = at(u, 17.6); glow.add(x, Y + 3.6, z, 0xffcf88, 2.6, 0.9) }
  k.put(dark, M(6, Y + 3.75, 17.6, 15, 0.02, 0.02))
  for (const [u, v, a] of [[-0.8, 20.4, 3.1], [3.3, 20.6, 2.8], [7.9, 20.3, 3.5], [3.1, 16.2, 0.2], [-5.4, 17.5, 3.3], [-4.6, 4, 0.1], [12.8, 20.7, 2.9]] as const) { const [x, z] = at(u, v); CROWD.push({ x, z, a: a + F.ry }) }
  // 前庭の照明（地面と壁を照らす）
  { const [x, z] = at(2, 18.5); EXTRA_LAMPS.push({ x, y: Y + 6.6, z }) }
}
const ball = new THREE.SphereGeometry(1, 12, 8), bulb = glowMat(0xffd9a0, 2.2), glowBox = glowMat(0xfff2dc, 1.1)

function arcade(g: THREE.Group, k: Kit, glow: GlowField, r: () => number, noCast: Set<THREE.Material>) {
  const white = simpleMat(0xcfd3d4, 0.6), blue = simpleMat(0x1d5fae, 0.55), ceil = simpleMat(0xb5b0a4, 0.85), cream = simpleMat(0xd2cbb4, 0.7), rib = [0xd9a53a, 0xc9582c].map(c => simpleMat(c, 0.6)), flag = simpleMat(0x79b82e, 0.8)
  flag.side = THREE.DoubleSide
  // 半透明の膜: 外の明るさが内側へ透ける
  const film = patch(new THREE.MeshStandardMaterial({ color: 0xc9cac4, roughness: 0.5, side: THREE.DoubleSide }), { key: 'film', lamps: true, emis: 'totalEmissiveRadiance+=(uZenith+uMid)*.16+uSunCol*max(uSunDir.y,0.)*.07;' })
  noCast.add(film)
  const tile = proc('arcfloor', 0.75, '', `{ vec2 q=vWP.xz*mat2(.61,.79,-.79,.61)/.3; vec2 w=fwidth(q),i=floor(q),f=abs(fract(q)-.5); float far=smoothstep(.3,.9,max(w.x,w.y)); vec2 b=floor(q/vec2(5.,4.));
    vec3 c=mix(vec3(.30,.28,.25),vec3(.17,.19,.25),step(.84,h21(b)))*(.82+.3*mix(h21(i),.5,far)); diffuseColor.rgb=c*(1.-.4*smoothstep(.44,.48,max(f.x,f.y))*(1.-far)); }`, 'totalEmissiveRadiance+=diffuseColor.rgb*vec3(1.,.95,.86)*(dot(uZenith+uMid,vec3(.33))+dot(uSunCol,vec3(.33))*max(uSunDir.y,0.)*.12)*.4*(1.-uNight*.8);') // 膜屋根を透けた昼の光
  tile.side = THREE.DoubleSide
  tile.polygonOffset = true; tile.polygonOffsetFactor = tile.polygonOffsetUnits = -2
  const R = 2.15, vault = new THREE.CylinderGeometry(1, 1, 1, 16, 1, true, -Math.PI / 2, Math.PI).rotateX(-Math.PI / 2) // 軸 = 局所 z
  const ribs = mergeGeometries([0, 1, 2, 3, 4].map(i => new THREE.TorusGeometry(R - 0.03, 0.045, 5, 14, Math.PI).scale(1, 0.72, 1).translate(0, 0, (i - 2) * 1)))
  const pennant = new THREE.BufferGeometry()
  pennant.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0, -0.75, 0, 1, -0.45, 0], 3)); pennant.computeVertexNormals()
  const names = ['おみやげ', '島そば', '琉球ガラス', '黒糖', '泡盛', 'やちむん', 'かき氷', '島の果物'].map((t, i) => textMat(textTexture(t, 256, 112, ['#b8322c', '#e8e2d0', '#1f5f9c', '#2f7a44'][i % 4]!, i % 4 === 1 ? '#7a1f18' : '#f4f0e4', 60)))

  LANES.forEach((lane, li) => {
    let s0 = 0
    const floorL: P2[] = [], floorR: P2[] = []
    lane.forEach((p, i) => {
      const a = lane[Math.max(0, i - 1)]!, b = lane[Math.min(lane.length - 1, i + 1)]!, l = Math.hypot(b[0] - a[0], b[1] - a[1]), nx = (b[1] - a[1]) / l, nz = -(b[0] - a[0]) / l
      floorL.push([p[0] + nx * 4.4, p[1] + nz * 4.4]); floorR.push([p[0] - nx * 4.4, p[1] - nz * 4.4])
    })
    const deck = new THREE.Mesh(lid([...floorL, ...floorR.reverse()], Y + 0.03), tile)
    deck.receiveShadow = true
    g.add(deck)
    if (!li) { // 市場の前庭も同じ床
      const M0 = frame(MARKET.x, MARKET.z, MARKET.ry), court = new THREE.Mesh(lid(([[-13.4, 14.9], [13.4, 14.9], [13.4, 20.2], [-13.4, 20.2]] as P2[]).map(p => M0.at(...p)), Y + 0.03), tile)
      court.receiveShadow = true
      g.add(court)
    }
    for (let j = 0; j + 1 < lane.length; j++) {
      const [ax, az] = lane[j]!, [bx, bz] = lane[j + 1]!, dx = bx - ax, dz = bz - az, L = Math.hypot(dx, dz), ry = Math.atan2(dx, dz)
      const from = j ? 0 : 5.5, to = j + 2 === lane.length ? L - (li ? 0.5 : 5.5) : L, n = Math.round((to - from) / SPAN), len = (to - from) / n
      for (let q = 0; q < n; q++) {
        const t = from + (q + 0.5) * len, cx = ax + (dx * t) / L, cz = az + (dz * t) / L, F = frame(cx, cz, ry), { M, at } = F
        // 通りへ入ってくる車道（市場の南の十字路）には柱も台も置かない
        const cross = Math.hypot(cx + 96.5, cz - 218.5) < 5
        NO_TREES.push({ x: cx, z: cz, r: 7.5 })
        k.put(film, M(0, Y + 6.75, 0, R, R * 0.72, len), vault); k.put(rib[q % 8 < 4 ? 0 : 1]!, M(0, Y + 6.75, 0, 1, 1, len / 5), ribs)
        k.put(cream, M(0, Y + 6.55, -len / 2, R * 2 + 0.2, 0.36, 0.24))
        for (const s of [-1, 1]) {
          k.put(ceil, M(s * (R + 1.1), Y + 6.72, 0, 2.2, 0.36, len + 0.05)); k.put(blue, M(s * (R - 0.02), Y + 6.7, 0, 0.08, 0.46, len + 0.05))
          const [px, pz] = at(s * COL, -len / 2)
          if (!cross && !(q === 0 && j)) {
            k.put(white, M(s * COL, Y + 4.3, -len / 2, 0.24, 4.6, 0.24)); k.put(blue, M(s * COL, Y + 1, -len / 2, 0.26, 2, 0.26)); addCollider(px, pz, 0.26, 0.26, ry)
            k.put(flag, M(s * (COL - 0.1), Y + 4.6, -len / 2, 1, 1, 1, s > 0 ? Math.PI : 0), pennant)
            if (r() < 0.55) for (const e of [0, Math.PI]) board2(k, names[Math.floor(r() * 8)]!, M(s * (COL + 0.75), Y + 3.9, -len / 2 + (e ? -0.02 : 0.02), 1.15, 0.5, 1, e))
          }
          // 柱の外側にすき間があれば品物の台
          const [sx, sz] = at(s * 3.15, 0)
          if (!cross && r() < 0.62 && !blocked(sx, sz, 0.5) && !nearMarket(sx, sz)) {
            const w = len * 0.62, T = frame(sx, sz, ry + (s * -Math.PI) / 2)
            stall(k, T.M, 0, 0, w, 0.95, r); addCollider(sx, sz, w, 0.95, T.ry)
            const [hx, hz] = at(s * 1.9, (r() - 0.5) * 2)
            if (r() < 0.5) CROWD.push({ x: hx, z: hz, a: ry + (s * Math.PI) / 2 + (r() - 0.5) * 0.6 })
          }
        }
        k.put(glowBox, M(0, Y + 6.32, -len / 2, 1.3, 0.06, 0.16))
        { const [x, z] = at(0, -len / 2); glow.add(x, Y + 6.2, z, 0xfff0d4, 3.5, 0.8) }
        s0 += len
        if (s0 > 12) { s0 = 0; EXTRA_LAMPS.push({ x: cx, y: Y + 6.2, z: cz }) }
      }
    }
    // 入口の門: 白いパネルに半円の窓
    const gate = new THREE.Shape(([[-4.6, 0], [-2.5, 0], [-2.5, 0.75], [2.5, 0.75], [2.5, 0], [4.6, 0], [4.6, 4.3], [-4.6, 4.3]] as P2[]).map(p => new THREE.Vector2(...p))), arch = new THREE.Path()
    arch.absarc(0, 0.95, 2.3, 0, Math.PI, false)
    gate.holes.push(arch)
    const gg = new THREE.ExtrudeGeometry(gate, { depth: 0.5, bevelEnabled: false, curveSegments: 20 }), fan = new THREE.CircleGeometry(2.3, 24, 0, Math.PI), hoop = new THREE.TorusGeometry(2.36, 0.1, 6, 24, Math.PI)
    const name = textMat(textTexture('市場アーケード', 768, 112, '#e4e2da', '#b23a3a', 84)), amber = patch(new THREE.MeshStandardMaterial({ color: 0xd8a95a, roughness: 0.5, side: THREE.DoubleSide }), { key: 'film', lamps: true, emis: 'totalEmissiveRadiance+=(uZenith+uMid)*.16+uSunCol*max(uSunDir.y,0.)*.07;' }), panel = simpleMat(0xc6ccd6, 0.5)
    for (const e of [0, 1]) {
      const a = e ? lane[lane.length - 1]! : lane[0]!, b = e ? lane[lane.length - 2]! : lane[1]!, L = Math.hypot(b[0] - a[0], b[1] - a[1]), o = e && li ? 0.2 : 5.2
      // +v = 通りの外側
      const G = frame(a[0] + ((b[0] - a[0]) * o) / L, a[1] + ((b[1] - a[1]) * o) / L, Math.atan2(a[0] - b[0], a[1] - b[1]))
      k.put(panel, G.M(0, Y + 6, 0, 1, 1, 1), gg); k.put(amber, G.M(0, Y + 6.95, 0.25, 1, 1, 1), fan); k.put(blue, G.M(0, Y + 6.95, 0.5, 1, 1, 1), hoop)
      for (let q = 1; q < 6; q++) { const t = (q * Math.PI) / 6; k.put(cream, G.M(Math.cos(t) * 1.4, Y + 6.95 + Math.sin(t) * 1.4, 0.32, 1.8, 0.07, 0.07, 0, 0, t)) }
      for (let q = -2; q <= 2; q++) k.put(cream, G.M(q * 1.84, Y + 9.9, 0.51, 0.03, 0.8, 0.02))
      board(g, name, G.M(0, Y + 6.5, 0.62, 5, 0.72, 1))
      k.put(cream, G.M(0, Y + 6.5, 0.4, 5.1, 0.82, 0.4))
      for (const s of [-1, 1]) { k.put(white, G.M(s * COL, Y + 4, 0.2, 0.28, 4, 0.28)); k.put(blue, G.M(s * COL, Y + 1, 0.2, 0.3, 2, 0.3)); const [x, z] = G.at(s * COL, 0.2); addCollider(x, z, 0.3, 0.3, G.ry) }
    }
  })
}
const plane = new THREE.PlaneGeometry(1, 1)
const board2 = (k: Kit, m: THREE.Material, t: THREE.Matrix4) => k.put(m, t, plane)
/** 市場の前庭（庇と台を別に作っている範囲） */
const nearMarket = (x: number, z: number) => {
  const c = Math.cos(MARKET.ry), s = Math.sin(MARKET.ry), dx = x - MARKET.x, dz = z - MARKET.z, u = dx * c - dz * s, v = dx * s + dz * c
  return Math.abs(u) < 14.5 && v > -16 && v < 22.5
}
/** アーケードの屋根の下か（地名の表示に使う） */
export const inArcade = (x: number, z: number) => LANES.some(l => l.some((a, i) => {
  const b = l[i + 1]
  if (!b) return false
  const dx = b[0] - a[0], dz = b[1] - a[1], t = Math.min(1, Math.max(0, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz)))
  return Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t) < 4.5
}))
