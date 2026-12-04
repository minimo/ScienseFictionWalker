import * as THREE from 'three'
import { patch } from '../atmosphere'
import { M4, glowMat } from '../city'
import { Kit, textTexture } from '../landmarks'
import { Crowd } from '../people'
import { rng } from '../world'
import type { Cut, Ship } from './kit'
import { TAGS, Ticker, mountRoom, shellOf } from './lounge'

/** 部屋の点（m）と船の座標で指す点 */
type P3 = [number, number, number]
/**
 * 貨物船の船内（C1 アンヴィル・T-03 モノリス）: 舷側（+Z）の外板に口を開けた格納庫と、その奥の貨物ホールを見下ろす見学通路、船首側の展望ラウンジ。
 * c は部屋の原点（格納庫の甲板の中央）の船の座標。部屋の中は m 単位で、+X が船首、+Z が格納庫の口。
 * tag は掲示板の船名、bz1 は格納庫の口の手前の z（外板より内側）、carve は外殻と機械部の芯をまたぐ船でその範囲の芯を抜くか（Ship.carve）。
 * far は連絡艇の遠くの経路（m、部屋の座標）: inn は口の前へ来るまで（遠い順）、out は口を出てから（近い順）
 */
export interface CargoRoom { c: P3; tag: number; bz1: number; carve?: boolean; far: { inn: P3[]; out: P3[] } }
export const CARGO: CargoRoom = {
  c: [560, 163, 75], tag: 11, bz1: 158, carve: true,
  far: { inn: [[-22, 1050, 3600], [-22, 300, 1200]], out: [[10, 320, 1200], [10, 1100, 3600]] },
}
/** T-03 は角ばった船首の下の方（中は空き）。LN-003 の船尾の西を抜け、船の右舷に沿って船首へ飛ぶ */
export const MONO: CargoRoom = {
  c: [955, 166, 124], tag: 303, bz1: 152,
  far: { inn: [[-8775, 300, 1925], [-3000, 150, 1925], [-600, 60, 1000]], out: [[-500, 150, 1300], [-3000, 300, 2100], [-8775, 450, 2100]] },
}
/** 格納庫の口（外板の切り欠き。船の座標）。幅 88m・高さ 42m のカプセルで、両舷を抜く（反対舷は奥が見える凹み）。S は船の拡大率 */
export const cargoCut = (r: CargoRoom, S: number): Cut => [r.c[0] - 24 / S, r.c[1] + 18 / S, r.c[0] + 24 / S, r.c[1] + 18 / S, 21 / S, 21 / S, 0.6]

/** 格納庫: 幅 ±BX、奥の壁 BZ0 から口の手前 bz1 まで、天井 BH。扉は bz1 の 4m 手前 */
const BX = 45, BZ0 = -40, BH = 34
/** 展望ラウンジ（格納庫の船首側の壁の向こう）と、貨物ホール（格納庫の奥の壁の向こう。床は HF） */
const LX0 = 46, LX1 = 118, LZ = 36, LH = 10
const HX0 = -72, HX1 = 128, HZ0 = -262, HZ1 = -41, HF = -42
/** 見学通路の中心 x、終端の展望台 */
const CW = 28, CEND = -246
/** 艇の通り道: 入るときは x = IN、口から奥へ進んで回り込み、x = OUT を口の方へ向いて STOP に止まる */
const IN = -22, OUT = 10, STOP = 30

