import * as THREE from 'three'
import { GlowField, U, patch } from './atmosphere'
import { M4, glowMat, instanced, simpleMat } from './city'
import { holdCars } from './crossing'
import { CARS, carMaterial, makeCar } from './cars'
import { cullers } from './lod'
import { Crowd, lookOf, seedOf } from './people'
import { Humans, type Person } from './humans'
import { Mover, parkingSpots } from './roads'
import { BLVD, BLVD_LINE, CROWD, LINE, PARKED, PIER, STATIONS, TRAM, addCollider, blocked, blvdAt, height, lineAt, lineY, quaySouth, rng, shore, shoreSlope, walkHeight } from './world'
import { roadGap } from './roads'


/**
 * 歩く人のふるまい。lead: 連れ（この人の横に並んで歩く）, side: 連れからの横の間隔,
 * stop: 立ち止まっている残り秒, next: 次に立ち止まるまでの秒, dodge: 視点をよけて横へずれている量
 */
interface Stroll { lead?: number; side?: number; stop?: number; next?: number; dodge?: number }
/** 立ち止まるのは、近くで本物の人物に差し替わっている人だけ（遠くの人形は歩く動きしかないため） */
const PAUSE_R = 36

export class Life {
  /** 海岸通りの車線の中心（市街での海岸線からの距離）。0–2 が海側 */
  static LANES = [16.9, 20.8, 24.6, 29, 33.2, 37.4]
  group = new THREE.Group()
  glow = new GlowField()
  private walkers: ({ x: number; off: number; v: number; s: number; pier?: boolean } & Stroll)[] = []
  /** 実際の道路網を行き来する人と車 */
  private folk: ({ m: Mover; s: number } & Stroll)[] = []
  private street: Mover[] = []
  private walk!: Crowd
  /** 近くに来た人を本物の人物に差し替える */
  humans = new Humans()
  private bodies: Person[] = []
  /** 歩く人（walkers の後に folk）ごとの、よける前の足もと・道の向き・連れの番号 */
  private strolls: Stroll[] = []
  private base: THREE.Vector3[] = []
  private heading: number[] = []
  private mate: number[] = []
  /** 走る車ごとの車種と、その車種の中での番号 */
  private kinds: { t: number; i: number }[] = []
  private cc: ReturnType<typeof cullers.add>[][] = []
  /** 海岸通りを走る車: 西の端からの道のり r、速さ、車線、いまの横の位置（車線を移るときに滑らかに寄せる） */
  private cars: { r: number; v: number; lane: number; o: number }[] = []
  private head0 = 0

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
    // 連れ立って歩く人: 5 人に 1 人は前の人と並んで歩く
    for (const list of [this.walkers, this.folk] as Stroll[][]) for (let i = 1; i < list.length; i++) if (i % 5 === 2 && list[i - 1]!.lead === undefined) { list[i]!.lead = i - 1; list[i]!.side = 0.62 }
    for (let i = 0; i < this.walkers.length; i++) { const w = this.walkers[i]!; if (w.lead !== undefined) w.pier = this.walkers[w.lead]!.pier }
    const nw = this.walkers.length + this.folk.length
    this.walk = new Crowd('walk', Array.from({ length: nw }, () => new THREE.Matrix4()), { moving: true })
    this.group.add(this.walk.group, this.humans.group)
    this.strolls = [...this.walkers, ...this.folk]
    this.strolls.forEach((w, i) => {
      const o = i < this.walkers.length ? 0 : this.walkers.length
      if (w.lead !== undefined) { this.mate[i] = o + w.lead; this.mate[o + w.lead] = i }
    })
    for (let i = 0; i < nw; i++) {
      const W = this.walkers[i], F = this.folk[i - this.walkers.length], s = W ? W.s : F!.s
      const speed = W ? Math.abs((W.lead !== undefined ? this.walkers[W.lead]! : W).v) : (F!.lead !== undefined ? this.folk[F!.lead]! : F!).m.v
      this.base.push(new THREE.Vector3()); this.heading.push(0)
      this.bodies.push({ p: new THREE.Vector3(), a: 0, s, speed, pose: 'walk', look: lookOf(i), seed: seedOf(i), hide: on => this.walk.hide(i, on) })
    }
    // 見物人
    const stand: THREE.Matrix4[] = [], standAt: { x: number; y: number; z: number; a: number; s: number }[] = [], photoAt: (typeof standAt[0] & { g: number })[] = [], photo: THREE.Matrix4[] = [], phones: THREE.Matrix4[] = []
    const put = (x: number, z: number, a: number, ph: boolean, fy?: number) => {
      if (fy === undefined && blocked(x, z, 0.4)) return
      const y = fy ?? walkHeight(x, z), s = 0.93 + r() * 0.13, m = M4(x, y, z, 1, s, 1, a)
      if (ph) {
        const g = this.glow.add(x + Math.sin(a) * 0.38, y + 1.62, z + Math.cos(a) * 0.38, 0xcfe4ff, 0.9, 0.5)
        photo.push(m); phones.push(m); photoAt.push({ x, y, z, a, s, g })
      } else { stand.push(m); standAt.push({ x, y, z, a, s }) }
    }
    // 岬の展望地: 視点の少し前に人影
    for (const [dx, dz, ph] of [[2.1, -10, 1], [1.0, -10.6, 0], [-6, -16, 0], [-6.8, -16.2, 1], [9, -14, 0], [13, -11, 1], [-13, -8, 0], [-14, -8.4, 0], [6, -22, 1]] as const) put(view.x + dx, view.z + dz, Math.PI + (r() - 0.5) * 0.4, !!ph)
    for (let i = 0; i < 34; i++) { const a = r() * 6.28, q = 18 + r() * 60; put(view.x + Math.cos(a) * q, view.z + Math.sin(a) * q, Math.PI + (r() - 0.5), r() < 0.35) }
    for (let i = 0; i < 40; i++) { const x = -420 + r() * 900; put(x, shore(x) + 1.3, Math.PI + (r() - 0.5) * 0.6, r() < 0.4) }
    for (let i = 0; i < 34; i++) { const x = -400 + r() * 850; put(x, shore(x) - 12 - r() * 30, Math.PI + (r() - 0.5) * 2, r() < 0.2) }
    for (let i = 0; i < 24; i++) { const a = r() * 6.28, q = 24 + r() * 28; put(PIER.x + Math.cos(a) * q, PIER.padZ + Math.sin(a) * q, r() * 6.28, r() < 0.3) }
    for (const q of CROWD) put(q.x, q.z, q.a, false, q.y)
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
    // 多くは市街の区間（浜崎の先から真栄里の先まで）に、残りは空港までの区間に
    const B = BLVD_LINE, town0 = B.find(p => !p.net)!.r, town1 = B.findLast(p => !p.net)!.r, end = B[B.length - 1]!.r
    for (let i = 0; i < n0; i++) {
      const lane = Math.floor(r() * 6), rr = i % 5 ? town1 - Math.pow(r(), 1.3) * (town1 - town0) : town1 + r() * (end - town1)
      this.cars.push({ r: rr, v: 17 + r() * 6, lane, o: Life.LANES[lane]! - BLVD.d })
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
    for (const p of [...parkingSpots(420), ...PARKED] as typeof PARKED) {
      const t = pick(PARK), s = CARS[t]!
      still[t]!.push({ m: M4(p.x, p.y ?? height(p.x, p.z), p.z, 1, 1, 1, p.a), c: tint(t) })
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

  /** 立ち止まっていれば true。ときどき（視点の近くにいるときだけ）数秒立ち止まって辺りを見る */
  private pause(w: Stroll, dt: number, close: boolean) {
    if ((w.stop ?? 0) > 0) { w.stop! -= dt; return true }
    w.next = (w.next ?? 10 + Math.random() * 40) - dt
    if (w.next < 0) {
      if (close) { w.stop = 3 + Math.random() * 6; w.next = 25 + Math.random() * 50 } else w.next = 5 + Math.random() * 30
    }
    return false
  }
  /**
   * よける量の目標（進む向きの左が +）。視点（自分）や近くの歩行者が行く手にいれば横へずれる。
   * 相手が少しでも左にいれば右へ、そうでなければ左へよける（向かい合う 2 人は互いに左へよけてすれ違う）
   */
  private avoid(i: number, eye: THREE.Vector3 | undefined, near: number[]) {
    const B = this.base[i]!, h = this.heading[i]!, fx = Math.sin(h), fz = Math.cos(h)
    let want = 0
    const push = (x: number, y: number, z: number, r: number) => {
      if (Math.abs(y - B.y) > 2) return
      const rx = x - B.x, rz = z - B.z, ahead = rx * fx + rz * fz, side = rx * fz - rz * fx
      if (ahead < -0.5 || ahead > 5 || Math.abs(side) > r) return
      const v = side > 0.2 ? -(r - side) : r - Math.abs(side)
      if (Math.abs(v) > Math.abs(want)) want = v
    }
    if (eye) push(eye.x, eye.y - 1.6, eye.z, 1.4)
    for (const j of near) if (j !== i && j !== this.mate[i]) { const o = this.base[j]!; push(o.x, o.y, o.z, 0.9) }
    return want
  }

  /**
   * 近くの人を本物の人物に差し替えて動かす。船や乗り物が動いたあと、視点が決まったあとに呼ぶ
   * （先に呼ぶと、動いている船の中の人物が 1 コマ前の位置に描かれて床に沈んだり浮いたりする）
   */
  people(dt: number, cam: THREE.Camera) {
    this.humans.update(dt, cam, this.bodies)
  }

  update(t: number, dt: number, cam?: THREE.Camera) {
    const m = new THREE.Matrix4(), up = new THREE.Vector3(0, 1, 0), q = new THREE.Quaternion(), p = new THREE.Vector3(), sc = new THREE.Vector3()
    const eye = cam?.position, close = (x: number, z: number) => !!eye && (x - eye.x) ** 2 + (z - eye.z) ** 2 < PAUSE_R * PAUSE_R
    const n = this.walkers.length
    // 1) 道のりを進め、よける前の足もとと道の向きを決める
    this.walkers.forEach((w, i) => {
      const L = w.lead !== undefined ? this.walkers[w.lead]! : null
      if (L) { w.x = L.x; w.v = L.v } else if (!this.pause(w, dt, close(w.pier ? PIER.x + w.off : w.x, w.pier ? w.x : shore(w.x) + w.off))) w.x += w.v * dt
      const off = w.off + (L ? L.off - w.off + w.side! : 0)
      if (w.pier) {
        if (w.x < PIER.z1 - 15 || w.x > -64) { w.v *= -1; w.x = Math.min(-64, Math.max(PIER.z1 - 15, w.x)) }
        this.base[i]!.set(PIER.x + off, 4, w.x)
        this.heading[i] = w.v > 0 ? 0 : Math.PI
      } else {
        if (w.x < -520 || w.x > 860) { w.v *= -1; w.x = Math.min(860, Math.max(-520, w.x)) }
        const z = shore(w.x) + off
        this.base[i]!.set(w.x, walkHeight(w.x, z), z)
        this.heading[i] = (w.v > 0 ? Math.PI / 2 : -Math.PI / 2) - Math.atan(shoreSlope(w.x))
      }
    })
    this.folk.forEach((f, i) => {
      // 連れのいる人は、連れの道のりをそのまま並んで歩く
      const L = f.lead !== undefined ? this.folk[f.lead]! : null, w = L ? L.m : f.m
      if (!L && !this.pause(f, dt, close(w.x, w.z))) w.step(dt)
      const sd = L ? f.side! : 0, x = w.x + Math.cos(w.a) * sd, z = w.z - Math.sin(w.a) * sd
      this.base[n + i]!.set(x, walkHeight(x, z), z)
      this.heading[n + i] = w.a
    })
    // 2) 視点の近くの人だけ、互いによけ合う（遠くは人形なので見分けられない）
    const near: number[] = []
    if (eye) this.base.forEach((b, i) => { if ((b.x - eye.x) ** 2 + (b.z - eye.z) ** 2 < 45 * 45) near.push(i) })
    const nearSet = new Set(near)
    // 3) よけて、実際に進んだ向きを体の向きにする（曲がり角や、よけるときに体が横滑りしない）
    this.strolls.forEach((w, i) => {
      const want = nearSet.has(i) ? this.avoid(i, eye, near) : 0, h = this.heading[i]!
      w.dodge = (w.dodge ?? 0) + (want - (w.dodge ?? 0)) * (1 - Math.exp(-dt * 4))
      p.copy(this.base[i]!); p.x += Math.cos(h) * w.dodge; p.z -= Math.sin(h) * w.dodge
      const b = this.bodies[i]!, dx = p.x - b.p.x, dz = p.z - b.p.z
      if (b.p.lengthSq() === 0) b.a = h
      else if (dx * dx + dz * dz > 1e-6) { const d = Math.atan2(dx, dz) - b.a; b.a += Math.atan2(Math.sin(d), Math.cos(d)) * (1 - Math.exp(-dt * 6)) }
      b.p.copy(p)
      this.walk.set(i, m.compose(p, q.setFromAxisAngle(up, b.a), sc.set(b.s, b.s, b.s)))
    })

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
    const end = BLVD_LINE[BLVD_LINE.length - 1]!.r
    this.cars.forEach((c, i) => {
      // 道路の両端（交差点）では U ターンして対向車線へ入る
      if (c.r < 3 || c.r > end - 3) { c.lane = 5 - c.lane; c.r = Math.min(end - 3, Math.max(3, c.r)) }
      const dir = c.lane < 3 ? -1 : 1 // 左側通行: 海側の車線は西（浜崎）行き
      c.r += dir * c.v * dt
      const o = c.o, want = Life.LANES[c.lane]! - BLVD.d
      c.o += (want - o) * (1 - Math.exp(-dt * 1.2))
      const b = blvdAt(c.r), x = b.x + b.mx * c.o, z = b.z + b.mz * c.o, side = dt > 0 ? (c.o - o) / dt : 0
      put(i, x, height(x, z) + 0.02, z, Math.atan2(b.tx * dir * c.v + b.mx * side, b.tz * dir * c.v + b.mz * side))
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
  /** 編成の中心の道のり（線路の西の端が 0、空港へ向かって増える） */
  s = 0
  /** 進む向き（停車中は次に発車する向き）: +1 = 空港へ、-1 = 浜崎へ */
  dir: 1 | -1 = -1
  /** 停車している駅、または最後に発車した駅と、次に止まる駅（STATIONS の添字） */
  private from = 1
  private next = 0
  /** 駅で停車している残り秒 */
  wait = 0
  static D = TRAM.D
  static L = 22
  /** 駅での停車時間（秒）: 終点と途中駅 */
  static DWELL = 40
  static DWELL_MID = 25
  /** 最高速度（m/s）: 市街の区間と、真栄里から空港までの区間。発車・停車の加減速度（m/s²） */
  static V = 17
  static V_AIRPORT = 25
  static ACC = 0.9
  /** 車体の幅と、車両の中心の間隔 */
  static W = 3
  static CAR = 22 + 0.9
  /** 扉口: 車両の中心からの位置・幅・高さ */
  static DOORS = [-7.4, 0, 7.4] as const
  static DW = 1.3
  static DH = 1.95
  /** 車両の間の貫通路（幌でつながった通り抜け口）の幅と高さ */
  static GW = 1.1
  static GH = 2.0
  /** 窓（扉の間と車端） */
  static WINDOWS = [[-9.95, -8.55], [-6.25, -1.15], [1.15, 6.25], [8.55, 9.95]] as const
  /** 停車してから扉が開き始めるまで、発車の何秒前に閉まり始めるか、閉まる前の予告（ランプの点滅と音）、扉が動く時間 */
  static OPEN_AT = 1.5
  static CLOSE_AT = 6
  static WARN = 2
  static DOOR_T = 2.4
  /** 扉の開き具合（0 = 閉、1 = 全開） */
  door = 0
  /** 扉口に人がいて閉められない */
  hold = false
  /** このフレームで鳴らす音（開く・閉まる） */
  chime: 'open' | 'close' | null = null
  private time = 0
  private shown = -1
  private leaves: { m: THREE.Mesh; x: number; e: number }[] = []
  private lamps: THREE.Mesh[] = []
  constructor() {
    const r = rng(12)
    const unit = new THREE.BoxGeometry(1, 1, 1)
    const deck: THREE.Matrix4[] = [], pil: THREE.Matrix4[] = [], mast: THREE.Matrix4[] = []
    // 高架橋: 12 m ごとの桁、36 m ごとの橋脚（道を塞ぐ所には立てない）、48 m ごとの架線柱
    for (let k = 0, s0 = 0; s0 < LINE.len - 0.5; k++, s0 += 12) {
      const l = Math.min(12, LINE.len - s0), c = lineAt(s0 + l / 2), a = Math.atan2(c.tz, -c.tx), y = lineY(s0 + l / 2)
      const tilt = Math.atan2(lineY(s0) - lineY(s0 + l), l), nx = c.tz, nz = -c.tx
      deck.push(M4(c.x, y - 0.75, c.z, l + 0.1, 0.9, 5, a, 0, tilt), M4(c.x - nx * 0.75, y - 0.2, c.z - nz * 0.75, l + 0.1, 0.18, 0.14, a, 0, tilt), M4(c.x + nx * 0.75, y - 0.2, c.z + nz * 0.75, l + 0.1, 0.18, 0.14, a, 0, tilt))
      const p = lineAt(s0), py = lineY(s0), pa = Math.atan2(p.tz, -p.tx), g = height(p.x, p.z) - 0.5
      if (k % 3 === 0 && (s0 < LINE.sJ || roadGap(p.x, p.z) > 0.8)) pil.push(M4(p.x, (g + py - 1.2) / 2, p.z, 1.3, py - 1.2 - g, 1.6, pa), M4(p.x, py - 1.4, p.z, 1.3, 1, 5, pa))
      if (k % 4 === 0) mast.push(M4(p.x - p.tz * 2.6, py + 2.4, p.z + p.tx * 2.6, 0.2, 6, 0.2), M4(p.x - p.tz * 1.2, py + 5.2, p.z + p.tx * 1.2, 0.12, 0.12, 3, pa))
    }
    // 線路の両端の車止め
    for (const s0 of [1, LINE.len - 1]) { const p = lineAt(s0); deck.push(M4(p.x, lineY(s0) + 0.5, p.z, 0.6, 1.1, 3.2, Math.atan2(p.tz, -p.tx))) }
    this.group.add(instanced(unit, simpleMat(0x4c4a47, 0.9), deck, true), instanced(unit, simpleMat(0x55524d, 0.9), pil, true), instanced(unit, simpleMat(0x1d2023, 0.5, 0.6), mast, true))

    // 車両（車内込み）: 3 両編成。各車の両側に両開きの引き戸が 3 か所。駅では北（ホーム）側の扉が開く
    const t = this.train, L = Tram.L, W = Tram.W, H = 2.75, DW = Tram.DW, DH = Tram.DH
    const shell = patch(new THREE.MeshStandardMaterial({ color: 0xc9c4ba, roughness: 0.45, metalness: 0.1, side: THREE.DoubleSide }), { key: 'plain' })
    const inner = patch(new THREE.MeshStandardMaterial({ color: 0x56544f, roughness: 0.65, envMapIntensity: 0.35 }), { key: 'plain' })
    const dark = patch(new THREE.MeshStandardMaterial({ color: 0x15171b, roughness: 0.7, envMapIntensity: 0.35 }), { key: 'plain' })
    const steel = patch(new THREE.MeshStandardMaterial({ color: 0xb9b4aa, roughness: 0.22, metalness: 0.95 }), { key: 'plain' })
    const lampMat = glowMat(0xff9a2a, 5)
    /** 角を丸めた窓の穴 */
    const hole = (x0: number, x1: number, y0: number, y1: number, q: number) => {
      const p = new THREE.Path()
      p.moveTo(x0 + q, y0); p.lineTo(x1 - q, y0); p.absarc(x1 - q, y0 + q, q, -Math.PI / 2, 0); p.lineTo(x1, y1 - q); p.absarc(x1 - q, y1 - q, q, 0, Math.PI / 2)
      p.lineTo(x0 + q, y1); p.absarc(x0 + q, y1 - q, q, Math.PI / 2, Math.PI); p.lineTo(x0, y0 + q); p.absarc(x0 + q, y0 + q, q, Math.PI, Math.PI * 1.5)
      return p
    }
    // 側面: 扉の所を下から切り欠いた外形に、窓の穴
    const out: [number, number][] = [[-L / 2, 0]]
    for (const xd of Tram.DOORS) out.push([xd - DW / 2, 0], [xd - DW / 2, DH], [xd + DW / 2, DH], [xd + DW / 2, 0])
    out.push([L / 2, 0], [L / 2, H], [-L / 2, H])
    const side = new THREE.Shape(out.map(p => new THREE.Vector2(p[0], p[1])))
    for (const [x0, x1] of Tram.WINDOWS) side.holes.push(hole(x0, x1, 0.92, 2.22, 0.28))
    const sideGeo = new THREE.ExtrudeGeometry(side, { depth: 0.1, bevelEnabled: true, bevelSize: 0.02, bevelThickness: 0.02, curveSegments: 8 })
    // 扉の 1 枚（上半分に窓）
    const lw = DW / 2 + 0.02, leafShape = new THREE.Shape([[-lw / 2, 0], [lw / 2, 0], [lw / 2, DH - 0.01], [-lw / 2, DH - 0.01]].map(p => new THREE.Vector2(p[0], p[1])))
    leafShape.holes.push(hole(-lw / 2 + 0.11, lw / 2 - 0.11, 1.02, 1.78, 0.08))
    const leafGeo = new THREE.ExtrudeGeometry(leafShape, { depth: 0.04, bevelEnabled: false, curveSegments: 6 }).translate(0, 0, -0.02)
    for (const car of [-1, 0, 1]) {
      const g = new THREE.Group()
      g.position.x = car * Tram.CAR
      t.add(g)
      const bx = (x: number, y: number, z: number, a: number, b: number, c: number, m: THREE.Material) => { const o = new THREE.Mesh(unit, m); o.position.set(x, y, z); o.scale.set(a, b, c); g.add(o); return o }
      for (const s of [-1, 1]) {
        const w = new THREE.Mesh(sideGeo, [inner, shell])
        w.position.set(0, 0, s * W / 2 - 0.05)
        w.castShadow = true
        g.add(w)
        for (const xd of Tram.DOORS) {
          // 引き戸 2 枚。閉じると扉口の中央で合わさり、開くと左右の戸袋（側面の内側）へ引き込まれる
          for (const e of [-1, 1]) {
            const m = new THREE.Mesh(leafGeo, [inner, shell])
            m.position.set(xd + e * DW / 4, 0, s * (W / 2 - 0.11))
            m.castShadow = true
            g.add(m)
            if (s > 0) this.leaves.push({ m, x: xd + e * DW / 4, e })
          }
          // 戸口の踏み板と、扉の上のランプ（車内・車外）。開いている間は灯り、閉まる前は点滅する
          bx(xd, 0.012, s * (W / 2 - 0.14), DW, 0.024, 0.3, steel)
          if (s > 0) {
            const a = bx(xd, DH + 0.1, W / 2 - 0.13, 0.3, 0.05, 0.03, lampMat), b = bx(xd - DW / 2 - 0.16, DH - 0.1, W / 2 + 0.08, 0.06, 0.12, 0.03, lampMat)
            a.visible = b.visible = false
            this.lamps.push(a, b)
          }
        }
        // 窓の下の座席、扉の脇の握り棒、吊り手と荷棚
        for (const [x0, x1] of Tram.WINDOWS) {
          const cx = (x0 + x1) / 2, sl = x1 - x0 - 0.25
          bx(cx, 0.44, s * 1.16, sl, 0.1, 0.5, dark); bx(cx, 0.22, s * 1.2, sl - 0.1, 0.36, 0.35, inner); bx(cx, 0.72, s * 1.38, sl, 0.46, 0.07, dark)
        }
        for (const xd of Tram.DOORS) for (const e of [-1, 1]) { const p = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, H, 12), steel); p.position.set(xd + e * (DW / 2 + 0.2), H / 2, s * 1.2); g.add(p) }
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
      // 車端の情報画面
      const tex = screenTex()
      for (const s of [-1, 1]) for (const x of [-L / 2 + 0.46, L / 2 - 0.46]) {
        const o = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 1.1), patch(new THREE.MeshBasicMaterial({ map: tex, color: new THREE.Color(1.1, 1.1, 1.1) }), { key: 'sign' }))
        o.position.set(x, 1.5, s * (W / 2 - 0.1)); o.rotation.y = s > 0 ? Math.PI : 0; g.add(o)
      }
      // 妻面（車端の壁）。隣の車両との間には貫通路の口を開ける（編成の両端は塞ぐ）
      const GW = Tram.GW, GH = Tram.GH
      for (const e of [-1, 1]) {
        if (car * e === 1) { const o = new THREE.Mesh(unit, inner); o.position.set(e * L / 2, H / 2, 0); o.scale.set(0.1, H, W); g.add(o); continue }
        const sw = (W - GW) / 2
        for (const s of [-1, 1]) bx(e * L / 2, H / 2, s * (GW / 2 + sw / 2), 0.1, H, sw, inner)
        bx(e * L / 2, (GH + H) / 2, 0, 0.1, H - GH, GW, inner)
        // 口の枠
        for (const s of [-1, 1]) bx(e * (L / 2 - 0.06), GH / 2, s * (GW / 2 + 0.02), 0.04, GH, 0.06, steel)
        bx(e * (L / 2 - 0.06), GH + 0.02, 0, 0.04, 0.06, GW + 0.1, steel)
      }
      // 乗客: 座席の 1 人分ずつの席（幅 0.62 m）から重ならないように選んで座らせ、2 人は通路に立たせる
      const ms: THREE.Matrix4[] = [], st: THREE.Matrix4[] = [], slots: [number, number][] = []
      for (const s of [-1, 1]) for (const [x0, x1] of Tram.WINDOWS) for (let x = x0 + 0.42; x <= x1 - 0.42 + 1e-6; x += 0.62) slots.push([x, s])
      for (let i = slots.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [slots[i], slots[j]] = [slots[j]!, slots[i]!] }
      for (const [x, s] of slots.slice(0, 10)) ms.push(M4(x, 0, s * 1.2, 1, 0.97 + r() * 0.06, 1, (s > 0 ? Math.PI : 0) + (r() - 0.5) * 0.3))
      for (let i = 0; i < 2; i++) st.push(M4((i ? 1 : -1) * (3.2 + r() * 2), 0, -0.15 + (r() - 0.5) * 0.2, 1, 1, 1, Math.PI / 2 + (r() - 0.5) * 2))
      g.add(new Crowd('sit', ms, { env: 0.25, still: true }).group, new Crowd('stand', st, { env: 0.25, still: true }).group)
    }
    // 車両の間の貫通路: 踏み板と、蛇腹の幌（側面と天井）
    {
      const gap = Tram.CAR - L, GW = Tram.GW, GH = Tram.GH, bel = simpleMat(0x24262a, 0.85), rib = simpleMat(0x34363b, 0.8)
      const plate = patch(new THREE.MeshStandardMaterial({ color: 0x8d8a84, roughness: 0.35, metalness: 0.9 }), { key: 'plain' })
      for (const xc of [-Tram.CAR / 2, Tram.CAR / 2]) {
        const add = (m: THREE.Material, x: number, y: number, z: number, a: number, b: number, c: number) => { const o = new THREE.Mesh(unit, m); o.position.set(x, y, z); o.scale.set(a, b, c); o.castShadow = true; t.add(o) }
        add(plate, xc, 0.004, 0, gap + 0.3, 0.03, GW - 0.04)
        add(bel, xc, -0.06, 0, gap + 0.02, 0.1, GW + 0.3)
        for (const s of [-1, 1]) add(bel, xc, GH / 2, s * (GW / 2 + 0.08), gap + 0.02, GH + 0.06, 0.06)
        add(bel, xc, GH + 0.06, 0, gap + 0.02, 0.06, GW + 0.22)
        // 蛇腹の襞
        for (let k = 0; k < 6; k++) {
          const x = xc - gap / 2 + (k + 0.5) * gap / 6
          for (const s of [-1, 1]) add(rib, x, GH / 2, s * (GW / 2 + 0.035), 0.05, GH, 0.03)
          add(rib, x, GH + 0.025, 0, 0.05, 0.03, GW + 0.1)
        }
      }
    }
    for (const e of [-1, 1]) { const o = new THREE.Mesh(unit, glowMat(e > 0 ? 0xfff0dc : 0xff3018, 8)); o.position.set(e * (1.5 * L + 1), 0.6, 0); o.scale.set(0.05, 0.1, 2); t.add(o) }
    this.group.add(t)
    this.place(300)
  }
  /** 停車している駅の番号（STATIONS の添字）。走行中は -1 */
  get at(): number { return this.wait > 0 ? this.from : -1 }
  /** 向かっている駅の番号（停車中は次に止まる駅） */
  get bound(): number { return this.at >= 0 ? this.from + this.dir : this.next }
  /** 行き先（向かっている終点） */
  get toward(): number { return this.dir > 0 ? STATIONS.length - 1 : 0 }
  /** 駅 i を次に発車するときの行き先 */
  dest(i: number): number {
    if (i === 0) return STATIONS.length - 1
    if (i === STATIONS.length - 1) return 0
    const d = this.at === i || (STATIONS[i]!.s - this.s) * this.dir > 0 ? this.dir : -this.dir
    return d > 0 ? STATIONS.length - 1 : 0
  }
  /** 扉が乗り降りできるほど開いているか */
  get open() { return this.at >= 0 && this.door > 0.92 }
  /** 扉が閉まりかけているか（閉まる前の予告から閉まりきるまで） */
  get closing() { return this.at >= 0 && this.wait <= Tram.CLOSE_AT + Tram.WARN && this.door > 0 }
  /** 編成の中の扉口の中心（列車に沿った局所 x）と、その扉のある車両の中心 */
  static doorNear(x: number) {
    const car = Math.max(-1, Math.min(1, Math.round(x / Tram.CAR))), cx = car * Tram.CAR
    let best = cx + Tram.DOORS[0]!
    for (const d of Tram.DOORS) if (Math.abs(cx + d - x) < Math.abs(best - x)) best = cx + d
    return { x: best, cx }
  }
  /** 駅 a と b の間の最高速度 */
  private static vmax(a: number, b: number) { return Math.max(a, b) === STATIONS.length - 1 ? Tram.V_AIRPORT : Tram.V }
  private static dwell(i: number) { return i === 0 || i === STATIONS.length - 1 ? Tram.DWELL : Tram.DWELL_MID }
  /** 駅 i に次に着くまでのおよその秒数（停車中なら 0） */
  eta(i: number) {
    if (this.at === i) return 0
    const run = (d: number, v: number) => d / (v * 0.92) + v / Tram.ACC
    let t = 0, pos = this.s, dir = this.dir, from = this.from, next = this.next
    if (this.at >= 0) { t = this.wait; next = from + dir }
    for (let k = 0; k < 8; k++) {
      t += run(Math.abs(STATIONS[next]!.s - pos), Tram.vmax(from, next))
      if (next === i) return t
      pos = STATIONS[next]!.s
      if (next === 0 || next === STATIONS.length - 1) dir = dir > 0 ? -1 : 1
      t += Tram.dwell(next); from = next; next += dir
    }
    return t
  }
  /** 市街の x の所を、浜崎へ向かって走っているところにする */
  place(x: number) {
    this.s = STATIONS[0]!.s + (STATIONS[1]!.s - STATIONS[0]!.s) * Math.min(1, Math.max(0, (x - STATIONS[0]!.cx) / (STATIONS[1]!.cx - STATIONS[0]!.cx)))
    this.dir = -1; this.from = 1; this.next = 0; this.wait = 0; this.door = 0
    this.update(0)
  }
  update(dt: number) {
    this.time += dt
    this.chime = null
    if (this.wait > 0) {
      const was = this.wait, dwell = Tram.dwell(this.from)
      this.wait -= dt
      // 扉口に人がいる間は閉めない（閉まりかけていれば開け直す）
      if (this.hold && this.wait < Tram.CLOSE_AT + Tram.WARN + 0.5) this.wait = Tram.CLOSE_AT + Tram.WARN + 0.5
      const e = dwell - this.wait, want = e > Tram.OPEN_AT && this.wait > Tram.CLOSE_AT ? 1 : 0
      if (want && this.door === 0) this.chime = 'open'
      if (was > Tram.CLOSE_AT + Tram.WARN && this.wait <= Tram.CLOSE_AT + Tram.WARN && this.door > 0) this.chime = 'close'
      // 扉は一定の速さで動き、動き出しと止まり際だけ緩める（位置は smoothstep で付ける）
      this.door = Math.max(0, Math.min(1, this.door + Math.sign(want - this.door) * Math.min(Math.abs(want - this.door), dt / Tram.DOOR_T)))
      if (this.wait <= 0) {
        if (this.door > 0) this.wait = 1e-3 // 閉まりきるまで発車しない
        else { this.wait = 0; this.next = this.from + this.dir }
      }
    } else {
      // 発車してから加速し、次の駅の手前で減速して停車位置にぴたりと止まる
      const end = STATIONS[this.next]!.s, start = STATIONS[this.from]!.s, V = Tram.vmax(this.from, this.next)
      const ahead = Math.max(0, (end - this.s) * this.dir), behind = Math.abs(this.s - start)
      const v = Math.min(V, Math.sqrt(2 * Tram.ACC * ahead) + 0.25, Math.sqrt(2 * Tram.ACC * behind) + 1)
      this.s += this.dir * v * dt
      if ((this.s - end) * this.dir >= 0) {
        this.s = end; this.from = this.next; this.wait = Tram.dwell(this.from)
        if (this.from === 0 || this.from === STATIONS.length - 1) this.dir = this.dir > 0 ? -1 : 1 // 終点で折り返す
      }
    }
    // 扉の位置とランプ
    const k = this.door * this.door * (3 - 2 * this.door), slide = (Tram.DW / 2) * k
    if (k !== this.shown) { this.shown = k; for (const l of this.leaves) l.m.position.x = l.x + l.e * slide }
    const lit = this.door > 0 && (!this.closing || this.time % 0.8 < 0.45)
    for (const l of this.lamps) l.visible = lit
    // 編成は曲線の弦に沿わせる（前後の車端を線路の上に載せる）。勾配では前後の高さの差だけ傾ける
    const H = 1.5 * Tram.CAR, p = lineAt(this.s), a = lineAt(this.s - H), b = lineAt(this.s + H)
    this.train.position.set(p.x, lineY(this.s), p.z)
    this.train.rotation.set(0, Math.atan2(b.z - a.z, a.x - b.x), Math.atan2(lineY(this.s - H) - lineY(this.s + H), 2 * H))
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
  ;['浜崎', '離島ターミナル', '真栄里', '石垣空港'].forEach((s, i) => g.fillText(s, 18, 84 + i * 26))
  g.strokeStyle = '#5c9cf0'; g.lineWidth = 3
  g.beginPath(); for (let i = 0; i < 60; i++) { const a = i / 60 * 6.28, q = 62 + 12 * Math.sin(a * 5); g.lineTo(128 + Math.cos(a) * q, 270 + Math.sin(a) * q * 0.9) } g.closePath(); g.stroke()
  g.fillStyle = '#ffbe78'; g.fillRect(18, 380, 150, 10); g.fillStyle = '#4c86d8'; g.fillRect(18, 400, 210, 8); g.fillRect(18, 418, 120, 8)
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  return t
}
