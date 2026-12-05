import * as THREE from 'three'
import { GlowField, U, patch } from './atmosphere'
import { M4, glowMat, instanced, simpleMat } from './city'
import { holdCars } from './crossing'
import { CARS, carMaterial, makeCar } from './cars'
import { cullers } from './lod'
import { Crowd, lookOf, seedOf } from './people'
import { Humans, type Person } from './humans'
import { Mover, parkingSpots } from './roads'
import { CROWD, PARKED, PIER, TOWN, addCollider, blocked, height, quaySouth, rng, shore, shoreSlope, walkHeight } from './world'


export class Life {
  group = new THREE.Group()
  glow = new GlowField()
  private walkers: { x: number; off: number; v: number; s: number; pier?: boolean }[] = []
  /** 実際の道路網を行き来する人と車 */
  private folk: { m: Mover; s: number }[] = []
  private street: Mover[] = []
  private walk!: Crowd
  /** 近くに来た人を本物の人物に差し替える */
  humans = new Humans()
  private bodies: Person[] = []
  /** 走る車ごとの車種と、その車種の中での番号 */
  private kinds: { t: number; i: number }[] = []
  private cc: ReturnType<typeof cullers.add>[][] = []
  private cars: { s: number; v: number; lane: number; k: number }[] = []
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
    this.walk = new Crowd('walk', Array.from({ length: nw }, () => new THREE.Matrix4()), { moving: true })
    this.group.add(this.walk.group, this.humans.group)
    for (let i = 0; i < nw; i++) {
      const s = i < this.walkers.length ? this.walkers[i]!.s : this.folk[i - this.walkers.length]!.s
      this.bodies.push({ p: new THREE.Vector3(), a: 0, s, pose: 'walk', look: lookOf(i), seed: seedOf(i), hide: on => this.walk.hide(i, on) })
    }
    // 見物人
    const stand: THREE.Matrix4[] = [], standAt: { x: number; y: number; z: number; a: number; s: number }[] = [], photoAt: (typeof standAt[0] & { g: number })[] = [], photo: THREE.Matrix4[] = [], phones: THREE.Matrix4[] = []
    const put = (x: number, z: number, a: number, ph: boolean) => {
      if (blocked(x, z, 0.4)) return
      const s = 0.93 + r() * 0.13, m = M4(x, walkHeight(x, z), z, 1, s, 1, a)
      if (ph) {
        const g = this.glow.add(x + Math.sin(a) * 0.38, walkHeight(x, z) + 1.62, z + Math.cos(a) * 0.38, 0xcfe4ff, 0.9, 0.5)
        photo.push(m); phones.push(m); photoAt.push({ x, y: walkHeight(x, z), z, a, s, g })
      } else { stand.push(m); standAt.push({ x, y: walkHeight(x, z), z, a, s }) }
    }
    // 岬の展望地: 視点の少し前に人影
    for (const [dx, dz, ph] of [[2.1, -10, 1], [1.0, -10.6, 0], [-6, -16, 0], [-6.8, -16.2, 1], [9, -14, 0], [13, -11, 1], [-13, -8, 0], [-14, -8.4, 0], [6, -22, 1]] as const) put(view.x + dx, view.z + dz, Math.PI + (r() - 0.5) * 0.4, !!ph)
    for (let i = 0; i < 34; i++) { const a = r() * 6.28, q = 18 + r() * 60; put(view.x + Math.cos(a) * q, view.z + Math.sin(a) * q, Math.PI + (r() - 0.5), r() < 0.35) }
    for (let i = 0; i < 40; i++) { const x = -420 + r() * 900; put(x, shore(x) + 1.3, Math.PI + (r() - 0.5) * 0.6, r() < 0.4) }
    for (let i = 0; i < 34; i++) { const x = -400 + r() * 850; put(x, shore(x) - 12 - r() * 30, Math.PI + (r() - 0.5) * 2, r() < 0.2) }
    for (let i = 0; i < 24; i++) { const a = r() * 6.28, q = 24 + r() * 28; put(PIER.x + Math.cos(a) * q, PIER.padZ + Math.sin(a) * q, r() * 6.28, r() < 0.3) }
    for (const q of CROWD) put(q.x, q.z, q.a, false)
    const still = new Crowd('stand', stand), shoot = new Crowd('photo', photo)
    this.group.add(still.group, shoot.group)
    standAt.forEach((o, k) => this.bodies.push({ p: new THREE.Vector3(o.x, o.y, o.z), a: o.a, s: o.s, pose: 'stand', look: lookOf(k), seed: seedOf(k), hide: on => still.hide(k, on, stand[k]) }))
    const ph = [
      instanced(new THREE.BoxGeometry(0.168, 0.093, 0.01).translate(0, 1.635, 0.396), simpleMat(0x101114, 0.4), phones), // スマホの背面
      instanced(new THREE.BoxGeometry(0.16, 0.085, 0.004).translate(0, 1.635, 0.39), glowMat(0xcfe4ff, 2.2), phones),
    ]
    this.group.add(...ph)
    // 本物の人物に差し替えた人は自分の手にスマホを持つので、宙に浮いたスマホと画面の光を隠す
    const zero = new THREE.Matrix4().makeScale(0, 0, 0)
    photoAt.forEach((o, k) => this.bodies.push({
      p: new THREE.Vector3(o.x, o.y, o.z), a: o.a, s: o.s, pose: 'photo', look: lookOf(k), seed: seedOf(k),
      hide: on => {
        shoot.hide(k, on, photo[k])
        for (const im of ph) { im.setMatrixAt(k, on ? zero : photo[k]!); im.instanceMatrix.needsUpdate = true }
        const gp = this.glow.points.geometry.attributes.position as THREE.BufferAttribute
        gp.setY(o.g, on ? -1e5 : o.y + 1.62); gp.needsUpdate = true
      },
    }))

