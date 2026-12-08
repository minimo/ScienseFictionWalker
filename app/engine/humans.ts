import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js'
import { patch } from './atmosphere'
import { glowMat, simpleMat } from './city'
import { PALETTE, SEATS, SIT, paletteIndex, type Seat } from './people'

// ---- 近くの人: Microsoft Rocketbox（MIT）の人物を骨組みで動かす ----
// 形と動きは scripts/build-people.py で public/people/ に作る。
// 遠くの人は people.ts の群れのまま。近くに来た人だけをこちらの人物に差し替え、群れの方は隠す。
// 差し替えの境目は、人が画面で小さくなり服の違いが見分けられない距離に置く

const BASE = '/people/'
/**
 * 遠くの人形の装いの型（people.ts の LOOKS）ごとに、同じ形の服の人物を当てる。
 * 0: 短髪・長ズボン, 1: 長髪・スカート, 2: 短髪・半ズボン, 3: 束ね髪・長ズボン
 */
const BY_LOOK: { file: string; sex: 'm' | 'f' }[][] = [
  ['06', '08', '09', '11', '12', '14', '16'].map(n => ({ file: 'Male_Adult_' + n, sex: 'm' as const })),
  ['02', '11', '15'].map(n => ({ file: 'Female_Adult_' + n, sex: 'f' as const })),
  [{ file: 'Male_Adult_01', sex: 'm' }, { file: 'Female_Adult_12', sex: 'f' }],
  ['01', '03', '08', '13', '17'].map(n => ({ file: 'Female_Adult_' + n, sex: 'f' as const })),
]
/** PALETTE と同じ並び */
const AVATARS = BY_LOOK.flat()
BY_LOOK.reduce((o, l, v) => { PALETTE.off.value.setComponent(v, o); PALETTE.n.value.setComponent(v, l.length); return o + l.length }, 0)
/** この距離より近い人を差し替える。離れるときは OUT まで待つ（境目でちらつかないように） */
const IN = 40, OUT = 45
/** 同時に動かす人物の上限（近い順に選ぶ） */
const MAX = 48
/** これより遠い人物は影を落とさず、動きの計算も 1 コマおきにする */
const SHADOW = 24, HALF = 18
/** この範囲に同じ人物を 2 人置かない */
const NEAR = 14

/** 撮影中の人が両手で持つスマホ（背面と、顔の側の光る画面） */
const PHONE = [
  [new THREE.BoxGeometry(0.15, 0.075, 0.009).translate(0, 0, 0.005), simpleMat(0x101114, 0.4)],
  [new THREE.BoxGeometry(0.142, 0.068, 0.003).translate(0, 0, -0.002), glowMat(0xcfe4ff, 2.2)],
] as const

/** 立っている人の動き（人ごとに決まる）。指さしは Rocketbox にないので、待つ動きに腕の向きを計算で足す */
const STAND = ['idle', 'idle', 'idle2', 'look', 'look', 'talk', 'listen', 'point'] as const
/** 歩き方（ふつう・ゆっくり・ぶらぶら）。人の歩く速さに近いものから人ごとに選ぶ */
const WALKS = ['walk', 'slow', 'stroll'] as const
type Walk = typeof WALKS[number]
type Clip = Walk | Exclude<typeof STAND[number], 'point'>

/** 撮影中の人のスマホの画面のにじみ（人形の群れの光の点と同じくらい） */
const SHINE = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 64
  const x = c.getContext('2d')!, g = x.createRadialGradient(32, 32, 0, 32, 32, 32)
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.25, 'rgba(255,255,255,0.25)'); g.addColorStop(1, 'rgba(255,255,255,0)')
  x.fillStyle = g; x.fillRect(0, 0, 64, 64)
  return new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), color: 0xcfe4ff, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false })
})()

