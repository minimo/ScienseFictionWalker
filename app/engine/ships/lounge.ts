import * as THREE from 'three'
import { patch } from '../atmosphere'
import { M4, glowMat } from '../city'
import { Kit } from '../landmarks'
import { Crowd } from '../people'
import { rng } from '../world'
import { HULL_LAYER, type Ship } from './kit'

/**
 * 展望ドーム: 船体の中の大きな球の空間と、その中に浮かぶ島。
 * 球の内面は全周が船外カメラの映像を映すディスプレイという設定で、中にいる間は船体を描かずに外の景色をそのまま見せる（Engine）。
 * c は球の中心、r は半径（船の座標）
 */
export const DOME = { c: [-20, 40, 0] as [number, number, number], r: 38 }

/** 島の寸法（m）。top は球の中心からの上面の高さ */
const ISLE = { r: 34, top: -4 }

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
  mesh(new THREE.LatheGeometry([[RI - 0.7, T - 1.2], [RI - 0.7, T + 0.55], [RI, T + 0.55], [RI, T - 1.2], [RI - 0.7, T - 1.2]].map(([x, y]) => new THREE.Vector2(x, y)), 160), stone)
  // 島の下: 先細りの岩塊。輪郭を少しずつ乱す
  const prof: THREE.Vector2[] = []
  for (let i = 0; i <= 24; i++) { const t = i / 24; prof.push(new THREE.Vector2(Math.max(0.4, RI * Math.pow(1 - t, 0.7) * (0.97 + 0.05 * Math.sin(i * 2.3))), T - 1.2 - t * 46)) }
  const under = new THREE.LatheGeometry(prof.reverse(), 72), up = under.attributes.position!
  for (let i = 0; i < up.count; i++) {
    const x = up.getX(i), y = up.getY(i), z = up.getZ(i), a = Math.atan2(z, x), f = 1 + 0.12 * Math.sin(a * 5 + y * 0.21) + 0.07 * Math.sin(a * 13 - y * 0.5) + 0.05 * Math.sin(a * 29 + y * 1.3)
    if (y < T - 1.6) { up.setX(i, x * f); up.setZ(i, z * f) }
  }
  under.computeVertexNormals()
  mesh(under, rock)
  // 縁の下の灯りの輪と、岩の先の光
  mesh(new THREE.TorusGeometry(RI - 0.2, 0.12, 6, 192).rotateX(Math.PI / 2).translate(0, T - 1.4, 0), amber, false)
  mesh(new THREE.TorusGeometry(6, 0.2, 8, 64).rotateX(Math.PI / 2).translate(0, T - 44, 0), cyan, false)

  // 手すり（縁石の上）: ガラスの腰壁と笠木
  const rr = RI - 0.35
  mesh(new THREE.CylinderGeometry(rr, rr, 1.0, 240, 1, true).translate(0, T + 0.55 + 0.5, 0), glass, false).renderOrder = 4
  mesh(new THREE.TorusGeometry(rr, 0.05, 6, 240).rotateX(Math.PI / 2).translate(0, T + 1.58, 0), steel)
  for (let i = 0; i < 96; i++) { const [x, z] = polar((i / 96) * Math.PI * 2, rr); B(steel, x, T + 0.55 + 0.5, z, 0.06, 1.0, 0.06, 0, cyl) }

  // 中央の広場と昇降口、四方へ延びる小道
  mesh(new THREE.CylinderGeometry(9, 9, 0.1, 64).translate(0, T + 0.05, 0), stone)
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4, [x, z] = polar(a, (9 + RI - 1) / 2)
    B(stone, x, T + 0.04, z, RI - 10, 0.08, 3, -a)
  }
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
  for (let i = 0; i < 8; i++) { const [x, z] = polar((i / 8) * Math.PI * 2, RI - 5); B(dark, x, T + 1.8, z, 0.12, 3.6, 0.12, 0, cyl); B(warm, x, T + 3.65, z, 0.32, 0.18, 0.32, 0, ball) }

  // 縁に沿って外を向いた長椅子（小道の間）
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + Math.PI / 8, [x, z] = polar(a, RI - 3), ry = -a
    B(wood, x, T + 0.42, z, 0.5, 0.08, 2.4, ry); B(dark, x, T + 0.2, z, 0.4, 0.4, 2.2, ry)
    const [bx, bz] = polar(a, RI - 3.3); B(wood, bx, T + 0.75, bz, 0.08, 0.6, 2.4, ry)
  }
  // 東屋のカフェ（角度 ca の方角）
  const ca = 2.45, [cx, cz] = polar(ca, 22), cry = -ca
  const at = (u: number, v: number) => { const c = Math.cos(cry), sn = Math.sin(cry); return [cx + u * c + v * sn, cz - u * sn + v * c] as const }
  // 木（小道・広場・東屋を避けて）
  for (let i = 0, n = 0; i < 80 && n < 9; i++) {
    const a = rnd() * Math.PI * 2, r = 12 + rnd() * (RI - 19), [x, z] = polar(a, r)
    const path = Math.abs((((a - Math.PI / 4) % (Math.PI / 2)) + Math.PI / 2) % (Math.PI / 2) - Math.PI / 4) * r
    if (path < 4.5 || Math.hypot(x - cx, z - cz) < 10) continue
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
    ;(i % 4 === 1 ? photo : stand).push(M4(x, T, z, 1, 0.92 + rnd() * 0.12, 1, face(a) + (rnd() - 0.5) * 0.5))
  }
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.2, [x, z] = polar(a, 13 + (i % 3) * 4), b = rnd() * Math.PI * 2
    stand.push(M4(x - Math.sin(b) * 0.45, T, z - Math.cos(b) * 0.45, 1, 0.93, 1, b), M4(x + Math.sin(b) * 0.45, T, z + Math.cos(b) * 0.45, 1, 0.9 + rnd() * 0.1, 1, b + Math.PI))
  }
  for (const [u, v, f] of [[-2.1, -1.5, -Math.PI / 2], [-2.1, 1.2, -Math.PI / 2], [1.6, -3.5, 2.6], [2, 0.9, -2.2], [0.9, 4.2, 0.4]] as const) {
    const [x, z] = at(u, v); stand.push(M4(x, T, z, 1, 0.92 + rnd() * 0.1, 1, cry + f))
  }
  for (const [pose, ms] of [['stand', stand], ['photo', photo]] as const) parts.push(...new Crowd(pose, ms, { env: 0.6, still: true }).group.children)

  // 船体の中なので日は差さない。球の殻で影だけ落とす（描かず、当たり判定にも入れない）
  const shell = new THREE.Mesh(new THREE.SphereGeometry(R, 48, 24), new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, side: THREE.DoubleSide }))
  shell.castShadow = true
  shell.userData.lite = true
  parts.push(shell)

  // m 単位・球の中心基準で作ったものを船の座標へ移して、船の直下に置く
  const L = new THREE.Matrix4().makeTranslation(...dome.c).multiply(new THREE.Matrix4().makeScale(1 / S, 1 / S, 1 / S)), m = new THREE.Matrix4()
  for (const o of parts) {
    if (!(o instanceof THREE.Mesh)) continue
    if (o instanceof THREE.InstancedMesh) {
      for (let i = 0; i < o.count; i++) { o.getMatrixAt(i, m); o.setMatrixAt(i, m.premultiply(L)) }
      o.instanceMatrix.needsUpdate = true
      o.computeBoundingSphere(); o.computeBoundingBox()
    } else o.geometry.applyMatrix4(L)
    o.userData.room = true
    s.group.add(o)
    s.small.push(o)
  }
  // 島と球の殻は船体の外へ影を落とさないよう、ドームの中にいる間だけ影を作る
  const casts = parts.filter((o): o is THREE.Mesh => o instanceof THREE.Mesh && o.castShadow)
  casts.forEach(o => (o.castShadow = false))
  const c = new THREE.Vector3(...dome.c)
  s.lounge = {
    spawn: new THREE.Vector3(5, T + 0.05, 0).applyMatrix4(L),
    has: q => q.distanceTo(c) < dome.r,
    shade: on => casts.forEach(o => (o.castShadow = on)),
  }
}

/** 展望ドームを持つ船は、ドーム以外の部品を HULL_LAYER に移す（ドームの中にいる間はカメラから外す） */
export function hullLayer(s: Ship) {
  for (const o of s.group.children) if (!o.userData.room) o.traverse(c => c.layers.set(HULL_LAYER))
}
