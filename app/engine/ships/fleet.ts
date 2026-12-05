import * as THREE from 'three'
import { ATMOS_GLSL, NOISE_GLSL, U } from '../atmosphere'
import { PIER, rng } from '../world'
import { DOME, addDome, hullLayer } from './lounge'
import { ANVIL, MERIDIAN, MONOLITH, addDomeShip, boardCut } from './domes'
import { GALLERY, addGallery, hangarCut } from './gallery'
import { Flight } from './flight'
import { Loft, Ship, numberTexture, type Cut, type Station, type HullOpt } from './kit'

/** マーキング 1 個。box は船体座標（側面投影）の枠 [x0, y0, x1, y1]。文字は枠に収まる大きさへ自動で合わせる */
interface Mark { box: [number, number, number, number]; text?: string; color: string; shape?: 'ring' | 'slashes' | 'fill' }
/**
 * マーキングをまとめて 1 枚に描く（上半分 = 右舷 +Z、下半分 = 左舷 -Z）。
 * 左舷は文字を枠の中だけで反転するので、両舷とも同じ位置に置かれ、正しく読める。
 * 枠は切り欠き・推進器・翼・部品に掛からない外板の上に置くこと。
 */
function markings(marks: Mark[]): Pick<HullOpt, 'decal' | 'decalRect' | 'marks'> {
  const x0 = Math.min(...marks.map(m => m.box[0])) - 2, y0 = Math.min(...marks.map(m => m.box[1])) - 2
  const w = Math.max(...marks.map(m => m.box[2])) + 2 - x0, h = Math.max(...marks.map(m => m.box[3])) + 2 - y0
  const W = 2048, H = Math.min(2048, Math.round((W * h) / w)), kx = W / w, ky = H / h
  const decal = numberTexture((g) => {
    g.clearRect(0, 0, W, H * 2)
    for (const side of [0, 1]) for (const m of marks) {
      const px = (m.box[0] - x0) * kx, py = H * side + (y0 + h - m.box[3]) * ky, pw = (m.box[2] - m.box[0]) * kx, ph = (m.box[3] - m.box[1]) * ky
      g.save()
      g.translate(px, py)
      g.fillStyle = g.strokeStyle = m.color
      if (m.shape === 'fill') g.fillRect(0, 0, pw, ph)
      else if (m.shape === 'ring') {
        const l = pw * 0.17
        g.lineWidth = l
        g.beginPath(); g.ellipse(pw / 2, ph / 2, (pw - l) / 2, (ph - l) / 2, 0, 0, 7); g.stroke()
      } else if (m.shape === 'slashes') {
        for (const o of [0, 0.36]) { g.beginPath(); g.moveTo(pw * o, ph); g.lineTo(pw * (o + 0.4), 0); g.lineTo(pw * (o + 0.64), 0); g.lineTo(pw * (o + 0.24), ph); g.fill() }
      } else if (m.text) {
        if (side) { g.translate(pw, 0); g.scale(-1, 1) }
        g.font = '800 200px "Eurostile","Orbitron","Helvetica Neue",Arial,sans-serif'
        g.textBaseline = 'alphabetic'
        const t = g.measureText(m.text), tw = t.actualBoundingBoxLeft + t.actualBoundingBoxRight, th = t.actualBoundingBoxAscent + t.actualBoundingBoxDescent
        const k = Math.min(pw / kx / tw, ph / ky / th) // 船体上で縦横比を保つ
        g.scale(k * kx, k * ky)
        g.fillText(m.text, t.actualBoundingBoxLeft, (ph / ky / k + t.actualBoundingBoxAscent - t.actualBoundingBoxDescent) / 2)
      }
      g.restore()
    }
  }, W, H * 2)
  return { decal, decalRect: [x0, y0, w, h], marks: marks.map(m => m.box) }
}