/** 差し替えの候補になる人。p と a は持ち主（Life）が毎フレーム更新する */
export interface Person {
  /** 世界座標の足もと */
  p: THREE.Vector3
  /** 向き（+Z から +X へ） */
  a: number
  /** 世界座標での向き。乗り物の中の人はこちらを使う（a より優先） */
  q?: THREE.Quaternion
  s: number
  /** 歩く人のふだんの速さ（m/s）。歩き方を選ぶのに使う */
  speed?: number
  /** 部屋の明るさに合わせた人形の環境光の強さ（1 = 屋外） */
  env?: number
  /** 乗り物の中の人: p・q・s を読み直す（now: 行列も今のフレームに合わせる）。見えていなければ false */
  sync?: (now: boolean) => boolean
  pose: 'walk' | 'stand' | 'photo' | 'sit'
  /** 遠くの人形の装いの型と個体差の種（people.ts の lookOf / seedOf） */
  look: number
  seed: number
  /** 群れの側の人形を隠す / 戻す */
  hide: (on: boolean) => void
}

interface Kind { file: string; scene: THREE.Object3D; clips: Record<Clip, THREE.AnimationClip>; speed: Record<Walk, number> }

/** 船の部屋などに据え置いた人を、差し替えの候補にする */
function seat(t: Seat): Person {
  const orig = new THREE.Matrix4(), W = new THREE.Matrix4(), sc = new THREE.Vector3(), zero = new THREE.Matrix4().makeScale(0, 0, 0)
  let ready = false
  const w: Person = {
    p: new THREE.Vector3(), a: 0, q: new THREE.Quaternion(), s: 1, env: t.env, pose: t.pose, look: t.look, seed: t.seed,
    sync: now => {
      // 船の部屋は作ったあとで船体の座標へ移されるので、元の行列は最初に使うときに読む
      if (!ready) { t.im.getMatrixAt(t.k, orig); ready = true }
      for (let o: THREE.Object3D | null = t.im; o; o = o.parent) if (!o.visible) return false
      if (now) t.im.updateWorldMatrix(true, false)
      W.multiplyMatrices(t.im.matrixWorld, orig).decompose(w.p, w.q!, sc)
      w.s = sc.y
      return true
    },
    hide: on => { t.im.setMatrixAt(t.k, on ? zero : orig); t.im.instanceMatrix.needsUpdate = true },
  }
  return w
}

const _v = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()]
const _q = [new THREE.Quaternion(), new THREE.Quaternion(), new THREE.Quaternion()]
/** 骨を世界座標で from の向きから to の向きへ回す */
function turn(bone: THREE.Object3D, from: THREE.Vector3, to: THREE.Vector3) {
  const d = _q[0]!.setFromUnitVectors(from.normalize(), to.normalize())
  const pw = bone.parent!.getWorldQuaternion(_q[1]!), bw = bone.getWorldQuaternion(_q[2]!)
  bone.quaternion.copy(pw.invert().multiply(d.multiply(bw)))
  bone.updateMatrixWorld(true)
}
/** 肩・肘・手首の 2 本の骨で、手首を T に届かせる（肘は pole の側へ曲げる） */
function reach(up: THREE.Object3D, lo: THREE.Object3D, hand: THREE.Object3D, T: THREE.Vector3, pole: THREE.Vector3) {
  const [S, E, W, X, P] = _v as [THREE.Vector3, THREE.Vector3, THREE.Vector3, THREE.Vector3, THREE.Vector3]
  up.getWorldPosition(S); lo.getWorldPosition(E); hand.getWorldPosition(W)
  const a = S.distanceTo(E), b = E.distanceTo(W)
  const d = THREE.MathUtils.clamp(S.distanceTo(T), Math.abs(a - b) + 1e-4, a + b - 1e-4)
  const dir = X.subVectors(T, S).normalize(), x = (a * a - b * b + d * d) / (2 * d), h = Math.sqrt(Math.max(0, a * a - x * x))
  P.copy(pole).addScaledVector(dir, -pole.dot(dir)).normalize()
  const El = P.multiplyScalar(h).addScaledVector(dir, x).add(S) // 肘の行き先
  turn(up, E.sub(S), El.clone().sub(S))
  lo.getWorldPosition(E); hand.getWorldPosition(W)
  turn(lo, W.sub(E), X.subVectors(T, E))
}

/**
 * 骨の行列を、世界の座標ではなくその人物のメッシュから見た座標で GPU に渡す。
 * three.js は骨の世界の行列を 32 ビットで送るので、原点から遠く（周回中の船は数百 km 先）では精度が数 cm に落ち、人が震えて見える。
 * 倍精度のうちにメッシュの逆行列を掛けておけば、送る値は小さいまま。シェーダーでは bindMatrixInverse·骨·bindMatrix の形で使われる
 */
