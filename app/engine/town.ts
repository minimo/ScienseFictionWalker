import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { patch } from './atmosphere'
import { setFace, type Part } from './buildings'
import { M4, instanced } from './city'
import { floors, wallBays, wallTint, windowAt, type Wall } from './facade'
import { cullers } from './lod'
import { lotWallMaterial, makeLot, type Entry, type Fc as LotFace, type Plants } from './lots'
import { inArcade } from './market'
import { nearestRoad, onStrip, roadGap, segs } from './roads'
import { plantSets, shisaGeometry } from './taketomi'
import { surfaceY } from './terrain'
import { addCollider, blocked, coast, height, inTkVillage, rng } from './world'

// ---- 立体の付属物（近くだけ描く） ----
/** 付属物を付ける建物。lo は壁の下端、hi は足元の地面の一番高い所、fl は 1 階の床、h は hi から壁の上端まで。
 *  ring は多角形の輪郭、side は道に面した外向きの角度、cut は壁の絵（矩形なら 1 つ、多角形なら辺ごと） */
export interface House { x: number; z: number; w: number; d: number; ry: number; lo: number; hi: number; fl: number; h: number; s: [number, number, number, number]; hip: boolean; side?: number; ring?: [number, number][]; cut?: (Part | undefined)[] }
type Kind = 'big' | 'small' | 'ac' | 'tank' | 'rail' | 'vend' | 'wire' | 'stub' | 'hana' | 'shisa' | 'door' | 'gas' | 'dish' | 'wall'
interface Item { m: THREE.Matrix4; c: THREE.Color }