/** 057: 桟橋に接岸する白い流線形の連絡船（全長約 640m） */
export function ship057() {
  const s = new Ship('LN-057 ハルシオン', 57, 400, 3)
  s.flight = true
  s.su.uWarm.value.set(0xffc27a); s.su.uWin.value = 0.13
  const body = new Loft([
    [-320, 2, 2, 2, 0, 34, 2], [-300, 34, 12, 10, 0, 34, 2.2], [-210, 108, 34, 22, 0, 33, 2.2], [-90, 168, 60, 34, 0, 32, 2.1],
    [40, 176, 66, 42, 0, 30, 2.1], [160, 138, 50, 48, 0, 24, 2.2], [250, 92, 33, 45, 0, 16, 2.4], [300, 58, 22, 36, 0, 8, 2.6], [322, 26, 10, 18, 0, 2, 2.6], [328, 2, 1, 1, 0, 0, 2],
  ])
  body.ridges.push([0.035, 0.022, 9], [0.16, 0.03, 4])
  const cuts: Cut[] = [
    [-262, 40, -70, 42, 4, 9, 0.12], [-190, 14, 60, 12, 5, 19, 0.2], [60, 12, 205, 0, 19, 8, 0.15],
    [100, 45, 262, 24, 1.2, 2.2, 0.35], [190, 20, 285, 9, 0.9, 1.6, 0.5], [296, -14, 324, 4, 4, 9, 0],
  ]
  s.hull(body, {
    color: 0xdcdcde, cuts, trim: 0xffd08a, panel: 17, under: 0xffbf80, underI: 0.28, rough: 0.3,
    ...markings([
      { box: [222, -9, 282, 7], text: '057', color: '#15171b' },
      { box: [226, -18, 286, -12], text: 'LUNA–CERES–TITAN', color: '#33363c' },
      { box: [-46, 38, 78, 46], text: 'LINER HALCYON · INTERSTELLAR FERRY', color: '#15171b' },
      { box: [-40, 52, -8, 74], shape: 'slashes', color: '#15171b' },
    ]),
  }, { depth: 8, greeble: 2600 })
  // 推進器は船体と同じ外板
  const skin: HullOpt = { color: 0xdcdcde, trim: 0xffd08a, panel: 17, under: 0xffbf80, underI: 0.28, rough: 0.3 }
  s.whiteMat = s.hullMat({ ...skin, panel: 12 })
  // 下部船体
  const keel = new Loft([[-290, 2, 2, 2, 0, 6, 2], [-250, 54, 10, 8, 0, 4, 2.4], [-60, 96, 18, 20, 0, -6, 2.6], [120, 92, 20, 24, 0, -14, 2.6], [230, 56, 18, 18, 0, -14, 2.6], [282, 2, 2, 2, 0, -8, 2]])
  s.loftDark(keel, 160, 60)
  s.scatter(keel, 0.06, 0.94, 0.5, 1, 1500, 1.5, 9)
  for (const z of [-1, 1]) {
    // 側方ナセル（白い翼状の外板）
    const pod = new Loft([[-330, 1, 1, 1, z * 92, 16, 2], [-300, 22, 8, 7, z * 98, 17, 2.4], [-180, 50, 15, 13, z * 108, 16, 2.4], [-40, 44, 11, 10, z * 104, 13, 2.4], [60, 18, 5, 5, z * 92, 8, 2.2], [112, 1, 1, 1, z * 82, 4, 2]])
    s.hull(pod, { color: 0xd4d5d8, cuts: [[-280, 16, -120, 17, 1.8, 4.5, 0.2], [-60, 12, 40, 9, 0.8, 1.3, 0.5]], trim: 0xffd08a, panel: 13, underI: 0.35 }, { depth: 5, greeble: 260, segU: 130, segV: 56 })
    // 推進器はすべて船尾(-X)へ噴射する
    s.engine([-288, 0, z * 52], 27, [-1, 0, 0], 0xb9c8ff, { power: 3.4, ring: -0.04, depth: 84, skin })
    s.engine([-342, 17, z * 94], 12, [-1, 0, 0], 0xffcf80, { power: 2.8, depth: 60, skin })
    s.glowBox(60, -20, z * 47, 60, 1.2, 1, 0xffd29a, 4)
    s.glowBox(-60, -10, z * 49, 90, 1.2, 1, 0xffd29a, 3.5)
    s.leg([170, -24, z * 26], [196, -52, z * 62], [188, -92, z * 58], 7)
    s.leg([120, -26, z * 26], [100, -54, z * 66], [112, -92, z * 66], 7)
    s.leg([-120, -14, z * 24], [-146, -50, z * 58], [-136, -92, z * 56], 7)
    s.leg([-170, -8, z * 22], [-196, -48, z * 52], [-190, -92, z * 48], 6.5)
  }
  s.engine([-334, 34, 0], 15, [-1, 0, 0], 0xb9c8ff, { power: 3.4, depth: 56, skin })
  const tail = new Loft([[-230, 2, 1, 1, 0, 70, 2], [-200, 46, 12, 6, 0, 66, 2.2], [-130, 70, 20, 12, 0, 70, 2.2], [-60, 50, 22, 14, 0, 82, 2.2], [0, 2, 1, 1, 0, 92, 2]])
  s.hull(tail, { color: 0xd8d8da, cuts: [[-186, 74, -110, 78, 3, 5, 0.6]], trim: 0xffd08a, panel: 12 }, { depth: 5, greeble: 220, segU: 90, segV: 48 })
  // 上甲板の受信塔（光る細柱）
  for (let i = 0; i < 16; i++) {
    const x = -30 + s.r() * 90, z = (s.r() - 0.5) * 34, h = 40 + s.r() * 100
    if (i < 5) { s.glowBox(x, 92 + h * 0.9, z, 1.3, h * 1.8, 1.3, 0xffc98a, 2.6) } else s.cyl([x, 90, z], [x, 92 + h, z], 0.6, 0.3, false, 5)
  }
  s.scatter(body, 0.3, 0.62, 0.22, 0.28, 130, 1.2, 4)
  // 船首の切り欠きから外殻の外へはみ出す機械部品を取り除く
  s.trimIf(x => x > 284)
  s.glow(new THREE.TorusGeometry(11, 0.9, 8, 48, 4.4).rotateY(1.2).translate(312, -2, 14), 0xffd08a, 5)
  for (const z of [-5, 5]) s.beam(0, -24, z * 3, -88, 5, 0xffd9a8, 0.55)
  for (const p of [[-320, 34, 0], [328, 0, 0], [-310, 17, 98], [-310, 17, -98]] as const) s.halo([p[0], p[1], p[2]], 0xffffff, 20, 2.2, 1.9)
  for (const z of [-1, 1]) s.headlight([331, -2, z * 8], 3, 2400, 0xf2f4ff, 0.36)
  s.finish()
  addDome(s, DOME)
  return s
}