function localBones(mesh: THREE.SkinnedMesh) {
  const sk = mesh.skeleton, inv = new THREE.Matrix4(), t = new THREE.Matrix4(), I = new THREE.Matrix4()
  mesh.bindMode = THREE.DetachedBindMode
  sk.update = () => {
    const bm = sk.boneMatrices
    if (!bm) return
    inv.copy(mesh.matrixWorld).invert().premultiply(mesh.bindMatrix)
    for (let i = 0; i < sk.bones.length; i++) t.multiplyMatrices(sk.bones[i]?.matrixWorld ?? I, sk.boneInverses[i]!).premultiply(inv).toArray(bm, i * 16)
    if (sk.boneTexture) sk.boneTexture.needsUpdate = true
  }
}

class Actor {
  root = new THREE.Group()
  mixer: THREE.AnimationMixer
  walk: THREE.AnimationAction
  idle: THREE.AnimationAction
  who: Person | null = null
  private bases: THREE.Material[] = []
  private meshes: THREE.Mesh[] = []
  private arms: THREE.Object3D[][] = []
  private head: THREE.Object3D
  private eyes: THREE.Object3D[]
  /** 視点やすれ違う人の方へ顔を向けている度合い（0〜1）と、見ている先 */
  private gaze = 0
  private seen = new THREE.Vector3()
  /** 今の歩き方の、動きのデータでの歩く速さ */
  private pace = 1
  /** 指さす人: 指している度合い（0〜1）と、指さしの周期の時計 */
  private pointing = false
  private aim = 0
  private clock = 0
  private phone = new THREE.Group()
  private last = new THREE.Vector3()
  private v = 0
  private lag = 0
  private tick = 0
  private shadow = true
  /** 脚の骨（太もも・すね・足）。座る人はこれを曲げる */
  private legs: THREE.Object3D[][] = []
  /** 座る人を、股関節が座面に乗るまで下げた量 */
  private sink = 0
  constructor(public kind: Kind) {
    const m = cloneSkinned(kind.scene)
    m.traverse(o => { if ((o as THREE.Mesh).isMesh) { o.castShadow = o.receiveShadow = true; o.frustumCulled = false; this.meshes.push(o as THREE.Mesh) } })
    m.traverse(o => { if ((o as THREE.SkinnedMesh).isSkinnedMesh) localBones(o as THREE.SkinnedMesh) })
    this.bases = this.meshes.map(o => o.material as THREE.Material)
    for (const s of ['L', 'R']) this.arms.push(['UpperArm', 'Forearm', 'Hand'].map(n => m.getObjectByName(`Bip01_${s}_${n}`)!))
    for (const s of ['L', 'R']) this.legs.push(['Thigh', 'Calf', 'Foot'].map(n => m.getObjectByName(`Bip01_${s}_${n}`)!))
    this.head = m.getObjectByName('Bip01_Head')!
    this.eyes = ['Bip01_REye', 'Bip01_LEye'].map(n => m.getObjectByName(n)!)
    for (const [g, mt] of PHONE) this.phone.add(new THREE.Mesh(g, mt))
    const shine = new THREE.Sprite(SHINE); shine.scale.setScalar(0.17); shine.position.z = -0.03
    this.phone.add(shine)
    this.root.add(m, this.phone)
    this.root.visible = false
    this.mixer = new THREE.AnimationMixer(m)
    this.walk = this.mixer.clipAction(kind.clips.walk)
    this.idle = this.mixer.clipAction(kind.clips.idle)
    this.walk.play(); this.idle.play()
  }
  take(w: Person) {
    this.who = w
    w.hide(true)
    this.root.visible = true
    this.last.copy(w.p)
    this.v = w.pose === 'walk' ? 1.2 : 0
    // 歩き方: その人の速さに近い歩き方のうちから、人ごとに 1 つ
    const K = this.kind, v = w.speed ?? 1.2, dv = WALKS.map(c => Math.abs(K.speed[c] * w.s - v)), best = Math.min(...dv)
    const ok = WALKS.filter((_, i) => dv[i]! < best + 0.25), gait = ok[Math.floor(w.seed * 101) % ok.length]!
    const walk = this.mixer.clipAction(K.clips[gait])
    if (walk !== this.walk) { this.walk.stop(); this.walk = walk; walk.play() }
    this.pace = K.speed[gait]
    // 立っている人は人ごとに、待つ・見回す・話す・聞く・指さすのどれかをする。歩く人は立ち止まると待つか見回す
    const act = w.pose === 'stand' ? STAND[Math.floor(w.seed * 7919) % STAND.length]! : w.pose === 'walk' && w.seed * 13 % 1 < 0.5 ? 'look' : 'idle'
    this.pointing = act === 'point'
    this.aim = 0; this.clock = w.seed * 9
    const rest = this.mixer.clipAction(K.clips[act === 'point' ? 'idle' : act])
    if (rest !== this.idle) { this.idle.stop(); this.idle = rest; rest.play() }
    this.gaze = 0
    // 同じ動きでも人ごとに足の運びをずらす
    this.walk.time = (w.seed * 7.31) % this.walk.getClip().duration
    this.idle.time = (w.seed * 3.17) % this.idle.getClip().duration
    // 船内や車内の人は、周りの人形と同じく部屋の明るさに合わせる
    this.meshes.forEach((o, i) => (o.material = indoor(this.bases[i]!, w.env ?? 1)))
    this.lag = 0
    this.sink = 0
    this.phone.visible = w.pose === 'photo'
    this.pose(0, 0, true)
  }
  drop() {
    this.who?.hide(false)
    this.who = null
    this.root.visible = false
  }
  /** dist: 視点からの距離。seen: 視界に入っているか。target: 顔を向ける先（視点か、すれ違う人の頭） */
  pose(dt: number, dist: number, seen: boolean, target?: THREE.Vector3 | null) {
    const w = this.who!
    // 実際に前へ進んだ距離から歩く速さを求め、歩幅が地面と合うように動きの速さを合わせる。
    // 曲がり角で道の端へ寄り直す横方向のずれは数えない
    if (dt > 0 && w.pose === 'walk') {
      const d = Math.max(0, (w.p.x - this.last.x) * Math.sin(w.a) + (w.p.z - this.last.z) * Math.cos(w.a)) / dt
      this.v += (Math.min(d, 2.5) - this.v) * (1 - Math.exp(-dt * 6))
    }
    this.last.copy(w.p)
    this.lag += dt
    this.root.visible = seen
    // 位置と向きは毎コマ合わせる（動きの計算を間引くコマでも、動いている船の中で人物が遅れないように）
    this.root.position.copy(w.p)
    this.root.position.y -= this.sink
    if (w.q) this.root.quaternion.copy(w.q); else this.root.rotation.set(0, w.a, 0)
    this.root.scale.setScalar(w.s)
    if (!seen || (dist > HALF && (++this.tick & 1))) return
    const sh = dist < SHADOW
    if (sh !== this.shadow) { this.shadow = sh; for (const m of this.meshes) m.castShadow = sh }
    const k = THREE.MathUtils.smoothstep(this.v, 0.15, 0.5)
    this.walk.weight = k; this.idle.weight = 1 - k
    this.walk.timeScale = THREE.MathUtils.clamp(this.v / (this.pace * w.s), 0.5, 1.8)
    const lag = this.lag
    this.mixer.update(this.lag)
    this.lag = 0
    if (w.pose === 'photo') { this.photo(); return }
    if (w.pose === 'sit') this.sit()
    if (this.pointing) this.point(lag)
    if (target !== undefined) this.glance(target, lag)
  }
  /**
   * 顔を target（視点か、すれ違う人の頭）へ向ける。真後ろは振り向かない。
   * 動きで決まった頭の向きに、世界の上下軸まわりの回転を足す
   */
  private glance(target: THREE.Vector3 | null, dt: number) {
    if (target) this.seen.copy(target)
    if (!target && this.gaze < 0.01) return
    this.root.updateMatrixWorld(true)
    const h = this.head.getWorldPosition(_v[0]!), e = this.eyes[0]!.getWorldPosition(_v[1]!).add(this.eyes[1]!.getWorldPosition(_v[2]!)).multiplyScalar(0.5), eye = this.seen
    let d = Math.atan2(eye.x - h.x, eye.z - h.z) - Math.atan2(e.x - h.x, e.z - h.z)
    d = Math.atan2(Math.sin(d), Math.cos(d))
    const want = target && Math.abs(d) < 1.6 ? 1 : 0
    this.gaze += (want - this.gaze) * (1 - Math.exp(-dt * 2.5))
    if (this.gaze < 0.01) return
    const pw = this.head.parent!.getWorldQuaternion(_q[1]!), bw = this.head.getWorldQuaternion(_q[2]!)
    const r = _q[0]!.setFromAxisAngle(_v[3]!.set(0, 1, 0), THREE.MathUtils.clamp(d, -1.1, 1.1) * this.gaze)
    this.head.quaternion.copy(pw.invert().multiply(r.multiply(bw)))
  }
  /** 9 秒ごとに 3 秒ほど、右腕を伸ばして遠くを指さす（向きは人ごとに少しずつ違う） */
  private point(dt: number) {
    this.clock += dt
    const ph = this.clock % 9, want = ph > 5 && ph < 8.2 ? 1 : 0
    this.aim += (want - this.aim) * (1 - Math.exp(-dt * 3))
    if (this.aim < 0.01) return
    this.root.updateMatrixWorld(true)
    // 体の右（ローカルの -X）にある方の腕
    const arm = this.arms.find(a => this.root.worldToLocal(a[0]!.getWorldPosition(_v[3]!)).x < 0) ?? this.arms[1]!
    const [up, lo, hand] = arm as [THREE.Object3D, THREE.Object3D, THREE.Object3D]
    const yaw = (this.who!.seed * 57 % 1 - 0.5) * 1.2, S = up.getWorldPosition(new THREE.Vector3())
    const dir = new THREE.Vector3(Math.sin(yaw) - 0.25, 0.3, Math.cos(yaw)).normalize().transformDirection(this.root.matrixWorld)
    const T = hand.getWorldPosition(new THREE.Vector3()).lerp(S.clone().addScaledVector(dir, 1.2), this.aim)
    const pole = this.root.localToWorld(new THREE.Vector3(-1, -0.4, -0.6)).sub(this.root.getWorldPosition(_v[4]!))
    reach(up, lo, hand, T, pole)
  }
  /**
   * 座る: 立っている動きのまま、太ももを前へ（人形と同じ角度）、すねを真下へ向け、
   * 股関節が座面の上（人形と同じ高さ）に来るまで体を下げる
   */
  private sit() {
    const w = this.who!
    this.root.updateMatrixWorld(true)
    const M = this.root.matrixWorld, fwd = _v[3]!.set(0, -Math.cos(SIT.angle), Math.sin(SIT.angle)).transformDirection(M).clone(), down = _v[4]!.set(0, -1, 0).transformDirection(M).clone()
    let hip = 0
    for (const [th, ca, ft] of this.legs as [THREE.Object3D, THREE.Object3D, THREE.Object3D][]) {
      const a = th.getWorldPosition(new THREE.Vector3()), b = ca.getWorldPosition(new THREE.Vector3())
      turn(th, b.sub(a), fwd.clone())
      const k = ca.getWorldPosition(new THREE.Vector3()), f = ft.getWorldPosition(new THREE.Vector3())
      turn(ca, f.sub(k), down.clone())
      hip += a.y / 2
    }
    // 下げる量は覚えておき、動きを間引くコマでも同じだけ下げる
    const d = hip - (w.p.y + SIT.seat * w.s)
    this.sink += d
    this.root.position.y -= d
    this.root.updateMatrixWorld(true)
  }
  /** スマホを両手で目の高さに構える。高さは人物ごとの頭の位置に合わせる */
  private photo() {
    this.root.updateMatrixWorld(true)
    const c = this.root.worldToLocal(this.head.getWorldPosition(new THREE.Vector3()))
    c.set(0, c.y + 0.07, c.z + 0.3) // 頭の骨の付け根から目の高さへ上げる
    this.phone.position.copy(c)
    for (const arm of this.arms) {
      const [up, lo, hand] = arm as [THREE.Object3D, THREE.Object3D, THREE.Object3D]
      const side = Math.sign(this.root.worldToLocal(up.getWorldPosition(_v[3]!)).x) || 1
      // 手首はスマホの両端の少し手前・下に置く（指が端をつまむ）
      const T = this.root.localToWorld(new THREE.Vector3(side * 0.1, c.y - 0.04, c.z - 0.06))
      const pole = this.root.localToWorld(new THREE.Vector3(side, -1, -0.3)).sub(this.root.getWorldPosition(_v[4]!))
      reach(up, lo, hand, T, pole)
    }
  }
}

