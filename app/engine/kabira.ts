import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { patch } from './atmosphere'
import { M4 } from './city'
import { cullers } from './lod'
import { roadGap } from './roads'
import { KSDF, addCollider, blocked, coast, height, kabiraW, kbeachData, rng, vnoise } from './world'

/** 川平公園の展望台と、湾を見下ろす向き（Engine の視点と同じ） */
export const VIEW = { x: 1439, z: 13617, yaw: 2.1 }
/** 川平公園前の浜（グラスボートの乗り場） */
const BEACH = { x0: 1313, x1: 1418, z0: 13637, z1: 13887 }

const onBeach = (x: number, z: number) => {
  const i = Math.round((x - KSDF.x0) / KSDF.s), j = Math.round((z - KSDF.z0) / KSDF.s)
  return i >= 0 && j >= 0 && i < KSDF.w && j < KSDF.h && kbeachData[j * KSDF.w + i]! > 0
}

/** 茂みの塊（半径 1 前後の凸凹の球を寄せる）。lobes = 1 は遠景用 */
function bushGeometry(lobes: number, detail: number) {
  const r = rng(77), parts: THREE.BufferGeometry[] = []
  for (let k = 0; k < lobes; k++) {
    const a = k * 1.3, q = k ? 0.75 : 0, s = k ? 0.6 + r() * 0.3 : 1
    const g = new THREE.IcosahedronGeometry(lobes > 1 ? s : 1.15, detail)
    const p = g.attributes.position!
    for (let i = 0; i < p.count; i++) {
      const v = new THREE.Vector3().fromBufferAttribute(p, i), n = 1 + (vnoise(v.x * 3 + k * 7, v.z * 3 + v.y * 2) - 0.5) * 0.35
      p.setXYZ(i, v.x * n, v.y * n * 0.8, v.z * n)
    }
    parts.push(g.translate(Math.cos(a) * q, (k ? 0.15 : 0.35) + r() * (lobes > 1 ? 0.2 : 0), Math.sin(a) * q))
  }
  const m = mergeGeometries(parts.map(g => g.toNonIndexed()))
  m.computeVertexNormals()
  return m
}

/** 小島と湾岸の茂み: 川平湾の小島や岸は水際まで木に覆われている */
function makeBushes() {
  const r = rng(4242), ms: THREE.Matrix4[] = []
  const x1 = KSDF.x0 + (KSDF.w - 1) * KSDF.s, z1 = KSDF.z0 + (KSDF.h - 1) * KSDF.s
  for (let z = KSDF.z0 + 60; z < z1 - 60; z += 3.2) for (let x = KSDF.x0 + 60; x < x1 - 60; x += 3.2) {
    const px = x + (r() - 0.5) * 3, pz = z + (r() - 0.5) * 3, d = coast(px, pz)
    if (d < 0.6 || d > 34 || kabiraW(px, pz) < 0.99) continue
    // 岸から離れるほどまばらに（奥は makeTrees の森につなぐ）
    if (r() > (d < 14 ? 0.9 : 0.55) * (0.55 + vnoise(px * 0.03, pz * 0.03))) continue
    if (onBeach(px, pz) || roadGap(px, pz) < 3 || blocked(px, pz, 1.5)) continue
    // 展望台のまわりと、湾を見下ろす向き（北東）は開けておく
    const vx = px - VIEW.x, vz = pz - VIEW.z, vd = Math.hypot(vx, vz)
    if (vd < 12 || (vd < 70 && (-vx * Math.sin(VIEW.yaw) - vz * Math.cos(VIEW.yaw)) / vd > 0.55)) continue
    const y = height(px, pz), k = (1.4 + r() * 1.6) * (d < 3 ? 0.75 : 1)
    ms.push(M4(px, y - 0.3, pz, k * (0.9 + r() * 0.3), k * (0.7 + r() * 0.5), k * (0.9 + r() * 0.3), r() * 6.28))
  }
  const mat = patch(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 }), {
    key: 'kbush',
    vertPars: 'varying float vK;', vertPre: 'vK=fract(instanceMatrix[3].x*.137+instanceMatrix[3].z*.071);',
    fragPars: 'varying float vK;',
    color: 'diffuseColor.rgb=mix(vec3(.030,.056,.016),vec3(.075,.10,.030),vK)*(.45+1.1*vn(vWP.xz*2.3+vWP.y*1.9))*(.65+.6*smoothstep(-.5,1.5,vWP.y-floor(vWP.y/9.)*9.));',
  })
  // 近くは凸凹の塊（影あり）、220 m より先は一つの球
  const g = new THREE.Group()
  for (const [geo, r0, r1, shadow] of [[bushGeometry(5, 1), 0, 220, true], [bushGeometry(1, 1), 220, 3200, false]] as const) {
    const o = new THREE.InstancedMesh(geo, mat, ms.length)
    ms.forEach((m, i) => o.setMatrixAt(i, m))
    o.castShadow = shadow; o.receiveShadow = true
    o.computeBoundingSphere()
    cullers.add(o, r1, false, r0)
    g.add(o)
  }
  return g
}