/** 003: 弓なりの背と長い垂下翼を持つ大型客船（約 1150m） */
export function ship003() {
  const s = new Ship('LN-003 グランドアーク', 3, 720, 4.5)
  s.flight = true; s.nose = -1
  s.su.uWarm.value.set(0xffa866); s.su.uWin.value = 0.12
  const body = new Loft([
    [-420, 96, 40, 150, 0, 96, 3], [-400, 128, 58, 176, 0, 98, 3], [-330, 170, 80, 160, 0, 104, 2.7], [-200, 214, 96, 112, 0, 112, 2.4],
    [0, 240, 102, 92, 0, 118, 2.3], [190, 226, 92, 84, 0, 120, 2.3], [350, 170, 66, 60, 0, 120, 2.3], [480, 100, 36, 34, 0, 118, 2.3], [540, 40, 14, 14, 0, 116, 2.2], [556, 2, 1, 1, 0, 115, 2],
  ])
  body.ridges.push([0.1, 0.03, 8])
  s.hull(body, {
    color: 0xd9d2cd, trim: 0xffb070, panel: 26, under: 0xff9050, underI: 0.3,
    cuts: [
      [-170, 158, 40, 152, 2, 8, 0.15], [40, 152, 200, 96, 8, 34, 0.1], [200, 60, 330, 66, 36, 14, 0.1], [-210, 44, -60, 48, 8, 16, 0.22],
      [310, 136, 500, 130, 9, 12, 0.15], [-60, 34, 150, 44, 9, 22, 0.15], [-330, 6, -230, 18, 5, 6, 0.2],
      hangarCut(4.5), // 格納庫の口（両舷。中は gallery.ts）
    ],
    through: [hangarCut(4.5)],
    ...markings([
      { box: [-150, 92, 10, 132], text: '003', color: '#4b4642' },
      { box: [-150, 79, 10, 87], text: 'GRAND ARC  INTERSTELLAR FERRY', color: '#6a625c' },
    ]),
  }, { depth: 17, greeble: 2800, grow: 0.85 })
  const skin: HullOpt = { color: 0xd9d2cd, trim: 0xffb070, panel: 26, under: 0xff9050, underI: 0.3 }
  s.whiteMat = s.hullMat({ ...skin, panel: 12 })
  // 船首の楔形フレームと縦長の発光門
  const jaw = new Loft([[-452, 74, 40, 168, 0, 110, 4], [-442, 100, 54, 184, 0, 110, 4], [-404, 124, 58, 184, 0, 110, 4], [-380, 130, 52, 170, 0, 110, 3.6]])
  s.hull(jaw, { ...skin, plates: 0, windows: false }, { segU: 30, segV: 72 })
  const gate = (z: number, w: number, h: number, c: number, p: number, y: number) => {
    const sh = new THREE.Shape(), r = w / 2
    sh.absarc(0, h / 2 - r, r, 0, Math.PI); sh.absarc(0, -h / 2 + r, r, Math.PI, Math.PI * 2)
    s.glow(new THREE.ExtrudeGeometry(sh, { depth: 4, bevelEnabled: false, curveSegments: 24 }).rotateY(-Math.PI / 2).translate(-451, y, z), c, p)
  }
  gate(0, 26, 190, 0xaac4ff, 3.6, 62)
  s.halo([-470, 62, 0], 0x7898ff, 420, 0.28)
  for (const z of [-1, 1]) {
    gate(z * 30, 6, 130, 0xffb878, 3, 60)
    const sh = new THREE.Shape(); sh.absarc(0, 70, 11, 0, Math.PI); sh.absarc(0, -70, 11, Math.PI, Math.PI * 2)
    s.glow(new THREE.ExtrudeGeometry(sh, { depth: 3, bevelEnabled: false }).translate(-424, 55, z > 0 ? 53 : -56), 0xaac4ff, 3.4)
    s.halo([-424, 55, z * 62], 0x7898ff, 240, 0.25)
    // カナード
    const can = new Loft([[z * 40, 150, 12, 12, -400, 132, 2.2], [z * 110, 120, 8, 8, -420, 126, 2], [z * 230, 60, 4, 4, -470, 112, 2], [z * 330, 3, 1, 1, -520, 100, 2]].sort((a, b) => a[0]! - b[0]!) as Station[], 'z')
    s.hull(can, { ...skin, plates: 0, windows: false }, { segU: 90, segV: 56 })
    s.discard(() => s.scatter(can, 0.1, 0.8, 0, 1, 90, 2, 6))
    for (let i = 0; i < 3; i++) s.engine([-346 - i * 12, 118 - i * 3, z * (102 + i * 27)], 11, [1, 0, 0], 0xa8c0ff, { power: 6, depth: 34, skin })
    // 長い垂下翼
    const wing = new Loft([
      [z * 60, 300, 26, 18, 90, 176, 2.6], [z * 130, 250, 20, 14, 130, 158, 2.4], [z * 220, 170, 13, 10, 220, 118, 2.2], [z * 330, 100, 8, 6, 340, 58, 2.1], [z * 430, 44, 4, 3, 450, 4, 2], [z * 490, 3, 1, 1, 520, -34, 2],
    ].sort((a, b) => a[0]! - b[0]!) as Station[], 'z')
    s.hull(wing, { color: 0xc9c3c0, panel: 24, rough: 0.34, underI: 0.12 }, { segU: 130, segV: 64 })
    // 青い推進器
    s.engine([300, 64, z * 138], 36, [1, 0, 0], 0x9db8ff, { power: 6.5, depth: 130, skin })
    s.sphere(108, 98, z * 108, 42)
    s.engine([544, 106, z * 40], 24, [1, 0, 0], 0x9db8ff, { power: 6.5, depth: 80, skin })
    // 推進器の前の整形カバー
    const fairing = new Loft([[56, 10, 5, 5, z * 126, 66, 2.6], [78, 46, 17, 17, z * 127, 66, 2.8], [130, 62, 24, 24, z * 131, 65, 2.8], [200, 64, 28, 28, z * 136, 64, 2.4]])
    s.hull(fairing, { ...skin, plates: 0 }, { segU: 50, segV: 56, around: 8 })
    // 脚
    for (const [a, k, f] of [[-160, -190, -230], [-110, -130, -150], [200, 160, 130], [250, 290, 330]] as const)
      s.leg([a, 30, z * 50], [k, -10, z * 100], [f, -62, z * 120], 19, a < 0)
  }
  // 船尾モジュール
  s.discard(() => s.citadel(420, 160, 0, 130, 30, 80, 40))
  s.radiators(428, 160, 110, 16, 56, 12)
  s.sphere(500, 152, 0, 15); s.sphere(450, 62, 0, 17); s.sphere(-330, 190, 20, 12)
  s.scatter(body, 0.35, 0.9, 0.2, 0.3, 320, 3, 11)
  s.scatter(body, 0.2, 0.9, 0.62, 0.88, 900, 4, 22)
  // 船尾の 2 基の推進器（x 464〜544）に食い込む機械部品を取り除く
  s.trimIf((x, y) => x > 440 && y < 140)
  for (let i = 0; i < 16; i++) s.antenna(60 + s.r() * 260, 206, (s.r() - 0.5) * 60, 30 + s.r() * s.r() * 130)
  for (let i = 0; i < 3; i++) s.beam(20 + i * 14, 28, 20, -60, 5, 0xffc890, 0.4)
  for (const z of [-1, 1]) s.headlight([-456, -24, z * 46], 5, 1800, 0xf2f4ff, 0.36)
  s.finish()
  addGallery(s, GALLERY)
  return s
}