/** 動きを人物に合わせる: 前へ進む分を取り除き、骨の長さは人物のものを使う */
function fit(clip: THREE.AnimationClip, body: THREE.Object3D, clipRest: number, bodyRest: number, walk: boolean) {
  const names = new Set<string>()
  body.traverse(o => names.add(o.name))
  const k = bodyRest / clipRest
  let speed = 1
  const tracks = clip.tracks.filter(t => {
    const { nodeName: node, propertyName: prop } = THREE.PropertyBinding.parseTrackName(t.name)
    if (!node || !names.has(node)) return false
    if (prop === 'quaternion') return true
    return prop === 'position' && node === 'Bip01'
  }).map(t => t.clone())
  const root = tracks.find(t => t.name === 'Bip01.position')
  if (root) {
    const v = root.values, T = root.times, n = T.length, t0 = T[0]!, t1 = T[n - 1]!
    const dx = v[(n - 1) * 3]! - v[0]!, dz = v[(n - 1) * 3 + 2]! - v[2]!
    if (walk) speed = Math.hypot(dx, dz) * k / (t1 - t0)
    for (let i = 0; i < n; i++) {
      const f = walk ? (T[i]! - t0) / (t1 - t0) : 0
      v[i * 3] = (v[i * 3]! - v[0]! - dx * f) * k
      v[i * 3 + 1] = v[i * 3 + 1]! * k
      v[i * 3 + 2] = (v[i * 3 + 2]! - v[2]! - dz * f) * k
    }
  }
  return { clip: new THREE.AnimationClip(clip.name, clip.duration, tracks), speed }
}

