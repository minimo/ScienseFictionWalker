import * as THREE from 'three'
import type { GlowField } from './atmosphere'
import { M4, glowMat, instanced, paveMaterial, simpleMat } from './city'
import { textTexture } from './landmarks'
import { FLOATS, STREET_Y } from './world'

/**
 * 沖の連絡船の光柱の下に浮かぶ洋上発着場（浮桟橋）。上面は STREET_Y。
 * 縁は手すりで囲み、北（島の側）は連絡艇の着く口として空けておく
 */
export function makeFloats(glow: GlowField) {
  const g = new THREE.Group(), unit = new THREE.BoxGeometry(1, 1, 1)
  const pave = paveMaterial(), hullMat = simpleMat(0x3c4046, 0.75, 0.3), dark = simpleMat(0x24272b, 0.5, 0.7), rubber = simpleMat(0x16171a, 0.9)
  const white = simpleMat(0xe2ded6, 0.55), wood = simpleMat(0x8d6a4b, 0.65)
  const rail: THREE.Matrix4[] = [], bol: THREE.Matrix4[] = [], box: THREE.Matrix4[] = [], whites: THREE.Matrix4[] = [], woods: THREE.Matrix4[] = [], lights: THREE.Matrix4[] = []
  const Y = STREET_Y
  for (const f of FLOATS) {
    // 床版と、海面から出ている浮き函。縁に防舷材
    const top = new THREE.Mesh(new THREE.CylinderGeometry(f.r, f.r, 1.2, 128), pave)
    top.position.set(f.x, Y - 0.6, f.z)
    top.receiveShadow = true
    const hull = new THREE.Mesh(new THREE.CylinderGeometry(f.r - 0.4, f.r - 2.5, 4.4, 128), hullMat)
    hull.position.set(f.x, Y - 3.3, f.z)
    const fender = new THREE.Mesh(new THREE.TorusGeometry(f.r + 0.2, 0.45, 8, 160).rotateX(Math.PI / 2), rubber)
    fender.position.set(f.x, Y - 1.6, f.z)
    g.add(top, hull, fender)
    // 手すり（北の口は空ける）と足もと灯
    const n = Math.round((2 * Math.PI * f.r) / 5), rr = f.r - 1
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2
      if (Math.cos(a) > 0.99) continue
      const x = f.x + Math.sin(a) * rr, z = f.z + Math.cos(a) * rr, l = (2 * Math.PI * rr) / n + 0.05
      rail.push(M4(x, Y + 0.55, z, 0.07, 1.1, 0.07), M4(x, Y + 1.1, z, l, 0.06, 0.06, a), M4(x, Y + 0.6, z, l, 0.06, 0.06, a))
      if (i % 4 === 0) { bol.push(M4(x - Math.sin(a) * 0.8, Y + 0.5, z - Math.cos(a) * 0.8, 0.18, 1, 0.18)); glow.add(x - Math.sin(a) * 0.8, Y + 1, z - Math.cos(a) * 0.8, 0xa8d4ff, 4, 1) }
    }
    // 床の灯りの輪（発着場と同じ意匠）
    for (const [r0, r1, c, p] of [[f.r - 8, f.r - 7.6, 0x8cc8ff, 2.2], [26, 26.5, 0xffb268, 2.4], [14, 14.12, 0xffb268, 1.6]] as const) {
      const m = new THREE.Mesh(new THREE.RingGeometry(r0, r1, 128).rotateX(-Math.PI / 2), glowMat(c, p))
      m.position.set(f.x, Y + 0.025, f.z)
      g.add(m)
    }
    // 北の口の脇の待合（屋根・柱・長椅子）と案内板
    const sz = f.z + f.r - 16
    for (const sx of [-1, 1]) {
      const cx = f.x + sx * 18
      whites.push(M4(cx, Y + 3.6, sz, 16, 0.35, 6))
      lights.push(M4(cx, Y + 3.4, sz, 12, 0.04, 4))
      for (const [dx, dz] of [[-7, -2.5], [7, -2.5], [-7, 2.5], [7, 2.5]] as const) whites.push(M4(cx + dx, Y + 1.8, sz + dz, 0.25, 3.6, 0.25))
      for (const dz of [-1, 1.2]) { woods.push(M4(cx, Y + 0.45, sz + dz, 10, 0.08, 0.5)); box.push(M4(cx, Y + 0.22, sz + dz, 9.6, 0.44, 0.4)) }
    }
    // 口の上に渡した案内板（表裏とも読めるよう 2 枚）
    const sgz = f.z + f.r - 6, sm = new THREE.MeshBasicMaterial({ map: textTexture(f.name, 1280, 200, '#14171c', '#ffd9a8', 104), color: new THREE.Color(1.4, 1.4, 1.4) })
    box.push(M4(f.x - 4.7, Y + 2.25, sgz, 0.3, 4.5, 0.3), M4(f.x + 4.7, Y + 2.25, sgz, 0.3, 4.5, 0.3), M4(f.x, Y + 3.9, sgz, 9.6, 1.6, 0.12))
    for (const ry of [0, Math.PI]) { const m = new THREE.Mesh(new THREE.PlaneGeometry(9, 1.4), sm); m.rotation.y = ry; m.position.set(f.x, Y + 3.9, sgz + (ry ? -0.07 : 0.07)); g.add(m) }
  }
  g.add(
    instanced(unit, dark, rail, true), instanced(unit, glowMat(0xa8d4ff, 3), bol), instanced(unit, dark, box, true),
    instanced(unit, white, whites, true), instanced(unit, wood, woods, true), instanced(unit, glowMat(0xffd6a0, 3), lights),
  )
  return g
}