/** グラスボート: 白い船体に色の帯、日除けの屋根。舳先を浜へ向けて浮かべる */
function makeGlassBoats() {
  const hull = new THREE.Shape([[-1.35, -4.6], [1.35, -4.6], [1.45, 1.8], [0.6, 4.1], [0, 4.6], [-0.6, 4.1], [-1.45, 1.8]].map(([x, y]) => new THREE.Vector2(x, y)))
  const ext = (h: number, y: number, s = 1) => new THREE.ExtrudeGeometry(hull, { depth: h, bevelEnabled: false }).rotateX(-Math.PI / 2).scale(s, 1, s).translate(0, y, 0)
  const white: THREE.BufferGeometry[] = [ext(1.0, -0.45), new THREE.BoxGeometry(2.7, 0.08, 6.2).translate(0, 2.55, 0.5)]
  for (const sx of [-1.25, 1.25]) for (const z of [-2.4, 0.5, 3.2]) white.push(new THREE.BoxGeometry(0.07, 1.95, 0.07).translate(sx, 1.55, z * 0.95))
  white.push(new THREE.BoxGeometry(2.5, 0.5, 0.12).translate(0, 0.8, -4.45)) // 船尾の囲い
  const band = [ext(0.22, 0.25, 1.012)]
  const dark = [new THREE.BoxGeometry(2.4, 0.06, 6.6).translate(0, 0.56, 0.2), new THREE.BoxGeometry(0.7, 0.9, 0.6).translate(0, 0.98, -3.6)] // 甲板と操舵台
  const geo = (l: THREE.BufferGeometry[]) => mergeGeometries(l.map(g => (g.index ? g.toNonIndexed() : g)).map(g => { g.deleteAttribute('uv'); return g }))
  // 浜の沖、水深のある所に一列に並べる
  const ms: THREE.Matrix4[] = [], rys: number[] = [], r = rng(57)
  for (let z = BEACH.z0 + 20; z < BEACH.z1 - 10; z += 13 + r() * 6) {
    let x = BEACH.x1
    while (x > BEACH.x0 - 120 && coast(x, z) > -26) x -= 1
    if (coast(x, z) > -20) continue
    const gx = coast(x + 1, z) - coast(x - 1, z), gz = coast(x, z + 1) - coast(x, z - 1)
    // 舳先（局所 -z）を陸の方へ
    const ry = Math.atan2(gx, gz) + Math.PI + (r() - 0.5) * 0.35
    ms.push(M4(x, 0, z, 1, 1, 1, ry)); rys.push(ry)
  }
  const bob = {
    vertPre: 'float ph=instanceMatrix[3].x*.7+instanceMatrix[3].z*.3; transformed.y+=sin(uTime*1.1+ph)*.07; transformed.y+=transformed.z*sin(uTime*.8+ph)*.012;',
  }
  const g = new THREE.Group()
  const cols = [0x1e6fa8, 0x1aa39a, 0xd9483b, 0x2a8bd0]
  const add = (l: THREE.BufferGeometry[], mat: THREE.Material, tint = false) => {
    const o = new THREE.InstancedMesh(geo(l), mat, ms.length)
    ms.forEach((m, i) => { o.setMatrixAt(i, m); if (tint) o.setColorAt(i, new THREE.Color(cols[i % cols.length]!)) })
    o.castShadow = o.receiveShadow = true
    o.computeBoundingSphere()
    cullers.add(o, 1500)
    g.add(o)
  }
  add(white, patch(new THREE.MeshStandardMaterial({ color: 0xe9ebea, roughness: 0.45 }), { key: 'kboatw', ...bob }))
  add(band, patch(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4 }), { key: 'kboatb', ...bob }), true)
  add(dark, patch(new THREE.MeshStandardMaterial({ color: 0x3a3f42, roughness: 0.7 }), { key: 'kboatd', ...bob }))
  ms.forEach((m, i) => { const p = new THREE.Vector3().setFromMatrixPosition(m); addCollider(p.x, p.z, 3, 9.5, rys[i]) })
  return g
}

/** 川平湾の小物 */
export function makeKabira() {
  const g = new THREE.Group()
  g.add(makeBushes(), makeGlassBoats())
  return g
}
