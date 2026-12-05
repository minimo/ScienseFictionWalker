import * as THREE from 'three'
import { MeshBVH, type HitPointInfo } from 'three-mesh-bvh'
import { cutDistance, type Cut, type HullOpt, type Ship } from './kit'

interface Solid { bvh: MeshBVH; cuts?: Cut[]; leg?: boolean; carve?: boolean }
interface Part { inv: THREE.Matrix4; mat: THREE.Matrix4; c: THREE.Vector3; r: number; box: THREE.Box3 }
interface Hit { t: number; n: THREE.Vector3 }

/** 船 1 隻の当たり判定。計算はすべて船のローカル座標で行う */
class ShipCollider {
  solids: Solid[] = []
  parts: Part[] = []
  bounds = new THREE.Box3()
  inv = new THREE.Matrix4()
  /** 1 フレーム前の逆行列。動く船との当たりを、船から見た相対移動で調べる */
  prev = new THREE.Matrix4()
  homeInv = new THREE.Matrix4()
  sync() { this.prev.copy(this.inv); this.inv.copy(this.ship.group.matrixWorld).invert() }
  private get live() { return this.ship.fold > 0.02 ? this.solids.filter(s => !s.leg) : this.solids }
  private near: Part[] = []
  /** 船内の部屋を通すために抜いた箱の中か（部屋そのものの部品は抜かない） */
  private carved(p: THREE.Vector3) { return this.ship.voids.some(v => v.box.containsPoint(p)) }
  constructor(public ship: Ship) {
    const g = ship.group
    g.updateMatrixWorld(true)
    this.inv.copy(g.matrixWorld).invert()
    this.prev.copy(this.inv); this.homeInv.copy(this.inv)
    for (const o of g.children) {
      if (!(o instanceof THREE.Mesh) || ship.isEffect(o) || o.userData.lite) continue
      if (o instanceof THREE.InstancedMesh) {
        // 機械部品は向き付きの箱として扱う
        o.geometry.computeBoundingBox()
        const box = o.geometry.boundingBox!
        for (let i = 0; i < (o.userData.full ?? o.count); i++) {
          const mat = new THREE.Matrix4()
          o.getMatrixAt(i, mat)
          const s = box.getBoundingSphere(new THREE.Sphere()).applyMatrix4(mat)
          if (!o.userData.room && this.carved(s.center)) continue
          this.parts.push({ mat, inv: mat.clone().invert(), c: s.center, r: s.radius, box })
          this.bounds.expandByPoint(s.center)
        }
        continue
      }
      const hull = (o.material as THREE.Material).userData.hull as HullOpt | undefined
      if (hull?.cuts?.length && !o.userData.outer) continue // 外殻の厚みを見せるための内側の複製
      // indirect: 描画と共有しているインデックスを並べ替えない
      this.solids.push({ bvh: new MeshBVH(o.geometry, { indirect: true }), cuts: hull?.cuts, leg: o.userData.leg, carve: !o.userData.room && ship.voids.length > 0 })
      o.geometry.computeBoundingBox()
      this.bounds.union(o.geometry.boundingBox!)
    }
    this.bounds.expandByScalar(40)
  }
  /** 今回の移動で触れうる部品だけに絞る */
  gather(p: THREE.Vector3, reach: number) {
    this.near = this.parts.filter((b) => { const k = b.r + reach; return b.c.distanceToSquared(p) < k * k })
  }
  /** レイに触れうる部品だけに絞る */
  gatherRay(ray: THREE.Ray, far: number) {
    this.near = this.parts.filter((b) => { const k = far + b.r; return ray.distanceSqToPoint(b.c) < b.r * b.r && b.c.distanceToSquared(ray.origin) < k * k })
  }
  cast(o: THREE.Vector3, d: THREE.Vector3, far: number): Hit | null {
    let best: Hit | null = null
    const ray = new THREE.Ray(o, d)
    for (const s of this.live) {
      const take = (h: { distance: number; point: THREE.Vector3; face?: { normal: THREE.Vector3 } | null }) => {
        if (!h.face || h.distance > far || (best && h.distance >= best.t)) return
        if (s.cuts?.length && cutDistance(s.cuts, h.point.x, h.point.y, h.point.z) < 0) return // 切り欠きは素通り
        if (s.carve && this.carved(h.point)) return
        best = { t: h.distance, n: h.face.normal.clone() }
      }
      if (s.cuts?.length || s.carve) s.bvh.raycast(ray, THREE.DoubleSide, 0, far).forEach(take)
      else { const h = s.bvh.raycastFirst(ray, THREE.DoubleSide, 0, far); if (h) take(h) }
    }
    const lr = new THREE.Ray(), q = new THREE.Vector3(), m3 = new THREE.Matrix3()
    for (const b of this.near) {
      lr.copy(ray).applyMatrix4(b.inv)
      if (b.box.containsPoint(lr.origin) || !lr.intersectBox(b.box, q)) continue
      const n = boxNormal(b.box, q).applyMatrix3(m3.getNormalMatrix(b.mat)).normalize()
      const t = q.applyMatrix4(b.mat).distanceTo(o)
      if (t <= far && (!best || t < (best as Hit).t)) best = { t, n }
    }
    const r = best as Hit | null
    if (r && r.n.dot(d) > 0) r.n.negate()
    return r
  }
  /** 半径 r 以内の面から押し出す */
  push(p: THREE.Vector3, r: number) {
    const info = {} as HitPointInfo, q = new THREE.Vector3()
    const away = (c: THREE.Vector3) => {
      const d = c.distanceTo(p)
      if (d < r && d > 1e-5) p.addScaledVector(q.copy(p).sub(c).divideScalar(d), r - d)
    }
    for (const s of this.live) {
      const h = s.bvh.closestPointToPoint(p, info, 0, r)
      if (h && !(s.cuts?.length && cutDistance(s.cuts, h.point.x, h.point.y, h.point.z) < 0) && !(s.carve && this.carved(h.point))) away(h.point)
    }
    const c = new THREE.Vector3()
    for (const b of this.near) {
      c.copy(p).applyMatrix4(b.inv)
      if (!b.box.containsPoint(c)) away(b.box.clampPoint(c, c).applyMatrix4(b.mat))
    }
  }
}