    // 車
    const n0 = 120, n = n0 + this.street.length
    for (let i = 0; i < n0; i++) {
      this.cars.push({ s: Life.X1 - Math.pow(r(), 1.3) * (Life.X1 - Life.X0), v: 17 + r() * 6, lane: Math.floor(r() * 6), k: r() })
    }
    this.buildCars(n)
    this.head0 = this.glow.pos.length / 3
    for (let i = 0; i < n; i++) {
      for (let q = 0; q < 2; q++) this.glow.add(0, -50, 0, 0xfff0dc, 3.6, 2.6)
      for (let q = 0; q < 2; q++) this.glow.add(0, -50, 0, 0xff2a14, 2, 0.9)
    }
    this.group.add(this.glow.build(true))
  }

  private buildCars(n: number) {
    const r = rng(8), models = CARS.map(makeCar)
    // 車種の割合: 軽、コンパクト、セダン、ミニバン、SUV、軽トラック、タクシー
    const pick = (w: number[]) => { let v = r(); return Math.max(0, w.findIndex(q => (v -= q) < 0)) }
    const MOVE = [0.28, 0.24, 0.1, 0.13, 0.1, 0.06, 0.09], PARK = [0.32, 0.25, 0.1, 0.14, 0.1, 0.09, 0]
    const pal = [0xe4e4e0, 0xe4e4e0, 0xe4e4e0, 0x9b9fa3, 0x9b9fa3, 0x191b1f, 0x191b1f, 0x3d4247, 0x1f3353, 0x6d1a16, 0x7fa3ad, 0xb9a98a, 0x6b7a54, 0xc98d8f]
    const tint = (t: number) => new THREE.Color(CARS[t]!.kind === 'truck' ? (r() < 0.85 ? 0xe4e4e0 : 0x9b9fa3) : CARS[t]!.kind === 'taxi' ? [0x14161a, 0xe4e4e0, 0x24476b][Math.floor(r() * 3)]! : pal[Math.floor(r() * pal.length)]!)
    const run = models.map(() => [] as THREE.Color[]), still = models.map(() => [] as { m: THREE.Matrix4; c: THREE.Color }[])
    for (let i = 0; i < n; i++) { const t = pick(MOVE); this.kinds.push({ t, i: run[t]!.length }); run[t]!.push(tint(t)) }
    for (const p of [...parkingSpots(420), ...PARKED]) {
      const t = pick(PARK), s = CARS[t]!
      still[t]!.push({ m: M4(p.x, height(p.x, p.z), p.z, 1, 1, 1, p.a), c: tint(t) })
      addCollider(p.x, p.z, s.W + 0.15, s.L + 0.1, p.a)
    }
    models.forEach((o, t) => {
      const lit = carMaterial(o.c, o.tex, 1), off = carMaterial(o.c, o.tex, 0)
      const mk = (g: THREE.BufferGeometry, m: THREE.Material, ms: THREE.Matrix4[], cs: THREE.Color[]) => {
        const im = instanced(g, m, ms, true)
        cs.forEach((c, i) => im.setColorAt(i, c))
        im.frustumCulled = false
        this.group.add(im)
        return im
      }
      const at = run[t]!.map(() => new THREE.Matrix4())
      this.cc.push(at.length ? [cullers.add(mk(o.near, lit, at, run[t]!), 45, true), cullers.add(mk(o.far, lit, at, run[t]!), 1100, true, 45)] : [])
      const s = still[t]!
      if (!s.length) return
      cullers.add(mk(o.near, off, s.map(q => q.m), s.map(q => q.c)), 45)
      cullers.add(mk(o.far, off, s.map(q => q.m), s.map(q => q.c)), 500, false, 45)
    })
  }

  update(t: number, dt: number, cam?: THREE.Camera) {
    const m = new THREE.Matrix4(), up = new THREE.Vector3(0, 1, 0), q = new THREE.Quaternion(), p = new THREE.Vector3(), sc = new THREE.Vector3()
    this.walkers.forEach((w, i) => {
      w.x += w.v * dt
      if (w.pier) {
        if (w.x < PIER.z1 - 15 || w.x > -64) { w.v *= -1; w.x = Math.min(-64, Math.max(PIER.z1 - 15, w.x)) }
        p.set(PIER.x + w.off, 4, w.x)
        this.bodies[i]!.a = w.v > 0 ? 0 : Math.PI
      } else {
        if (w.x < -520 || w.x > 860) { w.v *= -1; w.x = Math.min(860, Math.max(-520, w.x)) }
        const z = shore(w.x) + w.off
        p.set(w.x, walkHeight(w.x, z), z)
        this.bodies[i]!.a = (w.v > 0 ? Math.PI / 2 : -Math.PI / 2) - Math.atan(shoreSlope(w.x))
      }
      this.bodies[i]!.p.copy(p)
      this.walk.set(i, m.compose(p, q.setFromAxisAngle(up, this.bodies[i]!.a), sc.set(w.s, w.s, w.s)))
    })

    this.folk.forEach(({ m: w, s }, i) => {
      w.step(dt)
      this.walk.set(this.walkers.length + i, m.compose(p.set(w.x, walkHeight(w.x, w.z), w.z), q.setFromAxisAngle(up, w.a), sc.set(s, s, s)))
      const b = this.bodies[this.walkers.length + i]!; b.p.copy(p); b.a = w.a
    })
    if (cam) this.humans.update(dt, cam, this.bodies)

    const D = [16.9, 20.8, 24.6, 29, 33.2, 37.4]
    const gp = this.glow.points.geometry.attributes.position as THREE.BufferAttribute
    const put = (i: number, x: number, y: number, z: number, a: number) => {
      m.compose(p.set(x, y, z), q.setFromAxisAngle(up, a), sc.set(1, 1, 1))
      const kd = this.kinds[i]!, c = CARS[kd.t]!, hl = c.L / 2 + 0.05, hw = c.W / 2 - 0.2, dim = U.uNight.value < 0.1 ? -60 : 0 // 昼は光をにじませない
      for (const k of this.cc[kd.t]!) m.toArray(k.src, kd.i * 16)
      const fx = Math.sin(a), fz = Math.cos(a), b = this.head0 + i * 4
      for (const s of [0, 1]) {
        const o = s ? hw : -hw
        gp.setXYZ(b + s, x + fx * hl + fz * o, y + dim + (c.hl[2] + c.hl[3]) / 2, z + fz * hl - fx * o)
        gp.setXYZ(b + 2 + s, x - fx * hl + fz * o, y + dim + (c.tl[2] + c.tl[3]) / 2, z - fz * hl - fx * o)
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
      g.add(new Crowd('stand', [...ms, ...st], { env: 0.25, still: true }).group)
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