/**
 * 人物の服の色を拾う: 骨組みの基本姿勢（両腕を横に広げた形）で、胸・太もも・足先・頭頂・手の頂点の
 * テクスチャの色の中央値を取る。返すのは 上着, 下衣, 靴, 髪, 肌, 前腕 の線形の色
 */
function swatch(scene: THREE.Object3D) {
  scene.updateMatrixWorld(true)
  const meshes: THREE.SkinnedMesh[] = []
  scene.traverse(o => { if ((o as THREE.SkinnedMesh).isSkinnedMesh) meshes.push(o as THREE.SkinnedMesh) })
  const v = new THREE.Vector3(), pts: { m: number; i: number; p: THREE.Vector3 }[] = []
  let H = 0
  meshes.forEach((m, k) => {
    for (let i = 0; i < m.geometry.attributes.position!.count; i++) {
      m.getVertexPosition(i, v).applyMatrix4(m.matrixWorld)
      pts.push({ m: k, i, p: v.clone() }); H = Math.max(H, v.y)
    }
  })
  const pix = meshes.map(m => {
    const img = (m.material as THREE.MeshStandardMaterial).map?.image as CanvasImageSource | undefined
    if (!img) return null
    const S = 128, cv = document.createElement('canvas'); cv.width = cv.height = S
    const cx = cv.getContext('2d', { willReadFrequently: true })!; cx.drawImage(img, 0, 0, S, S)
    return cx.getImageData(0, 0, S, S).data
  })
  const take = (ok: (p: THREE.Vector3) => boolean) => {
    const r: number[] = [], g: number[] = [], b: number[] = []
    for (const q of pts) {
      const d = pix[q.m]; if (!d || !ok(q.p)) continue
      const uv = meshes[q.m]!.geometry.attributes.uv!, x = Math.min(127, Math.max(0, Math.floor(uv.getX(q.i) * 128))), y = Math.min(127, Math.max(0, Math.floor(uv.getY(q.i) * 128))), o = (y * 128 + x) * 4
      if (d[o + 3]! < 128) continue
      r.push(d[o]!); g.push(d[o + 1]!); b.push(d[o + 2]!)
    }
    const med = (a: number[]) => a.length ? a.sort((x, y) => x - y)[a.length >> 1]! / 255 : 0.3
    return new THREE.Color().setRGB(med(r), med(g), med(b), THREE.SRGBColorSpace)
  }
  return [
    take(p => p.y > 0.6 * H && p.y < 0.75 * H && Math.abs(p.x) < 0.15), // 胸と腹
    take(p => p.y > 0.33 * H && p.y < 0.45 * H), // 太もも
    take(p => p.y < 0.035 * H), // 足先
    take(p => p.y > 0.975 * H), // 頭頂
    take(p => Math.abs(p.x) > 0.34 * H), // 手
    take(p => Math.abs(p.x) > 0.2 * H && Math.abs(p.x) < 0.3 * H && p.y > 0.7 * H), // 前腕（長袖なら袖の色）
  ]
}

