import * as THREE from 'three'
import { type GlowField, patch } from './atmosphere'
import { M4, glowMat, instanced, simpleMat } from './city'
import type { Tram } from './life'
import { CROWD, PLATFORM as P, STATIONS, STATION_CEIL, addCollider, rng, stairY, stationFoot, stationUD } from './world'

// 高架トラム 石垣臨港線の駅（浜崎・真栄里・石垣空港）。軌道の北（街・ターミナル）側にホームがあり、ホームの東（空港駅は線路の先）の端に箱形の駅舎が付く。
// 駅舎の中は、ホームから地上のコンコースへ下りる大階段と、改札の列・券売機・発車標。出入口は自動扉。
// 位置は「停車位置から駅舎の側へ向かう距離 u」と「海岸線（空港駅では線路から TRAM.D 南）からの距離 d」で決め、海岸線の曲がりに沿わせる。

const canvas = (w: number, h: number) => {
  const c = document.createElement('canvas')
  c.width = w; c.height = h
  return { c, g: c.getContext('2d')! }
}
const texOf = (c: HTMLCanvasElement) => {
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 4
  return t
}
const JP = '"Hiragino Sans","Noto Sans JP",sans-serif', EN = '"Helvetica Neue",Arial,sans-serif'

/** ホームの駅名標: 駅名・ローマ字・路線名 */
function nameTex(name: string, en: string) {
  const w = 1024, h = 256, { c, g } = canvas(w, h)
  g.fillStyle = '#f2f0ea'; g.fillRect(0, 0, w, h)
  g.fillStyle = '#1d5fb8'; g.fillRect(0, h - 34, w, 34)
  g.fillStyle = '#16181c'; g.textAlign = 'center'
  g.font = `700 ${h * 0.42}px ${JP}`; g.fillText(name, w / 2, h * 0.5)
  g.fillStyle = '#4a4d53'; g.font = `500 ${h * 0.15}px ${EN}`; g.fillText(en, w / 2, h * 0.72)
  g.fillStyle = '#ffffff'; g.font = `600 ${h * 0.09}px ${JP}`; g.fillText('石垣臨港線  ISHIGAKI RINKŌ LINE', w / 2, h - 10)
  return texOf(c)
}

/** 駅舎の外壁の駅名（夜は光る） */
function facadeTex(name: string, en: string) {
  const w = 1024, h = 320, { c, g } = canvas(w, h)
  g.fillStyle = '#10223f'; g.fillRect(0, 0, w, h)
  g.fillStyle = '#ffbe78'; g.fillRect(0, 0, w, 12)
  g.fillStyle = '#ffffff'; g.textAlign = 'center'
  g.font = `700 150px ${JP}`; g.fillText(`${name}駅`, w / 2, 178)
  g.fillStyle = '#9fc8ff'; g.font = `600 52px ${EN}`; g.fillText(`${en.toUpperCase()} STATION`, w / 2, 252)
  g.font = `500 30px ${JP}`; g.fillText('高架トラム 石垣臨港線', w / 2, 296)
  return texOf(c)
}

/** 券売機の上の運賃表 */
function fareTex(here: number) {
  const w = 1024, h = 288, { c, g } = canvas(w, h)
  g.fillStyle = '#f4f2ec'; g.fillRect(0, 0, w, h)
  g.fillStyle = '#1d5fb8'; g.fillRect(0, 0, w, 54)
  g.fillStyle = '#ffffff'; g.font = `700 32px ${JP}`; g.fillText('きっぷうりば  Tickets', 24, 38)
  const xs = [110, 370, 630, 900], names = ['浜崎', '離島ターミナル', '真栄里', '石垣空港'], me = [0, 2, 3][here]!
  const fare = (k: number) => (k === 3) !== (me === 3) ? '¥500' : '¥200'
  g.strokeStyle = '#1d5fb8'; g.lineWidth = 10; g.beginPath(); g.moveTo(xs[0]!, 150); g.lineTo(xs[3]!, 150); g.stroke()
  xs.forEach((x, k) => {
    g.fillStyle = k === me ? '#d8402c' : '#ffffff'; g.strokeStyle = '#1d5fb8'; g.lineWidth = 6
    g.beginPath(); g.arc(x, 150, 18, 0, Math.PI * 2); g.fill(); g.stroke()
    g.fillStyle = '#16181c'; g.textAlign = 'center'; g.font = `700 ${names[k]!.length > 4 ? 30 : 34}px ${JP}`; g.fillText(names[k]!, x, 112)
    g.font = `600 30px ${EN}`; g.fillStyle = '#4a4d53'; g.fillText(k === me ? '現在地' : fare(k), x, 214)
  })
  g.textAlign = 'left'; g.fillStyle = '#4a4d53'; g.font = `500 24px ${JP}`; g.fillText('市街の区間 200円・空港まで 500円　交通系ICカードがご利用になれます', 24, 266)
  return texOf(c)
}