/** C1: 二連の巨大リング推進器を持つ貨客船（約 1900m） */
export function shipC1() {
  const s = new Ship('C1 アンヴィル', 11, 1100, 6)
  s.flight = true
  s.su.uWarm.value.set(0xff9040); s.su.uWin.value = 0.14
  const body = new Loft([
    [-420, 250, 120, 120, 0, 190, 2.2], [-390, 284, 138, 134, 0, 190, 2.2], [-200, 290, 138, 132, 0, 190, 2.2], [100, 272, 118, 118, 0, 186, 2.2],
    [420, 230, 88, 96, 0, 180, 2.2], [760, 160, 54, 62, 0, 172, 2.2], [980, 80, 24, 28, 0, 164, 2.1], [1080, 2, 1, 1, 0, 160, 2],
  ])
  s.hull(body, {
    color: 0xb9bfcc, trim: 0xff9440, panel: 34, under: 0xff8a3c, underI: 0.55, band: [-262, 12, 0xd87a35],
    cuts: [[40, 214, 470, 196, 22, 12, 1.3], [470, 196, 800, 176, 7, 3, 0.9], [-250, 118, -60, 122, 4, 6, 1.6], [-60, 122, 60, 180, 5, 4, 1.4], [420, 128, 720, 134, 9, 14, 1.1], [-240, 66, 320, 88, 8, 22, 0.8], [520, 238, 820, 206, 2, 4, 0.2], boardCut(ANVIL, 6)],
    ...markings([
      { box: [-236, 202, -130, 260], text: 'C1', color: '#23262e' },
      { box: [-112, 226, -12, 252], text: 'ANVIL', color: '#2b2f38' },
      { box: [-112, 208, -12, 217], text: 'HEAVY TRANSIT AUTHORITY', color: '#2b2f38' },
    ]),
  }, { depth: 22, greeble: 2800, grow: 0.9 })
  // 機関部
  s.heat([-800, 190, 0], [-1, 0, 0], 130, 320) // 機関ブロック
  const eng = new Loft([[-800, 120, 60, 60, 0, 186, 2.4], [-760, 190, 96, 96, 0, 188, 2.6], [-600, 210, 106, 104, 0, 190, 2.8], [-470, 236, 118, 116, 0, 190, 2.6], [-400, 262, 128, 126, 0, 190, 2.4]])
  s.loftDark(eng, 90, 90)
  s.discard(() => s.scatter(eng, 0, 1, 0, 1, 1700, 5, 30))
  // 推進器・ステー・船尾は船体と同じ外板
  const skin: HullOpt = { color: 0xb9bfcc, trim: 0xff9440, panel: 34, under: 0xff8a3c, underI: 0.55 }
  for (const z of [-1, 1]) {
    s.engine([-600, 190, z * 395], 84, [-1, 0, 0], 0xff9a48, { power: 3.6, depth: 190, funnel: true, skin })
    const stay = new Loft(([[100, 210, 30, 30, -500, 190, 2.6], [170, 160, 22, 22, -504, 190, 2.5], [270, 146, 19, 19, -508, 190, 2.5], [325, 160, 24, 24, -508, 190, 2.6]] as Station[])
      .map(a => [a[0] * z, a[1], a[2], a[3], a[4], a[5], a[6]] as Station).sort((a, b) => a[0] - b[0]), 'z')
    s.hull(stay, { ...skin, plates: 0 }, { segU: 60, segV: 56, around: 10 })
    s.engine([-900, 200, z * 154], 124, [-1, 0, 0], 0xff9a48, { power: 3.6, depth: 240, funnel: true, skin })
    for (let i = 0; i < 3; i++) { s.beam(-590 + i * 22, 92, z * 395, -2, 5, 0xdfe6ff, 0.8); s.beam(-830 + i * 22, 56, z * 152, -2, 5, 0xdfe6ff, 0.7) }
    // 下部の発光桁
    const fin = new Loft([[-560, 40, 6, 8, z * 110, 42, 2.4], [-400, 80, 10, 12, z * 140, 40, 2.4], [0, 70, 9, 10, z * 150, 36, 2.4], [420, 40, 6, 7, z * 120, 52, 2.4], [640, 4, 1, 1, z * 90, 66, 2]])
    s.hull(fin, { color: 0x8b8f9c, cuts: [[-480, 42, -160, 38, 2, 3, 2], [40, 38, 400, 50, 2, 2, 2]], trim: 0xff8e3c, panel: 20, underI: 1.1, under: 0xff8030 }, { depth: 4, greeble: 120, segU: 110, segV: 44 })
    for (const x of [-360, -120, 160, 420]) s.leg([x, 90, z * 60], [x + 18, 40, z * 110], [x + 10, -8, z * 126], 18)
  }
  const keel = new Loft([[-620, 60, 20, 20, 0, 76, 3], [-300, 190, 34, 34, 0, 72, 3], [300, 170, 30, 26, 0, 82, 3], [760, 50, 16, 16, 0, 112, 3]])
  s.loftDark(keel, 120, 60)
  s.scatter(keel, 0, 1, 0, 1, 1200, 4, 22)
  s.trimAft(-385)
  s.discard(() => s.citadel(-620, 290, 0, 200, 120, 120, 70))
  s.discard(() => s.citadel(-740, 270, 0, 130, 70, 100, 50))
  s.scatter(body, 0.06, 0.62, 0.21, 0.29, 620, 5, 20)
  for (let i = 0; i < 12; i++) s.antenna(-500 + s.r() * 900, 300 - s.r() * 20, (s.r() - 0.5) * 40, 30 + s.r() * 90)
  // 船尾: 機関ブロックを船体から続く外殻でくるむ
  const stern = new Loft([
    [-826, 150, 74, 80, 0, 190, 2.5], [-812, 180, 92, 98, 0, 190, 2.5], [-740, 214, 108, 118, 0, 190, 2.5], [-640, 252, 124, 140, 0, 190, 2.4],
    [-520, 280, 137, 152, 0, 190, 2.3], [-430, 293, 143, 154, 0, 190, 2.2], [-392, 293, 143, 148, 0, 190, 2.2], [-380, 289, 140, 140, 0, 190, 2.2],
  ])
  s.hull(stern, { ...skin, plates: 10 }, { segU: 130 })
  s.radiators(-600, 312, 210, 34, 108, 16)
  for (const z of [-1, 1]) s.headlight([1084, 160, z * 6], 6, 1400, 0xf2f4ff, 0.36)
  s.finish()
  addDomeShip(s, ANVIL)
  return s
}