const tinted = (g: THREE.BufferGeometry, c: number) => {
  const q = g.index ? g.toNonIndexed() : g, k = new THREE.Color(c), n = q.attributes.position!.count, a = new Float32Array(n * 3)
  for (let i = 0; i < n; i++) a.set([k.r, k.g, k.b], i * 3)
  q.setAttribute('color', new THREE.BufferAttribute(a, 3))
  q.deleteAttribute('uv')
  return q
}
const bx = (x: number, y: number, z: number, w: number, h: number, d: number, c = 0xffffff) => tinted(new THREE.BoxGeometry(w, h, d).translate(x, y, z), c)
function shapes(): Record<Exclude<Kind, 'vend'>, THREE.BufferGeometry> {
  const box = () => bx(0, 0.5, 0, 1, 1, 1)
  // 室外機（正面は +Z）
  const ac = [bx(0, 0.36, 0, 0.82, 0.6, 0.29), bx(-0.3, 0.03, 0, 0.08, 0.06, 0.34, 0x444444), bx(0.3, 0.03, 0, 0.08, 0.06, 0.34, 0x444444), tinted(new THREE.CircleGeometry(0.235, 20).translate(-0.11, 0.37, 0.147), 0x17191b), bx(0.3, 0.37, 0.147, 0.006, 0.56, 0.004, 0x777777), bx(0.44, 0.25, 0.03, 0.05, 0.22, 0.12, 0xb8b8b4)]
  for (let k = 0; k < 4; k++) ac.push(tinted(new THREE.TorusGeometry(0.06 + k * 0.058, 0.004, 3, 18).translate(-0.11, 0.37, 0.155), 0xb0b2b2))
  for (let k = 0; k < 4; k++) ac.push(tinted(new THREE.BoxGeometry(0.46, 0.008, 0.006).rotateZ(k * 0.785).translate(-0.11, 0.37, 0.156), 0xb0b2b2))
  // 屋上の貯水槽（架台つき）
  const tank = [tinted(new THREE.CylinderGeometry(0.55, 0.55, 1.15, 20).translate(0, 1.2, 0), 0xffffff), tinted(new THREE.CylinderGeometry(0.18, 0.56, 0.14, 20).translate(0, 1.84, 0), 0xf0f0f0), tinted(new THREE.CylinderGeometry(0.16, 0.16, 0.06, 12).translate(0, 1.93, 0), 0x999999), bx(0, 0.6, 0, 1.1, 0.06, 1.1, 0x8a8d8f), bx(0.62, 0.9, 0.2, 0.05, 1.8, 0.05, 0x777a7c)]
  for (const y of [0.85, 1.2, 1.55]) tank.push(tinted(new THREE.TorusGeometry(0.552, 0.014, 4, 20).rotateX(Math.PI / 2).translate(0, y, 0), 0xd0d0d0))
  for (const a of [-1, 1]) for (const b of [-1, 1]) tank.push(bx(a * 0.48, 0.3, b * 0.48, 0.06, 0.6, 0.06, 0x8a8d8f))
  // 手すり（幅 1、高さ 1）
  const rail = [bx(0, 0.98, 0, 1, 0.05, 0.06), bx(0, 0.1, 0, 1, 0.035, 0.035), ...Array.from({ length: 8 }, (_, k) => bx(-0.4375 + k * 0.125, 0.54, 0, 0.018, 0.86, 0.018))]
  // 増築に備えて屋上に残した柱。柱頭のモルタルは錆で汚れ、主筋 8 本が 15〜35 cm ほど少し曲がって突き出る。
  // 柱頭は y = 0.72。柱の下は屋根の中まで 1 m 延ばし、上下に動かして見える高さを変える（伸縮させると鉄筋まで伸びるため）
  const rr = rng(77), stub = [bx(0, -0.14, 0, 0.4, 1.48, 0.4), bx(0, 0.66, 0, 0.4, 0.12, 0.4, 0xa08a78)]
  for (const [a, b] of [[-1, -1], [-1, 1], [1, -1], [1, 1], [0, -1], [0, 1], [-1, 0], [1, 0]] as const) {
    const L = 0.15 + rr() * 0.2
    stub.push(tinted(new THREE.BoxGeometry(0.024, L, 0.024).translate(0, L / 2, 0).rotateX((rr() - 0.5) * 0.3 + b * 0.06).rotateZ((rr() - 0.5) * 0.3 - a * 0.06).translate(a * 0.14, 0.72, b * 0.14), 0x8a4a2e))
  }
  // 花ブロック（透かしの化粧ブロック）の壁。幅 1・高さ 1、升目 4 × 4 にひし形と十字の透かし
  const hana: THREE.BufferGeometry[] = []
  for (let i = 0; i <= 4; i++) hana.push(bx(-0.5 + i * 0.25, 0.5, 0, 0.04, 1, 0.13), bx(0, 0.02 + i * 0.24, 0, 1, 0.04, 0.13))
  for (let i = 0; i < 4; i++) {
    hana.push(bx(-0.375 + i * 0.25, 0.5, 0, 0.018, 1, 0.08), bx(0, 0.14 + i * 0.24, 0, 1, 0.018, 0.08))
    for (let j = 0; j < 4; j++) hana.push(tinted(new THREE.BoxGeometry(0.1, 0.1, 0.1).rotateZ(Math.PI / 4).translate(-0.375 + i * 0.25, 0.14 + j * 0.24, 0), 0xffffff))
  }
  // 玄関の戸（幅 1・高さ 2.2、表は +Z）: 枠、縦目地の戸板、明かり取り、引き手、郵便受け
  const door = [bx(-0.47, 1.1, 0, 0.06, 2.2, 0.14, 0x8f9294), bx(0.47, 1.1, 0, 0.06, 2.2, 0.14, 0x8f9294), bx(0, 2.17, 0, 1, 0.06, 0.14, 0x8f9294), bx(0, 0.02, 0.02, 1, 0.04, 0.18, 0x777a7c), bx(0, 1.09, -0.01, 0.88, 2.1, 0.06)]
  for (let k = 0; k < 5; k++) door.push(bx(-0.352 + k * 0.176, 1.09, 0.022, 0.006, 2.0, 0.004, 0x555555))
  door.push(bx(-0.22, 1.35, 0.024, 0.09, 1.1, 0.006, 0x232a2e), bx(0.36, 1.05, 0.06, 0.025, 0.34, 0.03, 0xc8cacc), bx(0.36, 0.72, 0.025, 0.05, 0.07, 0.012, 0xb0b2b4), bx(0.1, 0.62, 0.025, 0.26, 0.04, 0.01, 0xa0a2a4))
  // プロパンガスのボンベ 2 本と調整器
  const gas: THREE.BufferGeometry[] = []
  for (const q of [-0.2, 0.2]) gas.push(tinted(new THREE.CylinderGeometry(0.17, 0.17, 1.05, 14).translate(q, 0.56, 0), 0xffffff), tinted(new THREE.SphereGeometry(0.17, 14, 6, 0, 6.2832, 0, 1.5708).scale(1, 0.6, 1).translate(q, 1.085, 0), 0xffffff), tinted(new THREE.CylinderGeometry(0.075, 0.09, 0.15, 10).translate(q, 1.24, 0), 0xb8babb), tinted(new THREE.CylinderGeometry(0.175, 0.175, 0.05, 14).translate(q, 0.03, 0), 0x6a6c6e))
  gas.push(bx(0, 1.45, -0.12, 0.2, 0.14, 0.1, 0x9a9c9e), bx(0, 0.75, -0.17, 0.8, 0.03, 0.02, 0x77797b))
  // 衛星放送のアンテナ
  const dish = [tinted(new THREE.SphereGeometry(0.42, 16, 5, 0, 6.2832, 0, 0.55).rotateX(-Math.PI / 2 + 2.6).translate(0, 0.62, 0.08), 0xe4e4e0), bx(0, 0.3, 0, 0.04, 0.6, 0.04, 0x8a8d8f), bx(0, 0.5, 0.22, 0.03, 0.03, 0.4, 0x8a8d8f), bx(0, 0.55, 0.42, 0.07, 0.1, 0.07, 0x55585a)]
  return { door: mergeGeometries(door)!, gas: mergeGeometries(gas)!, dish: mergeGeometries(dish)!, wall: box(), big: box(), small: box(), ac: mergeGeometries(ac)!, tank: mergeGeometries(tank)!, rail: mergeGeometries(rail)!, wire: bx(0, 0, 0.5, 1, 1, 1), stub: mergeGeometries(stub)!, hana: mergeGeometries(hana)!, shisa: tinted(shisaGeometry(), 0xffffff) }
}
/** 自動販売機（絵柄は架空） */
function vending() {
  const c = document.createElement('canvas'); c.width = 256; c.height = 512
  const g = c.getContext('2d')!, r = rng(5)
  g.fillStyle = '#e8e8e6'; g.fillRect(0, 0, 256, 512); g.fillStyle = '#12202c'; g.fillRect(14, 60, 228, 250); g.fillStyle = '#b5442e'; g.fillRect(0, 0, 256, 48)
  g.fillStyle = '#fff'; g.font = '700 26px sans-serif'; g.textAlign = 'center'; g.fillText('つめた〜い 星茶', 128, 34)
  for (let j = 0; j < 3; j++) for (let i = 0; i < 8; i++) {
    const x = 20 + i * 27.5, y = 68 + j * 82
    g.fillStyle = `hsl(${Math.floor(r() * 12) * 30} ${30 + r() * 40}% ${35 + r() * 35}%)`; g.beginPath(); g.roundRect(x + 2, y, 19, 50, 4); g.fill()
    g.fillStyle = 'rgba(255,255,255,.75)'; g.fillRect(x + 4, y + 14, 15, 12); g.fillStyle = '#d8d8d4'; g.fillRect(x, y + 54, 23, 12); g.fillStyle = '#3aa0e0'; g.fillRect(x + 7, y + 58, 9, 5)
  }
  g.fillStyle = '#c9c9c6'; g.fillRect(14, 322, 228, 60); g.fillStyle = '#222'; g.fillRect(196, 332, 30, 8); g.fillRect(190, 350, 42, 24); g.fillStyle = '#16181a'; g.fillRect(40, 410, 150, 54); g.strokeStyle = '#8a8a88'; g.lineWidth = 4; g.strokeRect(40, 410, 150, 54)
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8
  const geo = new THREE.BoxGeometry(1, 1.83, 0.72).translate(0, 0.915, 0), uv = geo.attributes.uv!
  for (let i = 0; i < uv.count; i++) if (Math.floor(i / 4) !== 4) uv.setXY(i, 0.5, 0.02) // 正面（+Z）以外は無地
  return { geo, mat: patch(new THREE.MeshStandardMaterial({ map: t, roughness: 0.4 }), { key: 'vend', lamps: true, emis: 'totalEmissiveRadiance+=sampledDiffuseColor.rgb*step(.39,vMapUv.y)*step(vMapUv.y,.89)*mix(.12,1.1,uNight);' }) }
}

