import * as THREE from 'three'
import { patch } from '../atmosphere'
import { M4, glowMat } from '../city'
import { Kit, textTexture } from '../landmarks'
import { Crowd } from '../people'
import { rng } from '../world'
import { HULL_LAYER, HULL_LAYERS, type Ship } from './kit'

/**
 * 展望ドーム: 船体の中の大きな球の空間と、その中に浮かぶ島。
 * 球の内面は全周が船外カメラの映像を映すディスプレイという設定で、中にいる間は船体を描かずに外の景色をそのまま見せる（Engine）。
 * c は球の中心、r は半径（船の座標）
 */
export const DOME = { c: [-20, 40, 0] as [number, number, number], r: 38 }

/** 島の寸法（m）。top は球の中心からの上面の高さ。gate は船尾側の半円の小島（中心 x と半径）、bridge はそこへ渡る橋の幅 */
const ISLE = { r: 34, top: -4, gate: { x: -58, r: 12 }, bridge: 3.3 }

export function addDome(s: Ship, dome: typeof DOME) {
  const S = s.scale, R = dome.r * S, { r: RI, top: T } = ISLE, rnd = rng(7701), k = new Kit(), parts: THREE.Object3D[] = []
  const B = (m: THREE.Material, x: number, y: number, z: number, w: number, h: number, d: number, ry = 0, geo?: THREE.BufferGeometry) => k.put(m, M4(x, y, z, w, h, d, ry), geo)
  const mesh = (g: THREE.BufferGeometry, m: THREE.Material, cast = true) => { const o = new THREE.Mesh(g, m); o.castShadow = cast; o.receiveShadow = true; parts.push(o); return o }
  const polar = (a: number, r: number) => [Math.cos(a) * r, Math.sin(a) * r] as const

  const grass = s.roomMat(0x557241, 0.95, 0, '{ vec2 q=vOP.xz*uS; diffuseColor.rgb*=.78+.3*vn(q*.6)+.12*vn(q*4.); }')
  const stone = s.roomMat(0x9a938a, 0.8, 0, '{ vec2 q=vOP.xz*uS; vec2 f=abs(fract(q/vec2(1.2,.6))-.5); diffuseColor.rgb*=(.85+.2*vn(q*2.))*(1.-.25*smoothstep(.45,.5,max(f.x,f.y))); }')
  const rock = s.roomMat(0x5d5045, 0.95, 0, '{ vec3 q=vOP*uS; diffuseColor.rgb*=.6+.5*vn(q.xz*.15+q.y*.3)+.2*vn(q.xy*.8); }')
  const steel = s.roomMat(0xb8bcc2, 0.3, 0.8), dark = s.roomMat(0x2d3036, 0.5, 0.5), wood = s.roomMat(0x9a7350, 0.6), white = s.roomMat(0xe4e1da, 0.5)
  const bark = s.roomMat(0x5a4636, 0.9), leaf = s.roomMat(0x46703c, 0.85), leaf2 = s.roomMat(0x5f8a43, 0.85)
  const warm = glowMat(0xffd6a0, 3.5), amber = glowMat(0xffb070, 3), cyan = glowMat(0x8fd0ff, 2.2)
  const glass = patch(new THREE.MeshStandardMaterial({ color: 0xb4c8d6, roughness: 0.05, metalness: 0.2, transparent: true, opacity: 0.18, depthWrite: false, side: THREE.DoubleSide }), { key: 'dome-glass' })
  const cyl = new THREE.CylinderGeometry(0.5, 0.5, 1, 16), ball = new THREE.SphereGeometry(0.5, 14, 10)

  // 島の上面（芝生）と、縁の石の縁石
  mesh(new THREE.CylinderGeometry(RI - 0.6, RI - 0.6, 0.6, 128).translate(0, T - 0.3, 0), grass)
  // 縁石は船尾側（-X、橋の付け根）を橋の幅だけ切る。Lathe と Cylinder の角度 θ は x = sinθ, z = cosθ で、-X は 3π/2
  const curb = [[-0.7, T - 1.2], [-0.7, T + 0.55], [0, T + 0.55], [0, T - 1.2], [-0.7, T - 1.2]] as const
  const W = ISLE.bridge, gap = W / (RI - 0.35)
  mesh(new THREE.LatheGeometry(curb.map(([x, y]) => new THREE.Vector2(RI + x, y)), 160, Math.PI * 1.5 + gap / 2, Math.PI * 2 - gap), stone)
  for (const sg of [-1, 1]) { const a = Math.PI + sg * gap / 2, [x, z] = polar(a, RI - 0.35); B(stone, x, T - 0.325, z, 0.7, 1.75, 0.1, -a) }
  // 島の下: 先細りの岩塊。輪郭を少しずつ乱す。half なら +X 側の半分だけで、切り口（x = 0）を平らに塞ぐ
  const bump = (a: number, y: number) => y < T - 1.6 ? 1 + 0.12 * Math.sin(a * 5 + y * 0.21) + 0.07 * Math.sin(a * 13 - y * 0.5) + 0.05 * Math.sin(a * 29 + y * 1.3) : 1
  const crag = (r: number, depth: number, half = false) => {
    const prof: THREE.Vector2[] = []
    for (let i = 0; i <= 24; i++) { const t = i / 24; prof.push(new THREE.Vector2(Math.max(0.4, r * Math.pow(1 - t, 0.7) * (0.97 + 0.05 * Math.sin(i * 2.3))), T - 1.2 - t * depth)) }
    prof.reverse()
    const g = new THREE.LatheGeometry(prof, half ? 40 : 72, 0, half ? Math.PI : Math.PI * 2), p = g.attributes.position!
    for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i), f = bump(Math.atan2(z, x), y); p.setX(i, x * f); p.setZ(i, z * f) }
    g.computeVertexNormals()
    const out: THREE.BufferGeometry[] = [g]
    // 切り口の形（rotateY(π/2) で形の横軸 a が z = -a になる）。縁は Lathe の両端（z = ±r）に合わせる
    if (half) out.push(new THREE.ShapeGeometry(new THREE.Shape([...prof.map(q => new THREE.Vector2(q.x * bump(-Math.PI / 2, q.y), q.y)), ...prof.slice().reverse().map(q => new THREE.Vector2(-q.x * bump(Math.PI / 2, q.y), q.y))])).rotateY(Math.PI / 2))
    return out
  }
  for (const g of crag(RI, 46)) mesh(g, rock)
  // 縁の下の灯りの輪と、岩の先の光
  mesh(new THREE.TorusGeometry(RI - 0.2, 0.12, 6, 192).rotateX(Math.PI / 2).translate(0, T - 1.4, 0), amber, false)
  mesh(new THREE.TorusGeometry(6, 0.2, 8, 64).rotateX(Math.PI / 2).translate(0, T - 44, 0), cyan, false)

  // 手すり（縁石の上）: ガラスの腰壁と笠木
  const rr = RI - 0.35
  mesh(new THREE.CylinderGeometry(rr, rr, 1.0, 240, 1, true, Math.PI * 1.5 + gap / 2, Math.PI * 2 - gap).translate(0, T + 0.55 + 0.5, 0), glass, false).renderOrder = 4
  // Torus の角度 a は rotateX 後に (cos a, 0, sin a)。rotateY(φ) で a - φ へ回し、切れ目を -X（a = π）に合わせる
  mesh(new THREE.TorusGeometry(rr, 0.05, 6, 240, Math.PI * 2 - gap).rotateX(Math.PI / 2).rotateY(Math.PI - gap / 2).translate(0, T + 1.58, 0), steel)
  for (let i = 0; i < 96; i++) {
    const a = (i / 96) * Math.PI * 2
    if (Math.abs(a - Math.PI) < gap / 2 + 0.01) continue
    const [x, z] = polar(a, rr); B(steel, x, T + 0.55 + 0.5, z, 0.06, 1.0, 0.06, 0, cyl)
  }

  // 中央の広場と昇降口、四方へ延びる小道
  mesh(new THREE.CylinderGeometry(9, 9, 0.1, 64).translate(0, T + 0.05, 0), stone)
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4, [x, z] = polar(a, (9 + RI - 1) / 2)
    B(stone, x, T + 0.04, z, RI - 10, 0.08, 3, -a)
  }
  B(stone, -(9 + RI - 0.7) / 2, T + 0.04, 0, RI - 9.7, 0.08, W, 0) // 橋へ向かう小道
  mesh(new THREE.CylinderGeometry(2.2, 2.2, 3, 40, 1, true).translate(0, T + 1.6, 0), glass, false).renderOrder = 4
  B(dark, 0, T + 3.2, 0, 5, 0.4, 5, 0, cyl)
  B(dark, 0, T + 0.13, 0, 5, 0.16, 5, 0, cyl)
  mesh(new THREE.TorusGeometry(2.5, 0.06, 6, 48).rotateX(Math.PI / 2).translate(0, T + 3.0, 0), warm, false)
  for (let i = 0; i < 6; i++) { const [x, z] = polar((i / 6) * Math.PI * 2, 2.25); B(dark, x, T + 1.6, z, 0.12, 3, 0.12, 0, cyl) }

  // 街灯（高さ 3.6m）と足もと灯（0.9m）
  for (let i = 0; i < 4; i++) for (const r of [11, 18, 25]) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4, [x, z] = polar(a, r), [ox, oz] = polar(a + Math.PI / 2, 2.1)
    if (r === 18) { B(dark, x + ox, T + 1.8, z + oz, 0.12, 3.6, 0.12, 0, cyl); B(warm, x + ox, T + 3.65, z + oz, 0.32, 0.18, 0.32, 0, ball) }
    else for (const sg of [-1, 1]) { B(dark, x + sg * ox * 0.9, T + 0.45, z + sg * oz * 0.9, 0.14, 0.9, 0.14, 0, cyl); B(warm, x + sg * ox * 0.9, T + 0.92, z + sg * oz * 0.9, 0.16, 0.06, 0.16, 0, cyl) }
  }
  for (let i = 0; i < 8; i++) { if (i === 4) continue; const [x, z] = polar((i / 8) * Math.PI * 2, RI - 5); B(dark, x, T + 1.8, z, 0.12, 3.6, 0.12, 0, cyl); B(warm, x, T + 3.65, z, 0.32, 0.18, 0.32, 0, ball) }

  // 縁に沿って外を向いた長椅子（小道の間）
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + Math.PI / 8, [x, z] = polar(a, RI - 3), ry = -a
    B(wood, x, T + 0.42, z, 0.5, 0.08, 2.4, ry); B(dark, x, T + 0.2, z, 0.4, 0.4, 2.2, ry)
    const [bx, bz] = polar(a, RI - 3.3); B(wood, bx, T + 0.75, bz, 0.08, 0.6, 2.4, ry)
  }
  // ---- 船尾側の半円の小島と橋。小島の平らな側（船尾）は船内へ通じる出入口の壁（装飾） ----
  const { x: GX, r: GR } = ISLE.gate, gr = GR - 0.35, gg = W / gr, x0 = -(RI - 0.7), x1 = GX + GR - 0.7
  mesh(new THREE.CylinderGeometry(GR - 0.6, GR - 0.6, 0.6, 64, 1, false, 0, Math.PI).translate(GX, T - 0.3, 0), stone)
  for (const [a0, a1] of [[0, Math.PI / 2 - gg / 2], [Math.PI / 2 + gg / 2, Math.PI]] as const) {
    // 縁石とガラスの腰壁（弧の頂点 = +X を橋の幅だけ切る）
    mesh(new THREE.LatheGeometry(curb.map(([x, y]) => new THREE.Vector2(GR + x, y)), 48, a0, a1 - a0).translate(GX, 0, 0), stone)
    mesh(new THREE.CylinderGeometry(gr, gr, 1.0, 48, 1, true, a0, a1 - a0).translate(GX, T + 1.05, 0), glass, false).renderOrder = 4
    // 笠木は弧を短い棒でつなぐ（θ: x = sinθ, z = cosθ）
    for (let i = 0; i < 16; i++) {
      const t0 = a0 + ((a1 - a0) * i) / 16, t1 = a0 + ((a1 - a0) * (i + 1)) / 16, tm = (t0 + t1) / 2
      B(steel, GX + Math.sin(tm) * gr, T + 1.58, Math.cos(tm) * gr, 0.1, 0.1, gr * (t1 - t0) + 0.02, tm + Math.PI / 2)
      B(steel, GX + Math.sin(t0) * gr, T + 1.05, Math.cos(t0) * gr, 0.06, 1.0, 0.06, 0, cyl)
    }
  }
  for (const sg of [-1, 1]) { const t = Math.PI / 2 + sg * gg / 2; B(stone, GX + Math.sin(t) * (GR - 0.35), T - 0.325, Math.cos(t) * (GR - 0.35), 0.7, 1.75, 0.1, t - Math.PI / 2) }
  for (const g of crag(GR, 20, true)) mesh(g.translate(GX, 0, 0), rock)
  mesh(new THREE.TorusGeometry(GR - 0.2, 0.1, 6, 64, Math.PI).rotateX(Math.PI / 2).rotateY(Math.PI / 2).translate(GX, T - 1.4, 0), amber, false)
  // 橋: 床版・桁・ガラスの手すり・足もとの灯り
  const bl = x0 - x1 + 1.6, bx = (x0 + x1) / 2
  B(stone, bx, T - 0.25, 0, x0 - x1, 0.5, W, 0)
  B(dark, bx, T - 1.0, 0, x0 - x1 + 2, 1.0, 1.4, 0)
  for (const sg of [-1, 1]) {
    mesh(new THREE.PlaneGeometry(bl, 1.0).translate(bx, T + 0.5, sg * W / 2), glass, false).renderOrder = 4
    B(steel, bx, T + 1.03, sg * W / 2, bl, 0.08, 0.1, 0)
    B(warm, bx, T + 0.03, sg * (W / 2 - 0.2), x0 - x1, 0.03, 0.06, 0)
    B(amber, bx, T - 0.5, sg * (W / 2 + 0.01), x0 - x1, 0.06, 0.03, 0)
    for (let x = x1 - 0.8; x <= x0 + 0.81; x += 2) B(steel, x, T + 0.5, sg * W / 2, 0.06, 1.0, 0.06, 0, cyl)
  }
  // 出入口の壁: 船尾側の平らな縁の上に立つ高さ 7m の壁（x = GX〜GX+1）。中央に扉（閉じている）、ひさし、案内の看板
  // 部品どうしの面が重なるとちらつくので、枠や灯りは壁の面から少しずつずらす
  const wx = GX + 0.5, F = GX + 1, DW = 5, DH = 3.6, WH = 7
  B(stone, GX + 0.3, T - 0.61, 0, 0.6, 1.18, 2 * (GR - 0.35)) // 切り口を塞ぐ（上面は床よりわずかに下）
  B(white, wx, T + WH / 2, -(GR + DW / 2) / 2, 1, WH, GR - DW / 2, 0)
  B(white, wx, T + WH / 2, (GR + DW / 2) / 2, 1, WH, GR - DW / 2, 0)
  B(white, wx, T + (WH + DH) / 2, 0, 1, WH - DH, DW, 0)
  B(amber, wx + 0.51, T + WH - 0.15, 0, 0.04, 0.08, GR * 2, 0)
  // 枠: 柱は開口の内側へ 5cm 張り出して上枠の中まで伸ばし、上枠はまぐさの下面より 5cm 下から。壁の前面から 25cm 出す
  for (const sg of [-1, 1]) { B(dark, F + 0.1, T + (DH + 0.1) / 2, sg * (DW / 2 + 0.15), 0.3, DH + 0.1, 0.4, 0); B(dark, wx - 0.1, T + (DH - 0.06) / 2 + 0.01, sg * DW / 4, 0.12, DH - 0.06, DW / 2 - 0.04, 0) }
  B(dark, F + 0.1, T + DH + 0.15, 0, 0.3, 0.4, DW + 0.7, 0)
  B(warm, wx + 0.02, T + DH / 2, 0, 0.03, DH - 0.2, 0.04, 0) // 扉の合わせ目から漏れる光
  for (const sg of [-1, 1]) B(cyan, F + 0.03, T + 1.3, sg * (DW / 2 + 0.8), 0.04, 0.3, 0.12, 0) // 開閉の表示灯
  B(white, F + 1.6, T + DH + 0.6, 0, 3.4, 0.25, DW + 3, 0)
  B(warm, F + 1.6, T + DH + 0.45, 0, 2.4, 0.02, DW + 2, 0) // ひさしの下面から 2cm 離す
  for (const sg of [-1, 1]) {
    B(stone, F + 1.2, T + 0.35, sg * 7, 1.4, 0.7, 2.2, 0)
    for (let i = 0; i < 4; i++) B(i % 2 ? leaf : leaf2, F + 1.2 + (rnd() - 0.5) * 0.8, T + 1.0 + rnd() * 0.5, sg * 7 + (rnd() - 0.5) * 1.4, 1.0, 0.9, 1.0, 0, ball)
    B(dark, GX + 5, T + 1.8, sg * 9, 0.12, 3.6, 0.12, 0, cyl); B(warm, GX + 5, T + 3.65, sg * 9, 0.32, 0.18, 0.32, 0, ball)
  }
  parts.push(new THREE.Mesh(new THREE.PlaneGeometry(7, 1.2).rotateY(Math.PI / 2).translate(F + 0.03, T + 5.4, 0),
    patch(new THREE.MeshBasicMaterial({ map: textTexture('出入口　GATE 3', 1024, 176, '#14171c', '#ffd9a8', 104), color: new THREE.Color(1.5, 1.5, 1.5) }), { key: 'sign' })))

  // 東屋のカフェ（角度 ca の方角）
  const ca = 2.45, [cx, cz] = polar(ca, 22), cry = -ca
  const at = (u: number, v: number) => { const c = Math.cos(cry), sn = Math.sin(cry); return [cx + u * c + v * sn, cz - u * sn + v * c] as const }
  // 木（小道・広場・東屋を避けて）
  for (let i = 0, n = 0; i < 80 && n < 9; i++) {
    const a = rnd() * Math.PI * 2, r = 12 + rnd() * (RI - 19), [x, z] = polar(a, r)
    const path = Math.abs((((a - Math.PI / 4) % (Math.PI / 2)) + Math.PI / 2) % (Math.PI / 2) - Math.PI / 4) * r
    if (path < 4.5 || Math.hypot(x - cx, z - cz) < 10 || (x < -6 && Math.abs(z) < 5)) continue
    n++
    const h = 3.5 + rnd() * 2.5
    B(bark, x, T + h / 2, z, 0.45, h, 0.45, 0, cyl)
    for (let j = 0; j < 4; j++) B(j % 2 ? leaf : leaf2, x + (rnd() - 0.5) * 2, T + h + rnd() * 1.6, z + (rnd() - 0.5) * 2, 2.6 + rnd() * 1.6, 2.2 + rnd() * 1.2, 2.6 + rnd() * 1.6, 0, ball)
  }
  B(white, cx, T + 3.7, cz, 9, 0.35, 11, cry)
  B(warm, cx, T + 3.5, cz, 6, 0.04, 8, cry)
  for (const [u, v] of [[-4, -5], [4, -5], [-4, 5], [4, 5]] as const) { const [x, z] = at(u, v); B(white, x, T + 1.8, z, 0.3, 3.6, 0.3, cry) }
  { const [x, z] = at(-3.2, 0); B(wood, x, T + 0.55, z, 0.9, 1.1, 6, cry); B(white, x, T + 1.13, z, 1.1, 0.06, 6.2, cry) }
  for (const [u, v] of [[1, -3], [1.5, 0.5], [0.5, 3.5]] as const) { const [x, z] = at(u, v); B(dark, x, T + 0.53, z, 0.12, 1.05, 0.12, 0, cyl); B(white, x, T + 1.07, z, 0.9, 0.04, 0.9, 0, cyl) }

  parts.push(...k.build())

  // 乗客: 手すりで外を眺める人と写真を撮る人、芝生で話す人、カフェの人
  const stand: THREE.Matrix4[] = [], photo: THREE.Matrix4[] = []
  const face = (a: number) => Math.atan2(Math.cos(a), Math.sin(a)) // 人の前は +Z。角度 a の外向きを向く
  for (let i = 0; i < 22; i++) {
    const a = ((i + rnd() * 0.6) / 22) * Math.PI * 2, [x, z] = polar(a, RI - 1.3 - rnd() * 0.4)
    if (Math.abs(a - Math.PI) < gap) continue
    ;(i % 4 === 1 ? photo : stand).push(M4(x, T, z, 1, 0.92 + rnd() * 0.12, 1, face(a) + (rnd() - 0.5) * 0.5))
  }
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.2, [x, z] = polar(a, 13 + (i % 3) * 4), b = rnd() * Math.PI * 2
    stand.push(M4(x - Math.sin(b) * 0.45, T, z - Math.cos(b) * 0.45, 1, 0.93, 1, b), M4(x + Math.sin(b) * 0.45, T, z + Math.cos(b) * 0.45, 1, 0.9 + rnd() * 0.1, 1, b + Math.PI))
  }
  for (const [u, v, f] of [[-2.1, -1.5, -Math.PI / 2], [-2.1, 1.2, -Math.PI / 2], [1.6, -3.5, 2.6], [2, 0.9, -2.2], [0.9, 4.2, 0.4]] as const) {
    const [x, z] = at(u, v); stand.push(M4(x, T, z, 1, 0.92 + rnd() * 0.1, 1, cry + f))
  }
  // 出入口の前で待つ人、小島の手すりの人、橋の上の人
  for (const [x, z, f] of [[F + 2.6, -1.6, 0.4], [F + 2.9, 1.2, 2.8], [GX + 7.5, -8.2, Math.PI * 0.85], [GX + 9.5, 6.9, 0.35], [bx - 2, 1.0, 0], [bx + 3, -1.0, Math.PI]] as const) {
    stand.push(M4(x, T, z, 1, 0.92 + rnd() * 0.1, 1, f))
  }
  for (const [pose, ms] of [['stand', stand], ['photo', photo]] as const) parts.push(...new Crowd(pose, ms, { env: 0.6, still: true }).group.children)

  // 島の上に浮かぶ輪の電光掲示板。円筒を内側から見ると左右が逆になるので裏返す
  const tr = 30, th = 2, ty = T + 10, rim = [ty - th / 2 - 0.06, ty + th / 2 + 0.06].map(e => new THREE.TorusGeometry(tr, 0.08, 6, 192).rotateX(Math.PI / 2).translate(0, e, 0))
  const ticker = new Ticker(2 * Math.PI * tr, th, [new THREE.CylinderGeometry(tr, tr, th, 192, 1, true).translate(0, ty, 0)], TAGS[57]!, true, rim)

  // 船体の中なので日は差さない。球の殻で影だけ落とす（描かず、当たり判定にも入れない）
  parts.push(shellOf(new THREE.SphereGeometry(R, 48, 24)))
  mountRoom(s, parts, { c: dome.c, spawn: new THREE.Vector3(5, T + 0.05, 0), has: q => q.length() < R, ticker, name: '展望ドーム' })
}