/** 03: 海岸にそびえる垂直船尾の霧中の巨船（約 1700m） */
export function ship03() {
  const s = new Ship('T-03 モノリス', 303, 1120, 5)
  s.flight = true
  s.su.uWarm.value.set(0xffb070); s.su.uWin.value = 0.13
  const body = new Loft([
    [-640, 300, 60, 300, 0, 360, 6], [-622, 330, 80, 330, 0, 360, 6], [-600, 318, 84, 336, 0, 354, 5], [-540, 300, 92, 338, 0, 342, 4.4], [-420, 300, 96, 320, 0, 334, 4], [-250, 296, 100, 250, 0, 326, 3.4],
    [0, 270, 98, 170, 0, 312, 2.9], [300, 236, 78, 120, 0, 296, 2.6], [620, 180, 50, 76, 0, 280, 2.5], [860, 100, 26, 40, 0, 270, 2.5], [900, 2, 1, 1, 0, 268, 2],
  ])
  s.hull(body, {
    color: 0x66747f, trim: 0xffa050, panel: 40, rough: 0.5, band: [-268, 84, 0xb5702f], under: 0xffa860, underI: 0.1,
    cuts: [[-160, 196, 220, 214, 16, 30, 0.12], [220, 214, 640, 238, 30, 20, 0.12], [-40, 262, 300, 268, 3, 5, 0.3], [300, 268, 820, 268, 5, 8, 0.2], [-210, 120, -60, 168, 12, 22, 0.1], [460, 300, 840, 286, 3, 6, 0.2]],
    ...markings([
      { box: [-446, 162, -354, 340], shape: 'ring', color: '#aeb9bf' },
      { box: [-172, 246, -66, 300], text: '03', color: '#d3dadd' },
    ]),
  }, { depth: 20, greeble: 3200, grow: 1 })
  const skin: HullOpt = { color: 0x66747f, trim: 0xffa050, panel: 40, rough: 0.5, under: 0xffa860, underI: 0.1 }
  // 船尾の縦溝（発光）。噴射スリットなので周囲は高温域
  s.heat([-640, 215, 0], [-1, 0, 0], 185, 20)
  for (const z of [-78, 78]) {
    s.box(-634, 235, z, 24, 360, 64)
    s.plume([-648, 235, z], [-1, 0, 0], 128, 24, 620, 0xff9a48)
    s.thrust(() => { for (const o of [-20, -8, 5, 18]) {
      s.glowBox(-647, 235, z + o, 3, 260, o === 5 ? 7 : 2.5, 0xff9a48, o === 5 ? 6 : 2.6)
      s.glow(new THREE.BoxGeometry(3, 70, o === 5 ? 7 : 2.5).rotateZ(0.6).translate(-628 - 38, 396, z + o), 0xff9a48, 3)
      s.glow(new THREE.BoxGeometry(3, 70, o === 5 ? 7 : 2.5).rotateZ(-0.6).translate(-628 - 38, 74, z + o), 0xff9a48, 3)
    }
    s.halo([-670, 240, z], 0xff8a3c, 460, 0.07)
    s.halo([-670, 100, z], 0xff8a3c, 380, 0.06) })
  }
  // 船尾のひさし
  const brow = new Loft([[-720, 260, 8, 10, 0, 428, 4], [-706, 330, 18, 20, 0, 426, 5], [-640, 340, 26, 40, 0, 418, 5], [-560, 300, 14, 60, 0, 418, 4]])
  s.hull(brow, { color: 0x66747f, panel: 34, rough: 0.5 }, { segU: 60, segV: 90 })
  s.discard(() => s.citadel(-640, 2, 0, 260, 70, 420, 110))
  // 船腹の積層デッキ
  const belly = new Loft([[-360, 220, 70, 60, 0, 130, 4], [-100, 250, 80, 56, 0, 160, 4], [300, 260, 70, 60, 0, 186, 4], [640, 220, 50, 50, 0, 220, 4], [900, 120, 30, 40, 0, 250, 4]])
  s.loftDark(belly, 120, 70)
  s.scatter(belly, 0, 1, 0, 1, 3000, 6, 34)
  for (let i = 0; i < 70; i++) {
    const x = -260 + s.r() * 1150, w = 90 + s.r() * 260
    const y = 120 + s.r() * 110 + Math.max(0, x) * 0.08, h = 4 + s.r() * 5, d = 290 + s.r() * 90 - Math.max(0, x) * 0.12
    const x0 = x - w / 2, x1 = Math.min(x + w / 2, 440) // 船首の外殻より前へは出さない
    if (x1 > x0) s.box((x0 + x1) / 2, y, 0, x1 - x0, h, d)
  }
  s.discard(() => s.citadel(690, 300, 0, 320, 190, 170, 120))
  s.discard(() => s.citadel(860, 240, 0, 200, 90, 220, 70))
  s.scatter(body, 0.2, 0.8, 0.2, 0.3, 700, 6, 22)
  for (const z of [-1, 1]) {
    s.engine([-590, 150, z * 218], 46, [-1, 0, 0], 0xff8e3a, { power: 8, funnel: true, depth: 130, skin })
    const stay = new Loft(([[130, 130, 26, 26, -525, 150, 2.8], [165, 112, 19, 19, -525, 150, 2.8], [200, 118, 22, 22, -525, 150, 2.8]] as Station[])
      .map(a => [a[0] * z, a[1], a[2], a[3], a[4], a[5], a[6]] as Station).sort((a, b) => a[0] - b[0]), 'z')
    s.hull(stay, { ...skin, plates: 0 }, { segU: 30, segV: 48, around: 8 })
    s.thrust(() => s.halo([-610, 150, z * 218], 0xff8a3c, 300, 0.15))
    // 脚は片側 3 本。null は撤去した脚（乱数列だけ進める）
    for (const x of [-300, null, 25, null, null, 350]) {
      const leg = (x: number) => s.leg([x, 150, z * 60], [x + 46, 84, z * 130], [x + 74, -6, z * 150], 22)
      if (x === null) s.discard(() => leg(0))
      else leg(x)
    }
    for (let i = 0; i < 4; i++) s.beam(170 + i * 20, 130, z * 130, -2, 5, 0xffd9a0, 0.7)
  }
  for (let i = 0; i < 9; i++) s.antenna(-600 + s.r() * 260, 424, (s.r() - 0.5) * 160, 50 + s.r() * 110)
  // 船尾下側: 上のひさしを上下反転した同じ形
  const sill = new Loft(brow.st.map(([x, w, top, bot, ca, cb, e]) => [x, w, bot, top, ca, 470 - cb, e] as Station))
  sill.plates = brow.plates.map(([u0, u1, v0, v1, h]) => [u0, u1, -v1, -v0, h])
  s.hull(sill, { color: 0x66747f, panel: 34, rough: 0.5, plates: 0 }, { segU: 60, segV: 90 })
  // 船首: 他の船と同じく外板でくるむ
  s.trimParts(425)
  // モノリスの名のとおり、角ばった断面のまま前面を垂直に切り落とす
  const bow = new Loft([
    [394, 300, 88, 112, 0, 246, 4], [424, 346, 108, 136, 0, 248, 6], [560, 342, 107, 134, 0, 248, 7], [760, 330, 104, 130, 0, 248, 7.5],
    [920, 318, 101, 126, 0, 248, 7.5], [972, 312, 99, 124, 0, 248, 7.5], [984, 300, 93, 118, 0, 248, 7], [990, 286, 86, 111, 0, 248, 7],
  ])
  s.hull(bow, {
    color: 0x66747f, trim: 0xffa050, panel: 40, rough: 0.5, under: 0xffa860, underI: 0.1,
    cuts: [boardCut(MONOLITH, 5)], // 乗船口（中は domes.ts）
    // 船名は船首の側面に置く
    ...markings([
      { box: [490, 252, 910, 296], text: 'TRANSIT MONOLITH', color: '#d8dee0' },
      { box: [490, 224, 910, 239], text: 'ORBITAL FREIGHT', color: '#d8dee0' },
    ]),
  }, { segU: 190, core: false, depth: 2 }) // 船首の中は空き（乗船口とモノリス・ホール）。外殻の厚みは口の縁だけに見せる
  s.citadel(470, 344, 0, 150, 92, 84, 56) // 小型の艦橋
  for (const z of [-1, 1]) s.headlight([993, 206, z * 150], 9, 1600, 0xf2f4ff, 0.36)
  s.finish()
  addDomeShip(s, MONOLITH)
  return s
}

