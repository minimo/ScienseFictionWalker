import * as THREE from 'three'
import type { V3 } from './kit'

/** 脚 1 本の関節。a 付け根, k 膝, f 足（接地時）、a1 / f1 は格納時。姿勢行列は base から 6 個 */
export interface LegRig { base: number; a: V3; k: V3; f: V3; r: number; a1: V3; f1: V3 }

const v = (p: V3) => new THREE.Vector3(...p)
const ease = (a: number, b: number, x: number) => THREE.MathUtils.smootherstep(x, a, b)

/** 原点 o、X 軸 dir、曲げ面 pole の座標系 */
function frame(o: THREE.Vector3, dir: THREE.Vector3, pole: THREE.Vector3, sx = 1) {
  const x = dir.clone().normalize(), z = x.clone().cross(pole).normalize(), y = z.clone().cross(x)
  return new THREE.Matrix4().makeBasis(x.multiplyScalar(sx), y, z).setPosition(o)
}
/** 線分 a0-b0 に付いた部品を a1-b1 へ移す（stretch なら長さも合わせる） */
function carry(a0: THREE.Vector3, b0: THREE.Vector3, p0: THREE.Vector3, a1: THREE.Vector3, b1: THREE.Vector3, p1: THREE.Vector3, stretch = false) {
  const d0 = b0.clone().sub(a0), d1 = b1.clone().sub(a1)
  return frame(a1, d1, p1, stretch ? d1.length() / d0.length() : 1).multiply(frame(a0, d0, p0).invert())
}
/** h から f へ向かう線に直交する成分 */
const across = (p: THREE.Vector3, d: THREE.Vector3) => p.clone().addScaledVector(d, -p.dot(d) / d.lengthSq())

/** 2 関節の逆運動学で脚を畳む。足は水平のまま上がり、船底の蓋になる */
export function legPose(l: LegRig, t: number, out: THREE.Matrix4[]) {
  const a = v(l.a), k = v(l.k), f = v(l.f), L1 = k.distanceTo(a), L2 = f.distanceTo(k)
  const p0 = across(k.clone().sub(a), f.clone().sub(a)).normalize()
  const h = a.clone().lerp(v(l.a1), ease(0.2, 1, t)), g = f.clone().lerp(v(l.f1), ease(0, 1, t))
  const d = g.clone().sub(h), D = THREE.MathUtils.clamp(d.length(), Math.abs(L1 - L2) + 0.5, L1 + L2 - 0.01)
  // 膝は外側から船首方向へ向きを変え、船体の中に収める
  // 膝の向き（船首側か船尾側か）は接地時のまま保つ
  const pole = across(p0.clone().lerp(new THREE.Vector3(Math.sign(p0.x) || 1, 0.15, 0), ease(0, 0.75, t)), d).normalize()
  const c = (L1 * L1 + D * D - L2 * L2) / (2 * D)
  const n = h.clone().addScaledVector(d.clone().normalize(), c).addScaledVector(pole, Math.sqrt(Math.max(0, L1 * L1 - c * c)))
  const shin = carry(k, f, p0, n, g, pole)
  out[l.base]!.copy(carry(a, k, p0, h, n, pole))
  out[l.base + 1]!.copy(shin)
  out[l.base + 2]!.makeTranslation(g.x - f.x, g.y - f.y, g.z - f.z)
  const s = 1 - 0.58 * ease(0.35, 0.95, t)
  out[l.base + 3]!.makeTranslation(g.x, g.y, g.z).scale(new THREE.Vector3(s, 1, s)).multiply(new THREE.Matrix4().makeTranslation(-f.x, -f.y, -f.z))
  for (const i of [0, 1]) {
    const o = l.r * 0.8 * (i ? 1 : -1), A = a.clone().add(new THREE.Vector3(o, 0, o)), B = k.clone().lerp(f, 0.35).add(new THREE.Vector3(o, 0, o))
    out[l.base + 4 + i]!.copy(carry(A, B, p0, h.clone().add(new THREE.Vector3(o, 0, o)), B.clone().applyMatrix4(shin), pole, true))
  }
}