/** 改札の内側（ホーム側）から見る案内 */
function exitTex(to: string) {
  const w = 1024, h = 256, { c, g } = canvas(w, h)
  g.fillStyle = '#1a1c20'; g.fillRect(0, 0, w, h)
  g.fillStyle = '#f2c21b'; g.fillRect(36, 60, 136, 136)
  g.fillStyle = '#1a1c20'; g.font = `700 64px ${JP}`; g.textAlign = 'center'; g.fillText('出', 104, 152)
  g.textAlign = 'left'; g.fillStyle = '#f2c21b'; g.font = `700 92px ${JP}`; g.fillText('出口', 204, 150)
  g.fillStyle = '#ffffff'; g.font = `600 44px ${EN}`; g.fillText('Exit', 420, 146)
  g.font = `500 34px ${JP}`; g.fillText(to, 204, 216)
  return texOf(c)
}

/** 発車標（コンコースの改札の上）。毎秒書き換える */
class Board {
  readonly tex: THREE.CanvasTexture
  private g: CanvasRenderingContext2D
  private last = ''
  constructor(private i: number) {
    const { c, g } = canvas(1024, 256)
    this.g = g
    this.tex = texOf(c)
  }
  draw(tram: Tram) {
    const dest = STATIONS[tram.dest(this.i)]!, to = dest.name, at = tram.at === this.i
    const t = at ? Math.ceil(tram.wait) : tram.eta(this.i)
    const state = at ? (t > 10 ? `発車まで ${t} 秒` : 'まもなく発車') : t < 45 ? 'まもなく到着' : `到着まで 約 ${Math.ceil(t / 60)} 分`
    const key = `${to}|${state}`
    if (key === this.last) return
    this.last = key
    const g = this.g, w = 1024, h = 256
    g.fillStyle = '#0b0d10'; g.fillRect(0, 0, w, h)
    g.fillStyle = '#1d5fb8'; g.fillRect(0, 0, w, 64)
    g.fillStyle = '#ffffff'; g.font = `700 36px ${JP}`; g.textAlign = 'left'; g.fillText('改札口  石垣臨港線', 24, 45)
    g.font = `600 28px ${EN}`; g.textAlign = 'right'; g.fillText('TICKET GATE', w - 24, 44)
    g.textAlign = 'left'
    g.fillStyle = '#ff9a3c'; g.font = `700 40px ${JP}`; g.fillText('次発', 24, 136)
    g.fillStyle = '#ffffff'; g.font = `700 58px ${JP}`; g.fillText(`${to} 行`, 150, 140)
    g.fillStyle = at ? '#7dff8a' : '#ffd34a'; g.font = `700 50px ${JP}`; g.textAlign = 'right'; g.fillText(state, w - 24, 138)
    g.textAlign = 'left'; g.fillStyle = '#8f96a3'; g.font = `500 28px ${JP}`
    g.fillText(at ? `${STATIONS[this.i]!.name}駅 ホームに停車中 / Now boarding` : `終点 ${to}  /  For ${dest.en}`, 24, 210)
    this.tex.needsUpdate = true
  }
}