/** 日を遮るだけの見えない殻（描かず、当たり判定にも入れない） */
export function shellOf(g: THREE.BufferGeometry) {
  const o = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, side: THREE.DoubleSide }))
  o.castShadow = true
  o.userData.lite = true
  return o
}

/**
 * m 単位・部屋の原点基準で作った部品を船の座標（原点を c に置き、Y 軸まわりに ry 回し、縮尺 1/S）へ移して船に載せ、s.lounge を設定する。
 * spawn は乗船して出る位置、look はそこで向く点（省くと船首を向く）、has は部屋の中かどうか（どちらも m 単位・部屋の原点基準）
 */
export function mountRoom(s: Ship, parts: THREE.Object3D[], o: { c: [number, number, number]; ry?: number; spawn: THREE.Vector3; look?: THREE.Vector3; tick?: (p: THREE.Vector3 | null, inside: boolean, dt: number) => void; has: (q: THREE.Vector3) => boolean; ticker: Ticker; name: string }) {
  const S = s.scale, ry = o.ry ?? 0
  for (const t of o.ticker.parts) { t.castShadow = false; t.userData.lite = true; t.userData.managed = t.userData.ticker = true; parts.push(t) }
  const L = new THREE.Matrix4().makeTranslation(...o.c).multiply(new THREE.Matrix4().makeRotationY(ry)).multiply(new THREE.Matrix4().makeScale(1 / S, 1 / S, 1 / S)), m = new THREE.Matrix4()
  for (const p of parts) {
    if (!(p instanceof THREE.Mesh)) continue
    if (p instanceof THREE.InstancedMesh) {
      for (let i = 0; i < p.count; i++) { p.getMatrixAt(i, m); p.setMatrixAt(i, m.premultiply(L)) }
      p.instanceMatrix.needsUpdate = true
      p.computeBoundingSphere(); p.computeBoundingBox()
    } else p.geometry.applyMatrix4(L)
    p.userData.room = true
    s.group.add(p)
    s.small.push(p)
    if (!p.userData.hide && !p.userData.outside) s.rooms.push(p)
  }
  // 部屋と殻は船体の外へ影を落とさないよう、部屋の中にいる間だけ影を作る
  const casts = parts.filter((p): p is THREE.Mesh => p instanceof THREE.Mesh && p.castShadow)
  casts.forEach(p => (p.castShadow = false))
  const c = new THREE.Vector3(...o.c), q = new THREE.Vector3()
  s.lounge = {
    name: o.name,
    spawn: o.spawn.clone().applyMatrix4(L),
    look: o.look?.clone().applyMatrix4(L),
    has: p => o.has(q.copy(p).sub(c).applyAxisAngle(Y_AXIS, -ry).multiplyScalar(S)),
    shade: on => casts.forEach(p => (p.castShadow = on)),
    tick: o.tick,
    ticker: o.ticker,
  }
}

