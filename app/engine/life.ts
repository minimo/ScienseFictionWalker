import * as THREE from 'three'
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'
import { GlowField, patch } from './atmosphere'
import { M4, glowMat, instanced, simpleMat } from './city'
import { holdCars } from './crossing'
import { cullers } from './lod'
import { Mover, parkingSpots } from './roads'
import { CROWD, PARKED, PIER, TOWN, addCollider, blocked, height, quaySouth, rng, shore, shoreSlope, walkHeight } from './world'

const merge = (l: THREE.BufferGeometry[]) => mergeGeometries(l.map(g => (g.index ? g.toNonIndexed() : g)))

// ---- 人物 ----
function humanGeo(pose: 'walk' | 'stand' | 'photo') {
  const parts: THREE.BufferGeometry[] = []
  const add = (g: THREE.BufferGeometry, part: number, col: number) => {
    const q = g
    const n = q.attributes.position!.count
    q.setAttribute('part', new THREE.Float32BufferAttribute(new Float32Array(n).fill(part), 1))
    q.setAttribute('tone', new THREE.Float32BufferAttribute(new Float32Array(n).fill(col), 1))
    parts.push(q)
  }
  const limb = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, r: number) => {
    const a = new THREE.Vector3(x0, y0, z0), b = new THREE.Vector3(x1, y1, z1), d = b.clone().sub(a), L = d.length()
    return new THREE.CapsuleGeometry(r, L, 2, 8).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize())).translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2)
  }
  // 胴（コート）
  add(new THREE.LatheGeometry([[0.02, 0.6], [0.185, 0.62], [0.17, 0.85], [0.148, 1.05], [0.165, 1.22], [0.178, 1.33], [0.165, 1.39], [0.105, 1.45], [0.05, 1.48], [0.047, 1.56]].map(p => new THREE.Vector2(p[0], p[1])), 18).scale(1.1, 1, 0.68), 0, 0)
  add(new THREE.SphereGeometry(0.09, 12, 9).scale(0.88, 1.22, 1.02).translate(0, 1.64, 0.012), 0, 2)
  add(new THREE.SphereGeometry(0.1, 12, 9).scale(0.93, 1.1, 1.02).translate(0, 1.672, -0.018), 0, 3)
  for (const s of [-1, 1]) {
    add(limb(s * 0.09, 0.8, 0, s * 0.095, 0.1, 0, 0.066), s, 1)
    add(new THREE.BoxGeometry(0.09, 0.07, 0.25).translate(s * 0.095, 0.035, 0.05), s, 3)
    if (pose === 'photo') {
      add(limb(s * 0.155, 1.35, 0, s * 0.29, 1.45, 0.2, 0.05), 0, 0)
      add(limb(s * 0.29, 1.47, 0.2, s * 0.07, 1.74, 0.34, 0.038), 0, 0)
    } else {
      add(limb(s * 0.155, 1.35, 0, s * 0.212, 1.1, -0.02, 0.05), -s * 0.7, 0)
      add(limb(s * 0.215, 1.1, -0.02, s * 0.205, 0.86, 0.05, 0.04), -s * 0.7, 0)
    }
  }
  return mergeGeometries(parts)
}
/** 人ごとの服装と歩調の種（間引きで並びが変わっても同じ人のままにする） */
function people(pose: 'walk' | 'stand' | 'photo', mat: THREE.Material, n: number) {
  const g = humanGeo(pose)
  g.setAttribute('aS', new THREE.InstancedBufferAttribute(Float32Array.from({ length: Math.max(1, n) }, (_, i) => (i * 0.6180339) % 1), 1))
  return [g, mat] as const
}
const humanMat = (walk: boolean, env = 1) => patch(new THREE.MeshStandardMaterial({ roughness: 0.9, envMapIntensity: env, color: env < 1 ? 0x6a6a6a : 0xffffff }), {
  key: walk ? 'human-w' : 'human', lamps: true,
  vertPars: 'attribute float part; attribute float tone; attribute float aS; varying float vT; varying float vSd; varying vec3 vLP;',
  vertPre: `vT=tone; vLP=position; vSd=fract(aS);
    ${walk ? 'float sw=sin(uTime*5.2+vSd*40.)*part*.42; float pv=abs(part)>.9?.85:1.38; float yy=position.y-pv; transformed.z+=-yy*sw; transformed.y+=abs(yy)*abs(sw)*.18+abs(cos(uTime*5.2+vSd*40.))*.02;' : 'transformed.x+=sin(uTime*.7+vSd*30.)*.012*position.y;'}`,
  fragPars: 'varying float vT; varying float vSd; varying vec3 vLP;',
  color: `vec3 coat=mix(mix(vec3(.05,.055,.07),vec3(.20,.14,.09),step(.5,vSd)),vec3(.32,.30,.28),step(.82,vSd));
    diffuseColor.rgb=vT<.5?coat:vT<1.5?vec3(.03,.032,.042):vT<2.5?vec3(.40,.25,.18)*mix(.45,1.,step(.4,vSd)):mix(vec3(.018,.014,.012),vec3(.05,.03,.018),step(.7,fract(vSd*7.)));
    if(vT>1.5&&vT<2.5&&vLP.z>.03){ vec2 f=vec2(abs(vLP.x),vLP.y); float ey=smoothstep(.013,.007,length((f-vec2(.031,1.655))*vec2(1.,1.7))); float br=smoothstep(.005,.002,abs(f.y-1.676))*step(abs(f.x-.032),.017); float mo=smoothstep(.005,.002,abs(f.y-1.588))*step(f.x,.02); diffuseColor.rgb*=1.-.8*max(ey,max(br*.8,mo*.6)); diffuseColor.rgb*=1.-.25*smoothstep(.012,.0,abs(f.x-.012))*step(1.60,f.y)*step(f.y,1.65); }
    if(vT<.5){ diffuseColor.rgb*=.72+.28*smoothstep(.0,.008,abs(vLP.x)+step(vLP.z,0.)); diffuseColor.rgb*=.82+.25*vn(vLP.xy*vec2(26.,9.)); } diffuseColor.rgb*=diffuse;`,
})