/** M7: 落日を背に立つ歩脚の巨船（約 1250m） */
export function shipM7() {
  const s = new Ship('M-7 メリディアン', 707, 800, 5.5)
  s.flight = true; s.nose = -1
  s.su.uWarm.value.set(0xff6a30); s.su.uWin.value = 0.1
  const body = new Loft([
    [-620, 70, 24, 34, 0, 300, 3.4], [-606, 120, 40, 46, 0, 300, 3.4], [-500, 190, 58, 62, 0, 304, 3.2], [-250, 250, 78, 70, 0, 310, 3], [100, 270, 88, 72, 0, 318, 3],
    [380, 230, 78, 60, 0, 324, 3], [560, 150, 46, 44, 0, 326, 3.2], [622, 90, 28, 30, 0, 324, 3.2], [632, 40, 10, 10, 0, 324, 3],
  ])
  s.hull(body, {
    color: 0xa7a5a4, trim: 0xff7038, panel: 28, rough: 0.5, band: [-72, 18, 0x2c2f38],
    cuts: [[-600, 302, -510, 306, 17, 18, 0], [-330, 318, -130, 310, 6, 14, 0.1], [-60, 268, 420, 280, 8, 14, 0.5], [-130, 366, 160, 378, 3, 5, 0], [420, 340, 560, 338, 3, 14, 0.1], [160, 300, 420, 304, 4, 12, 0.3]],
    ...markings([
      { box: [-112, 284, -100, 358], shape: 'fill', color: '#2c2f38' },
      { box: [-94, 284, -82, 358], shape: 'fill', color: '#8e3a30' },
      { box: [0, 294, 96, 340], text: 'M7', color: '#3a3c42' },
    ]),
  }, { depth: 16, greeble: 1800 })
  const skin: HullOpt = { color: 0xa7a5a4, trim: 0xff7038, panel: 28, rough: 0.5 }
  s.heat([650, 330, 0], [1, 0, 0], 120, 100) // 船尾全体を機関区画として扱う
  const mid = new Loft([[-470, 60, 30, 30, 0, 230, 3], [-380, 120, 40, 40, 0, 222, 3], [-100, 200, 60, 80, 0, 204, 3], [240, 236, 70, 100, 0, 200, 3], [520, 190, 60, 80, 0, 214, 3], [600, 90, 34, 44, 0, 224, 3]])
  s.loftDark(mid, 130, 80)
  s.scatter(mid, 0, 1, 0, 1, 3400, 6, 30)
  for (let i = 0; i < 60; i++) {
    const x = -180 + s.r() * 720, y = 110 + s.r() * 160, w = 40 + s.r() * 200, h = 3 + s.r() * 5, d = 190 + s.r() * 70
    const x0 = x - w / 2, x1 = Math.min(x + w / 2, 345) // 船尾の外殻より後ろへは出さない
    if (x1 > x0) s.box((x0 + x1) / 2, y, 0, x1 - x0, h, d)
  }
  const chin = new Loft([[-540, 70, 14, 20, 0, 196, 3], [-500, 110, 20, 34, 0, 190, 3], [-400, 120, 24, 30, 0, 194, 3], [-300, 60, 10, 10, 0, 206, 3]])
  s.hull(chin, { color: 0x8f8f92, panel: 20 }, { segU: 60, segV: 48 })
  for (const z of [-1, 1]) {
    s.engine([694, 226, z * 174], 76, [1, 0, 0], 0x98a4ff, { power: 6.5, depth: 210, skin })
    s.thrust(() => s.halo([712, 226, z * 174], 0x5a64ff, 420, 0.35))
    for (const x of [-524, -480]) { s.glowBox(x, 180, z * 56, 16, 7, 4, 0xa8b4ff, 7); s.halo([x, 180, z * 64], 0x90a0ff, 90, 1) } // 投光器
    // 脚は片側 3 本（前・中央・後ろ）。discard は撤去した脚
    s.leg([-150, 130, z * 60], [-240, 70, z * 130], [-190, -8, z * 120], 24)
    s.discard(() => s.leg([-60, 130, z * 60], [0, 60, z * 130], [-110, -8, z * 150], 20))
    s.leg([300, 120, z * 60], [250, 62, z * 130], [290, -8, z * 110], 22)
    s.discard(() => s.leg([380, 130, z * 70], [440, 70, z * 140], [350, -8, z * 150], 20))
    s.leg([500, 150, z * 60], [580, 84, z * 110], [620, -8, z * 110], 34, true)
    s.discard(() => s.leg([440, 140, z * 70], [500, 80, z * 130], [520, -8, z * 140], 28, true))
    s.discard(() => { for (let i = 0; i < 26; i++) s.cyl([560 + s.r() * 30, 140 + s.r() * 150, z * s.r() * 44], [640 + s.r() * 60, 140 + s.r() * 150, z * s.r() * 44], 2 + s.r() * 5) })
  }
  // 上甲板の張り出しと通信塔
  const deck = (x: number, y: number, w: number, d: number) => {
    s.loftDark(new Loft([[x - w / 2, 4, 2, 2, 0, y + 6, 2.6], [x - w * 0.3, d * 0.7, 9, 8, 0, y + 4, 3], [x + w * 0.2, d, 12, 18, 0, y, 3], [x + w / 2, d * 0.5, 5, 8, 0, y, 3]]), 40, 36)
    for (let i = 0; i < 30; i++) s.put(new THREE.Vector3(x + (s.r() - 0.4) * w * 0.7, y + 8, (s.r() - 0.5) * d * 0.7), new THREE.Vector3(0, 1, 0), 4 + s.r() * 14)
  }
  deck(-160, 404, 260, 130); deck(280, 428, 330, 170); deck(460, 412, 200, 120)
  s.scatter(body, 0.1, 0.95, 0.2, 0.3, 500, 4, 16)
  s.sphere(-420, 382, 0, 15, false)
  for (const x of [-400, -380, -150, -130, 60, 250, 270, 500, 520]) s.antenna(x, 384, (s.r() - 0.5) * 40, 60 + s.r() * 90)
  for (let i = 0; i < 10; i++) s.glowBox(-260 + s.r() * 400, 110 - s.r() * 20, (s.r() - 0.5) * 260, 1.6, 26 + s.r() * 30, 1.6, 0xffb060, 3)
  // 船尾: はみ出していた機械を整理し、船体と同じ外殻でくるむ
  s.trimIf((x, y) => (x > 335 && y < 335) || x > 430)
  const stern = new Loft([
    [322, 262, 88, 88, 0, 196, 3], [340, 296, 104, 108, 0, 196, 3.2], [470, 284, 106, 106, 0, 200, 3.2], [580, 236, 98, 90, 0, 208, 3.1],
    [640, 196, 84, 74, 0, 214, 3], [662, 170, 72, 62, 0, 216, 3], [668, 152, 62, 53, 0, 216, 3],
  ])
  // 右舷（-Z）に乗船口の口（中は domes.ts）。外殻の厚みは口の縁だけに見せる
  s.hull(stern, { ...skin, plates: 12, cuts: [boardCut(MERIDIAN, 5.5)] }, { segU: 120, core: false, depth: 2 })
  for (const z of [-1, 1]) s.headlight([-626, 292, z * 26], 6, 1500, 0xf2f4ff, 0.36)
  s.finish()
  addDomeShip(s, MERIDIAN)
  return s
}

