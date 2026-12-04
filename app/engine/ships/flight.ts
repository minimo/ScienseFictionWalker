import * as THREE from 'three'
import { patch } from '../atmosphere'
import type { Ship } from './kit'

const DT = 0.1, R = 6371000, LAP = 2 * Math.PI * R
/** 宇宙にいる時間（秒） */
export const STAY = 180
/** 垂直に上がる高さ */
const LIFT = 1200
const ss = THREE.MathUtils.smoothstep, sss = THREE.MathUtils.smootherstep

/** 停泊位置からの航路。u は船首方向の距離、y は高さ、g は経路の角度、v は速さ */
const PATH = (() => {
  const u: number[] = [], y: number[] = [], g: number[] = [], v: number[] = []
  let U = 0, Y = 0, V = 0, G = 0
  for (let i = 0; i < 6000; i++) {
    const t = i * DT
    u.push(U); y.push(Y + LIFT * sss(t, 18, 72)); g.push(G); v.push(V)
    if (t > 90 && (G < 1e-3 || Y > 98000)) break
    V += (15 * ss(t, 58, 92) + 110 * ss(Y, 5000, 30000)) * DT * (1 - ss(Y, 75000, 98000))
    G = 0.7 * ss(t, 76, 115) * (1 - ss(Y, 50000, 104000)) + (t < 140 ? 0 : 0.0009)
    U += V * Math.cos(G) * DT; Y += V * Math.sin(G) * DT
  }
  return { u, y, g, v, T: (u.length - 1) * DT }
})()
const at = (a: number[], t: number) => {
  const k = THREE.MathUtils.clamp(t / DT, 0, a.length - 1), i = Math.min(a.length - 2, Math.floor(k))
  return a[i]! + (a[i + 1]! - a[i]!) * (k - i)
}

export type Phase = 'dock' | 'out' | 'space' | 'back'