const Y_AXIS = new THREE.Vector3(0, 1, 0)

/** 掲示板で案内の頭に付ける船名（日本語・英語・中国語） */
export const TAGS: Record<number, [string, string, string]> = {
  57: ['LN-057 ハルシオン', 'LN-057 HALCYON', 'LN-057 翠鸟号'],
  3: ['LN-003 グランドアーク', 'LN-003 GRAND ARC', 'LN-003 大弧号'],
  11: ['C1 アンヴィル', 'C1 ANVIL', 'C1 铁砧号'],
  303: ['T-03 モノリス', 'T-03 MONOLITH', 'T-03 巨碑号'],
  707: ['M-7 メリディアン', 'M-7 MERIDIAN', 'M-7 子午号'],
}

/** 段階ごとの船内案内（日本語・英語・中国語の順に流す） */
const NOTICE: Record<string, [string, string, string]> = {
  go: ['船が発進します。揺れますので、お近くの椅子に座るか、手すりにおつかまりください', 'The ship is about to depart. Please take a nearby seat or hold on to a handrail.', '本船即将起航。可能会有晃动，请在附近座椅就座或抓紧扶手。'],
  lift: ['本船は浮上しました。ただいま脚を格納しています。引き続き椅子か手すりをご利用ください', 'We have lifted off and the landing legs are retracting. Please stay seated or keep holding a handrail.', '本船已升空，正在收起着陆支架。请继续就座或抓紧扶手。'],
  ignite: ['まもなく主機関に点火します。加速にご注意ください', 'Main engines igniting shortly. Please be prepared for acceleration.', '主发动机即将点火，请注意加速。'],
  climb: ['ただいま上昇中です。まもなく大気圏を抜けます', 'We are climbing and will leave the atmosphere shortly.', '本船正在上升，即将飞出大气层。'],
  orbit: ['周回軌道に入りました。地球の眺めをお楽しみください', 'We are now in orbit. Please enjoy the view of Earth.', '本船已进入环绕轨道，请欣赏地球美景。'],
  descend: ['降下を開始しました。揺れますので、お近くの椅子に座るか、手すりにおつかまりください', 'We have begun our descent. Please take a nearby seat or hold on to a handrail.', '本船开始下降。可能会有晃动，请在附近座椅就座或抓紧扶手。'],
  land: ['まもなく着水します。脚を展開しています。揺れにご注意ください', 'Splashdown shortly. Landing legs are deploying. Please hold on.', '即将降落水面，着陆支架正在展开，请注意晃动。'],
  arrive: ['到着しました。ご乗船ありがとうございました。お忘れ物のないようご注意ください', 'We have arrived. Thank you for traveling with us. Please take all your belongings with you.', '本船已抵达。感谢您的乘坐，请带好随身物品。'],
}