/**
 * 肌や服の質感はそのまま、霧・大気・街灯の当たり方を周りと揃える。env < 1 は屋内で、空からの環境光だけを弱める
 * （人形は屋内で地の色も暗くしているが、本物の人物は周りの床や壁と同じ明るさに見える方が自然）
 */
function skin(map: THREE.Texture | null, normalMap: THREE.Texture | null, cut: boolean, env: number) {
  const m = patch(new THREE.MeshStandardMaterial({
    map, normalMap, roughness: 0.78, metalness: 0, envMapIntensity: env,
    side: cut ? THREE.DoubleSide : THREE.FrontSide, alphaTest: cut ? 0.4 : 0,
  }), { key: cut ? 'human-cut' : 'human', lamps: true })
  m.userData.src = { map, normalMap, cut }
  return m
}
function dress(o: THREE.Object3D) {
  o.traverse(m => {
    const mesh = m as THREE.Mesh
    if (!mesh.isMesh) return
    const src = mesh.material as THREE.MeshStandardMaterial
    mesh.material = skin(src.map, src.normalMap, src.transparent || src.alphaTest > 0, 1)
    src.dispose()
  })
}
const variants = new WeakMap<THREE.Material, Map<number, THREE.Material>>()
function indoor(base: THREE.Material, env: number) {
  if (env >= 1) return base
  let v = variants.get(base)
  if (!v) variants.set(base, (v = new Map()))
  if (!v.has(env)) { const s = base.userData.src; v.set(env, skin(s.map, s.normalMap, s.cut, env)) }
  return v.get(env)!
}