export class Life {
  group = new THREE.Group()
  glow = new GlowField()
  private walkers: { x: number; off: number; v: number; s: number; pier?: boolean }[] = []
  /** 実際の道路網を行き来する人と車 */
  private folk: { m: Mover; s: number }[] = []
  private street: Mover[] = []
  private wm!: THREE.InstancedMesh
  private wc!: ReturnType<typeof cullers.add>
  private cc: ReturnType<typeof cullers.add>[] = []
  private cars: { s: number; v: number; lane: number; k: number }[] = []
  private carMeshes: THREE.InstancedMesh[] = []
  private head0 = 0
  private static X0 = TOWN.sx0 + 10
  private static X1 = TOWN.sx1 - 10

  constructor(view: { x: number; z: number }) {
    const r = rng(31)
    // 歩行者
    for (let i = 0; i < 90; i++) this.walkers.push({ x: -500 + r() * 1300, off: i < 64 ? 2 + r() * 7.5 : 43.5 + r() * 2, v: (0.9 + r() * 0.6) * (r() < 0.5 ? -1 : 1), s: 0.93 + r() * 0.13 })
    for (let i = 0; i < 26; i++) this.walkers.push({ x: quaySouth(PIER.x) - 8 - r() * 270, off: (r() - 0.5) * 10, v: (0.9 + r() * 0.5) * (r() < 0.5 ? -1 : 1), s: 0.93 + r() * 0.13, pier: true })
    const core = { x: 120, z: 350, r: 560 }
    for (let i = 0; i < 260; i++) { const sd = r() < 0.5 ? -1 : 1, j = r() * 0.5; this.folk.push({ m: new Mover(r, 'walk', 0.9 + r() * 0.5, s => sd * (s.type < 3 ? s.hw + 0.7 + j : s.type > 5 ? 0.3 : s.hw - 0.3 - j), core), s: 0.93 + r() * 0.13 }) }
    for (let i = 0; i < 130; i++) { const v = 7 + r() * 5; this.street.push(new Mover(r, 'car', v, s => s.hw * 0.46, { x: -50, z: 600, r: 1400 })) }
    // アーケードの買い物客
    for (let i = 0; i < 26; i++) { const o = (r() - 0.5) * 2.4; this.folk.push({ m: new Mover(r, 'walk', 0.6 + r() * 0.5, s => (s.type > 5 ? o : s.hw + 0.8), { x: -95, z: 245, r: 70 }), s: 0.93 + r() * 0.13 }) }
    const nw = this.walkers.length + this.folk.length
    this.wm = new THREE.InstancedMesh(...people('walk', humanMat(true), nw), nw)
    this.wc = cullers.add(this.wm, 380, true)
    this.wm.frustumCulled = false
    this.wm.castShadow = true
    this.group.add(this.wm)
    // 見物人
    const stand: THREE.Matrix4[] = [], photo: THREE.Matrix4[] = [], phones: THREE.Matrix4[] = []
    const put = (x: number, z: number, a: number, ph: boolean) => {
      if (blocked(x, z, 0.4)) return
      const m = M4(x, walkHeight(x, z), z, 1, 0.93 + r() * 0.13, 1, a)
      if (ph) {
        photo.push(m); phones.push(m)
        this.glow.add(x + Math.sin(a) * 0.3, walkHeight(x, z) + 1.78, z + Math.cos(a) * 0.3, 0xcfe4ff, 0.9, 0.5)
      } else stand.push(m)
    }
    // 岬の展望地: 視点の少し前に人影
    for (const [dx, dz, ph] of [[2.1, -10, 1], [1.0, -10.6, 0], [-6, -16, 0], [-6.8, -16.2, 1], [9, -14, 0], [13, -11, 1], [-13, -8, 0], [-14, -8.4, 0], [6, -22, 1]] as const) put(view.x + dx, view.z + dz, Math.PI + (r() - 0.5) * 0.4, !!ph)
    for (let i = 0; i < 34; i++) { const a = r() * 6.28, q = 18 + r() * 60; put(view.x + Math.cos(a) * q, view.z + Math.sin(a) * q, Math.PI + (r() - 0.5), r() < 0.35) }
    for (let i = 0; i < 40; i++) { const x = -420 + r() * 900; put(x, shore(x) + 1.3, Math.PI + (r() - 0.5) * 0.6, r() < 0.4) }
    for (let i = 0; i < 34; i++) { const x = -400 + r() * 850; put(x, shore(x) - 12 - r() * 30, Math.PI + (r() - 0.5) * 2, r() < 0.2) }
    for (let i = 0; i < 24; i++) { const a = r() * 6.28, q = 24 + r() * 28; put(PIER.x + Math.cos(a) * q, PIER.padZ + Math.sin(a) * q, r() * 6.28, r() < 0.3) }
    for (const q of CROWD) put(q.x, q.z, q.a, false)
    const sm = instanced(...people('stand', humanMat(false), stand.length), stand, true), pm = instanced(...people('photo', humanMat(false), photo.length), photo, true)
    cullers.add(sm, 380); cullers.add(pm, 380)
    this.group.add(sm, pm)
    this.group.add(instanced(new THREE.BoxGeometry(0.16, 0.085, 0.012).translate(0, 1.79, 0.35), glowMat(0xcfe4ff, 2.2), phones))

    // 車
    const n0 = 120, n = n0 + this.street.length
    for (let i = 0; i < n0; i++) {
      this.cars.push({ s: Life.X1 - Math.pow(r(), 1.3) * (Life.X1 - Life.X0), v: 17 + r() * 6, lane: Math.floor(r() * 6), k: r() })
    }
    this.buildCars(n)
    // 車輪まわり（順に 車体, 窓, 車輪, 泥除け, ホイール, 前照灯, 尾灯）は近くだけ描く
    this.cc = this.carMeshes.map((o, i) => cullers.add(o, i >= 2 && i <= 4 ? 150 : 1800, true))
    this.head0 = this.glow.pos.length / 3
    for (let i = 0; i < n; i++) {
      for (let q = 0; q < 2; q++) this.glow.add(0, -50, 0, 0xfff0dc, 3.6, 2.6)
      for (let q = 0; q < 2; q++) this.glow.add(0, -50, 0, 0xff2a14, 2, 0.9)
    }
    this.group.add(this.glow.build(true))
  }