/** 1 隻の出航から帰港まで。状態はすべて経過時間 t から決まる */
export class Flight {
  phase: Phase = 'dock'
  t = 0
  thrust = 0
  /** 海面の乱れ 0〜1 */
  stir = 0
  /** 脚を格納する前の警報 0〜1 */
  siren = 0
  /** 眼下の地表が進んだ距離と、描画上の船の位置との差 */
  orbit = 0
  readonly dir: THREE.Vector3
  private wash: THREE.Mesh
  private spray: THREE.Points
  private fxU = { uStir: { value: 0 }, uSize: { value: 1 } }
  constructor(public ship: Ship, parent: THREE.Object3D) {
    const e = ship.home.elements
    this.dir = new THREE.Vector3(e[0], e[1], e[2]).normalize().multiplyScalar(ship.nose)
    const S = (this.fxU.uSize.value = ship.radius * ship.scale * 0.75)
    // 船底の圧力で荒れる海面
    this.wash = new THREE.Mesh(new THREE.CircleGeometry(S * 1.7, 96).rotateX(-Math.PI / 2), patch(new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, depthWrite: false }), {
      key: 'wash', uniforms: this.fxU, vertPars: 'varying vec3 vL;', vert: 'vL=position;', fragPars: 'varying vec3 vL; uniform float uStir,uSize;',
      color: `float r=length(vL.xz)/uSize, a=atan(vL.z,vL.x); vec2 p=vL.xz;
        float n=fbm2(p*.012-normalize(p+1e-3)*uTime*.22), m=vn(p*.06-normalize(p+1e-3)*uTime*1.1), w=sin(r*46.-uTime*1.5+n*7.)*.5+.5;
        float k=smoothstep(.36,.85,n*.75+w*.3*smoothstep(1.7,.3,r)+m*.22)*smoothstep(1.65,.7,r)*smoothstep(0.,.25,r+.1);
        diffuseColor.rgb=mix(uMid,uHorizon,.5)*.8+uSunCol*.1; diffuseColor.a=k*uStir*.75;`,
    }))
    this.wash.position.set(ship.group.position.x, 0.7, ship.group.position.z)
    this.wash.renderOrder = 3
    // 立ちのぼる水煙
    const N = 420, pos = new Float32Array(N * 3), dat = new Float32Array(N * 3)
    for (let i = 0; i < N; i++) {
      const a = Math.random() * 6.283, r = S * (0.35 + Math.random() * 0.75)
      pos.set([Math.cos(a) * r, 0, Math.sin(a) * r], i * 3); dat.set([Math.random(), 0.06 + Math.random() * 0.07, 130 + Math.random() * 260], i * 3)
    }
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('dat', new THREE.BufferAttribute(dat, 3))
    this.spray = new THREE.Points(g, mistMat(this.fxU))
    this.spray.position.copy(this.wash.position)
    this.spray.frustumCulled = false
    this.spray.renderOrder = 7
    this.wash.visible = this.spray.visible = false
    parent.add(this.wash, this.spray)
  }
  /** 帰港して停泊地に戻ったか（到着の案内に使う） */
  landed = false
  start() { if (this.phase === 'dock') { this.phase = 'out'; this.t = 0; this.landed = false } }
  /** 船内の案内を切り替える区切り。label より粗く、到着も含む */
  stage() {
    if (this.phase === 'out') return this.t < 17 ? 'go' : this.t < 60 ? 'lift' : this.t < 90 ? 'ignite' : 'climb'
    if (this.phase === 'space') return 'orbit'
    if (this.phase === 'back') return this.t > PATH.T - 72 ? 'land' : 'descend'
    return this.landed ? 'arrive' : ''
  }
  /** 帰港までの残り秒数 */
  get left() { return this.phase === 'space' ? STAY - this.t + PATH.T : this.phase === 'back' ? PATH.T - this.t : 0 }
  label() {
    if (this.phase === 'out') return this.t < 3 ? '発進シーケンス開始' : this.t < 17 ? '警報　浮上します' : this.t < 60 ? '浮上　脚を格納' : this.t < 90 ? '主機点火' : '上昇中'
    if (this.phase === 'space') return '周回軌道'
    return this.t > PATH.T - 72 ? '着水　脚を展開' : '降下中'
  }
  update(dt: number) {
    if (this.phase === 'dock') return
    this.t += dt
    const end = this.phase === 'space' ? STAY : PATH.T
    if (this.t >= end) {
      this.t -= end
      this.phase = this.phase === 'out' ? 'space' : this.phase === 'space' ? 'back' : 'dock'
      if (this.phase === 'dock') this.landed = true
    }
    const s = this.ship, L = at(PATH.u, PATH.T), H = at(PATH.y, PATH.T), V = at(PATH.v, PATH.T)
    let u = 0, y = 0, pitch = 0, k = 0, thr = 0
    this.orbit = 0
    if (this.phase === 'out') {
      k = this.t
      u = at(PATH.u, k); y = at(PATH.y, k); pitch = at(PATH.g, k)
      thr = 0.18 * ss(k, 6, 40) + 0.82 * ss(k, 56, 88)
      thr *= 1 - 0.85 * ss(y, 80000, 100000)
    } else if (this.phase === 'space') {
      // 地球を 1 周して停泊地の後方へ回り込む。描画上の位置は停泊地の近くに留め、差分を地表の模様に渡す
      const x = this.t / STAY, x2 = x * x, x3 = x2 * x, T = V * STAY
      const w = (2 * x3 - 3 * x2 + 1) * L + (x3 - 2 * x2 + x) * T + (3 * x2 - 2 * x3) * (LAP - L) + (x3 - x2) * T
      const far = 600000
      u = x < 0.5 ? Math.min(w, Math.max(L, far)) : Math.max(w - LAP, -Math.max(L, far))
      this.orbit = w - u
      y = H
      k = PATH.T
      // 上昇の最後の角度から水平へ、帰りの降下の角度へ
      const G = at(PATH.g, PATH.T)
      pitch = G * (1 - ss(this.t, 0, 12)) - G * 0.35 * ss(this.t, STAY - 12, STAY)
      thr = 0.15 * (1 - ss(this.t, 0, 12)) + 0.05
    } else if (this.phase === 'back') {
      k = PATH.T - this.t
      u = -at(PATH.u, k); y = at(PATH.y, k); pitch = -at(PATH.g, k) * 0.35
      thr = 0.05 + 0.17 * ss(y, 60000, 9000) * ss(k, 12, 50)
      this.orbit = LAP * ss(y, 18000, 18001)
    }
    s.pose(this.dir.x * u, y, this.dir.z * u, pitch)
    s.setFold(ss(k, 24, 56) )
    s.setThrust(thr, dt)
    const charge = ss(k, 0, 9)
    // 発進シーケンスに入ったら船底の灯りを落とし、前照灯を点ける（着水すると元に戻す）
    s.setBeam(1 - ss(k, 0, 2.5), y)
    s.setHead(ss(k, 0.5, 4), 1 - ss(y, 40000, 90000))
    // 浮上と脚の格納の前に警報を鳴らし、浮き始める前に止める
    this.siren = this.phase === 'out' ? ss(k, 1.5, 3) * (1 - ss(k, 15, 17)) : 0
    this.thrust = this.phase === 'dock' ? 0 : Math.max(thr, charge * 0.3 * (1 - ss(y, 900, 2000)))
    this.stir = charge * (1 - ss(y, 250, 1050))
    this.fxU.uStir.value = this.stir
    this.wash.visible = this.spray.visible = this.stir > 0.005
  }
}

/** 水煙の粒。大きく柔らかい点を上へ流す */
function mistMat(fx: { uStir: THREE.IUniform; uSize: THREE.IUniform }) {
  const m = patch(new THREE.PointsMaterial({ color: 0xffffff, transparent: true, depthWrite: false, sizeAttenuation: false }), {
    key: 'mist', uniforms: fx,
    vertPars: 'attribute vec3 dat; uniform float uStir,uSize,uPxH; varying float vA;',
    vertPre: 'float lf=fract(dat.x+uTime*dat.y); transformed*=1.+lf*.55; transformed.y+=dat.z*.15+lf*dat.z*.9; vA=uStir*smoothstep(0.,.2,lf)*smoothstep(1.,.35,lf);',
    fragPars: 'varying float vA;',
    color: 'float q=length(gl_PointCoord-.5)*2.; diffuseColor.rgb=mix(uMid,uHorizon,.6)*.95+uSunCol*.06; diffuseColor.a=vA*.13*pow(max(0.,1.-q),1.5);',
  })
  const pre = m.onBeforeCompile
  m.onBeforeCompile = (s, r) => {
    pre.call(m, s, r)
    s.vertexShader = s.vertexShader.replace('gl_PointSize = size;', 'gl_PointSize=clamp(dat.z*2.4*projectionMatrix[1][1]*uPxH*.5/max(1.,-mvPosition.z),1.,600.);')
  }
  return m
}