export class Humans {
  group = new THREE.Group()
  private kinds = new Map<string, Kind>()
  private actors: Actor[] = []
  private wait = 0
  private seats: Person[] = []
  private frustum = new THREE.Frustum()
  private ball = new THREE.Sphere(new THREE.Vector3(), 1.3)
  private pm = new THREE.Matrix4()
  constructor() { this.load().catch(e => console.warn('人物の読み込みに失敗', e)) }

  private async load() {
    const L = new GLTFLoader()
    const get = (f: string) => L.loadAsync(BASE + f + '.glb')
    const clips = new Map<string, Promise<Awaited<ReturnType<typeof get>>>>()
    const clip = (n: string) => { if (!clips.has(n)) clips.set(n, get('anim/' + n)); return clips.get(n)! }
    const rest = (o: THREE.Object3D) => o.getObjectByName('Bip01')!.position.y
    // 読み込めた人から順に使い始める
    const names = [...WALKS, ...new Set(STAND.filter(s => s !== 'point'))] as Clip[]
    await Promise.all(AVATARS.map(async a => {
      const [g, ...cs] = await Promise.all([get(a.file), ...names.map(n => clip(a.sex + '_' + n))])
      dress(g.scene)
      const r = rest(g.scene)
      const clips = {} as Record<Clip, THREE.AnimationClip>, speed = {} as Record<Walk, number>
      names.forEach((n, k) => {
        const moving = (WALKS as readonly string[]).includes(n), f = fit(cs[k]!.animations[0]!, g.scene, rest(cs[k]!.scene), r, moving)
        clips[n] = f.clip
        if (moving) speed[n as Walk] = f.speed
      })
      this.kinds.set(a.file, { file: a.file, scene: g.scene, clips, speed })
      swatch(g.scene).forEach((c, k) => PALETTE.col.value[AVATARS.indexOf(a) * 6 + k]!.set(c.r, c.g, c.b))
    }))
    // 全員の色がそろってから、遠くの人形に同じ色を着せる
    PALETTE.on.value = 1
  }