export function addCargo(s: Ship, room: CargoRoom) {
  const BZ1 = room.bz1, DZ = BZ1 - 4
  const S = s.scale, rnd = rng(1101), k = new Kit(), box = new Kit(), parts: THREE.Object3D[] = []
  const B = (m: THREE.Material, x: number, y: number, z: number, w: number, h: number, d: number, ry = 0, geo?: THREE.BufferGeometry) => k.put(m, M4(x, y, z, w, h, d, ry), geo)
  /** 2 点の範囲で箱を置く */
  const R = (m: THREE.Material, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) => B(m, (x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2, x1 - x0, y1 - y0, z1 - z0)
  const mesh = (g: THREE.BufferGeometry, m: THREE.Material, cast = true) => { const o = new THREE.Mesh(g, m); o.castShadow = cast; o.receiveShadow = true; parts.push(o); return o }
  const sign = (text: string, w: number, h: number, px: number) => patch(new THREE.MeshBasicMaterial({ map: textTexture(text, px, Math.round((px * h) / w), '#14171c', '#ffd9a8', Math.round((px * h) / w) * 0.58), color: new THREE.Color(1.5, 1.5, 1.5) }), { key: 'sign' })

  const deck = s.roomMat(0x4a4e55, 0.6, 0.4, '{ vec2 q=vOP.xz*uS; vec2 f=abs(fract(q/vec2(6.,6.))-.5); diffuseColor.rgb*=(.85+.2*vn(q*.4))*(1.-.35*smoothstep(.47,.5,max(f.x,f.y))); }')
  const wall = s.roomMat(0x9ea4ad, 0.55, 0.4, '{ vec3 p=vOP*uS; vec2 q=abs(dFdx(vOP.x))+abs(dFdy(vOP.x))>abs(dFdx(vOP.z))+abs(dFdy(vOP.z))?p.xy:p.zy; vec2 f=abs(fract(q/vec2(8.,5.))-.5); diffuseColor.rgb*=(.82+.18*vn(q*.25))*(1.-.3*smoothstep(.46,.5,max(f.x,f.y))); }')
  const steel = s.roomMat(0xb8bcc2, 0.3, 0.8), dark = s.roomMat(0x2b2e33, 0.45, 0.6), white = s.roomMat(0xe4e1da, 0.5)
  const grate = s.roomMat(0x5d6168, 0.5, 0.7, '{ vec2 q=vOP.xz*uS; vec2 f=abs(fract(q/.25)-.5); diffuseColor.rgb*=1.-.4*smoothstep(.3,.5,max(f.x,f.y)); }')
  const carpet = s.roomMat(0x39424f, 0.95, 0, '{ vec2 q=vOP.xz*uS; diffuseColor.rgb*=.88+.16*vn(q*2.); }')
  const seat = s.roomMat(0x46597a, 0.7), wood = s.roomMat(0x94704f, 0.6), yellow = s.roomMat(0xd8b43a, 0.6), crane = s.roomMat(0xd88a2a, 0.5, 0.3)
  const warm = glowMat(0xffd6a0, 3.5), amber = glowMat(0xffb070, 3), blue = glowMat(0x9db8ff, 2.4), lamp = glowMat(0xdfe8ff, 2.6)
  const glass = patch(new THREE.MeshStandardMaterial({ color: 0xb4c8d6, roughness: 0.05, metalness: 0.2, transparent: true, opacity: 0.18, depthWrite: false, side: THREE.DoubleSide }), { key: 'dome-glass' })
  const cyl = new THREE.CylinderGeometry(0.5, 0.5, 1, 16)
  const stand: THREE.Matrix4[] = [], photo: THREE.Matrix4[] = []

  // ---- 格納庫 ----
  R(deck, -BX - 1, -0.8, BZ0 - 1, BX + 1, 0, BZ1 + 2) // 甲板
  R(wall, -BX - 1, 0, BZ0, -BX, BH, BZ1) // 船尾側の壁
  // 船首側の壁: ラウンジへの口（z = ±4、高さ 4.5）を空ける
  R(wall, BX, 0, BZ0, BX + 1, BH, -4); R(wall, BX, 0, 4, BX + 1, BH, BZ1); R(wall, BX, 4.5, -4, BX + 1, BH, 4)
  R(wall, -BX - 1, BH, BZ0 - 1, BX + 1, BH + 1, BZ1) // 天井
  for (const x of [-36, -24, -12, 0, 12, 24, 36]) R(lamp, x - 0.5, BH - 0.12, BZ0 + 6, x + 0.5, BH, BZ1 - 6)
  for (const sg of [-1, 1]) R(amber, sg * (BX - 0.02) - 0.02, 6, BZ0 + 2, sg * (BX - 0.02) + 0.02, 6.1, BZ1 - 2) // 壁の灯りの帯
  // 甲板の印: 艇の通り道（入る側は青、出る側は琥珀）、止まる位置の輪、乗り場の縁の黄色い線
  for (let z = BZ0 + 30; z < BZ1 - 4; z += 8) { R(blue, IN - 0.25, 0, z, IN + 0.25, 0.03, z + 3); R(amber, OUT - 0.25, 0, z + 2, OUT + 0.25, 0.03, z + 5) }
  mesh(new THREE.RingGeometry(13, 13.4, 64).rotateX(-Math.PI / 2).translate(OUT, 0.02, STOP), amber, false)
  R(yellow, 16, 0, BZ0, 16.4, 0.03, 70)
  R(yellow, 16, 0, 70, BX, 0.03, 70.4)
  // 乗り場: 手すりのない広い甲板に、待合のベンチと案内の柱
  for (const z of [0, 40]) for (const dx of [0, 6]) {
    B(wood, 30 + dx, 0.45, z, 0.6, 0.08, 4.4); B(dark, 30 + dx, 0.22, z, 0.5, 0.44, 4); B(wood, 30 + dx + 0.3, 0.8, z, 0.08, 0.6, 4.4)
  }
  // 扉: 2 枚が少し奥へ引いてから船首・船尾へ滑って開く（開き具合は連絡艇が近づくと Tenders が決める）
  const doorM = s.roomMat(0xd2ccc6, 0.45, 0.3, '{ vec2 q=vOP.xy*uS; diffuseColor.rgb*=.85+.15*step(.5,fract(q.y/3.)); }')
  const leaves: { o: THREE.Mesh; sg: number }[] = []
  for (const sg of [-1, 1]) {
    const w = BX + 1.5, o = new THREE.Mesh(new THREE.BoxGeometry(w, BH + 0.6, 1.4).translate(sg * w / 2, BH / 2, DZ), doorM)
    o.castShadow = o.receiveShadow = true
    parts.push(o); leaves.push({ o, sg })
  }
  // 看板
  const sgn = (text: string, w: number, h: number, x: number, y: number, z: number, ry: number) => {
    const o = new THREE.Mesh(new THREE.PlaneGeometry(w, h).rotateY(ry).translate(x, y, z), sign(text, w, h, 1536)); o.userData.lite = true; parts.push(o)
  }
  sgn('展望ラウンジ　FORWARD LOUNGE', 14, 1.4, BX - 0.03, 6.2, 0, -Math.PI / 2)
  sgn('貨物ホール見学通路　CARGO HALL', 14, 1.4, CW, 6.2, BZ0 + 0.03, 0)
  sgn(`${s.name}　格納庫　HANGAR`, 30, 3, -BX + 0.03, 14, 60, Math.PI / 2)
  // 乗り場で艇を待つ人
  for (const [x, z, f] of [[22, 18, -Math.PI / 2], [23, 21, -2.2], [27, 40, -1.4], [33, 1, -0.8], [24, -12, 2.9]] as const) stand.push(M4(x, 0, z, 1, 0.92 + rnd() * 0.1, 1, f))

  // ---- 展望ラウンジ: 船首を向いた座席の列と、前面のガラス窓（外は船外カメラの映像という設定。中では船体を描かない） ----
  R(carpet, LX0, -0.4, -LZ, LX1, 0, LZ)
  for (const sg of [-1, 1]) R(white, LX0, 0, sg > 0 ? LZ : -LZ - 1, LX1, LH, sg > 0 ? LZ + 1 : -LZ)
  R(white, LX0, LH, -LZ - 1, LX1 + 1, LH + 0.5, LZ + 1)
  R(dark, LX1 - 0.3, -0.4, -LZ, LX1 + 0.6, 0.5, LZ) // 窓の下の框
  mesh(new THREE.PlaneGeometry(2 * LZ, 7.6).rotateY(-Math.PI / 2).translate(LX1, 0.5 + 3.8, 0), glass, false).renderOrder = 4
  for (let z = -LZ; z <= LZ + 0.01; z += 6) B(steel, LX1, LH / 2, z, 0.3, LH, 0.3)
  R(steel, LX1 - 0.3, 8.1, -LZ, LX1 + 0.3, 8.4, LZ)
  R(white, LX1 - 0.2, 8.4, -LZ, LX1 + 0.3, LH, LZ) // 窓の上の壁（掲示板の裏）
  // 手すり（窓の 1.2m 手前）
  R(steel, LX1 - 1.25, 1.0, -LZ + 1, LX1 - 1.15, 1.08, LZ - 1)
  for (let z = -LZ + 1; z <= LZ - 1; z += 3) B(steel, LX1 - 1.2, 0.5, z, 0.06, 1.0, 0.06, 0, cyl)
  for (const z of [-24, -8, 8, 24]) R(warm, LX0 + 3, LH - 0.06, z - 0.4, LX1 - 3, LH, z + 0.4)
  // 座席: 船首を向いた 3 人掛けの列。中央に通路
  for (let x = 62; x <= 106; x += 5.5) for (const z0 of [-30, -21, -12, 6, 15, 24]) {
    B(seat, x, 0.45, z0 + 3, 0.6, 0.12, 5.4); B(seat, x - 0.32, 0.9, z0 + 3, 0.1, 0.8, 5.4); B(dark, x, 0.2, z0 + 3, 0.45, 0.4, 5)
  }
  for (let i = 0; i < 18; i++) {
    const z = -LZ + 2 + rnd() * (2 * LZ - 4)
    ;(i % 3 === 0 ? photo : stand).push(M4(LX1 - 2 - rnd() * 0.5, 0, z, 1, 0.92 + rnd() * 0.12, 1, Math.PI / 2 + (rnd() - 0.5) * 0.5))
  }
  for (let i = 0; i < 6; i++) {
    const x = 56 + rnd() * 50, z = (rnd() - 0.5) * 3, b = rnd() * Math.PI * 2
    stand.push(M4(x - Math.sin(b) * 0.45, 0, z - Math.cos(b) * 0.45, 1, 0.93, 1, b), M4(x + Math.sin(b) * 0.45, 0, z + Math.cos(b) * 0.45, 1, 0.9 + rnd() * 0.1, 1, b + Math.PI))
  }
  // 電光掲示板: 窓の上の帯（ラウンジの中から見て右へ u が増える）
  const TL = 2 * LZ - 2, TH = 1.3, ty = 9.15
  const ticker = new Ticker(TL, TH, [new THREE.PlaneGeometry(TL, TH).rotateY(-Math.PI / 2).translate(LX1 - 0.35, ty, 0)], TAGS[room.tag]!, false,
    [-1, 1].map(sg => new THREE.PlaneGeometry(TL, 0.12).rotateY(-Math.PI / 2).translate(LX1 - 0.34, ty + sg * (TH / 2 + 0.06), 0)))

  // ---- 貨物ホール: 格納庫の奥。床は 42m 下で、コンテナの山と天井走行クレーン。格納庫の甲板の高さに見学通路が延びる ----
  R(deck, HX0 - 1, HF - 0.8, HZ0 - 1, HX1 + 1, HF, HZ1 + 1)
  R(wall, HX0 - 1, HF, HZ0, HX0, BH, HZ1); R(wall, HX1, HF, HZ0, HX1 + 1, BH, HZ1)
  R(wall, HX0 - 1, HF, HZ0 - 1, HX1 + 1, BH, HZ0)
  // 格納庫との境の壁（z = BZ0 - 1〜BZ0）。見学通路の口（幅 8m・高さ 4.5m）を空ける
  R(wall, HX0 - 1, HF, BZ0 - 1, CW - 4, BH, BZ0); R(wall, CW + 4, HF, BZ0 - 1, HX1 + 1, BH, BZ0)
  R(wall, CW - 4, 4.5, BZ0 - 1, CW + 4, BH, BZ0); R(wall, CW - 4, HF, BZ0 - 1, CW + 4, -0.8, BZ0)
  R(wall, HX0 - 1, BH, HZ0 - 1, HX1 + 1, BH + 1, BZ0)
  for (let x = HX0 + 12; x < HX1 - 6; x += 24) R(lamp, x - 0.6, BH - 0.12, HZ0 + 6, x + 0.6, BH, HZ1 - 6)
  for (const x of [HX0 + 0.02, HX1 - 0.02]) R(amber, x - 0.02, HF + 8, HZ0 + 2, x + 0.02, HF + 8.1, HZ1 - 2)
  // 床の通り道の線
  for (const x of [CW - 6, CW + 6]) R(yellow, x - 0.2, HF, HZ0 + 4, x + 0.2, HF + 0.03, HZ1 - 4)
  // コンテナ（12.2 x 2.6 x 2.44m）の山。見学通路の下は通り道として空ける
  const cons = [0xc8642c, 0x2f5f8f, 0x3f7a52, 0x8a8f96, 0x9a3a32, 0xd8d4cc].map(c => s.roomMat(c, 0.6, 0.3, '{ vec3 p=vOP*uS; diffuseColor.rgb*=.84+.16*step(.5,fract((p.x+p.z)/.32)); }'))
  for (let z0 = HZ0 + 8; z0 < HZ1 - 12; z0 += 21) for (let x = HX0 + 8; x < HX1 - 6; x += 12.8) {
    if (Math.abs(x - CW) < 10) continue
    for (let r = 0; r < 5; r++) {
      const z = z0 + r * 2.6, h = Math.floor(rnd() * 6.5)
      for (let j = 0; j < h; j++) box.put(cons[Math.floor(rnd() * cons.length)]!, M4(x, HF + 1.3 + j * 2.6, z, 12.2, 2.58, 2.44))
    }
  }
  // 天井走行クレーン: 両側の壁沿いのレールと、ホールを横切る橋桁。トロリーからコンテナを吊る
  for (const x of [HX0 + 2, HX1 - 2]) { R(crane, x - 1, 16, HZ0 + 1, x + 1, 17.6, HZ1 - 1); for (let z = HZ0 + 10; z < HZ1; z += 30) R(dark, x - 0.5, HF, z - 0.5, x + 0.5, 16, z + 0.5) }
  for (const [z, tx] of [[-110, -30], [-200, 80]] as const) {
    R(crane, HX0 + 1, 17.6, z - 2, HX1 - 1, 20.4, z - 0.8); R(crane, HX0 + 1, 17.6, z + 0.8, HX1 - 1, 20.4, z + 2)
    R(dark, tx - 4, 15.6, z - 3, tx + 4, 17.6, z + 3)
    const top = 15.6, bot = HF + 14
    for (const dz of [-1.5, 1.5]) B(steel, tx, (top + bot) / 2, z + dz, 0.08, top - bot, 0.08)
    R(dark, tx - 6.2, HF + 13.5, z - 1.3, tx + 6.2, HF + 14, z + 1.3)
    box.put(cons[0]!, M4(tx, HF + 12.2, z, 12.2, 2.58, 2.44))
  }
  // 見学通路: 格納庫の口から奥の壁の手前まで。床は格子、両側にガラスの手すり、足もとの灯り。終端は少し広い展望台
  R(grate, CW - 1.6, -0.3, CEND, CW + 1.6, 0, BZ0 - 1)
  R(dark, CW - 0.8, -1.4, CEND, CW + 0.8, -0.3, BZ0 - 1)
  R(grate, CW - 8, -0.3, CEND - 12, CW + 8, 0, CEND)
  for (let z = BZ0 - 30; z > CEND; z -= 36) R(dark, CW - 0.6, HF, z - 0.6, CW + 0.6, -1.4, z + 0.6) // 支柱
  const rail = (x0: number, z0: number, x1: number, z1: number) => {
    const L = Math.hypot(x1 - x0, z1 - z0), ry = Math.atan2(x1 - x0, z1 - z0) - Math.PI / 2, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2
    mesh(new THREE.PlaneGeometry(L, 1.05).rotateY(ry).translate(cx, 0.525, cz), glass, false).renderOrder = 4
    B(steel, cx, 1.08, cz, L, 0.08, 0.1, ry)
    for (let t = 0; t <= L; t += 2.5) B(steel, x0 + ((x1 - x0) * t) / L, 0.525, z0 + ((z1 - z0) * t) / L, 0.06, 1.05, 0.06, 0, cyl)
  }
  for (const sg of [-1, 1]) {
    rail(CW + sg * 1.6, BZ0 - 1, CW + sg * 1.6, CEND)
    rail(CW + sg * 1.6, CEND, CW + sg * 8, CEND)
    rail(CW + sg * 8, CEND, CW + sg * 8, CEND - 12)
    R(warm, CW + sg * 1.4 - 0.03, 0, CEND, CW + sg * 1.4 + 0.03, 0.03, BZ0 - 1)
  }
  rail(CW - 8, CEND - 12, CW + 8, CEND - 12)
  for (const [x, z, f] of [[CW - 5, CEND - 10, Math.PI], [CW + 3, CEND - 10.5, Math.PI + 0.3], [CW + 6.5, CEND - 4, Math.PI / 2], [CW - 0.6, -120, Math.PI / 2], [CW + 0.7, -121, -Math.PI / 2]] as const) {
    ;(x === CW - 5 ? photo : stand).push(M4(x, 0, z, 1, 0.92 + rnd() * 0.1, 1, f))
  }
  // ホールの床で働く人
  for (let i = 0; i < 10; i++) stand.push(M4(CW + (rnd() - 0.5) * 9, HF, HZ0 + 10 + rnd() * (HZ1 - HZ0 - 20), 1, 0.93 + rnd() * 0.08, 1, rnd() * 6.28))

  parts.push(...k.build())
  // コンテナは見学通路から届かないので当たり判定に入れない
  for (const o of box.build()) { o.userData.lite = true; parts.push(o) }
  for (const [pose, ms] of [['stand', stand], ['photo', photo]] as const) parts.push(...new Crowd(pose, ms, { env: 0.6, still: true }).group.children)

  // 船体の中なので日は差さない。部屋を覆う箱の殻で影だけ落とす
  parts.push(shellOf(new THREE.BoxGeometry(LX1 + BX + 6, BH + 6, BZ1 - BZ0 + 10).translate((LX1 - BX) / 2, BH / 2, (BZ0 + BZ1) / 2)))
  parts.push(shellOf(new THREE.BoxGeometry(HX1 - HX0 + 6, BH - HF + 6, HZ1 - HZ0 + 6).translate((HX0 + HX1) / 2, (BH + HF) / 2, (HZ0 + HZ1) / 2)))
  const inBay = (q: THREE.Vector3) => Math.abs(q.x) < BX + 1 && q.z > BZ0 - 1 && q.z < BZ1 + 5 && q.y > -1 && q.y < BH + 1
  mountRoom(s, parts, {
    c: room.c, spawn: new THREE.Vector3(70, 0.05, 0), ticker, name: '展望ラウンジ',
    has: q => inBay(q) || (q.x > LX0 - 1 && q.x < LX1 + 1 && Math.abs(q.z) < LZ + 1 && q.y > -1 && q.y < LH + 1) || (q.x > HX0 - 1 && q.x < HX1 + 1 && q.z > HZ0 - 1 && q.z < HZ1 + 1 && q.y > HF - 1 && q.y < BH + 1),
  })

  // 格納庫と展望ラウンジが外殻と機械部の芯をまたぐ船では、その範囲の芯を抜く（外板は口の切り欠きで抜く）
  const c0 = new THREE.Vector3(...room.c), L = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z).divideScalar(S).add(c0)
  if (room.carve) s.carve(new THREE.Box3(L(-BX - 3, -3.6, BZ0 - 5), L(LX1 + 6, BH + 3, 210)), L(0, 0, 153).z)

  // 連絡艇: 口から x = IN を奥へ進み、奥で回り込んで x = OUT を口の方へ向いて止まる。出るときはそのまま口から出る
  const arc = (a: number) => L(-6 + Math.cos(a) * 16, 0, -6 + Math.sin(a) * 16)
  s.hangar = {
    name: `${s.name} 格納庫`, stop: L(OUT, 0, STOP), slow: true,
    inn: [...room.far.inn.map(p => L(...p)), L(IN, 14, 420), L(IN, 1, 250), L(IN, 0, 165), L(IN, 0, 80), L(IN, 0, 10), arc(Math.PI), arc(Math.PI * 1.25), arc(Math.PI * 1.5), arc(Math.PI * 1.75), arc(0), L(OUT, 0, 10)],
    out: [L(OUT, 0, 80), L(OUT, 0, 165), L(OUT, 2, 250), L(OUT, 20, 420), ...room.far.out.map(p => L(...p))],
    inside: q => inBay(q.clone().sub(c0).multiplyScalar(S)),
    open: (k) => { for (const { o, sg } of leaves) o.position.set((sg * (BX + 2) * THREE.MathUtils.smoothstep(k, 0.15, 1)) / S, 0, (-6 * THREE.MathUtils.smoothstep(k, 0, 0.15)) / S) },
  }
}
