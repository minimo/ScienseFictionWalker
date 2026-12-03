import * as THREE from 'three'
import type { GlowField } from './atmosphere'
import { lid, parts, type P2, type Part } from './buildings'
import { facadeMaterial, hipGeometry, simpleMat, tileMaterial } from './city'
import { decal, proc } from './crossing'
import { Kit, board, frame, textMat, textTexture } from './landmarks'
import { EXTRA_LAMPS } from './roads'
import { CROWD, HALL, HALL_TERRACE as TR, NO_TREES, PARKED, STREET_Y as Y, addCollider, blocked, rng, vnoise } from './world'

// 石垣市役所の旧庁舎（2021 年に移転する前の姿）。輪郭と駐車場は OpenStreetMap、正面の外観は公開写真を見て作ったもの。
// 局所座標: 正面の中央が原点、+v = 正面（南）の外側、u = 正面から見て右（東）
/** 東と北の駐車場 */
const LOTS: P2[][] = [
  [[136.4, 336.9], [125.8, 298.8], [116.4, 299.3], [83.1, 314.4], [102.6, 346.7]],
  [[165.4, 433.2], [130, 389.1], [128.3, 384], [186.6, 370], [189, 370.1], [176.6, 425.6], [174, 430], [171.1, 433]],
]
const inside = (g: P2[], x: number, z: number) => g.reduce((c, [ax, az], i) => {
  const [bx, bz] = g[(i + 1) % g.length]!
  return az > z !== bz > z && x < ax + ((bx - ax) * (z - az)) / (bz - az) ? !c : c
}, false)

/** 正面の塔の青い輪の紋（輪の内側は透かし） */
function ring() {
  const c = document.createElement('canvas')
  c.width = c.height = 512
  const g = c.getContext('2d')!, arc = (r: number, w: number, f: string) => { g.strokeStyle = f; g.lineWidth = w; g.beginPath(); g.arc(256, 256, r, 0, 7); g.stroke() }
  arc(222, 46, '#3f86c4'); arc(122, 62, '#3f86c4')
  g.fillStyle = '#3f86c4'; g.fillRect(228, 40, 56, 90)
  g.fillStyle = '#d9d7d0'; g.fillRect(226, 372, 60, 122)
  return decal(c, 0.05)
}