/**
 * 船内の電光掲示板。bands は u が流れる向き（0〜1 が全長 len m）、v が上下の帯。
 * flip は内側から見ると左右が逆になる面（円筒の内面など）。文字は見る人から見て左へ流れる
 */
export class Ticker {
  parts: THREE.Mesh[] = []
  private stage = ''
  private age = Infinity
  private tex: THREE.CanvasTexture
  private mat: THREE.MeshBasicMaterial
  private cv = document.createElement('canvas')
  constructor(private len: number, h: number, bands: THREE.BufferGeometry[], private tag: [string, string, string], flip = false, frame: THREE.BufferGeometry[] = []) {
    const ppm = Math.min(44, 8192 / len) // 1 m あたりの画素
    this.cv.width = Math.round(len * ppm)
    this.cv.height = Math.round(h * ppm)
    this.tex = new THREE.CanvasTexture(this.cv)
    this.tex.colorSpace = THREE.SRGBColorSpace
    this.tex.wrapS = THREE.RepeatWrapping
    if (flip) this.tex.repeat.x = -1
    this.tex.anisotropy = 8
    this.mat = new THREE.MeshBasicMaterial({ map: this.tex, color: new THREE.Color(1.6, 1.6, 1.6), transparent: true, depthWrite: false, side: THREE.DoubleSide })
    for (const g of bands) { const o = new THREE.Mesh(g, this.mat); o.renderOrder = 4; this.parts.push(o) }
    // 上下の縁の細い枠
    const rim = new THREE.MeshBasicMaterial({ color: 0x1c2026, transparent: true, side: THREE.DoubleSide })
    for (const g of frame) this.parts.push(new THREE.Mesh(g, rim))
    this.show(0)
  }
  private show(a: number) {
    for (const o of this.parts) { o.visible = a > 0; (o.material as THREE.Material).opacity = a }
  }
  private draw(msg: string[]) {
    const text = msg.map((t, i) => (i === 1 ? `[${this.tag[i]}]  ${t}` : `【${this.tag[i]}】${t}`))
    const c = this.cv, g = c.getContext('2d')!, W = c.width, H = c.height
    g.setTransform(1, 0, 0, 1, 0, 0)
    g.clearRect(0, 0, W, H)
    g.fillStyle = 'rgba(6,9,14,0.78)'; g.fillRect(0, 0, W, H)
    g.font = `700 ${Math.round(H * 0.62)}px "Hiragino Sans","Noto Sans JP","PingFang SC","Noto Sans SC",sans-serif`
    g.textBaseline = 'middle'
    // 3 か国語を周長いっぱいに等間隔で並べる。入りきらなければ横に詰める
    const mark = '◆', gapMin = H * 1.2, mw = g.measureText(mark).width
    // 短い案内は輪が空きすぎないよう、3 か国語の組を繰り返す（横に詰めるのは 2 割 5 分まで）
    const one = text.reduce((a, t) => a + g.measureText(t).width + gapMin * 2 + mw, 0)
    const rep = Math.max(1, Math.round(W / one) * one * 0.75 <= W ? Math.round(W / one) : Math.floor(W / one))
    const lines = Array.from({ length: rep }, () => text).flat(), ws = lines.map(t => g.measureText(t).width)
    const need = ws.reduce((a, b) => a + b, 0) + lines.length * (gapMin * 2 + mw)
    const sx = Math.min(1, W / need), gap = (W / sx - ws.reduce((a, b) => a + b, 0)) / lines.length
    g.setTransform(sx, 0, 0, 1, 0, 0)
    let x = 0
    lines.forEach((t, i) => {
      g.fillStyle = '#ff9a3c'; g.fillText(mark, x + (gap - mw) / 2, H / 2)
      x += gap
      g.fillStyle = i % 3 === 1 ? '#ffd9a0' : '#ffc070'; g.fillText(t, x, H / 2 + H * 0.03)
      x += ws[i]!
    })
    // LED の粒に見せる格子
    g.setTransform(1, 0, 0, 1, 0, 0)
    g.globalCompositeOperation = 'source-atop'
    g.fillStyle = 'rgba(0,0,0,0.45)'
    for (let i = 0; i < W; i += 3) g.fillRect(i, 0, 1, H)
    for (let j = 0; j < H; j += 3) g.fillRect(0, j, W, 1)
    g.globalCompositeOperation = 'source-over'
    this.tex.needsUpdate = true
  }
  /** 段階が変わったら案内を流し始め、しばらくしたら消す */
  update(dt: number, stage: string) {
    const LIFE = 45, FADE = 1.5
    if (stage !== this.stage) {
      this.stage = stage
      const t = NOTICE[stage]
      if (t) { this.draw(t); this.age = 0; this.tex.offset.x = 0 } else this.age = Infinity
    }
    if (this.age > LIFE) { if (this.parts[0]!.visible) this.show(0); return }
    this.age += dt
    this.tex.offset.x += (dt * 8) / this.len // 毎秒 8 m
    this.show(Math.min(1, this.age / FADE, (LIFE - this.age) / FADE))
  }
}

/** 展望室を持つ船は、展望室以外の部品（と、外からだけ見せる部屋の部品 userData.hide）を船ごとのレイヤー（HULL_LAYER + i）に移す（その船の展望室の中にいる間だけカメラから外す） */
export function hullLayer(s: Ship, i: number) {
  s.layer = HULL_LAYER + (i % HULL_LAYERS)
  for (const o of s.group.children) if (!o.userData.room || o.userData.hide) o.traverse(c => c.layers.set(s.layer))
}