/** 近づくと開くもの（改札の扉・自動扉）。closed から open へ k の割合で動く */
interface Slider { m: THREE.Object3D; closed: THREE.Vector3; open: THREE.Vector3; k: number; /** 開く条件: この点から r m 以内、高さ y の ±1.5 m */ at: THREE.Vector3; r: number; lane?: { u: number; d: number; i: number } }

export class Stations {
  group = new THREE.Group()
  private sliders: Slider[] = []
  private boards: Board[] = []
  private clock = 0

  constructor(glow: GlowField) {
    const group = this.group
    const unit = new THREE.BoxGeometry(1, 1, 1)
    const slab: THREE.Matrix4[] = [], edge: THREE.Matrix4[] = [], tactile: THREE.Matrix4[] = [], dark: THREE.Matrix4[] = [], steel: THREE.Matrix4[] = []
    const roof: THREE.Matrix4[] = [], strip: THREE.Matrix4[] = [], glass: THREE.Matrix4[] = [], step: THREE.Matrix4[] = [], wood: THREE.Matrix4[] = []
    const wall: THREE.Matrix4[] = [], floor: THREE.Matrix4[] = [], gateBody: THREE.Matrix4[] = [], blue: THREE.Matrix4[] = [], green: THREE.Matrix4[] = [], screen: THREE.Matrix4[] = []
    const r = rng(77)
    const signMat = (t: THREE.Texture, k = 1.05) => patch(new THREE.MeshBasicMaterial({ map: t, color: new THREE.Color(k, k, k) }), { key: 'sign' })
    const leafMat = patch(new THREE.MeshStandardMaterial({ color: 0xb4cdd2, roughness: 0.05, metalness: 0.3, transparent: true, opacity: 0.32, depthWrite: false }), { key: 'plain' })
    const flapMat = patch(new THREE.MeshStandardMaterial({ color: 0xd8483a, roughness: 0.3, transparent: true, opacity: 0.85 }), { key: 'plain' })

    STATIONS.forEach((S, i) => {
      /** (u, d) → ワールド座標と、海岸線（線路）に沿った向き */
      const at = (u: number, d: number) => S.at(u, d), Y = S.y
      const v3 = (u: number, d: number, y: number) => { const p = at(u, d); return new THREE.Vector3(p.x, y, p.z) }
      /** u0–u1 の間を d の位置に、海岸線に沿って区切りながら並べる箱 */
      const run = (to: THREE.Matrix4[], u0: number, u1: number, d: number, y: number, sy: number, sz: number, seg = 6) => {
        const n = Math.max(1, Math.ceil((u1 - u0) / seg)), l = (u1 - u0) / n
        for (let k = 0; k < n; k++) { const p = at(u0 + (k + 0.5) * l, d); to.push(M4(p.x, y, p.z, (l + 0.02) / Math.cos(p.a), sy, sz, p.a)) }
      }
      /** 一点に置く箱（sx は u 方向、sz は d 方向の大きさ） */
      const box = (to: THREE.Matrix4[], u: number, d: number, y: number, sx: number, sy: number, sz: number) => { const p = at(u, d); to.push(M4(p.x, y, p.z, sx, sy, sz, p.a)) }
      /** 当たり判定（地上の高さだけで効く。上の階の床とは重ならない所に置く） */
      const solid = (u: number, d: number, su: number, sd: number) => { const p = at(u, d); addCollider(p.x, p.z, su, sd, p.a) }
      /** 板を (u, d) から向き ang（表の向く方角: 0 = d の正の向き、π/2 = u の正の向き）へ off m 出して立てる */
      const plate = (mat: THREE.Material, u: number, d: number, y: number, w: number, h: number, ang: number, off = 0.02) => {
        const p = at(u, d), a = p.a + (ang === Math.PI / 2 ? S.out * ang : ang === -Math.PI / 2 ? -S.out * Math.PI / 2 : ang)
        const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat)
        m.position.set(p.x + Math.sin(a) * off, y, p.z + Math.cos(a) * off); m.rotation.y = a
        group.add(m)
        return m
      }
      const L = P.len, dc = (P.d0 + P.d1) / 2, W = P.d1 - P.d0, F = stationFoot(i), T = P.t
      const YT = Y + STATION_CEIL, YR = YT + 0.3, U0 = L, U1 = P.u1, H0 = L + P.run
      const dN = P.bd1 - T / 2, dS = P.bd0 + T / 2, uE = U1 - T / 2, uI = U0 + T / 2, bdc = (P.bd0 + P.bd1) / 2

      // ---- ホーム ----
      run(slab, -L, L, dc, Y - 0.35, 0.7, W)
      run(edge, -L, L, P.d0 + 0.06, Y + 0.01, 0.03, 0.12)
      run(tactile, -L + 0.6, L - 0.6, P.d0 + 0.85, Y + 0.012, 0.03, 0.3)
      // 北の縁の化粧板（上面を床と同じ高さにすると重なってちらつくので、床より 6 cm 立ち上げて縁石にする）
      run(dark, -L, L, P.d1 - 0.08, Y - 0.52, 1.16, 0.18)
      for (let u = -L + 4; u < L; u += 12) {
        const h = Y - 0.7 - F
        box(slab, u, 56.2, F - 0.4 + (h + 0.4) / 2, 1.1, h + 0.4, 1.1)
        box(slab, u, dc, Y - 0.95, 0.8, 0.5, W - 0.6)
      }
      // 手すり: 北側の全長と内側の端、駅舎の脇（線路側の隙間）
      run(glass, -L, L, P.d1 - 0.15, Y + 0.55, 1.0, 0.03); run(steel, -L, L, P.d1 - 0.15, Y + 1.1, 0.06, 0.08)
      for (let u = -L + 0.1; u <= L; u += 3) box(steel, Math.min(u, L - 0.1), P.d1 - 0.15, Y + 0.55, 0.05, 1.1, 0.05)
      const cross = (u: number, d0: number, d1: number) => { box(glass, u, (d0 + d1) / 2, Y + 0.55, 0.03, 1.0, d1 - d0); box(steel, u, (d0 + d1) / 2, Y + 1.1, 0.08, 0.06, d1 - d0) }
      cross(-L + 0.1, P.d0 + 1.2, P.d1 - 0.15)
      cross(L - 0.1, P.d0 + 0.3, P.bd0)
      // 上屋
      const R0 = -30, R1 = 30, ry = Y + 4.1, rd0 = P.d0 + 0.35
      run(roof, R0, R1, (rd0 + P.d1) / 2, ry, 0.22, P.d1 - rd0)
      run(dark, R0, R1, rd0 + 0.1, ry - 0.08, 0.38, 0.2)
      run(strip, R0 + 1, R1 - 1, dc - 0.6, ry - 0.12, 0.08, 0.18)
      for (let u = R0 + 2; u <= R1 - 2; u += 12) {
        box(steel, u, P.d1 - 0.9, Y + 2.05, 0.22, 4.1, 0.22)
        box(steel, u, (rd0 + P.d1) / 2, ry - 0.2, 0.16, 0.22, P.d1 - rd0)
        const p = at(u + 6 > R1 ? u : u + 6, dc - 0.6)
        glow.add(p.x, ry - 0.3, p.z, 0xffe6c8, 5, 1.2, 0, 2.5)
      }
      // 駅名標
      const nm = signMat(nameTex(S.name, S.en))
      for (const u of [-20, 0, 20]) {
        for (const ang of [0, Math.PI]) plate(nm, u, 55.4, ry - 1.05, 3.6, 0.9, ang, 0.06)
        box(dark, u, 55.4, ry - 1.05, 3.7, 0.98, 0.06)
        for (const e of [-1.5, 1.5]) box(steel, u + e, 55.4, ry - 0.43, 0.03, 0.34, 0.03)
      }
      plate(nm, -L * 0.45, P.d1 + 0.01, Y - 0.55, 4.2, 1.05, 0, 0.07)
      for (const u of [-18, -6, 6, 18]) {
        box(wood, u, P.d1 - 1.3, Y + 0.45, 2.2, 0.08, 0.5); box(wood, u, P.d1 - 1.05, Y + 0.75, 2.2, 0.45, 0.06)
        for (const e of [-0.9, 0.9]) box(steel, u + e, P.d1 - 1.25, Y + 0.22, 0.08, 0.44, 0.45)
      }

      // ---- 駅舎の外壁 ----
      /** u 方向に延びる壁（d = dw）の y0–y1 */
      const wallU = (to: THREE.Matrix4[], u0: number, u1: number, dw: number, y0: number, y1: number) => run(to, u0, u1, dw, (y0 + y1) / 2, y1 - y0, to === glass ? 0.04 : T)
      /** d 方向に延びる壁（u = uw）の y0–y1 */
      const wallD = (to: THREE.Matrix4[], uw: number, d0: number, d1: number, y0: number, y1: number) => box(to, uw, (d0 + d1) / 2, (y0 + y1) / 2, to === glass ? 0.04 : T, y1 - y0, d1 - d0)
      const GL = F + 4, B0 = Y - 0.5, B1 = Y + 3.8, [n0, n1] = P.doorN, [e0, e1] = P.doorE
      // 北の壁（街側）: 階段の部分は下が壁、コンコースの部分は下がガラス張りと出入口。上はどこも帯状の窓
      wallU(wall, U0, H0, dN, F - 0.2, B0)
      wallU(glass, H0, n0, dN, F - 0.2, GL); wallU(glass, n1, U1, dN, F - 0.2, GL); wallU(glass, n0, n1, dN, F + 3, GL)
      wallU(wall, H0, U1, dN, GL, B0)
      // 南の壁（線路側）
      wallU(wall, U0, U1, dS, F - 0.2, B0)
      for (const dw of [dN, dS]) { wallU(glass, U0, U1, dw, B0, B1); wallU(wall, U0, U1, dw, B1, YR) }
      // 線路の先の端の壁: 下はガラス張りと出入口、上に駅名
      wallD(glass, uE, P.bd0, e0, F - 0.2, GL); wallD(glass, uE, e1, P.bd1, F - 0.2, GL); wallD(glass, uE, e0, e1, F + 3, GL)
      wallD(wall, uE, P.bd0, P.bd1, GL, YR)
      // ホーム側の端の壁: ホームの床より下はふさぎ、上は階段の口を開ける
      wallD(wall, uI, P.bd0, P.bd1, F - 0.2, Y - 0.7)
      wallD(wall, uI, P.bd0, P.sd0, Y - 0.7, YR); wallD(wall, uI, P.d1, P.bd1, Y - 0.7, YR); wallD(wall, uI, P.sd0, P.d1, Y + 3.0, YR)
      // 窓の縦枠と、屋根・軒
      for (let u = U0 + 2; u < U1 - 0.5; u += 2.4) for (const dw of [dN, dS]) box(steel, u, dw, (B0 + B1) / 2, 0.08, B1 - B0, 0.1)
      for (let u = H0 + 1.5; u < U1 - 0.5; u += 2) if (u < n0 - 0.1 || u > n1 + 0.1) box(steel, u, dN, (F + GL) / 2, 0.08, GL - F, 0.1)
      for (const d of [P.bd0 + 1, e0 - 0.05, e1 + 0.05, P.bd1 - 1]) box(steel, uE, d, (F + GL) / 2, 0.1, GL - F, 0.08)
      run(roof, U0 - 0.3, U1 + 0.6, bdc, YR + 0.15, 0.3, P.bd1 - P.bd0 + 0.8)
      run(dark, U0, U1 + 0.6, P.bd1 + 0.42, YR + 0.1, 0.5, 0.08); run(dark, U0, U1 + 0.6, P.bd0 - 0.42, YR + 0.1, 0.5, 0.08)
      // 出入口のひさし
      run(roof, n0 - 1, n1 + 1, P.bd1 + 1.1, GL + 0.3, 0.2, 2.2)
      box(roof, U1 + 1.1, (e0 + e1) / 2, GL + 0.3, 2.2, 0.2, e1 - e0 + 2)
      // 外壁の駅名
      const fm = signMat(facadeTex(S.name, S.en), 1.3)
      plate(fm, U1, bdc, (GL + B0) / 2 + 0.6, 6.2, 1.94, Math.PI / 2, 0.08)
      plate(fm, (n0 + n1) / 2 - 3, P.bd1, (GL + B0) / 2 + 0.3, 7.0, 2.19, 0, 0.08)
      // 外の当たり判定（コンコースの周り）。階段の脇の壁は、ホームの端の高さで邪魔をしないよう少し離して置く
      const wallHit = (u0: number, u1: number, d: number) => solid((u0 + u1) / 2, d, u1 - u0, T)
      wallHit(U0 + 0.6, n0, dN); wallHit(n1, U1, dN); wallHit(U0 + 0.6, U1, dS)
      solid(uE, (P.bd0 + e0) / 2, T, e0 - P.bd0); solid(uE, (e1 + P.bd1) / 2, T, P.bd1 - e1)

      // ---- 駅舎の中 ----
      run(floor, U0 + T, U1 - T, bdc, F - 0.15, 0.3, P.bd1 - P.bd0 - 2 * T)
      // コンコースの天井（階段の吹き抜けとの境から先）と照明
      const CH = F + 4.6
      run(wall, H0 + 0.5, U1 - T, bdc, CH + 0.15, 0.3, P.bd1 - P.bd0 - 2 * T)
      for (const d of [55.6, 58.0, 60.2]) run(strip, H0 + 1.2, U1 - 1, d, CH, 0.06, 0.22)
      for (let u = H0 + 2; u < U1 - 1; u += 3.5) for (const d of [55.6, 60.2]) { const p = at(u, d); glow.add(p.x, CH - 0.25, p.z, 0xfff0dc, 3, 0.9, 0, 1.5) }
      // 階段の吹き抜けの天井の照明
      for (const d of [55.8, 59.8]) run(strip, U0 + 1, H0, d, YR, 0.06, 0.2)
      for (let u = U0 + 3; u < H0; u += 6) { const p = at(u, (P.sd0 + P.sd1) / 2); glow.add(p.x, YR - 0.4, p.z, 0xfff0dc, 5, 1.0, 0, 2.5) }

      // 大階段: ホームから 2 段の階段と中ほどの踊り場でコンコースへ
      const sd = (P.sd0 + P.sd1) / 2, sw = P.sd1 - P.sd0, f = (P.run - P.land) / 2, riser = 0.17, mid = stairY(i, f)
      for (const [t0, y0, y1] of [[0, Y, mid], [f + P.land, mid, F]] as const) {
        const n = Math.max(1, Math.round((y0 - y1) / riser)), tread = f / n
        for (let k = 0; k < n; k++) box(step, L + t0 + (k + 0.5) * tread, sd, y0 - ((k + 0.5) / n) * (y0 - y1) - 0.09, tread + 0.02, 0.18, sw)
        const len = Math.hypot(f, y0 - y1), tilt = Math.atan2(y0 - y1, f), p = at(L + t0 + f / 2, sd)
        slab.push(M4(p.x, (y0 + y1) / 2 - 0.45, p.z, len, 0.5, sw, p.a, 0, -S.out * tilt))
        for (const e of [P.sd0 + 0.12, sd, P.sd1 - 0.12]) { const q = at(L + t0 + f / 2, e); steel.push(M4(q.x, (y0 + y1) / 2 + 0.9, q.z, len, 0.05, 0.05, q.a, 0, -S.out * tilt)) }
        for (let k = 1; k < 5; k++) { const t = L + t0 + (k / 5) * f, yy = stairY(i, t - L); box(steel, t, sd, yy + 0.45, 0.04, 0.9, 0.04) }
      }
      box(slab, L + f + P.land / 2, sd, mid - 0.3, P.land + 0.04, 0.6, sw)
      box(wall, L + f + P.land / 2, sd, (mid + F) / 2 - 0.4, 0.9, mid - F - 0.4, 3)
      for (const e of [P.sd0 + 0.12, P.sd1 - 0.12]) box(steel, L + f + P.land / 2, e, mid + 0.9, P.land, 0.05, 0.05)

      // 改札: 5 台の改札機が並び、間の 4 本の通路（幅広の通路）を通る。人が近づくと通路の扉が開く
      const G = P.gate, cab = Array.from({ length: 5 }, (_, k) => 54.5 + k * 1.6)
      for (const d of cab) {
        box(gateBody, G, d, F + 0.5, 1.6, 1.0, 0.26)
        box(dark, G, d, F + 1.01, 1.62, 0.02, 0.28)
        for (const e of [-1, 1]) { box(blue, G + e * 0.5, d, F + 1.035, 0.24, 0.03, 0.2); box(green, G + e * 0.81, d, F + 0.86, 0.03, 0.08, 0.14) }
        solid(G, d, 1.6, 0.2)
      }
      for (let j = 0; j < cab.length - 1; j++) {
        const lc = (cab[j]! + cab[j + 1]!) / 2
        for (const s of [-1, 1]) {
          const side = s < 0 ? cab[j]! : cab[j + 1]!, m = new THREE.Mesh(unit, flapMat), p = at(G, side)
          m.scale.set(0.03, 0.42, 0.6); m.rotation.y = p.a
          group.add(m)
          this.sliders.push({ m, closed: v3(G, side - s * (0.13 + 0.31), F + 0.7), open: v3(G, side + s * 0.17, F + 0.7), k: 0, at: v3(G, lc, F), r: 2, lane: { u: G, d: lc, i } })
        }
      }
      // 改札の上の案内: 外側（コンコース）は発車標、内側（階段側）は出口の案内
      const board = new Board(i)
      this.boards.push(board)
      board.draw({ at: -1, wait: 0, eta: () => 999, dest: () => (i ? 0 : STATIONS.length - 1) } as unknown as Tram)
      plate(signMat(board.tex, 1.25), G + 0.9, sd, F + 3.4, 3.9, 0.975, Math.PI / 2, 0.065)
      plate(signMat(exitTex(S.exit), 1.2), G + 0.9, sd, F + 3.4, 3.9, 0.975, -Math.PI / 2, 0.065)
      box(dark, G + 0.9, sd, F + 3.4, 0.07, 1.05, 4.0)
      for (const e of [-1.6, 1.6]) box(steel, G + 0.9, sd + e, F + 4.05, 0.03, 0.9, 0.03)
      // 券売機と運賃表（改札の外、南の壁ぎわ）
      for (const u of [69, 70.15, 71.3]) {
        box(gateBody, u, P.bd0 + T + 0.35, F + 0.9, 1.0, 1.8, 0.7)
        box(screen, u, P.bd0 + T + 0.7, F + 1.15, 0.62, 0.46, 0.06)
        box(blue, u, P.bd0 + T + 0.7, F + 1.62, 0.8, 0.12, 0.06)
        solid(u, P.bd0 + T + 0.35, 1.0, 0.7)
      }
      plate(signMat(fareTex(i), 1.1), 70.15, P.bd0 + T, F + 2.65, 3.4, 0.956, 0, 0.04)
      // 自動扉（北と線路の先の端）: 2 枚の引き戸が左右へ開く
      const door = (c: THREE.Vector3, closed: THREE.Vector3[], open: THREE.Vector3[], su: number, sdd: number, ry: number) => {
        closed.forEach((q, k) => {
          const m = new THREE.Mesh(unit, leafMat)
          m.scale.set(su, 3, sdd); m.rotation.y = ry
          group.add(m)
          this.sliders.push({ m, closed: q, open: open[k]!, k: 0, at: c, r: 4.5 })
        })
      }
      { const a = at((n0 + n1) / 2, dN).a, h = (n1 - n0) / 2, y = F + 1.5
        door(v3((n0 + n1) / 2, dN, F), [v3(n0 + h / 2, dN - 0.12, y), v3(n1 - h / 2, dN - 0.12, y)], [v3(n0 - h / 2 + 0.2, dN - 0.12, y), v3(n1 + h / 2 - 0.2, dN - 0.12, y)], h, 0.05, a) }
      { const a = at(uE, (e0 + e1) / 2).a, h = (e1 - e0) / 2, y = F + 1.5
        door(v3(uE, (e0 + e1) / 2, F), [v3(uE - 0.12, e0 + h / 2, y), v3(uE - 0.12, e1 - h / 2, y)], [v3(uE - 0.12, e0 - h / 2 + 0.2, y), v3(uE - 0.12, e1 + h / 2 - 0.2, y)], 0.05, h, a) }
      for (const [u, d] of [[(n0 + n1) / 2, P.bd1 + 0.9], [U1 + 0.9, (e0 + e1) / 2]] as const) { const p = at(u, d); glow.add(p.x, GL + 0.1, p.z, 0xffe6c8, 2.5, 1.0, 0, 1.2) }

      // ホームとコンコースの人
      for (let k = 0; k < 6; k++) {
        const u = -28 + r() * 56, d = 54.2 + r() * 3.6, p = at(u, d)
        CROWD.push({ x: p.x, z: p.z, a: p.a + Math.PI + (r() - 0.5) * 1.4, y: Y })
      }
      for (const [u, d, a] of [[70.15, 55.9, 0], [72.6, 58.8, 1.9], [68.2, 60.2, 3.6]] as const) {
        const p = at(u, d)
        CROWD.push({ x: p.x, z: p.z, a: p.a + a * S.out, y: F })
      }
    })