export function makeCityHall(glow: GlowField) {
  const g = new THREE.Group(), k = new Kit(), glass: Part[] = [], r = rng(1970), F = frame(HALL.x, HALL.z, HALL.ry), { M, at } = F, T = TR.h
  // 雨だれの筋が残る白い塗装
  const white = proc('hallwhite', 0.9, '', `{ vec3 n=abs(normalize(cross(dFdx(vWP),dFdy(vWP)))); float a=n.z>n.x?vWP.x:vWP.z; float st=vn(vec2(a*3.1,vWP.y*.16))*.6+vn(vec2(a*9.,vWP.y*.4))*.4;
    diffuseColor.rgb=vec3(.66,.65,.62)*(.9+.12*vn(vec2(a,vWP.y)*1.3))*mix(vec3(1.),vec3(.62,.60,.56),smoothstep(.58,.82,st)*step(n.y,.6)); }`)
  const stone = proc('hallstone', 0.95, '', `{ vec3 n=abs(normalize(cross(dFdx(vWP),dFdy(vWP)))); vec2 q=(n.y>.7?vWP.xz:vec2(n.z>n.x?vWP.x:vWP.z,vWP.y))/vec2(.62,.31); q.x+=.5*step(.5,fract(q.y*.5)); vec2 f=abs(fract(q)-.5);
    diffuseColor.rgb=mix(vec3(.10,.097,.088),vec3(.27,.26,.235),vn(q*3.3)*.7+h21(floor(q))*.3)*(.75+.4*vn(q*21.))*(1.-.5*max(smoothstep(.45,.49,f.x),smoothstep(.43,.48,f.y))*step(n.y,.7)); }`)
  const lawn = proc('halllawn', 0.95, '', 'diffuseColor.rgb=mix(vec3(.045,.085,.02),vec3(.10,.15,.04),vn(vWP.xz*2.1)*.6+vn(vWP.xz*13.)*.4);')
  const asphalt = simpleMat(0x3a3a3a, 0.92), paint = simpleMat(0xb0afa8, 0.85), dark = simpleMat(0x16181a, 0.5), alu = simpleMat(0xb9bcbe, 0.4, 0.4), pale = simpleMat(0x9d998f, 0.9), hedge = simpleMat(0x24451a, 0.95), bloom = simpleMat(0xd0562a, 0.8), steel = simpleMat(0xd4d6d6, 0.4, 0.3)
  asphalt.polygonOffset = paint.polygonOffset = true
  asphalt.polygonOffsetFactor = asphalt.polygonOffsetUnits = -2; paint.polygonOffsetFactor = paint.polygonOffsetUnits = -4
  const ball = new THREE.SphereGeometry(1, 14, 10), rod = new THREE.CylinderGeometry(1, 1, 1, 12)
  const box = (m: THREE.Material, u0: number, u1: number, y0: number, y1: number, v0: number, v1: number) => k.put(m, M((u0 + u1) / 2, Y + (y0 + y1) / 2, (v0 + v1) / 2, u1 - u0, y1 - y0, v1 - v0))
  const solid = (u0: number, u1: number, v0: number, v1: number) => { const [x, z] = at((u0 + u1) / 2, (v0 + v1) / 2); addCollider(x, z, u1 - u0, v1 - v0, F.ry) }

  // ---- 正面の棟（3 階建て。1 階の手前はピロティ） ----
  const W = 6.45, V1 = -6, VW = -1.5, TOP = T + 13.6
  box(white, -W + 0.4, W - 0.4, T + 4.2, TOP, -23, VW); box(white, -W + 0.4, W - 0.4, 0, T + 4.2, -23, V1); solid(-W, W, -23, V1)
  box(pale, -W, W, T + 4.0, T + 4.2, V1, 0)
  // 枠: 4 本の柱と梁
  for (const u of [-6.2, 6.2]) { box(white, u - 0.25, u + 0.25, T, T + 14.3, -1.6, 0); solid(u - 0.25, u + 0.25, -1.6, 0) }
  for (const u of [-2.35, 2.35]) { box(white, u - 0.22, u + 0.22, T, T + 13.1, -0.9, 0.75); solid(u - 0.22, u + 0.22, -0.9, 0.75) }
  for (const u of [-5.9, 5.9]) { box(white, u - 0.2, u + 0.2, T, T + 4.2, V1 + 0.4, V1 + 0.8); solid(u - 0.2, u + 0.2, V1 + 0.4, V1 + 0.8) }
  for (const [a, b, v] of [[4.2, 5.8, 0], [8.2, 9.5, 0], [12.3, 14.3, 0]] as const) box(white, -6.2, 6.2, T + a, T + b, VW - 0.1, v - 0.2)
  box(white, -W, W, TOP - 0.2, T + 14.3, -23, -22.7); for (const s of [-1, 1]) box(white, Math.min(s * W, s * (W - 0.3)), Math.max(s * W, s * (W - 0.3)), TOP - 0.2, T + 14.3, -23, -1)
  // 青い輪の塔
  const tower = new THREE.Shape(([[-2.57, 0], [2.57, 0], [2.57, 4.4], [-2.57, 4.4]] as P2[]).map(p => new THREE.Vector2(...p))), hole = new THREE.Path()
  hole.absarc(0, 2.2, 0.72, 0, Math.PI * 2, true)
  tower.holes.push(hole)
  k.put(white, M(0, Y + T + 13.1, -0.85, 1, 1, 1), new THREE.ExtrudeGeometry(tower, { depth: 1.6, bevelEnabled: false, curveSegments: 24 }))
  board(g, ring(), M(0, Y + T + 15.3, 0.77, 4, 4, 1))
  // 窓（2 階の左端だけは壁）
  const win = (u: number, y: number, v: number, w: number, h: number, a: number) => {
    glass.push({ m: M(u + Math.sin(a) * 0.04, Y + y, v + Math.cos(a) * 0.04, w, h, 1, a), s: [r(), 0.3, 0, 0] })
    const on = (t: number, yy: number, sx: number, sy: number) => k.put(alu, M(u + Math.sin(a) * 0.08 + Math.cos(a) * t, Y + yy, v + Math.cos(a) * 0.08 - Math.sin(a) * t, sx, sy, 0.06, a))
    for (const t of [-w / 2, 0, w / 2]) on(t, y + h / 2, 0.07, h)
    for (const q of [0, h * 0.62, h]) on(0, y + q, w, 0.06)
  }
  for (const [y, h] of [[5.8, 2.1], [9.5, 2.5]] as const) for (const [u, w] of [[-4.3, 3.3], [0, 4.2], [4.3, 3.3]] as const) if (y > 6 || u > -1) win(u, T + y, VW, w, h, 0)
  // 入口
  for (const u of [-3.6, 0, 3.6]) glass.push({ m: M(u, Y + T, V1 + 0.04, 3.3, 2.9, 1), s: [0.37 + u * 0.05, 0.7, 1, 0] })
  for (let u = -5.2; u <= 5.2; u += 1.04) box(alu, u - 0.035, u + 0.035, T, T + 2.9, V1 + 0.05, V1 + 0.12)
  box(alu, -5.2, 5.2, T + 2.1, T + 2.2, V1 + 0.05, V1 + 0.13)
  for (const u of [-3.5, 0, 3.5]) { box(steel, u - 0.6, u + 0.6, T + 3.93, T + 4, -3.6, -3.4); const [x, z] = at(u, -3.5); glow.add(x, Y + T + 3.8, z, 0xf4f2e4, 4, 0.9) }
  { const [x, z] = at(0, -3); EXTRA_LAMPS.push({ x, y: Y + T + 3.9, z }) }
  // 棟の側面: 斜めの日除けと小窓
  const fin = new THREE.ExtrudeGeometry(new THREE.Shape(([[0, 0], [1.25, 0.75], [1.25, 1.0], [0, 1.0]] as P2[]).map(p => new THREE.Vector2(...p))), { depth: 1, bevelEnabled: false }).translate(0, 0, -0.5)
  for (const s of [-1, 1]) for (const y of [7.6, 11.6]) k.put(white, M(s * (W - 0.4), Y + T + y, -11.5, 1, 1, 20.5, s > 0 ? 0 : Math.PI), fin)
  for (const s of [-1, 1]) for (let v = -20; v < -3; v += 3.4) for (const y of [1.2, 5.6, 9.6]) if (y > 2 || v < V1 - 1) win(s * (W - 0.4), T + y, v, 2.5, 1.7, (s * Math.PI) / 2)

  // ---- 翼棟（2 階建て）と、それを結ぶ中央部 ----
  const H = 8.8
  box(white, -7.3, 6.6, 0, TOP, -57, -22.4); solid(-7.3, 6.6, -57, -22.4)
  for (const [u0, u1, v0, v1] of [[-33, 33, -35, -22.4], [-32, 33, -57, -43.5]] as const) {
    box(white, u0, u1, 0, H, v0, v1); solid(u0, u1, v0, v1)
    box(white, u0 - 0.2, u1 + 0.2, H - 0.1, H + 0.7, v1 - 0.1, v1 + 0.9); box(white, u0 - 0.2, u1 + 0.2, H - 0.1, H + 0.7, v0 - 0.9, v0 + 0.1)
    for (const [a, v] of [[0, v1], [Math.PI, v0]] as const) {
      const s = a ? -1 : 1
      box(white, u0, u1, 4.1, 4.5, Math.min(v, v + s * 0.9), Math.max(v, v + s * 0.9))
      for (let u = u0 + 1.65; u < u1; u += 3.3) {
        box(white, u - 1.65 - 0.14, u - 1.65 + 0.14, 0, H, Math.min(v, v + s * 0.85), Math.max(v, v + s * 0.85))
        if (u > -8.6 && u < 8 && !(v === v0 && v0 < -50)) continue // 中央部に隠れる所
        win(u, 1.1, v, 2.9, 1.9, a); win(u, 5.4, v, 2.9, 1.9, a)
        if (r() < 0.4) box(pale, u - 0.4, u + 0.4, 4.5, 5.1, v + s * 0.5 - 0.17, v + s * 0.5 + 0.17) // 室外機
      }
    }
    for (const [u, a] of [[u0, -Math.PI / 2], [u1, Math.PI / 2]] as const) for (const y of [1.1, 5.4]) win(u, y, (v0 + v1) / 2, 2.2, 1.9, a)
  }
  for (const [s, v] of [[1, -39], [-1, -39]] as const) for (const y of [1.1, 5.4, 9.8]) win(s > 0 ? 6.6 : -7.3, y, v, 4, 1.9, (s * Math.PI) / 2)
  for (const [u, v] of [[-3, -40], [4, -50], [18, -30], [22, -50]] as P2[]) { const y = Math.abs(u) < 7 ? TOP : H; box(pale, u - 1.1, u + 1.1, y, y + 1.8, v - 0.8, v + 0.8); k.put(alu, M(u + 3, Y + y + 1.1, v, 0.75, 2.2, 0.75), rod) }

  // 西隣の白い棟（輪郭は実データ。用途と窓は見立て）
  const side: P2[] = [[196.1, 316.9], [198.3, 305.8], [180.9, 302.5], [164, 298.5], [163.8, 305.4], [155.1, 308.7], [156, 311.2], [151.9, 312.6], [156.1, 323.5], [176.4, 316.4], [183.3, 314.6]]
  const sd = side.reduce((a, p, i) => { const q = side[(i + 1) % side.length]!; return a + p[0] * q[1] - q[0] * p[1] }, 0) > 0 ? side : [...side].reverse(), SH = 11.5
  sd.forEach(([ax, az], i) => {
    const [bx, bz] = sd[(i + 1) % sd.length]!, dx = bx - ax, dz = bz - az, L = Math.hypot(dx, dz), S = frame((ax + bx) / 2, (az + bz) / 2, Math.atan2(dz, -dx))
    k.put(white, S.M(0, Y + SH / 2, -0.2, L, SH, 0.4))
    { const [x, z] = S.at(0, -0.6); addCollider(x, z, L, 1.2, S.ry) }
    for (let q = 0, n = Math.floor(L / 4); q < n; q++) {
      const t = ((q + 0.5) / n - 0.5) * L
      k.put(dark, S.M(t, Y + 9, 0, 1, 1, 0.06), rod2)
      for (const y of [1, 5.2]) glass.push({ m: S.M(t, Y + y, 0.04, 2.2, 1.9, 1), s: [r(), 0.3, 0, 0] })
      k.put(white, S.M(t - L / n / 2, Y + SH / 2, 0.2, 0.3, SH, 0.5))
    }
  })
  const roof = new THREE.Mesh(lid(sd, Y + SH - 0.5), pale)
  roof.receiveShadow = true
  g.add(roof)

  // ---- 玄関前の基壇と石段 ----
  box(pale, TR.u0, TR.u1, 0, T, V1, TR.v1)
  for (let i = 0; i < 5; i++) box(stone, -3.15, 3.15, 0, T * (1 - i / 5), TR.v1 + i * 0.35, TR.v1 + (i + 1) * 0.35)
  for (const [a, b] of [[TR.u0, -W], [W, TR.u1]] as const) { // 手すりで囲む（建物側・両脇）
    box(steel, a, b, T + 0.95, T + 1.02, V1, V1 + 0.07); solid(a, b, V1 - 0.2, V1 + 0.1)
    const e = a < 0 ? a : b
    box(steel, e - 0.04, e + 0.04, T + 0.95, T + 1.02, V1, TR.v1); solid(e - 0.15, e + 0.15, V1, TR.v1)
    for (let v = V1; v <= TR.v1; v += 0.45) box(steel, e - 0.02, e + 0.02, T, T + 0.95, v - 0.02, v + 0.02)
  }

  // ---- 参道の両側: 石垣で囲った植え込み ----
  const A = TR.v1, B = 26.2, AH = 0.86
  for (const [u0, u1] of [[-14.2, -3.15], [3.15, 10.4]] as const) {
    solid(u0, u1, A, B); box(lawn, u0 + 0.5, u1 - 0.5, 0, AH - 0.12, A, B - 0.5)
    box(stone, u0, u0 + 0.75, 0, AH, A, B); box(stone, u1 - 0.75, u1, 0, AH, A, B); box(stone, u0, u1, 0, AH, B - 0.75, B)
    // 赤い花の生け垣
    const e = u0 < 0 ? u1 - 1.35 : u0 + 1.35
    for (let v = A + 0.6; v < (u0 < 0 ? 15 : 22.5); v += 0.55) {
      const h = 0.42 + 0.08 * vnoise(v * 3, u0 * 5 + 99)
      k.put(hedge, M(e, Y + AH + h * 0.7, v, 0.62, h, 0.42), ball)
      for (let q = 0; q < 4; q++) k.put(bloom, M(e + (r() - 0.5) * 0.9, Y + AH + h * 1.45 + r() * 0.1, v + (r() - 0.5) * 0.5, 0.045, 0.035, 0.045), ball)
    }
  }
  const path = new THREE.Mesh(lid(([[-3.15, A], [3.15, A], [3.15, 28.5], [-3.15, 28.5]] as P2[]).map(p => at(...p)).reverse(), Y + 0.03), asphalt)
  asphalt.side = THREE.DoubleSide
  path.receiveShadow = true
  g.add(path)
  // 庁名の石
  const st = frame(...at(-6.4, 24.4), F.ry), sy = Y + AH - 0.1
  for (const u of [-0.85, 0.75]) k.put(stone, st.M(u, sy + 0.25, 0, 0.7, 0.55, 0.6))
  k.put(pale, st.M(0, sy + 1.1, 0, 2.7, 1.2, 0.42))
  board(g, textMat(textTexture('石垣市役所', 640, 220, '#9d998f', '#26241f', 104)), st.M(-0.05, sy + 1.12, 0.22, 2.3, 0.8, 1))
  // 赤瓦を載せた短い塀（右手前）
  box(white, 5.2, 9.2, AH, AH + 1.1, 24.2, 24.55); k.put(tileMaterial(), M(7.2, Y + AH + 1.1, 24.37, 4.5, 0.42, 0.95), hipGeometry())
  // 旗竿
  const cloth = [0xe4e4e0, 0x3f86c4, 0xe4e4e0].map(c => simpleMat(c, 0.8))
  ;[4.9, 7.6, 9.6].forEach((u, i) => { k.put(steel, M(u, Y + AH + 5.6, A + 1.2 + i * 0.5, 0.055, 11.4, 0.055), rod); k.put(steel, M(u, Y + AH + 11.4, A + 1.2 + i * 0.5, 0.11, 0.11, 0.11), ball); if (i) k.put(cloth[i]!, M(u + 0.85, Y + AH + 10.2, A + 1.2 + i * 0.5, 1.6, 1.05, 0.02, 0.12)) })
  // 松: 傾いた幹と、平たい枝葉のかたまり
  const bark = simpleMat(0x3a2a20, 0.95), needle = proc('needle', 0.95, '', 'diffuseColor.rgb=mix(vec3(.012,.030,.010),vec3(.055,.095,.030),vn(vWP.xz*6.+vWP.y*4.)*.6+vn(vWP.xy*23.)*.4);'), tuft = new THREE.IcosahedronGeometry(1, 4), tp = tuft.attributes.position!
  for (let i = 0; i < tp.count; i++) { const f = 0.72 + 0.5 * vnoise(tp.getX(i) * 5 + 30, tp.getZ(i) * 5 + tp.getY(i) * 4 + 30); tp.setXYZ(i, tp.getX(i) * f, tp.getY(i) * f, tp.getZ(i) * f) }
  tuft.computeVertexNormals()
  for (const [u, v, h] of [[-9, 21, 5.2], [-11.5, 14.5, 6.4], [-6.4, 17.5, 3.6], [-12.2, 23.6, 4.2], [8.8, 19, 4]] as const) {
    const a = r() * 6.28, lx = Math.cos(a) * 0.22, lz = Math.sin(a) * 0.22
    k.put(bark, M(u + (lx * h) / 2, Y + AH + h / 2 - 0.2, v + (lz * h) / 2, 0.17, h, 0.17, 0, lz, -lx), rod)
    for (let q = 0; q < 9; q++) {
      const b = q * 2.4, t = 0.45 + (q / 9) * 0.6, R = (1.15 - t * 0.6) * h * 0.42, x = u + lx * h * t + Math.cos(b) * R, z = v + lz * h * t + Math.sin(b) * R, y = Y + AH + h * t
      k.put(needle, M(x, y, z, h * 0.27, h * 0.085, h * 0.25, b), tuft)
      const bx = u + lx * h * t - x, bz = v + lz * h * t - z
      k.put(bark, M(x + bx / 2, y - 0.15, z + bz / 2, 0.06, 0.06, Math.hypot(bx, bz), Math.atan2(bx, bz)))
    }
  }

  // ---- 駐車場 ----
  for (const lot of LOTS) {
    const m = new THREE.Mesh(lid(lot, Y + 0.03), asphalt)
    m.receiveShadow = true
    g.add(m)
    const l = lot.map(([x, z]): P2 => { const dx = x - HALL.x, dz = z - HALL.z, c = Math.cos(F.ry), s = Math.sin(F.ry); return [dx * c - dz * s, dx * s + dz * c] })
    const u0 = Math.min(...l.map(p => p[0])), u1 = Math.max(...l.map(p => p[0])), v0 = Math.min(...l.map(p => p[1])), v1 = Math.max(...l.map(p => p[1]))
    // 2 列 1 組（頭合わせ）と通路 6m
    for (let v = v0 + 3.5, row = 0; v < v1; v += row % 2 ? 11 : 5.2, row++) for (let u = u0 + 1.3; u < u1; u += 2.6) {
      const [x, z] = at(u, v)
      if (!([[-1.3, -2.6], [1.3, -2.6], [1.3, 2.6], [-1.3, 2.6]] as const).every(([a, b]) => inside(lot, ...at(u + a, v + b))) || blocked(x, z, 2.4)) continue
      for (const s of [-1.3, 1.3]) k.put(paint, M(u + s, Y + 0.035, v, 0.1, 0.03, 4.8))
      if (r() < 0.55) PARKED.push({ x, z, a: F.ry + (row % 2 ? Math.PI : 0) })
    }
  }
  NO_TREES.push({ x: HALL.x, z: HALL.z, r: 34 }, { x: 110, z: 322, r: 32 }, { x: 158, z: 400, r: 38 })
  for (const [u, v, a] of [[-1.8, 3.5, 3], [-1.1, 3.9, 4.2], [4.2, 2.2, 0.4], [1.3, 12, 3.1], [-1.4, 21, 0.2]] as const) { const [x, z] = at(u, v); CROWD.push({ x, z, a: a + F.ry }) }
  g.add(parts(new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0), facadeMaterial(), glass))
  const built = k.build()
  for (const m of built) if (m.material === paint) m.castShadow = false
  g.add(...built)
  return g
}
/** 半円の高窓 */
const rod2 = new THREE.CircleGeometry(1.1, 20, 0, Math.PI).translate(0, 0, 0.6)