/** 軌道塔に接続された円盤型の中継港（約 2600m、遠景） */
export function shipRelay() {
  const s = new Ship('軌道塔 ペンデュラム', 900, 1500, 2.5)
  s.su.uWarm.value.set(0xffb878); s.su.uWin.value = 0.05
  const disc = new Loft([[-1300, 4, 2, 2, 0, 420, 2], [-900, 320, 30, 34, 0, 424, 2.4], [-200, 700, 66, 80, 0, 430, 2.6], [300, 760, 70, 90, 0, 430, 2.6], [900, 340, 34, 40, 0, 424, 2.4], [1300, 4, 2, 2, 0, 416, 2]])
  s.loftDark(disc, 180, 80)
  s.scatter(disc, 0.1, 0.9, 0, 1, 2400, 8, 50)
  const low = new Loft([[-700, 60, 10, 30, 0, 350, 3], [-200, 360, 40, 90, 0, 330, 3], [400, 420, 50, 120, 0, 330, 3], [800, 120, 20, 50, 0, 350, 3]])
  s.loftDark(low, 120, 60)
  s.scatter(low, 0, 1, 0.45, 1.05, 2400, 10, 60)
  for (const [x, z] of [[160, -60], [160, 60], [330, -60], [330, 60]] as const) s.tallBox(x, 5450, z, 66, 9900, 50)
  // 軌道エレベーター: 高度 26km まで建て、天辺は霞の中に消す
  s.tallBox(245, 5400, 0, 34, 10000, 34, true)
  for (let i = 0; i < 90; i++) s.tallBox(245, 560 + i * 110, 0, 230, 8, 150)
  for (let i = 0; i < 12; i++) s.beam(-500 + i * 100, 260, (s.r() - 0.5) * 200, 0, 9, 0xffc890, 0.4)
  s.citadel(100, 480, 0, 700, 90, 400, 90)
  return s.finish()
}