function boxNormal(b: THREE.Box3, p: THREE.Vector3) {
  const n = new THREE.Vector3()
  let m = Infinity
  for (const k of [0, 1, 2]) for (const s of [-1, 1]) {
    const e = Math.abs(p.getComponent(k) - (s < 0 ? b.min : b.max).getComponent(k))
    if (e < m) { m = e; n.set(0, 0, 0).setComponent(k, s) }
  }
  return n
}

export interface Surface { ship: Ship; t: number; y: number; n: THREE.Vector3 }

export class FleetCollider {
  ships: ShipCollider[] = []
  /** ワールド座標のレイで最も近い船体面を探す。only を渡すとその船だけを、停泊時の位置にあるものとして調べる（甲板を歩く座標系） */
  probe(p: THREE.Vector3, dir: THREE.Vector3, far: number, only?: Ship): Surface | null {
    let best: Surface | null = null
    for (const c of this.ships) {
      if (only && c.ship !== only) continue
      const inv = only ? c.homeInv : c.inv, S = c.ship.scale, o = p.clone().applyMatrix4(inv), d = dir.clone().transformDirection(inv), q = new THREE.Vector3()
      const ray = new THREE.Ray(o, d)
      if (!c.bounds.containsPoint(o) && (!ray.intersectBox(c.bounds, q) || q.distanceTo(o) * S > far)) continue
      c.gatherRay(ray, far / S)
      const h = c.cast(o, d, far / S)
      if (h && (!best || h.t * S < best.t)) best = { ship: c.ship, t: h.t * S, y: p.y + dir.y * h.t * S, n: h.n.transformDirection(only ? c.ship.home : c.ship.group.matrixWorld) }
    }
    return best
  }
  sync(ship: Ship) { this.ships.find(c => c.ship === ship)?.sync() }
  add(ship: Ship) { this.ships.push(new ShipCollider(ship)) }
  /** from から to へ動いた結果の位置を返す。当たれば止まり、浅い角度なら船体に沿って滑る */
  move(from: THREE.Vector3, to: THREE.Vector3, clearance: number) {
    const out = to.clone()
    for (const c of this.ships) {
      const S = c.ship.scale, r = clearance / S
      const a = from.clone().applyMatrix4(c.prev), b = out.clone().applyMatrix4(c.inv)
      if (!new THREE.Box3().setFromPoints([a, b]).expandByScalar(r).intersectsBox(c.bounds)) continue
      const p = a.clone(), d = b.clone().sub(a), dir = new THREE.Vector3()
      c.gather(a, d.length() + r * 2)
      for (let i = 0; i < 4; i++) {
        const len = d.length()
        if (len < 1e-6) break
        dir.copy(d).divideScalar(len)
        const h = c.cast(p, dir, len + r * 3)
        // 面からの垂直距離が r になる位置で止める
        const stop = h ? h.t - r / Math.max(0.2, -h.n.dot(dir)) : Infinity
        if (!h || stop >= len) { p.add(d); break }
        const go = Math.max(0, stop)
        p.addScaledVector(dir, go)
        if (-h.n.dot(dir) > 0.5) break // 30 度より深い角度で当たったらその場で止まる
        d.multiplyScalar(1 - go / len)
        d.addScaledVector(h.n, -d.dot(h.n))
      }
      for (let i = 0; i < 2; i++) c.push(p, r)
      // 最後に経路を確かめ、面をまたいでいたら元の位置に留める
      dir.copy(p).sub(a)
      const len = dir.length()
      if (len > 1e-6 && c.cast(a, dir.divideScalar(len), len)) {
        // 角を回り込んで滑った場合も含め、安全側で停止する
        p.copy(a)
      }
      out.copy(p).applyMatrix4(c.ship.group.matrixWorld)
    }
    return out
  }
}
