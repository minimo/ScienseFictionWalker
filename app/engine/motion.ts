import * as THREE from 'three'
import { cullers } from './lod'

/** 動く物を包む箱。前のコマからの動きを、箱の中にある画素の速度として書く */
interface Rigid { o: THREE.Object3D; box: THREE.Box3; prev: THREE.Matrix4; cur: THREE.Matrix4; seen: boolean; on: () => boolean }
const MAX = 256, REACH = 260
const A = new THREE.Matrix4(), B = new THREE.Matrix4(), C = new THREE.Matrix4(), D = new THREE.Matrix4(), S = new THREE.Vector3(), P = new THREE.Vector3()

/**
 * 画素ごとの速度（画面の動き）のための、動く物の一覧。
 * マテリアルや頂点を増やさず、物を包む箱を画面に描いて、奥行きから求めた点が箱の中にあれば「その物と一緒に動いた」とみなす。
 * 車・人・トラム・連絡艇・高速船・航行中の船・旅客機のどれも同じ仕組みで扱える（手足の振りまでは追わない）
 */
export class Movers {
  private list: Rigid[] = []
  /** 中身が出入りする組（近くの人物など）。子ごとに同じ箱で追う */
  private groups: { g: THREE.Object3D; box: THREE.Box3 }[] = []
  /** cullers を通さないインスタンスの群れ */
  private loose: { src: Float32Array; n: number; im: THREE.InstancedMesh; min: number; radius: number }[] = []
  private known = new Set<THREE.Object3D>()
  private past = new Map<object, Float32Array>()
  private toView = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 16), 16)
  private toBox = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 16), 16)
  private toPrev = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 16), 16)
  geo = new THREE.InstancedBufferGeometry()
  count = 0
  constructor() {
    const b = new THREE.BoxGeometry(1, 1, 1)
    this.geo.setAttribute('position', b.attributes.position!)
    this.geo.setIndex(b.index)
    for (const [n, a] of [['aView', this.toView], ['aBox', this.toBox], ['aPrev', this.toPrev]] as const) { a.setUsage(THREE.DynamicDrawUsage); this.geo.setAttribute(n, a) }
    this.geo.instanceCount = 0
  }
  /** box は物の座標（m）。省けば今の形から求める */
  add(o: THREE.Object3D, box?: THREE.Box3, on: () => boolean = () => true) {
    if (!box) {
      o.updateWorldMatrix(true, true)
      const inv = new THREE.Matrix4().copy(o.matrixWorld).invert(), m = new THREE.Matrix4(), b = new THREE.Box3()
      box = new THREE.Box3()
      o.traverse(c => {
        const g = (c as THREE.Mesh).geometry
        if (!g || (c as THREE.Points).isPoints || (c as unknown as THREE.InstancedMesh).isInstancedMesh) return
        if (!g.boundingBox) g.computeBoundingBox()
        box!.union(b.copy(g.boundingBox!).applyMatrix4(m.multiplyMatrices(inv, c.matrixWorld)))
      })
    }
    this.list.push({ o, box, prev: new THREE.Matrix4(), cur: new THREE.Matrix4(), seen: false, on })
  }
  track(g: THREE.Object3D, box: THREE.Box3) { this.groups.push({ g, box }) }
  instances(im: THREE.InstancedMesh) { this.loose.push({ src: im.instanceMatrix.array as Float32Array, n: im.count, im, min: 0, radius: 2500 }) }
  /** o と一緒に動いている物の「いまの視点座標 → 直前のコマの視点座標」 */
  carry(o: THREE.Object3D, viewInv: THREE.Matrix4, prevView: THREE.Matrix4, out: THREE.Matrix4) {
    const m = this.list.find(q => q.o === o)
    if (!m || !m.seen) return false
    out.copy(prevView).multiply(m.prev).multiply(A.copy(o.matrixWorld).invert()).multiply(viewInv)
    return true
  }
  private put(cur: THREE.Matrix4, prev: THREE.Matrix4, box: THREE.Box3, view: THREE.Matrix4, viewInv: THREE.Matrix4, prevView: THREE.Matrix4, lift: number) {
    if (this.count >= MAX) return
    const k = this.count++ * 16, y0 = box.min.y + lift
    A.makeScale(box.max.x - box.min.x, box.max.y - y0, box.max.z - box.min.z).setPosition((box.min.x + box.max.x) / 2, (y0 + box.max.y) / 2, (box.min.z + box.max.z) / 2)
    B.multiplyMatrices(view, cur).multiply(A)
    B.toArray(this.toView.array as Float32Array, k)
    B.invert().toArray(this.toBox.array as Float32Array, k)
    B.multiplyMatrices(prevView, prev).multiply(A.copy(cur).invert()).multiply(viewInv)
    B.toArray(this.toPrev.array as Float32Array, k)
  }
  /** 描画の直前に 1 コマに 1 回呼ぶ */
  update(eye: THREE.Vector3, view: THREE.Matrix4, viewInv: THREE.Matrix4, prevView: THREE.Matrix4) {
    this.count = 0
    for (const { g, box } of this.groups) for (const o of g.children) if (!this.known.has(o)) { this.known.add(o); this.add(o, box, () => o.visible) }
    for (const m of this.list) {
      if (!m.on()) { m.seen = false; continue }
      m.cur.copy(m.o.matrixWorld)
      if (m.seen && !m.cur.equals(m.prev)) {
        const r = m.box.getSize(S).length() * 0.5 * m.cur.getMaxScaleOnAxis(), d = m.box.getCenter(P).applyMatrix4(m.cur).distanceTo(eye)
        if (d < Math.max(REACH, r * 40)) this.put(m.cur, m.prev, m.box, view, viewInv, prevView, 0.02)
      }
    }
    for (const c of cullers.list) if (c.dynamic) this.swarm(c, REACH, eye, view, viewInv, prevView)
    for (const c of this.loose) this.swarm(c, c.radius, eye, view, viewInv, prevView)
    this.geo.instanceCount = this.count
    for (const a of [this.toView, this.toBox, this.toPrev]) { a.clearUpdateRanges(); a.addUpdateRange(0, this.count * 16); a.needsUpdate = this.count > 0 }
  }
  private swarm(c: { src: Float32Array; n: number; im: THREE.InstancedMesh; min: number; radius: number }, reach: number, eye: THREE.Vector3, view: THREE.Matrix4, viewInv: THREE.Matrix4, prevView: THREE.Matrix4) {
    const src = c.src, old = this.past.get(c)
    if (!old) { this.past.set(c, Float32Array.from(src)); return }
    const g = c.im.geometry
    if (!g.boundingBox) g.computeBoundingBox()
    const far = Math.min(reach, c.radius)
    for (let i = 0; i < c.n; i++) {
      const o = i * 16, dx = src[o + 12]! - eye.x, dy = src[o + 13]! - eye.y, dz = src[o + 14]! - eye.z, d = Math.sqrt(dx * dx + dy * dy + dz * dz)
      if (d > far || d < c.min || src[o + 5] === 0 || old[o + 5] === 0) continue // 5 番目が 0 = 隠して潰してある
      const mx = src[o + 12]! - old[o + 12]!, mz = src[o + 14]! - old[o + 14]!, m2 = mx * mx + mz * mz
      if (m2 < 1e-6 || m2 > 400) continue
      this.put(C.fromArray(src, o), D.fromArray(old, o), g.boundingBox!, view, viewInv, prevView, 0.03)
    }
    old.set(src)
  }
  /** 描画が済んだら、今の姿勢を次のコマのために残す */
  keep() { for (const m of this.list) if (m.on()) { m.prev.copy(m.o.matrixWorld); m.seen = true } }
}