export class Fleet {
  group = new THREE.Group()
  ships: Ship[] = []
  flights: Flight[] = []
  /** glTF 書き出しの対象（file は拡張子なしのファイル名） */
  catalog: { file: string; name: string; ship: Ship }[] = []
  shuttles: { o: THREE.Group; r: number; h: number; sp: number; ph: number; cx: number; cz: number; e: number; rot: THREE.Object3D[] }[] = []
  constructor() {
    let layers = 0
    const add = (s: Ship, x: number, y: number, z: number, ry: number) => {
      this.ships.push(s.place(x, y, z, ry))
      if (s.lounge) hullLayer(s, layers++)
      this.group.add(s.group)
    }
    // 連絡船は移動する都市。拡大率は各船のコンストラクタ、y は接地脚が海面に届く高さ（脚の下端 × 拡大率）
    // LN-057 は離島ターミナルを船体の下に収め、全ての脚が岸壁・桟橋・浜を避けて海に立つ位置と向き
    add(ship057(), PIER.x + 20, 276, PIER.padZ - 40, -0.25)
    add(ship003(), 3220, 279, -5232, Math.PI) // C1 から離し、LN-057 寄りに置く
    add(shipC1(), 4450, 48, -11274, Math.PI - 2.826)
    add(ship03(), -4324, 30, -7024, Math.PI - 1)
    add(shipM7(), 11500, 44, -5600, Math.PI - 0.15) // 竹富島の南西沖
    add(shipRelay(), 1320, 0, -16500, Math.PI - 0.08)
    const files = ['LN-057', 'LN-003', 'C1', 'T-03', 'M-7', 'relay-port']
    this.catalog = this.ships.map((ship, i) => ({ file: files[i]!, name: ship.name, ship }))
    this.flights = this.ships.filter(s => s.flight).map(s => new Flight(s, this.group))
    this.group.add(Fleet.traffic())
    // 小型シャトル
    const proto = new Ship('shuttle', 5, 30)
    proto.su.uWin.value = 0.1
    proto.hull(new Loft([[-16, 5, 2, 2, 0, 0, 3], [-13, 9, 3.4, 2.6, 0, 0, 3], [2, 9, 3.6, 2.6, 0, 0, 2.8], [12, 5, 2, 2, 0, -0.5, 2.4], [17, 0.4, 0.2, 0.2, 0, -1, 2]]), { color: 0xd5d6da, panel: 4 }, { segU: 40, segV: 32 })
    // 主翼: 左右対称の後退翼。半翼の断面を z の正側へ折り返して並べる
    const half: Station[] = [[0, 14, 0.7, 0.7, -5, 0, 2], [4, 11, 0.6, 0.6, -6, 0.2, 2], [9, 6, 0.45, 0.45, -9, 0.8, 2], [14, 2, 0.25, 0.25, -12, 1.4, 2]]
    const wing = [...half.slice(1).map(([z, ...r]) => [-z, ...r] as Station).reverse(), ...half]
    proto.hull(new Loft(wing, 'z'), { color: 0xb8bac2, panel: 4 }, { segU: 48, segV: 20 })
    for (const z of [-3, 3]) proto.engine([-16, 0, z], 1.7, [-1, 0, 0], 0xa8c8ff, { power: 9 })
    proto.finish()
    this.catalog.push({ file: 'shuttle', name: '小型シャトル', ship: proto })
    proto.su.uShMat.value.makeTranslation(9, 9, 9)
    // 4 ローターのドローン: 中央の胴体から斜め 4 方向へ腕を伸ばし、先端のモーターの上でローターを回す
    const drone = new Ship('drone', 6, 20)
    drone.su.uWin.value = 0.1
    drone.hull(new Loft([[-5, 2.4, 1, 1, 0, 0.2, 2.5], [-3, 5, 1.7, 1.4, 0, 0, 2.8], [2, 5, 1.7, 1.4, 0, 0, 2.8], [5, 3.2, 1.2, 1, 0, -0.2, 2.4], [6.5, 0.6, 0.3, 0.3, 0, -0.3, 2]]), { color: 0xd5d6da, panel: 3 }, { segU: 32, segV: 28 })
    const ARM = 8, R = 4.6 // 腕の先端（x, z の絶対値）とローター半径
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      drone.cyl([sx * 1.6, 0.5, sz * 1.6], [sx * ARM, 0.9, sz * ARM], 0.45, 0.35, true)
      drone.cyl([sx * ARM, -0.3, sz * ARM], [sx * ARM, 1.6, sz * ARM], 0.85, 0.75)
      drone.cyl([sx * ARM, 1.6, sz * ARM], [sx * ARM, 1.9, sz * ARM], 0.3, 0.3) // ローター軸
      drone.cyl([sx * 2.2, -1, sz * 1.8], [sx * 2.6, -2.8, sz * 2.4], 0.18) // 脚
    }
    for (const sz of [-1, 1]) drone.cyl([-4, -2.9, sz * 2.4], [4.4, -2.9, sz * 2.4], 0.22, 0.22, true) // 着陸そり
    drone.sphere(4.2, -1.3, 0, 0.8, false) // 機首下のセンサー
    drone.box(-0.5, -1.6, 0, 4, 0.6, 2.6) // 胴体下の荷台
    drone.finish()
    drone.su.uShMat.value.makeTranslation(9, 9, 9)
    this.catalog.push({ file: 'drone', name: '4 ローターのドローン', ship: drone })
    // ローターは別部品にして毎フレーム回す。羽根 2 枚 + 回転の残像の円盤
    const rotor = new Ship('rotor', 7, R)
    rotor.box(0, 0, 0, R * 2, 0.07, 0.55, [0, 0, 0.06])
    rotor.cyl([0, -0.15, 0], [0, 0.2, 0], 0.35)
    rotor.finish()
    rotor.su.uShMat.value.makeTranslation(9, 9, 9)
    const blur = new THREE.Mesh(new THREE.CircleGeometry(R, 40).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x30343a, transparent: true, opacity: 0.18, depthWrite: false, side: THREE.DoubleSide }))
    rotor.group.add(blur)
    const dots = [0xffffff, 0xff4030]
    for (let i = 0; i < 11; i++) {
      const isDrone = i % 4 >= 2 // 11 機のうち 5 機
      const o = new THREE.Group(), rot: THREE.Object3D[] = []
      const b = (isDrone ? drone : proto).group.clone()
      b.rotation.y = -Math.PI / 2 // 船首(+X)を +Z に向ける
      o.add(b)
      if (isDrone) for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
        const r = rotor.group.clone()
        r.position.set(sx * ARM, 1.95, sz * ARM)
        r.rotation.y = (sx * sz > 0 ? 0 : 0.8) // 隣り合う羽根の向きをずらす
        r.userData.dir = sx * sz // 対角のローター同士で同じ向きに回す
        b.add(r); rot.push(r)
      }
      dots.forEach((c, k) => {
        const m = new THREE.Sprite(new THREE.SpriteMaterial({ map: dotTex(), color: new THREE.Color(c).multiplyScalar(2.4), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }))
        m.scale.setScalar(k ? 5 : 7)
        if (isDrone) m.position.set(0, k ? 2.2 : -1.3, k ? 0 : 5.2)
        else m.position.set(0, k ? 4 : 0, k ? 0 : 17)
        o.add(m)
      })
      o.scale.setScalar(0.8 + (i % 3) * 0.5)
      this.group.add(o)
      this.shuttles.push({ o, r: 420 + i * 150, h: 840 + (i * 67) % 330, sp: (0.05 + (i % 4) * 0.008) * (i % 2 ? 1 : -1), ph: i * 1.7, cx: 200 + (i % 3) * 260, cz: -900 + (i % 2) * 350, e: 0.55 + (i % 3) * 0.2, rot })
    }
  }
  updateLod(cam: THREE.Vector3, pxRad: number) { this.ships.forEach(s => s.updateLod(cam, pxRad)) }
  small() { return this.ships.flatMap(s => s.small) }
  bake(r: THREE.WebGLRenderer, sun: THREE.Vector3) { this.ships.forEach(s => s.bakeShadow(r, sun)) }
  /** 軌道エレベーターの昇降機の灯り（上り・下り） */
  static traffic() {
    const pos: number[] = [], dir: number[] = [], dat: number[] = [], r = rng(404)
    // 各航路は [始点 x, y, z, 変位 x, y, z]。x は PIER.x を軸に左右反転して使う
    const lanes: [number, number, number, number, number, number][] = [
      // 軌道エレベーターの昇降機（上り・下り）
      [-560, 1300, -16290, 0, 21000, 0], [-220, 22300, -16290, 0, -21000, 0],
    ]
    for (const l of lanes) for (let i = 0; i < 80; i++) {
      pos.push(320 - l[0] + (r() - 0.5) * 120, l[1] + (r() - 0.5) * 90, l[2] + (r() - 0.5) * 120); dir.push(-l[3], l[4], l[5]); dat.push(r(), 90 + r() * 60)
    }
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('dir', new THREE.Float32BufferAttribute(dir, 3)); g.setAttribute('dat', new THREE.Float32BufferAttribute(dat, 2))
    const p = new THREE.Points(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: U as Record<string, THREE.IUniform>,
      vertexShader: `attribute vec3 dir; attribute vec2 dat; varying vec3 vC; uniform float uPxH; ${NOISE_GLSL}${ATMOS_GLSL}
        void main(){ float t=fract(dat.x+uTime*dat.y/length(dir)); vec3 w=position+dir*t; vec4 mv=viewMatrix*vec4(w,1.); gl_Position=projectionMatrix*mv;
          float s=16.*projectionMatrix[1][1]*uPxH*.5/max(-mv.z,1.); gl_PointSize=clamp(s,2.4,5.); vec3 ins; vec3 c=dat.x<.6?vec3(1.,.86,.66):dat.x<.85?vec3(.6,.8,1.):vec3(1.,.3,.16);
          vC=c*fogExt(w,ins)*2.6*min(1.,.35+s/2.4)*smoothstep(0.,.04,t)*smoothstep(1.,.96,t)*(1.-smoothstep(5000.,20000.,w.y)); }`,
      fragmentShader: 'varying vec3 vC; void main(){ float r=length(gl_PointCoord-.5)*2.; gl_FragColor=vec4(vC*exp(-r*r*4.)*step(r,1.),1.); }',
    }))
    p.frustumCulled = false
    p.renderOrder = 11
    return p
  }
  update(t: number, dt: number) {
    for (const f of this.flights) { f.update(dt); f.ship.lounge?.ticker.update(dt, f.stage()) }
    const q = new THREE.Vector3()
    for (const s of this.shuttles) {
      const at = (a: number, v: THREE.Vector3) => v.set(s.cx + Math.cos(a) * s.r, s.h + Math.sin(a * 2 + s.ph) * 45, s.cz + Math.sin(a) * s.r * s.e)
      const a = s.ph + t * s.sp
      at(a, s.o.position)
      s.o.lookAt(at(a + Math.sign(s.sp) * 0.02, q)) // Object3D.lookAt は +Z を目標へ向けるので、少し先の位置を見る
      for (const r of s.rot) r.rotation.y += dt * 31 * r.userData.dir
    }
  }
}
let _dot: THREE.Texture | null = null
function dotTex() {
  if (_dot) return _dot
  const c = document.createElement('canvas')
  c.width = c.height = 64
  const g = c.getContext('2d')!, gr = g.createRadialGradient(32, 32, 0, 32, 32, 32)
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.15, 'rgba(255,255,255,.5)'); gr.addColorStop(0.5, 'rgba(255,255,255,.07)'); gr.addColorStop(1, 'rgba(255,255,255,0)')
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64)
  return (_dot = new THREE.CanvasTexture(c))
}
