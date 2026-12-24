import * as THREE from 'three'

/** 近景の影の範囲の半径（の 2 乗）。Engine の影カメラ（±95 m、中心は視点の前方から最大 25 m ずれる）の角まで含める */
const SHADOW_R2 = 165 * 165

/** インスタンスを個体単位で間引く: 視界の外と、遠すぎて見えないものを描画対象から外す */
class Culler {
  src: Float32Array
  private col?: Float32Array
  private seed?: Float32Array
  private last = new THREE.Vector4(1e9, 0, 0, 0)
  private lastYaw = 9
  /** 動かない群れの全体の範囲 */
  private ball?: THREE.Sphere
  n: number
  constructor(public im: THREE.InstancedMesh, public radius: number, public dynamic: boolean, public min = 0, same?: Culler) {
    this.n = im.count
    this.src = same?.src ?? new Float32Array(im.instanceMatrix.array)
    if (im.instanceColor) this.col = same?.col ?? new Float32Array(im.instanceColor.array)
    const s = im.geometry.attributes.aS
    if (s) this.seed = new Float32Array(s.array)
    im.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    if (!dynamic) { im.computeBoundingSphere(); this.ball = im.boundingSphere!.clone() }
  }
  /** 元の行列を書き換えたあと、動かない群れも次の更新で選び直させる */
  touch() { this.last.x = 1e9 }
  update(p: THREE.Vector3, fx: number, fz: number, yaw: number, pitch: number, fov: number, cosLim: number, sx: number, sz: number) {
    if (!this.dynamic) {
      const l = this.last
      if (Math.abs(p.x - l.x) + Math.abs(p.y - l.y) + Math.abs(p.z - l.z) < 4 && Math.abs(yaw - this.lastYaw) < 0.06 && Math.abs(fov - l.w) < 1) return
      l.set(p.x, p.y, p.z, fov)
      this.lastYaw = yaw
    }
    const R = this.radius * (55 / fov), R2 = R * R, N2 = (this.min * 55 / fov) ** 2, a = this.src, d = this.im.instanceMatrix.array as Float32Array
    if (this.ball && this.ball.center.distanceTo(p) > this.ball.radius + R) { this.im.count = 0; this.im.visible = false; return }
    const steep = Math.abs(pitch) > 0.7
    let k = 0
    for (let i = 0; i < this.n; i++) {
      const o = i * 16, x = a[o + 12]! - p.x, y = a[o + 13]! - p.y, z = a[o + 14]! - p.z, h2 = x * x + z * z
      if (h2 + y * y > R2 || h2 + y * y < N2) continue
      // 近くのものと、近景の影の範囲（視点の前方 55 m を中心に約 ±95 m）にあるものは、影が視界に入るので向きに関わらず残す。
      // 外すと、夕方の長い影が見回すたびに出たり消えたりする
      if (!steep && h2 > 6400 && x * fx + z * fz < cosLim * Math.sqrt(h2) && (a[o + 12]! - sx) ** 2 + (a[o + 14]! - sz) ** 2 > SHADOW_R2) continue
      const q = k * 16
      for (let j = 0; j < 16; j++) d[q + j] = a[o + j]!
      if (this.col) { const c = this.im.instanceColor!.array as Float32Array; c[k * 3] = this.col[i * 3]!; c[k * 3 + 1] = this.col[i * 3 + 1]!; c[k * 3 + 2] = this.col[i * 3 + 2]! }
      if (this.seed) (this.im.geometry.attributes.aS!.array as Float32Array)[k] = this.seed[i]!
      k++
    }
    this.im.count = k
    this.im.visible = k > 0
    this.im.instanceMatrix.needsUpdate = true
    if (this.col) this.im.instanceColor!.needsUpdate = true
    if (this.seed) this.im.geometry.attributes.aS!.needsUpdate = true
  }
}

export class Cullers {
  list: Culler[] = []
  /** min より近いものも外す（近距離用の精細な形と切り替える）。same は同じ並びの群れで、元の行列と色を共有する */
  add(im: THREE.InstancedMesh, radius: number, dynamic = false, min = 0, same?: Culler) {
    const c = new Culler(im, radius, dynamic, min, same)
    this.list.push(c)
    return c
  }
  update(cam: THREE.PerspectiveCamera, yaw: number, pitch: number) {
    const half = Math.atan(Math.tan((cam.fov * Math.PI) / 360) * cam.aspect) + 0.22 // 更新の間引き分の余裕
    const fx = -Math.sin(yaw), fz = -Math.cos(yaw), cl = Math.cos(Math.min(Math.PI, half / Math.max(0.5, Math.cos(pitch))))
    const p = cam.position, sx = p.x + fx * 55, sz = p.z + fz * 55
    for (const c of this.list) c.update(p, fx, fz, yaw, pitch, cam.fov, cl, sx, sz)
  }
}
export const cullers = new Cullers()