export function makeDetails(houses: House[], lamps: { x: number; z: number }[]) {
  const g = new THREE.Group(), r = rng(9021), CELL = 700, cells = new Map<string, Record<Kind, Item[]>>()
  const put = (k: Kind, m: THREE.Matrix4, c: THREE.Color) => {
    const key = `${Math.floor(m.elements[12]! / CELL)},${Math.floor(m.elements[14]! / CELL)}`
    let o = cells.get(key)
    if (!o) cells.set(key, (o = { big: [], small: [], ac: [], tank: [], rail: [], vend: [], wire: [], stub: [], hana: [], shisa: [], door: [], gas: [], dish: [], wall: [] }))
    o[k].push({ m, c })
  }
  const C = (v: number) => new THREE.Color(v), WHITE = C(0xe2e2dd), STEEL = C(0x9a9ea0), DARK = C(0x2a2c2e), CONC = C(0x9c9a93), GLASS = C(0x252c30)
  /** 屋上の貯水槽: 白い FRP、ステンレス、水色の FRP */
  const TANKS = [WHITE, C(0xc3c8cb), C(0xb4c9cf)], CLAY = [C(0x8a3a22), C(0x9a5a3a), C(0x8e8a82), C(0xd8d2c4)]

  /** 庭の植え込み。広い範囲をまとめて間引けるよう区画ごとに分ける */
  const green = new Map<string, Plants>(), greenAt = (x: number, z: number) => { const k = `${Math.floor(x / 900)},${Math.floor(z / 900)}`; let o = green.get(k); if (!o) green.set(k, (o = { hedge: [], flower: [], fukugi: [] })); return o }
  const DOORS = [C(0x4a3324), C(0x6b4a30), C(0x3b3f42), C(0x8d9194), C(0x2f3b3a)], WET = C(0x8b8983)

  for (const b of houses) {
    const { x, z, w, d, ry, lo, hi, h, fl } = b, top = hi + h, y0 = fl, shop = b.s[2] > 0.5, F = floors(top - fl, shop), st = Math.floor(b.s[1] * 5)
    const wc = new THREE.Color().setRGB(...(wallTint(b.s[0]) as unknown as [number, number, number])), trim = r() < 0.5 ? wc : wc.clone().lerp(C(0xffffff), 0.35)
    const ph = 0.3 + r() * 0.6, tk = inTkVillage(x, z) > 0.5
    const c = Math.cos(ry), s = Math.sin(ry)
    /** 建物の局所座標（u = 幅、v = 奥行き） */
    const at = (u: number, v: number): [number, number] => [x + u * c + v * s, z - u * s + v * c]
    const on = (k: Kind, u: number, y: number, v: number, sx: number, sy: number, sz: number, col: THREE.Color, a = 0, rx = 0) => { const [px, pz] = at(u, v); put(k, M4(px, y, pz, sx, sy, sz, ry + a, rx), col) }
    /** 外向きの面。矩形なら 0:+v 1:+u 2:-v 3:-u、多角形なら辺ごと。t は面に沿った位置（外から見て右が正）、o は面から外への距離 */
    const face = (k: number, n: number, cx: number, cz: number, len: number, wall: Wall, part?: Part) => {
      const P = (t: number, o: number): [number, number] => [cx + t * Math.cos(n) + o * Math.sin(n), cz - t * Math.sin(n) + o * Math.cos(n)]
      return { k, n, cx, cz, len, wall, part, P, free: (o: number) => [-0.42, 0, 0.42].every(t => !blocked(...P(t * len, o + 0.25), 0.15)), road: b.side !== undefined && Math.cos(n - b.side) > 0.8, south: -Math.cos(n) }
    }
    const faces = b.ring
      ? b.ring.flatMap(([ax, az], i) => { const [qx, qz] = b.ring![(i + 1) % b.ring!.length]!, L = Math.hypot(qx - ax, qz - az); return L > 0.3 ? [face(i, Math.atan2(qz - az, -(qx - ax)), (ax + qx) / 2, (az + qz) / 2, L, { face: 3, salt: i, len: L }, b.cut?.[i])] : [] })
      : [0, 1, 2, 3].map(k => { const n = ry + (k * Math.PI) / 2, side = k % 2 === 1, dep = (side ? w : d) / 2, len = side ? d : w; return face(k, n, x + dep * Math.sin(n), z + dep * Math.cos(n), len, { face: [3, 1, 4, 2][k]!, salt: 0, len }, b.cut?.[0]) })
    if (!faces.length) continue
    type Fc = (typeof faces)[number]
    const onF = (f: Fc, k: Kind, t: number, y: number, o: number, sx: number, sy: number, sz: number, col: THREE.Color) => { const [px, pz] = f.P(t, o); put(k, M4(px, y, pz, sx, sy, sz, f.n), col) }
    if (b.ring && shop) { // 多角形の店は、道に一番近い長い辺を表にする
      const q = nearestRoad(x, z, 30, 3)
      if (q) { const f = [...faces].sort((a, e) => (e.len + 6) * (Math.sin(e.n) * q.dx + Math.cos(e.n) * q.dz) - (a.len + 6) * (Math.sin(a.n) * q.dx + Math.cos(a.n) * q.dz))[0]; if (f && Math.sin(f.n) * q.dx + Math.cos(f.n) * q.dz > 0) f.road = true }
    }
    const front = faces.find(f => f.road)

    // ---- 足元 ----
    // 犬走り: 建物を囲むコンクリートの土間。斜面では低い側の擁壁になる
    const apron = !tk && Math.max(w, d) < 60 && faces.length < 14
    if (apron) for (const f of faces) {
      if (f.len < 1 || !f.free(0.4) || [-0.5, 0, 0.5].some(t => roadGap(...f.P(t * f.len, 0.6)) < 0.15)) continue
      onF(f, 'big', 0, lo, 0.27, f.len + (b.ring ? 0.1 : 1.08), hi + 0.045 - lo, 0.54, WET)
      if (hi - lo > 1.1) addCollider(...f.P(0, 0.27), f.len, 0.54, f.n)
    }
    // 玄関: 道に近く、出入りする地面との段差が小さい面の柱間に戸を立て、庇と階段を付ける
    let entry: Entry | undefined, doorF: Fc | undefined, doorBay = -1, bal: Fc | undefined
    if (!shop && !tk && h > 2.6) {
      const q = nearestRoad(x, z, 45, 4), ql = q ? Math.hypot(q.dx, q.dz) || 1 : 1
      const score = (f: Fc) => (q ? ((Math.sin(f.n) * q.dx + Math.cos(f.n) * q.dz) / ql) * 2.4 : 0) + f.south * 0.5 + Math.min(f.len, 14) * 0.05 - Math.max(0, fl - surfaceY(...f.P(0, 1.2)) - 0.6) * 1.3
      doorF = faces.filter(f => f.len > 2.2 && f.free(1.1)).sort((p, e) => score(e) - score(p))[0]
      if (doorF) {
        const B = wallBays(b.s, doorF.wall)
        doorBay = B.n < 3 ? Math.floor(r() * B.n) : 1 + Math.floor(r() * (B.n - 2))
        const t = doorF.len / 2 - (doorBay + 0.5) * B.w, gy = surfaceY(...doorF.P(t, 1.6)), rise = Math.max(0.1, fl - gy), dc = DOORS[Math.floor(r() * DOORS.length)]!
        onF(doorF, 'door', t, fl, 0.03, 1, 1, 1, dc)
        // 踊り場と階段。蹴上げ 18 cm・踏み面 28 cm
        const land = 1.05, n = Math.max(0, Math.min(16, Math.round(rise / 0.18) - 1)), sw = 1.5 + r() * 0.5
        onF(doorF, 'big', t, Math.min(gy, hi) - 0.5, land / 2, sw, fl - 0.03 - Math.min(gy, hi) + 0.5, land, CONC)
        let run = land
        for (let i = 1; i <= n; i++) { if (blocked(...doorF.P(t, land + i * 0.28), 0.2)) break; const y = fl - 0.03 - (i * rise) / (n + 1); onF(doorF, 'big', t, gy - 0.5, land + (i - 0.5) * 0.28, sw, y - gy + 0.5, 0.281, CONC); run = land + i * 0.28 }
        addCollider(...doorF.P(t, run / 2), sw, run, doorF.n)
        if (n > 4) for (const e of [-1, 1]) onF(doorF, 'small', t + e * (sw / 2 - 0.05), fl, 0.95, 0.04, 0.95, 0.04, STEEL)
        const cw = Math.min(B.w - 0.2, 1.7 + r() * 0.6)
        if (r() < 0.85) onF(doorF, 'big', t, fl + 2.32, 0.5, cw, 0.11, 1, trim)
        onF(doorF, 'small', t - 0.72, fl + 1.75, 0.06, 0.12, 0.2, 0.1, C(0xd8d2be)); onF(doorF, 'small', t + 0.72, fl + 1.2, 0.025, 0.1, 0.15, 0.03, DARK) // 玄関灯、呼び鈴
        // 電力量計と引き込みの配管
        const mt = t + (t > 0 ? -1 : 1) * Math.min(1.35, doorF.len / 2 - 0.3)
        if (Math.abs(mt) < doorF.len / 2 - 0.2) { onF(doorF, 'small', mt, fl + 1.55, 0.08, 0.2, 0.32, 0.12, C(0xb9bab6)); onF(doorF, 'small', mt, fl + 1.87, 0.03, 0.035, Math.max(0.3, top - fl - 2), 0.035, STEEL) }
        entry = { k: doorF.k, t, run }
      }
    }
    if (shop && front && front.free(0.5)) for (const t of [0]) { // 店先の踏み段
      const gy = Math.min(...[-0.45, 0, 0.45].map(q => surfaceY(...front.P(q * front.len, 0.4))))
      if (roadGap(...front.P(t, 0.55)) > 0.5) onF(front, 'big', t, gy - 0.4, 0.26, front.len - 0.1, fl - 0.02 - gy + 0.4, 0.52, WET)
    }
    // 増築待ちの家: 平屋や 2 階建ての鉄筋コンクリートの家は、上に階を足せるよう屋上に柱と鉄筋を残す（石垣島・沖縄に多い）。
    // 屋上は縁を少し立ち上げるだけ。花ブロックの家は表の面の手すり壁を透かしにする
    const flat = !b.hip && !b.ring && Math.min(w, d) > 4
    const stubby = flat && h < 7.6 && Math.max(w, d) < 26 && r() < (shop ? 0.3 : 0.58)
    const hanaF = flat && !stubby && r() < 0.22 ? (front ?? faces[Math.floor(r() * 4)]!) : undefined
    const lip = stubby ? 0.1 + 0.14 * r() : hanaF ? 1 : ph
    if (b.ring) { for (const f of faces) onF(f, 'big', 0, top - 0.12, 0, f.len + 0.1, ph + 0.12, 0.2, trim) }
    else if (!b.hip && Math.min(w, d) > 2) {
      for (const f of faces) {
        if (f !== hanaF) { onF(f, 'big', 0, top - 0.14, -0.07, f.len + 0.06, lip + 0.14, 0.2, trim); continue }
        const L = f.len - 0.3, n = Math.max(1, Math.round(L))
        onF(f, 'big', 0, top - 0.14, -0.07, f.len + 0.06, 0.4, 0.2, trim); onF(f, 'big', 0, top + 0.94, -0.07, f.len + 0.06, 0.08, 0.24, trim)
        for (let i = 0; i < n; i++) onF(f, 'hana', -L / 2 + ((i + 0.5) * L) / n, top + 0.26, -0.07, L / n, 0.68, 1, wc)
        for (const q of [-1, 1]) onF(f, 'big', q * (L / 2 + 0.06), top + 0.26, -0.07, 0.15, 0.68, 0.2, trim)
      }
      if (!stubby && !hanaF && r() < 0.5) for (const f of faces) onF(f, 'small', 0, top + ph, -0.07, f.len + 0.12, 0.05, 0.28, STEEL)
    }
    // シーサー: 赤瓦の家は表の屋根の中ほどに、陸屋根の家はときどき表の手すり壁の両端に一対
    if (b.hip && !tk && r() < 0.65) {
      const f = front ?? faces[r() < 0.5 ? 0 : 2]!, dep = ((f.k % 2 ? w : d) + 1.2) / 2, t = 0.55
      onF(f, 'shisa', 0, top + Math.min(w, d) * 0.27 * t - 0.05, dep * (1 - t) - (f.k % 2 ? w : d) / 2, 1, 1, 1, CLAY[Math.floor(r() * 3)]!)
    } else if (flat && !stubby && front && r() < 0.15) for (const q of [-1, 1]) onF(front, 'shisa', q * (front.len / 2 - 0.3), top + lip, -0.07, 0.9, 0.9, 0.9, CLAY[Math.floor(r() * 4)]!)
    // 各階を回る庇
    const tall = F.n + (shop ? 1 : 0), ringed = !b.ring && st !== 1 && st !== 3 && r() < 0.42 && faces.every(f => f.free(0.5))
    if (ringed) {
      const e = 0.7 + r() * 0.5
      for (let k = 1; k <= F.n; k++) { const y = y0 + F.g0 + k * F.f; if (k < F.n || !b.hip) on('big', 0, y - 0.16, 0, w + e, 0.13, d + e, trim) }
      if (shop && F.n) on('big', 0, y0 + F.g0 - 0.1, 0, w + e, 0.13, d + e, trim)
    }
    // ベランダ
    if (tall > 1 && F.n && st !== 1 && st !== 3 && r() < (b.ring ? 0.4 : 0.62)) {
      bal = [...faces].sort((p, q) => (q.road ? 1.2 : 0) + q.south + q.len * 0.05 - (p.road ? 1.2 : 0) - p.south - p.len * 0.05).find(f => f.len > 4.5 && f.free(1.05))
      if (bal) {
        const L = bal.len - 0.3, kb = r(), solid = kb < 0.3, block = kb >= 0.3 && kb < 0.55, D = 1.1
        for (let k = shop ? 0 : 1; k < F.n; k++) {
          const y = y0 + F.g0 + k * F.f
          onF(bal, 'big', 0, y - 0.14, D / 2, L, 0.14, D, trim)
          if (block) { // 花ブロックの手すり壁
            const n = Math.max(1, Math.round(L - 0.3)), Li = L - 0.3
            onF(bal, 'big', 0, y, D - 0.06, L, 0.22, 0.14, wc); onF(bal, 'big', 0, y + 0.98, D - 0.06, L + 0.04, 0.08, 0.18, trim)
            for (let i = 0; i < n; i++) onF(bal, 'hana', -Li / 2 + ((i + 0.5) * Li) / n, y + 0.22, D - 0.06, Li / n, 0.76, 1, wc)
            for (const q of [-1, 1]) onF(bal, 'big', q * (L / 2 - 0.08), y, D / 2, 0.16, 0.98, D, wc)
          } else if (solid) { onF(bal, 'big', 0, y, D - 0.06, L, 0.95, 0.12, wc); onF(bal, 'small', 0, y + 1.02, D - 0.06, L, 0.045, 0.06, STEEL); for (const q of [-1, 1]) onF(bal, 'big', q * (L / 2 - 0.06), y, D / 2, 0.12, 0.95, D, wc) }
          else { const n = Math.ceil(L); for (let i = 0; i < n; i++) onF(bal, 'rail', -L / 2 + ((i + 0.5) * L) / n, y, D - 0.06, L / n, 1.08, 1, st === 0 ? DARK : STEEL); for (const q of [-1, 1]) onF(bal, 'big', q * (L / 2 - 0.05), y, D / 2, 0.1, 1.08, D, wc) }
          const u = Math.max(1, Math.round(L / 6.5))
          for (let i = 0; i < u; i++) {
            if (i) onF(bal, 'big', -L / 2 + (i * L) / u, y, D / 2, 0.06, F.f - 0.5, D - 0.15, WHITE)
            if (r() < 0.8) onF(bal, 'ac', -L / 2 + (i * L) / u + 0.75, y, 0.5, 1, 1, 1, WHITE)
            if (r() < 0.6) onF(bal, 'small', -L / 2 + ((i + 0.5) * L) / u, y + F.f - 0.75, D - 0.3, (L / u) * 0.6, 0.03, 0.03, STEEL) // 物干し竿
          }
        }
      }
    }
    // 玄関とベランダの面、小庇のない家を、壁の絵に伝える
    for (const f of b.ring ? faces : faces.slice(0, 1)) if (f.part?.slot) {
      const dr = b.ring ? f === doorF : !!doorF, bl = b.ring ? f === bal : !!bal
      setFace(f.part, dr ? doorF!.wall.face : 0, doorBay, (bl ? bal!.wall.face : 0) + (ringed || tk ? 8 : 0))
    }
    // 窓の上の小庇（影は壁の絵の側で描く）
    if (!ringed && !tk) for (const f of faces) {
      const B = wallBays(b.s, f.wall)
      for (let i = 0; i < Math.min(B.n, 40); i++) for (let k = 0; k < F.n; k++) {
        const ground = k === 0 && !shop
        if (ground && f === doorF && i === doorBay) continue
        const q = windowAt(b.s, f.wall, i, F.f, { ground, balcony: f === bal && !ground })
        if (q?.eave) onF(f, 'small', q.x, y0 + F.g0 + k * F.f + q.y1 + 0.12, 0.2, q.w + 0.4, 0.1, 0.42, trim)
      }
    }
    // ガスボンベ
    if (!shop && !tk && doorF && r() < 0.7) {
      const f = faces.find(e => e !== doorF && e !== bal && !e.road && e.len > 2.5 && e.free(0.4))
      if (f) { const t = (r() < 0.5 ? -1 : 1) * (f.len / 2 - 0.75); onF(f, 'gas', t, apron ? hi + 0.045 : surfaceY(...f.P(t, 0.3)), 0.3, 1, 1, 1, C(0xb4b7b8)) }
    }
    // 縦樋、室外機
    for (const f of faces) if (r() < 0.45 && f !== bal) onF(f, 'small', (r() < 0.5 ? -1 : 1) * (f.len / 2 - 0.25), hi, 0.06, 0.075, top - hi - 0.1, 0.075, r() < 0.5 ? WHITE : trim)
    for (let i = 0; i < (shop ? 1 : 2); i++) {
      const f = faces[Math.floor(r() * faces.length)]!, t = (r() - 0.5) * (f.len - 1.6)
      if (f.road || f === bal || f.len < 3 || r() < 0.25 || (f === doorF && Math.abs(t - entry!.t) < 1.7) || (shop && roadGap(...f.P(0, 3)) < 2)) continue
      const [px, pz] = f.P(t, 0.3), [fx, fz] = f.P(t, 0.85)
      if (blocked(fx, fz, 0.2) || roadGap(px, pz) < 1.2) continue
      const gy = apron ? hi + 0.045 : surfaceY(px, pz)
      onF(f, 'ac', t, gy, 0.3, 1, 1, 1, WHITE)
      onF(f, 'small', t + 0.46, gy + 0.3, 0.05, 0.07, Math.min(2.1, h - 0.8), 0.06, WHITE)
      if (F.n > 1 && r() < 0.4 && !ringed) { const y = y0 + F.g0 + F.f + 0.35; onF(f, 'ac', t, y, 0.26, 1, 1, 1, WHITE); onF(f, 'small', t, y - 0.04, 0.22, 0.8, 0.04, 0.44, STEEL) }
    }
    // 屋上
    if (!b.hip && !b.ring && Math.min(w, d) > 4) {
      const U = w / 2 - 1.7, V = d / 2 - 1.7, big = h > 8 && Math.min(w, d) > 7.5
      const spot = (): [number, number] => [(r() - 0.5) * 2 * U, (r() - 0.5) * 2 * V]
      if (big) {
        const q = r() < 0.5 ? -1 : 1, e = r() < 0.5 ? -1 : 1, u = q * (w / 2 - 1.8), v = e * (d / 2 - 2.3)
        on('big', u, top, v, 3, 2.5, 3.8, wc); on('big', u, top + 2.5, v, 3.4, 0.14, 4.2, trim); on('big', u - q * 1.5, top + 0.1, v, 0.06, 1.95, 0.85, STEEL)
        if (r() < 0.7) { on('tank', u, top + 2.6, v, 1.1, 1, 1.1, WHITE) }
        const n = 1 + Math.floor(r() * 5)
        for (let i = 0; i < n; i++) on('ac', -q * (w / 2 - 1.3), top, -e * (d / 2 - 1.3 - i * 1.05), 1.1, 1.5, 1.2, WHITE, (q * Math.PI) / 2)
        if (r() < 0.6) { on('big', -q * 0.6, top + 0.25, -e * (d / 2 - 2.2), 2.2, 1.5, 1.6, C(0xd9d6c4)); on('big', -q * 0.6, top, -e * (d / 2 - 2.2), 2.3, 0.25, 1.7, CONC) }
        on('small', u, top + 2.6, v + e * 1.2, 0.05, 3.4, 0.05, STEEL); for (const k of [0, 1, 2, 3]) on('small', u, top + 5 + k * 0.22, v + e * 1.2, 0.9 - k * 0.12, 0.02, 0.02, STEEL)
      } else {
        /** 先に置いたものと重ならない場所 */
        const used: [number, number, number][] = [], free = (u: number, v: number, R: number) => used.every(([p, q, e]) => Math.hypot(u - p, v - q) > R + e)
        const place = (R: number): [number, number] | null => { for (let k = 0; k < 6; k++) { const [u, v] = spot(); if (free(u, v, R)) { used.push([u, v, R]); return [u, v] } } return null }
        // 半分だけ上の階を増築した家（増築した側の上に貯水槽）。残りの半分に柱
        const half = stubby && Math.max(w, d) > 8.5 && r() < 0.2, longU = w >= d, A = longU ? w : d, B = longU ? d : w
        const ab = (a: number, b: number): [number, number] => (longU ? [a, b] : [b, a])
        const blk = (a: number, b: number, y: number, sa: number, sy: number, sb: number, col: THREE.Color) => { const [u, v] = ab(a, b), [su, sv] = ab(sa, sb); on('big', u, y, v, su, sy, sv, col) }
        if (half) {
          const H = 2.85, a0 = -A / 4
          blk(a0, 0, top, A / 2, H, B, wc); blk(a0, 0, top + H - 0.1, A / 2 + 0.16, 0.38, B + 0.16, trim)
          for (const e of [-1, 1]) blk(a0, e * (B / 2 + 0.03), top + 0.95, Math.min(1.8, A / 2 - 1.2), 1.15, 0.06, GLASS) // 窓
          blk(-A / 2 - 0.03, 0, top + 0.95, 0.06, 1.15, Math.min(1.8, B - 1.4), GLASS)
          blk(0.03, B / 2 - 1.1, top, 0.06, 2.05, 0.85, C(0x5a4a3c)) // 屋上へ出る戸
          if (r() < 0.85) { const [u, v] = ab(a0 + (r() - 0.5) * (A / 2 - 2.5), (r() - 0.5) * (B - 2.5)); on('tank', u, top + H + 0.28, v, 1, 1, 1, TANKS[Math.floor(r() * 3)]!) }
          
        } else if (h > 5.2 && Math.min(w, d) > 6.5 && r() < 0.4) {
          // 屋上へ上がる階段室（その上に貯水槽を載せることが多い）
          const q = r() < 0.5 ? -1 : 1, e = r() < 0.5 ? -1 : 1, u = q * (w / 2 - 1.45), v = e * (d / 2 - 1.3), H = 2.45
          on('big', u, top, v, 2.5, H, 2.2, wc); on('big', u, top + H, v, 2.8, 0.14, 2.5, trim)
          on('big', u - q * 1.27, top, v - e * 0.2, 0.05, 2.05, 0.85, C(0x6a6058))
          if (r() < 0.6) on('tank', u, top + H + 0.14, v, 1, 1, 1, TANKS[Math.floor(r() * 3)]!)
          used.push([u, v, 1.9])
        }
        if (stubby) {
          const nu = Math.max(1, Math.round(w / 4.3)), nv = Math.max(1, Math.round(d / 4.3)), sy = 0.6 + r() * 0.55, col = CONC.clone().lerp(WHITE, r() * 0.5)
          for (let i = 0; i <= nu; i++) for (let j = 0; j <= nv; j++) {
            if (i > 0 && i < nu && j > 0 && j < nv && (nu > 2 || nv > 2)) continue
            const u = -w / 2 + 0.25 + ((w - 0.5) * i) / nu, v = -d / 2 + 0.25 + ((d - 0.5) * j) / nv
            if (half && (longU ? u : v) < 0.35) continue
            if (!free(u, v, 0.3)) continue
            on('stub', u, top - 0.72 + sy + 0.08 * r(), v, 1, 1, 1, col, Math.floor(r() * 4) * (Math.PI / 2))
          }
        }
        if (half) { const [u, v] = ab(-A / 4, 0); used.push([u, v, A / 4 + B / 4 + 0.6]) } // 柱を立ててから、増築した側をふさぐ
        // 貯水槽: ほとんどの家の屋上にあり、2 基並べる家もある
        for (let k = 0; k < (r() < 0.3 ? 2 : 1); k++) if (r() < (half ? 0.2 : 0.82)) { const p = place(0.85); if (p) on('tank', p[0], top, p[1], 1, 1, 1, TANKS[Math.floor(r() * 3)]!) }
        if (r() < 0.22) { const [u, v] = place(1.3) ?? spot(), a = -ry + Math.PI; on('big', u, top + 0.35, v, 2, 0.07, 1.2, C(0x151d2b), a, 0.35); on('small', u, top, v, 1.8, 0.4, 0.06, STEEL, a); const [px, pz] = at(u, v); put('big', M4(px, top + 0.75, pz + 0.62, 2.1, 0.4, 0.4, Math.PI), WHITE) } // 太陽熱温水器
        if (r() < 0.3) { const [u, v] = spot(); on('dish', u, top, v, 1, 1, 1, WHITE, -ry + Math.PI * 1.22) }
        if (r() < 0.45) { const [u, v] = spot(); on('small', u, top, v, 0.04, 2.6, 0.04, STEEL); for (const k of [0, 1, 2]) on('small', u, top + 2 + k * 0.2, v, 0.8 - k * 0.14, 0.018, 0.018, STEEL) }
        if (r() < 0.35) { const [u, v] = spot(); for (const q of [-1, 1]) on('small', u + q * 1.3, top, v, 0.05, 1.7, 0.05, STEEL); on('small', u, top + 1.6, v, 2.6, 0.03, 0.03, STEEL) }
      }
    }
    // 店先
    if (shop && front) {
      if (r() < 0.3) {
        const t = (r() < 0.5 ? -1 : 1) * (front.len / 2 - 0.65), [px, pz] = front.P(t, 0.95)
        if (front.len > 3 && roadGap(px, pz) > 0.9 && !blocked(...front.P(t, 1.3), 0.3)) { onF(front, 'vend', t, surfaceY(px, pz), 0.95, 1, 1, 1, C(0xffffff)); addCollider(px, pz, 1, 0.75, front.n) }
      }
      for (let i = 0; i < 3; i++) if (r() < 0.4) {
        const t = (r() - 0.5) * (front.len - 1), [px, pz] = front.P(t, 0.72), gy = surfaceY(px, pz)
        if (roadGap(px, pz) < 0.7 || blocked(...front.P(t, 1), 0.2)) continue
        onF(front, 'small', t, gy, 0.72, 0.6, 0.3, 0.26, C(0x7a4630)); for (let q = 0; q < 5; q++) onF(front, 'small', t - 0.22 + q * 0.11, gy + 0.28, 0.7 + (q % 2) * 0.05, 0.09, 0.15 + r() * 0.25, 0.09, C([0x2f5a26, 0x3d6b2c, 0x8a2f4c][q % 3]!))
      }
    }
    // 敷地の塀・庭・駐車場
    if (entry && !b.ring && r() < 0.86) makeLot(b, entry, faces as LotFace[], r, put, greenAt(x, z), wc)
  }
  for (const o of green.values()) plantSets(g, o)

  // ---- 電柱と電線（生活道路） ----
  const last = new Map<number, { x: number; y: number; z: number; q: number }>(), up = new THREE.Vector3(0, 1, 0), POLE = C(0x8b8a85)
  const lampNear = new Set(lamps.map(l => `${Math.round(l.x / 4)},${Math.round(l.z / 4)}`))
  for (const s of segs) {
    if (s.type < 2 || s.type > 4) continue
    const ux = (s.bx - s.ax) / s.len, uz = (s.bz - s.az) / s.len, gap = 31
    for (let q = Math.ceil(s.u / gap); q * gap < s.u + s.len; q++) {
      const t = q * gap - s.u, sd = s.way % 2 ? 1 : -1, o = s.hw + 0.3, x = s.ax + ux * t + uz * sd * o, z = s.az + uz * t - ux * sd * o
      if (x < -3000 || x > 2300 || z > 3000 || onStrip(x, z) || coast(x, z) < 12 || inArcade(x, z)) continue
      if (!nearHouse(x, z) || blocked(x, z, 0.4) || roadGap(x, z) < 0.15 || lampNear.has(`${Math.round(x / 4)},${Math.round(z / 4)}`)) continue
      const y = height(x, z), a = Math.atan2(ux, uz)
      put('big', M4(x, y, z, 0.28, 9.6, 0.28, a), POLE); addCollider(x, z, 0.3, 0.3, a)
      put('small', M4(x, y + 0.6, z, 0.3, 1.2, 0.3, a), C(0xc9a431)) // 足元の標識板
      for (const h of [9.1, 8.2]) put('small', M4(x, y + h, z, 1.5, 0.08, 0.08, a), STEEL)
      for (const h of [9.18, 8.28]) for (const k of [-0.65, 0, 0.65]) put('small', M4(x + uz * k, y + h, z - ux * k, 0.07, 0.16, 0.07, a), WHITE)
      if (q % 3 === 0) put('tank', M4(x - ux * 0.05 + uz * 0.4, y + 6.2, z - uz * 0.05 - ux * 0.4, 0.42, 0.75, 0.42, a), C(0xb9bcbc))
      const p = last.get(s.way)
      last.set(s.way, { x, y, z, q })
      if (!p || q - p.q > 1) continue
      const N = 6
      const wires: [number, number, number][] = [[9.34, -0.65, 0.017], [9.34, 0, 0.017], [9.34, 0.65, 0.017], [8.44, -0.65, 0.017], [8.44, 0.65, 0.017], [6.6, 0.16, 0.036], [6.1, 0.16, 0.028]]
      for (const [h, k, th] of wires) {
        const P = (f: number) => new THREE.Vector3(p.x + (x - p.x) * f + uz * k, p.y + (y - p.y) * f + h - 4 * f * (1 - f) * (0.35 + (h < 8 ? 0.25 : 0)), p.z + (z - p.z) * f - ux * k)
        for (let i = 0; i < N; i++) {
          const A = P(i / N), B = P((i + 1) / N), dir = B.clone().sub(A), len = dir.length()
          put('wire', new THREE.Matrix4().lookAt(dir, new THREE.Vector3(), up).scale(new THREE.Vector3(th, th, len)).setPosition(A), DARK)
        }
      }
    }
  }

  const geo = shapes(), V = vending()
  const mat = patch(new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.82 }), { key: 'detail', lamps: true, color: `{ float u=vWP.x*.8+vWP.z, s=vn(vec2(u*7.,vWP.y*.5))*.55+vn(vec2(u*23.,vWP.y*.9))*.45, m=vn(vWP.xz*1.9+vWP.y*1.3); // 雨だれの筋と、まだらの黒ずみ
    diffuseColor.rgb*=(.88+.14*m)*(.95+.1*vn(vWP.xz*13.+vWP.y*11.)); diffuseColor.rgb=mix(diffuseColor.rgb,diffuseColor.rgb*vec3(.38,.375,.34),smoothstep(.5,.85,s*.75+m*.25)*.62); }` }), wallMat = lotWallMaterial()
  const FAR: Record<Kind, number> = { big: 360, small: 110, ac: 130, tank: 320, rail: 170, vend: 260, wire: 150, stub: 280, hana: 140, shisa: 110, door: 170, gas: 90, dish: 120, wall: 420 }
  for (const o of cells.values()) for (const k of Object.keys(FAR) as Kind[]) {
    const l = o[k]
    if (!l.length) continue
    // 影が届くのは近くだけなので、影を落とす組と落とさない組に分ける
    const cast = k === 'big' || k === 'tank' || k === 'stub' || k === 'wall'
    let first: ReturnType<typeof cullers.add> | undefined
    for (const [a, b] of cast ? [[0, 130], [130, FAR[k]]] as const : [[0, FAR[k]]] as const) {
      const im = instanced(k === 'vend' ? V.geo : geo[k], k === 'vend' ? V.mat : k === 'wall' ? wallMat : mat, l.map(q => q.m), cast && !a)
      im.receiveShadow = true
      l.forEach((q, i) => im.setColorAt(i, q.c))
      im.frustumCulled = false
      first = cullers.add(im, b, false, a, first)
      g.add(im)
    }
  }
  return g

  /** 建物が近くにある場所だけ電柱を立てる */
  function nearHouse(x: number, z: number) {
    for (let a = 0; a < 8; a++) if (blocked(x + Math.cos(a * 0.785) * 7, z + Math.sin(a * 0.785) * 7, 3)) return true
    return false
  }
}