    const concrete = simpleMat(0xb9b3a8, 0.85)
    const glassMat = patch(new THREE.MeshStandardMaterial({ color: 0xa9c3c9, roughness: 0.05, metalness: 0.3, transparent: true, opacity: 0.28, depthWrite: false }), { key: 'plain' })
    group.add(
      instanced(unit, concrete, slab, true), instanced(unit, simpleMat(0xd8d6d0, 0.6), step, true),
      instanced(unit, simpleMat(0xf4f2ec, 0.5), edge), instanced(unit, simpleMat(0xd9a821, 0.6), tactile),
      instanced(unit, simpleMat(0x2a2c30, 0.55, 0.3), dark, true), instanced(unit, simpleMat(0xa9a7a2, 0.3, 0.85), steel, true),
      instanced(unit, simpleMat(0xe9e6df, 0.5), roof, true), instanced(unit, glowMat(0xffe6c8, 2.4), strip), instanced(unit, glassMat, glass),
      instanced(unit, simpleMat(0x6b4a30, 0.7), wood, true), instanced(unit, simpleMat(0xe2ddd3, 0.75), wall, true),
      instanced(unit, simpleMat(0x8d8a84, 0.45), floor, true), instanced(unit, simpleMat(0xc9ccd0, 0.35, 0.4), gateBody, true),
      instanced(unit, glowMat(0x4d9bff, 1.6), blue), instanced(unit, glowMat(0x46e06a, 2), green), instanced(unit, glowMat(0x9fd0ff, 1.3), screen),
    )
  }

  /** 改札の扉と自動扉を開け閉めし、発車標を書き換える。p は歩いている人の足もと（乗り物の中なら null） */
  update(dt: number, p: THREE.Vector3 | null, tram: Tram) {
    const a = 1 - Math.exp(-dt * 7)
    for (const s of this.sliders) {
      let want = false
      if (p && Math.abs(p.y - s.at.y) < 1.5) {
        if (s.lane) {
          const q = stationUD(p.x, p.z)
          want = !!q && q.i === s.lane.i && Math.abs(q.u - s.lane.u) < 1.9 && Math.abs(q.d - s.lane.d) < 0.7
        } else want = Math.hypot(p.x - s.at.x, p.z - s.at.z) < s.r
      }
      const k = s.k + ((want ? 1 : 0) - s.k) * a
      if (Math.abs(k - s.k) < 1e-4 && s.m.userData.set) continue
      s.k = k; s.m.userData.set = true
      s.m.position.lerpVectors(s.closed, s.open, k)
    }
    this.clock -= dt
    if (this.clock <= 0) { this.clock = 1; for (const b of this.boards) b.draw(tram) }
  }
}