  private buildCars(n: number) {
    // 断面を前後に連ねた流線形ボディ
    const L = 4.7, prof = (t: number) => { // t: 0 後 → 1 前
      const roof = 0.98 + 0.5 * Math.pow(Math.max(0, Math.sin(Math.PI * Math.min(1, Math.max(0, (t - 0.03) / 0.76)))), 0.62)
      return { roof, belt: 0.92 - 0.2 * Math.pow(Math.max(0, t - 0.6) / 0.4, 2) - 0.05 * Math.pow(1 - t, 4), w: 0.93 * Math.pow(Math.sin(Math.PI * (0.1 + 0.8 * t)), 0.16) }
    }
    const strip = (f: (t: number) => [number, number][], N = 40) => {
      const v: number[] = []
      for (let i = 0; i < N; i++) {
        const a = f(i / N), b = f((i + 1) / N), za = (i / N - 0.5) * L, zb = ((i + 1) / N - 0.5) * L
        for (let k = 0; k < a.length - 1; k++) {
          const p = [a[k]![0], a[k]![1], za], q = [a[k + 1]![0], a[k + 1]![1], za], s = [b[k]![0], b[k]![1], zb], u = [b[k + 1]![0], b[k + 1]![1], zb]
          v.push(...p, ...s, ...q, ...q, ...s, ...u)
        }
      }
      const g = new THREE.BufferGeometry()
      g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3))
      const m = mergeVertices(g, 1e-3)
      m.computeVertexNormals()
      return m
    }
    const body = strip((t) => { const p = prof(t), w = p.w; return [[w * 0.9, 0.24], [w, 0.42], [w * 1.01, 0.66], [w * 0.95, p.belt], [w * 0.7, p.belt + 0.05], [0, p.belt + 0.08], [-w * 0.7, p.belt + 0.05], [-w * 0.95, p.belt], [-w * 1.01, 0.66], [-w, 0.42], [-w * 0.9, 0.24]] })
    const cap = (z: number, f: number) => new THREE.BoxGeometry(1.5, 0.5, 0.1).translate(0, 0.5, z * f)
    const cabin = strip((t) => { const p = prof(t), w = p.w; return [[w * 0.93, p.belt - 0.02], [w * 0.72, Math.max(p.belt, p.roof - 0.08)], [w * 0.5, Math.max(p.belt, p.roof)], [-w * 0.5, Math.max(p.belt, p.roof)], [-w * 0.72, Math.max(p.belt, p.roof - 0.08)], [-w * 0.93, p.belt - 0.02]] })
    const wheels = merge([-1, 1].flatMap(s => [-1.42, 1.4].map(z => new THREE.CylinderGeometry(0.33, 0.33, 0.22, 24).rotateZ(Math.PI / 2).translate(s * 0.85, 0.33, z))))
    const arch = merge([-1, 1].flatMap(s => [-1.42, 1.4].map(z => new THREE.CylinderGeometry(0.41, 0.41, 0.1, 24).rotateZ(Math.PI / 2).translate(s * 0.888, 0.36, z))))
    const hub = merge([-1, 1].flatMap(s => [-1.42, 1.4].flatMap(z => [0, 1, 2, 3, 4].map(k => new THREE.BoxGeometry(0.02, 0.46, 0.06).rotateX(k * 0.628).translate(s * 0.962, 0.33, z)))))
    const paint = patch(new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.3, metalness: 0.5, clearcoat: 1, clearcoatRoughness: 0.06, side: THREE.DoubleSide }), { key: 'carpaint', lamps: true })
    const glass = patch(new THREE.MeshStandardMaterial({ color: 0x07090c, roughness: 0.05, metalness: 0.2, side: THREE.DoubleSide }), { key: 'carglass' })
    const mk = (g: THREE.BufferGeometry, m: THREE.Material, sh = false) => {
      const im = new THREE.InstancedMesh(g, m, n)
      im.frustumCulled = false
      im.castShadow = sh
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
      this.carMeshes.push(im); this.group.add(im)
      return im
    }
    const r = rng(8), parked: THREE.Matrix4[] = []
    for (const p of [...parkingSpots(420), ...PARKED]) {
      parked.push(M4(p.x, height(p.x, p.z), p.z, 1, 1, 1, p.a))
      addCollider(p.x, p.z, 1.9, 4.8, p.a)
    }
    const b = mk(merge([body, cap(2.3, 1), cap(2.3, -1)].map((g) => { const q = g.index ? g.toNonIndexed() : g; q.deleteAttribute('uv'); return q })), paint, true)
    const pal = [0x15181d, 0x8d9299, 0xc9cbcd, 0x1d2b40, 0x4a1512, 0x2c3032]
    for (let i = 0; i < n; i++) b.setColorAt(i, new THREE.Color(pal[Math.floor(r() * 6)]!))
    const tire = simpleMat(0x08080a, 0.8)
    const alloy = simpleMat(0x8a8d92, 0.35, 0.8)
    mk(cabin, glass); mk(wheels, tire); mk(arch, tire); mk(hub, alloy)
    const pb = instanced(b.geometry, paint, parked, true)
    parked.forEach((_, i) => pb.setColorAt(i, new THREE.Color(pal[Math.floor(r() * 6)]!)))
    const pc = [pb, instanced(cabin, glass, parked), instanced(wheels, tire, parked), instanced(arch, tire, parked), instanced(hub, alloy, parked)]
    pc.forEach((o, i) => cullers.add(o, i < 2 ? 700 : 150))
    this.group.add(...pc)
    mk(merge([-1, 1].map(s => new THREE.BoxGeometry(0.4, 0.09, 0.06).translate(s * 0.58, 0.68, 2.37))), glowMat(0xfff0dc, 14))
    mk(new THREE.BoxGeometry(1.6, 0.06, 0.06).translate(0, 0.78, -2.37), glowMat(0xff2412, 5))
  }

  update(t: number, dt: number) {
    const m = new THREE.Matrix4(), up = new THREE.Vector3(0, 1, 0), q = new THREE.Quaternion(), p = new THREE.Vector3(), sc = new THREE.Vector3()
    this.walkers.forEach((w, i) => {
      w.x += w.v * dt
      if (w.pier) {
        if (w.x < PIER.z1 - 15 || w.x > -64) { w.v *= -1; w.x = Math.min(-64, Math.max(PIER.z1 - 15, w.x)) }
        p.set(PIER.x + w.off, 4, w.x)
        q.setFromAxisAngle(up, w.v > 0 ? 0 : Math.PI)
      } else {
        if (w.x < -520 || w.x > 860) { w.v *= -1; w.x = Math.min(860, Math.max(-520, w.x)) }
        const z = shore(w.x) + w.off
        p.set(w.x, walkHeight(w.x, z), z)
        q.setFromAxisAngle(up, (w.v > 0 ? Math.PI / 2 : -Math.PI / 2) - Math.atan(shoreSlope(w.x)))
      }
      m.compose(p, q, sc.set(w.s, w.s, w.s)).toArray(this.wc.src, i * 16)
    })

    this.folk.forEach(({ m: w, s }, i) => {
      w.step(dt)
      m.compose(p.set(w.x, walkHeight(w.x, w.z), w.z), q.setFromAxisAngle(up, w.a), sc.set(s, s, s)).toArray(this.wc.src, (this.walkers.length + i) * 16)
    })

    const D = [16.9, 20.8, 24.6, 29, 33.2, 37.4]
    const gp = this.glow.points.geometry.attributes.position as THREE.BufferAttribute
    const put = (i: number, x: number, y: number, z: number, a: number) => {
      m.compose(p.set(x, y, z), q.setFromAxisAngle(up, a), sc.set(1, 1, 1))
      for (const k of this.cc) m.toArray(k.src, i * 16)
      const fx = Math.sin(a), fz = Math.cos(a), b = this.head0 + i * 4
      for (const s of [0, 1]) {
        const o = s ? 0.6 : -0.6
        gp.setXYZ(b + s, x + fx * 2.5 + fz * o, y + 0.68, z + fz * 2.5 - fx * o)
        gp.setXYZ(b + 2 + s, x - fx * 2.5 + fz * o, y + 0.78, z - fz * 2.5 - fx * o)
      }
    }
    this.cars.forEach((c, i) => {
      // 道路の端では折り返して対向車線へ入る
      if (c.s < Life.X0 || c.s > Life.X1) { c.lane = 5 - c.lane; c.s = Math.min(Life.X1, Math.max(Life.X0, c.s)) }
      const dir = c.lane < 3 ? 1 : -1, sl = shoreSlope(c.s) // 左側通行: 海側の車線は西行き
      c.s += (dir * c.v * dt) / Math.sqrt(1 + sl * sl)
      put(i, c.s, 4, shore(c.s) + D[c.lane]!, (dir > 0 ? Math.PI / 2 : -Math.PI / 2) - Math.atan(sl))
    })
    const hold = holdCars(t, this.street)
    this.street.forEach((c, i) => { c.step(dt * (hold.get(c) ?? 1)); put(this.cars.length + i, c.x, height(c.x, c.z) + 0.02, c.z, c.a) })
    gp.needsUpdate = true
  }
}