  /**
   * その人が着る人物。ふつうは遠くの人形と同じ色の人物だが、すぐ近くに同じ人物がいれば同じ型の別の人物にする
   * （そっくりな人が並ばないように。差し替えの境目でだけ服の色が変わる）
   */
  private pick(w: Person) {
    const g = BY_LOOK[w.look]!, k0 = paletteIndex(w.look, w.seed) - PALETTE.off.value.getComponent(w.look)
    const near = new Set(this.actors.filter(a => a.who && a.who.p.distanceToSquared(w.p) < NEAR * NEAR).map(a => a.kind.file))
    for (let j = 0; j < g.length; j++) { const f = g[(k0 + j) % g.length]!.file; if (!near.has(f)) return f }
    return g[k0]!.file
  }

  /** 人物は必要になったときに作り、使い終わったものは同じ人物の次の人に回す */
  private actor(file: string) {
    const free = this.actors.find(a => !a.who && a.kind.file === file)
    if (free) return free
    const kind = this.kinds.get(file)
    if (!kind) return null
    if (this.actors.length >= MAX) {
      // 上限に達したら、空いている別の人物を捨てて作り直す
      const i = this.actors.findIndex(a => !a.who)
      if (i < 0) return null
      this.group.remove(this.actors[i]!.root)
      this.actors[i]!.mixer.uncacheRoot(this.actors[i]!.mixer.getRoot())
      this.actors.splice(i, 1)
    }
    const ac = new Actor(kind)
    this.actors.push(ac)
    this.group.add(ac.root)
    return ac
  }

  private head = new THREE.Vector3()
  /**
   * 顔を向ける先: 近く（3.5m 以内）を通る視点には 6 割の人が、すれ違う人（3.5m 以内の一番近い人）には半分の人が顔を向ける
   */
  private lookAt(ac: Actor, d: number, eye: THREE.Vector3) {
    const w = ac.who!
    if (d < 3.5 && d > 0.8 && w.seed * 31 % 1 < 0.6) return eye
    if (w.seed * 17 % 1 >= 0.5) return null
    let best: Person | null = null, bd = 3.5 * 3.5
    for (const o of this.actors) {
      const q = o.who
      if (!q || q === w) continue
      const dd = q.p.distanceToSquared(w.p)
      if (dd < bd && dd > 0.09) { bd = dd; best = q }
    }
    return best ? this.head.copy(best.p).setY(best.p.y + 1.6 * best.s) : null
  }

  update(dt: number, cam: THREE.Camera, folk: Person[]) {
    if (!this.kinds.size) return
    while (this.seats.length < SEATS.length) this.seats.push(seat(SEATS[this.seats.length]!))
    const eye = cam.position
    const d2 = (w: Person) => (w.p.x - eye.x) ** 2 + (w.p.y - eye.y) ** 2 + (w.p.z - eye.z) ** 2
    this.wait -= dt
    if (this.wait <= 0) {
      this.wait = 0.25
      // 船内や車内の人は、部屋が見えている（中にいる）ときだけ候補にする
      const seats = this.seats.filter(w => w.sync!(false)), shown = new Set(seats)
      for (const ac of this.actors) if (ac.who && (d2(ac.who) > OUT * OUT || (ac.who.sync && !shown.has(ac.who)))) ac.drop()
      const busy = new Set(this.actors.map(a => a.who))
      let n = busy.size - (busy.has(null) ? 1 : 0)
      const near = [...folk, ...seats].filter(w => !busy.has(w) && d2(w) < IN * IN).sort((a, b) => d2(a) - d2(b))
      for (const w of near) {
        if (n >= MAX) break
        const ac = this.actor(this.pick(w))
        if (!ac) continue
        ac.take(w); n++
      }
    }
    cam.updateMatrixWorld()
    this.frustum.setFromProjectionMatrix(this.pm.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse))
    for (const ac of this.actors) if (ac.who) {
      const w = ac.who
      w.sync?.(true) // 動いている船や車の中でも 1 コマ遅れないよう、今の位置に合わせる
      this.ball.center.set(w.p.x, w.p.y + 0.9, w.p.z)
      const d = Math.sqrt(d2(w))
      // 影を落とす距離の人は、本人が視界の外でも影が見えるので動かし続ける
      ac.pose(dt, d, d < SHADOW || this.frustum.intersectsSphere(this.ball), d < HALF ? this.lookAt(ac, d, eye) : undefined)
    }
  }
}