// ---- 高架トラム ----
export class Tram {
  group = new THREE.Group()
  train = new THREE.Group()
  x = 300
  private dir = 1
  static D = 51
  static Y = 15
  static L = 22
  /** 走行範囲 */
  static X0 = TOWN.sx0 + 130
  static X1 = TOWN.sx1 - 90
  constructor() {
    const r = rng(12)
    const unit = new THREE.BoxGeometry(1, 1, 1)
    const deck: THREE.Matrix4[] = [], pil: THREE.Matrix4[] = [], mast: THREE.Matrix4[] = []
    const b0 = TOWN.sx0 + 10
    for (let x = b0; x < TOWN.sx1 - 12; x += 12) {
      const a = -Math.atan(shoreSlope(x + 6)), L = 12.1 / Math.cos(a), z = shore(x + 6) + Tram.D
      deck.push(M4(x + 6, Tram.Y - 0.75, z, L, 0.9, 5, a), M4(x + 6, Tram.Y - 0.2, z - 0.75, L, 0.18, 0.14, a), M4(x + 6, Tram.Y - 0.2, z + 0.75, L, 0.18, 0.14, a))
      if ((x - b0) % 36 === 0) pil.push(M4(x, 8.8, shore(x) + Tram.D, 1.3, 10.6, 1.6, a), M4(x, 13.6, shore(x) + Tram.D, 1.3, 1, 5, a))
      if ((x - b0) % 48 === 0) mast.push(M4(x, Tram.Y + 2.4, shore(x) + Tram.D - 2.6, 0.2, 6, 0.2), M4(x, Tram.Y + 5.2, shore(x) + Tram.D - 1.2, 0.12, 0.12, 3))
    }
    this.group.add(instanced(unit, simpleMat(0x4c4a47, 0.9), deck, true), instanced(unit, simpleMat(0x55524d, 0.9), pil, true), instanced(unit, simpleMat(0x1d2023, 0.5, 0.6), mast, true))

    // 車両（車内込み）
    const t = this.train, L = Tram.L, W = 3, H = 2.75
    const shell = patch(new THREE.MeshStandardMaterial({ color: 0xc9c4ba, roughness: 0.45, metalness: 0.1, side: THREE.DoubleSide }), { key: 'plain' })
    const inner = patch(new THREE.MeshStandardMaterial({ color: 0x56544f, roughness: 0.65, envMapIntensity: 0.35 }), { key: 'plain' })
    const dark = patch(new THREE.MeshStandardMaterial({ color: 0x15171b, roughness: 0.7, envMapIntensity: 0.35 }), { key: 'plain' })
    const steel = patch(new THREE.MeshStandardMaterial({ color: 0xb9b4aa, roughness: 0.22, metalness: 0.95 }), { key: 'plain' })
    for (const car of [-1, 0, 1]) {
      const g = new THREE.Group()
      g.position.x = car * (L + 0.9)
      t.add(g)
      for (const s of [-1, 1]) {
        const sh = new THREE.Shape([[-L / 2, 0], [L / 2, 0], [L / 2, H], [-L / 2, H]].map(p => new THREE.Vector2(p[0], p[1])))
        for (let i = 0; i < 4; i++) {
          const x0 = -L / 2 + 0.9 + i * 5.15, x1 = x0 + 4.75, y0 = 0.92, y1 = 2.22, q = 0.28
          const p = new THREE.Path()
          p.moveTo(x0 + q, y0); p.lineTo(x1 - q, y0); p.absarc(x1 - q, y0 + q, q, -Math.PI / 2, 0); p.lineTo(x1, y1 - q); p.absarc(x1 - q, y1 - q, q, 0, Math.PI / 2)
          p.lineTo(x0 + q, y1); p.absarc(x0 + q, y1 - q, q, Math.PI / 2, Math.PI); p.lineTo(x0, y0 + q); p.absarc(x0 + q, y0 + q, q, Math.PI, Math.PI * 1.5)
          sh.holes.push(p)
        }
        const w = new THREE.Mesh(new THREE.ExtrudeGeometry(sh, { depth: 0.1, bevelEnabled: true, bevelSize: 0.02, bevelThickness: 0.02, curveSegments: 8 }), [inner, shell])
        w.position.set(0, 0, s * W / 2 - 0.05)
        w.castShadow = true
        g.add(w)
        // 戸袋の情報画面・座席・吊り手・手すり
        const bx = (x: number, y: number, z: number, a: number, b: number, c: number, m: THREE.Material) => { const o = new THREE.Mesh(unit, m); o.position.set(x, y, z); o.scale.set(a, b, c); g.add(o); return o }
        for (let i = 0; i < 4; i++) {
          const cx = -L / 2 + 0.9 + i * 5.15 + 2.37
          bx(cx, 0.44, s * 1.16, 4, 0.1, 0.5, dark); bx(cx, 0.22, s * 1.2, 3.9, 0.36, 0.35, inner); bx(cx, 0.72, s * 1.38, 4, 0.46, 0.07, dark)
        }
        for (const x of [-5.3, 0, 5.3]) { const p = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, H, 12), steel); p.position.set(x, H / 2, s * 0.86); g.add(p) }
        const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, L - 1, 10).rotateZ(Math.PI / 2), steel)
        bar.position.set(0, 2.16, s * 0.82); g.add(bar)
        for (let x = -L / 2 + 1; x < L / 2 - 1; x += 0.85) {
          bx(x, 2.09, s * 0.82, 0.025, 0.14, 0.006, dark)
          const h = new THREE.Mesh(new THREE.TorusGeometry(0.06, 0.009, 6, 18), steel)
          h.position.set(x, 1.96, s * 0.82); h.rotation.y = 0.2; g.add(h)
        }
        bx(0, 2.5, s * 1.22, L, 0.34, 0.3, inner).rotation.x = s * 0.5
      }
      const slab = (y: number, h: number, w: number, m: THREE.Material) => { const o = new THREE.Mesh(unit, m); o.position.y = y; o.scale.set(L, h, w); o.castShadow = true; g.add(o) }
      slab(-0.08, 0.16, W, dark); slab(H + 0.06, 0.12, W, shell); slab(H + 0.22, 0.22, W - 0.8, shell); slab(-0.35, 0.4, W - 0.7, dark)
      const led = new THREE.Mesh(unit, glowMat(0xffe0b8, 0.75)); led.position.y = H - 0.02; led.scale.set(L - 1, 0.02, 0.14); g.add(led)
      // 戸袋画面
      const tex = screenTex()
      for (const s of [-1, 1]) for (const x of [-L / 2 + 0.46, L / 2 - 0.46]) {
        const o = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 1.1), patch(new THREE.MeshBasicMaterial({ map: tex, color: new THREE.Color(1.1, 1.1, 1.1) }), { key: 'sign' }))
        o.position.set(x, 1.5, s * (W / 2 - 0.1)); o.rotation.y = s > 0 ? Math.PI : 0; g.add(o)
      }
      for (const e of [-1, 1]) { const o = new THREE.Mesh(unit, inner); o.position.set(e * L / 2, H / 2, 0); o.scale.set(0.1, H, W); g.add(o) }
      // 乗客
      const ms: THREE.Matrix4[] = [], st: THREE.Matrix4[] = []
      for (let i = 0; i < 9; i++) { const s = r() < 0.6 ? -1 : 1, x = -L / 2 + 1.6 + Math.floor(r() * 22) * 0.85; if (car !== 0 || Math.abs(x) > 1.6) ms.push(M4(x, -0.36, s * 1.12, 1, 0.95, 1, s > 0 ? Math.PI : 0)) }
      if (car === 0) ms.push(M4(1.1, -0.42, -1.02, 1, 0.95, 1, Math.PI + 0.35), M4(3.95, -0.4, -1.02, 1, 0.98, 1, Math.PI - 0.2), M4(4.6, -0.5, -1.02, 1, 0.95, 1, Math.PI + 0.5))
      for (let i = 0; i < 2; i++) st.push(M4((i ? 1 : -1) * (5 + r() * 3), 0, -0.5, 1, 1, 1, Math.PI))
      const hm = humanMat(false, 0.25)
      g.add(instanced(...people('stand', hm, ms.length + st.length), [...ms, ...st]))
    }
    for (const e of [-1, 1]) { const o = new THREE.Mesh(unit, glowMat(e > 0 ? 0xfff0dc : 0xff3018, 8)); o.position.set(e * (1.5 * L + 1), 0.6, 0); o.scale.set(0.05, 0.1, 2); t.add(o) }
    this.group.add(t)
    this.update(0)
  }
  update(dt: number) {
    const sl = shoreSlope(this.x), edge = Math.min(1, Math.max(0.12, Math.min(this.x - Tram.X0 + 15, Tram.X1 + 10 - this.x) / 160))
    this.x += (this.dir * 17 * edge * dt) / Math.sqrt(1 + sl * sl)
    if (this.x > Tram.X1) this.dir = -1
    if (this.x < Tram.X0) this.dir = 1
    this.train.position.set(this.x, Tram.Y, shore(this.x) + Tram.D)
    this.train.rotation.y = -Math.atan(shoreSlope(this.x))
    this.train.updateMatrixWorld(true)
  }
}

function screenTex() {
  const c = document.createElement('canvas')
  c.width = 256; c.height = 456
  const g = c.getContext('2d')!
  g.fillStyle = '#0a1a33'; g.fillRect(0, 0, 256, 456)
  g.fillStyle = '#9fc8ff'; g.font = '700 30px "Hiragino Sans",sans-serif'; g.fillText('石垣臨港線', 18, 46)
  g.font = '500 17px "Hiragino Sans",sans-serif'
  ;['離島ターミナル 2分', '真栄里ビーチ 6分', '白保方面  11分'].forEach((s, i) => g.fillText(s, 18, 88 + i * 30))
  g.strokeStyle = '#5c9cf0'; g.lineWidth = 3
  g.beginPath(); for (let i = 0; i < 60; i++) { const a = i / 60 * 6.28, q = 62 + 12 * Math.sin(a * 5); g.lineTo(128 + Math.cos(a) * q, 270 + Math.sin(a) * q * 0.9) } g.closePath(); g.stroke()
  g.fillStyle = '#ffbe78'; g.fillRect(18, 380, 150, 10); g.fillStyle = '#4c86d8'; g.fillRect(18, 400, 210, 8); g.fillRect(18, 418, 120, 8)
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  return t
}
