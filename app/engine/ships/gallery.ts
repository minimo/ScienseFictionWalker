import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { patch } from '../atmosphere'
import { M4, glowMat } from '../city'
import { Kit, textTexture } from '../landmarks'
import { Crowd } from '../people'
import { rng } from '../world'
import { MeshBVH } from 'three-mesh-bvh'
import type { Cut, Ship } from './kit'
import { TAGS, Ticker, mountRoom, shellOf } from './lounge'

/**
 * LN-003 のグランドギャラリー: 弓なりの背の下を船首から船尾へ通る長い筒の空間。
 * 床は中央が最も高い段々のテラスで、大階段でつながり、全体がゆるい弧を描く。筒は肋骨のようなアーチ（リブ）が並び、
 * その間の内面は船外カメラの映像を映すディスプレイという設定（中にいる間は船体を描かない）。
 * c は部屋の原点（中央テラスの床）の船の座標。部屋の中は m 単位で、船首が -X
 */
export const GALLERY = { c: [0, 196, 0] as [number, number, number] }

/** 床の弧: 中央 u = 0 で 0、テラスの中心 u = ±128 で -16 m */
const K = 16 / 128 ** 2
const arc = (u: number) => -K * u * u
/** 筒の軸は床の弧の 10 m 上、半径 R。床（デッキ）の幅は ±HW */
const R = 30, AX = 10, HW = 20, END = 144
/**
 * 船首側の格納庫（乗船口）: 船を横切る筒の広間。x0〜x1（船首が -X）、両舷の扉は z = ±z、天井 top、甲板の床 deck（部屋の m）。
 * 両舷の外殻の口は広間の断面と同じ角丸の四角（角の半径 r）で、甲板の下の厚み 0.8m も含める
 */
export const HANGAR = { x0: -360, x1: -297, z: 268, top: 38, deck: arc(128), r: 4 }
/** 格納庫の口の切り欠き（船の座標。両舷） */
export const hangarCut = (S: number): Cut => {
  const [cx, cy] = GALLERY.c
  return [cx + HANGAR.x0 / S, cy + (HANGAR.deck - 0.8) / S, cx + HANGAR.x1 / S, cy + HANGAR.top / S, -HANGAR.r / S, 0, 0.15]
}

export function addGallery(s: Ship, room: typeof GALLERY) {
  const rnd = rng(3003), k = new Kit(), parts: THREE.Object3D[] = []
  const B = (m: THREE.Material, x: number, y: number, z: number, w: number, h: number, d: number, ry = 0, geo?: THREE.BufferGeometry) => k.put(m, M4(x, y, z, w, h, d, ry), geo)
  const mesh = (g: THREE.BufferGeometry, m: THREE.Material, cast = true) => { const o = new THREE.Mesh(g, m); o.castShadow = cast; o.receiveShadow = true; parts.push(o); return o }

  const stone = s.roomMat(0xa59d92, 0.75, 0, '{ vec2 q=vOP.xz*uS; vec2 f=abs(fract(q/vec2(1.6,.8))-.5); diffuseColor.rgb*=(.86+.18*vn(q*2.))*(1.-.22*smoothstep(.46,.5,max(f.x,f.y))); }')
  const inlay = s.roomMat(0x6f655b, 0.6, 0, '{ vec2 q=vOP.xz*uS; diffuseColor.rgb*=.85+.2*vn(q*3.); }')
  const steel = s.roomMat(0xb8bcc2, 0.3, 0.8), dark = s.roomMat(0x2b2e33, 0.45, 0.6), wood = s.roomMat(0x94704f, 0.6), white = s.roomMat(0xe6e2da, 0.5)
  const bark = s.roomMat(0x5a4636, 0.9), leaf = s.roomMat(0x4a7440, 0.85), leaf2 = s.roomMat(0x62904a, 0.85), soil = s.roomMat(0x3b3029, 0.95)
  const warm = glowMat(0xffd6a0, 3.5), amber = glowMat(0xffb070, 3), blue = glowMat(0x9db8ff, 2.4)
  const glass = patch(new THREE.MeshStandardMaterial({ color: 0xb4c8d6, roughness: 0.05, metalness: 0.2, transparent: true, opacity: 0.18, depthWrite: false, side: THREE.DoubleSide }), { key: 'dome-glass' })
  const cyl = new THREE.CylinderGeometry(0.5, 0.5, 1, 16), ball = new THREE.SphereGeometry(0.5, 14, 10)

  // ---- 床: 9 段のテラスと、その間の大階段（中央から船首・船尾へ下る） ----
  const level = (i: number) => arc(32 * i)
  /** テラスの平らな区間 [u0, u1, 高さ] と、手すりが沿う床の折れ線 */
  const flats: [number, number, number][] = []
  const line: [number, number][] = []
  const half: { flat: [number, number, number][]; line: [number, number][] }[] = []
  for (const sg of [-1, 1]) {
    const f: [number, number, number][] = [], l: [number, number][] = []
    let from = 0
    for (let j = 0; j < 4; j++) {
      const up = level(j), lo = level(j + 1), rise = up - lo, n = Math.max(2, Math.round(rise / 0.16)), d = 0.38, run = (n - 1) * d
      const a0 = 32 * j + 16 - run / 2
      f.push([from, a0, up])
      // 段: 上の段から順に。下面は下のテラスの床版の下まで
      for (let q = 1; q < n; q++) {
        const top = up - (rise * q) / n, u = a0 + (q - 0.5) * d
        B(stone, sg * u, (top + lo - 0.6) / 2, 0, d, top - lo + 0.6, 2 * HW)
      }
      l.push([a0, up], [a0 + run, lo])
      from = a0 + run
    }
    f.push([from, END, level(4)])
    l.push([END, level(4)])
    half.push({ flat: f, line: l })
  }
  for (const [i, h] of half.entries()) {
    const sg = i ? 1 : -1
    for (const [a, b, y] of h.flat) {
      const u0 = sg * a, u1 = sg * b
      flats.push([Math.min(u0, u1), Math.max(u0, u1), y])
    }
  }
  flats.sort((a, b) => a[0] - b[0])
  // 中央のテラスは両側の半分が 1 枚になるようにまとめる
  const mid = flats.filter(f => f[2] === 0)
  const merged: [number, number, number][] = [...flats.filter(f => f[2] !== 0), [Math.min(...mid.map(f => f[0])), Math.max(...mid.map(f => f[1])), 0]]
  merged.sort((a, b) => a[0] - b[0])
  for (const [u0, u1, y] of merged) {
    B(stone, (u0 + u1) / 2, y - 0.3, 0, u1 - u0 + 0.02, 0.6, 2 * HW)
    B(inlay, (u0 + u1) / 2, y + 0.005, 0, u1 - u0, 0.01, 5) // 中央の通り
  }
  line.push(...half[0]!.line.slice().reverse().map(([u, y]) => [-u, y] as [number, number]), ...half[1]!.line)

  // 船首の半円の展望バルコニー（u < -END、θ: x = sinθ, z = cosθ で -X は π〜2π）
  const yb = level(4)
  mesh(new THREE.CylinderGeometry(HW, HW, 0.6, 72, 1, false, Math.PI, Math.PI).translate(-END, yb - 0.3, 0), stone)
  // 手すりは先端（θ = 3π/2）を格納庫へ渡る橋の幅だけ空ける
  const BW = 6, bg = BW / 2 / (HW - 0.05), tip = Math.PI * 1.5
  for (const [a0, a1] of [[Math.PI, tip - bg], [tip + bg, Math.PI * 2]] as const) {
    mesh(new THREE.CylinderGeometry(HW - 0.05, HW - 0.05, 1.05, 36, 1, true, a0, a1 - a0).translate(-END, yb + 0.525, 0), glass, false).renderOrder = 4
    for (let i = 0; i < 12; i++) {
      const t0 = a0 + ((a1 - a0) * i) / 12, t1 = a0 + ((a1 - a0) * (i + 1)) / 12, tm = (t0 + t1) / 2, r = HW - 0.05
      B(steel, -END + Math.sin(tm) * r, yb + 1.08, Math.cos(tm) * r, 0.1, 0.08, r * (t1 - t0) + 0.02, tm + Math.PI / 2)
      B(steel, -END + Math.sin(t0) * r, yb + 0.525, Math.cos(t0) * r, 0.06, 1.05, 0.06, 0, cyl)
    }
  }
  mesh(new THREE.TorusGeometry(HW - 0.3, 0.06, 6, 72, Math.PI).rotateX(Math.PI / 2).rotateY(-Math.PI / 2).translate(-END, yb - 0.62, 0), amber, false)

  // デッキの下: リブの間に渡した横桁と、中央の竜骨
  const ax = (u: number) => AX + arc(u)
  for (let u = -160; u <= 160; u += 16) {
    const y = Math.abs(u) > END ? yb : merged.find(f => u >= f[0] && u <= f[1])?.[2] ?? arc(u)
    const z = Math.sqrt(R * R - (ax(u) - (y - 1.3)) ** 2)
    if (u >= -END - 18 && u <= END) B(dark, u, y - 1.3, 0, 1.2, 1.4, 2 * z)
  }
  for (const [u0, u1, y] of merged) B(dark, (u0 + u1) / 2, y - 1.6, 0, u1 - u0, 2, 3)

  // ---- 手すり: 床の折れ線に沿ったガラスの腰壁と笠木（階段では傾ける） ----
  const slant = (u0: number, y0: number, u1: number, y1: number, z: number, h: number, t: number, m: THREE.Material, off: number, cast = true) => {
    const g = new THREE.BoxGeometry(u1 - u0, h, t), p = g.attributes.position!, sl = (y1 - y0) / (u1 - u0)
    for (let i = 0; i < p.count; i++) p.setY(i, p.getY(i) + p.getX(i) * sl)
    g.translate((u0 + u1) / 2, (y0 + y1) / 2 + off + h / 2, z)
    g.computeVertexNormals()
    return mesh(g, m, cast)
  }
  for (const sz of [-1, 1]) {
    const z = sz * (HW - 0.05)
    for (let i = 0; i + 1 < line.length; i++) {
      const [u0, y0] = line[i]!, [u1, y1] = line[i + 1]!
      if (u1 - u0 < 0.01) continue
      slant(u0, y0, u1, y1, z, 1.05, 0.04, glass, 0, false).renderOrder = 4
      slant(u0, y0, u1, y1, z, 0.08, 0.1, steel, 1.04)
      slant(u0, y0 - 0.62, u1, y1 - 0.62, sz * (HW + 0.01), 0.06, 0.03, amber, 0, false)
      for (let u = u0; u < u1 - 0.5; u += 2.4) B(steel, u, y0 + ((u - u0) / (u1 - u0)) * (y1 - y0) + 0.525, z, 0.06, 1.05, 0.06, 0, cyl)
    }
  }

  // ---- 筒: リブ（アーチ）と縦の通し材。リブの内側に細い灯り ----
  // 当たり判定は Kit の部品を箱で扱うので、輪は 1 つのメッシュにまとめて判定から外す（頭上にあって触れない）
  const ribs: THREE.BufferGeometry[] = [], ends: THREE.BufferGeometry[] = [], strips: THREE.BufferGeometry[] = []
  for (let u = -176; u <= 176; u += 16) {
    const end = Math.abs(u) === 176
    ;(end ? ends : ribs).push(new THREE.TorusGeometry(R, end ? 0.7 : 0.42, 6, 120).rotateY(Math.PI / 2).translate(u, ax(u), 0))
    if (!end) strips.push(new THREE.TorusGeometry(R - 0.48, 0.07, 4, 120).rotateY(Math.PI / 2).translate(u, ax(u), 0))
  }
  for (const [l, m] of [[ribs, dark], [ends, white], [strips, warm]] as const) mesh(mergeGeometries(l), m, m !== warm).userData.lite = true
  const bars: THREE.BufferGeometry[] = [], q = new THREE.Quaternion(), X = new THREE.Vector3(1, 0, 0)
  for (const a of [0, 0.5, 1, 1.5, -0.5, -1, -1.5].map(t => (t * Math.PI) / 3.2)) {
    for (let u = -176; u < 176; u += 16) {
      const p0 = new THREE.Vector3(u, ax(u) + Math.cos(a) * (R - 0.1), Math.sin(a) * (R - 0.1)), p1 = new THREE.Vector3(u + 16, ax(u + 16) + Math.cos(a) * (R - 0.1), Math.sin(a) * (R - 0.1))
      const d = p1.clone().sub(p0), g = new THREE.BoxGeometry(d.length(), 0.3, 0.3)
      bars.push(g.applyQuaternion(q.setFromUnitVectors(X, d.normalize())).translate((p0.x + p1.x) / 2, (p0.y + p1.y) / 2, (p0.z + p1.z) / 2))
    }
  }
  mesh(mergeGeometries(bars), dark).userData.lite = true

  // ---- 中央の昇降口（乗船するとここに出る） ----
  mesh(new THREE.CylinderGeometry(2.2, 2.2, 3, 40, 1, true).translate(0, 1.5, 0), glass, false).renderOrder = 4
  B(dark, 0, 3.2, 0, 5, 0.4, 5, 0, cyl)
  B(dark, 0, 0.08, 0, 5, 0.16, 5, 0, cyl)
  mesh(new THREE.TorusGeometry(2.5, 0.06, 6, 48).rotateX(Math.PI / 2).translate(0, 3.0, 0), warm, false)
  for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2; B(dark, Math.cos(a) * 2.25, 1.5, Math.sin(a) * 2.25, 0.12, 3, 0.12, 0, cyl) }

  // ---- テラスの設え: 植え込みの木、街灯、外を向いた長椅子 ----
  const tree = (x: number, y: number, z: number) => {
    B(stone, x, y + 0.3, z, 3.2, 0.6, 3.2); B(soil, x, y + 0.61, z, 2.9, 0.02, 2.9)
    const h = 3.5 + rnd() * 2.5
    B(bark, x, y + 0.6 + h / 2, z, 0.42, h, 0.42, 0, cyl)
    for (let j = 0; j < 4; j++) B(j % 2 ? leaf : leaf2, x + (rnd() - 0.5) * 2, y + 0.6 + h + rnd() * 1.4, z + (rnd() - 0.5) * 2, 2.4 + rnd() * 1.4, 2.0 + rnd() * 1.1, 2.4 + rnd() * 1.4, 0, ball)
  }
  const lamp = (x: number, y: number, z: number) => { B(dark, x, y + 1.8, z, 0.12, 3.6, 0.12, 0, cyl); B(warm, x, y + 3.65, z, 0.32, 0.18, 0.32, 0, ball) }
  const bench = (x: number, y: number, z: number, sz: number) => {
    B(wood, x, y + 0.42, z, 2.4, 0.08, 0.5); B(dark, x, y + 0.2, z, 2.2, 0.4, 0.4)
    B(wood, x, y + 0.75, z - sz * 0.3, 2.4, 0.6, 0.08)
  }
  const CAFE = { u: 34, z: -11 }
  const stand: THREE.Matrix4[] = [], photo: THREE.Matrix4[] = []
  for (const [u0, u1, y] of merged) {
    for (let u = u0 + 4; u < u1 - 2.5; u += 12) {
      for (const sz of [-1, 1]) {
        if (Math.abs(u) < 6) continue
        if (sz === Math.sign(CAFE.z) && Math.abs(u - CAFE.u) < 9) continue
        tree(u, y, sz * 11)
        if (u + 6 > u1 - 2) continue
        lamp(u + 6, y, sz * 6.5)
        bench(u + 6, y, sz * 17.2, sz)
      }
    }
  }
  // 階段の両脇の足もと灯
  for (const [i, h] of half.entries()) {
    const sg = i ? 1 : -1
    for (let n = 0; n + 1 < h.line.length; n += 2) {
      const [a, ya] = h.line[n]!, [b, yb2] = h.line[n + 1]!
      for (const sz of [-1, 1]) slant(Math.min(sg * a, sg * b), sg > 0 ? ya : yb2, Math.max(sg * a, sg * b), sg > 0 ? yb2 : ya, sz * (HW - 0.6), 0.04, 0.08, warm, 0.02, false)
    }
  }

  // カフェ（中央の次のテラスの片側）
  {
    const { u: cu, z: cz } = CAFE, y = level(1)
    B(white, cu, y + 3.7, cz, 12, 0.35, 8)
    B(warm, cu, y + 3.5, cz, 9, 0.04, 6)
    for (const [du, dz] of [[-5.5, -3.5], [5.5, -3.5], [-5.5, 3.5], [5.5, 3.5]] as const) B(white, cu + du, y + 1.8, cz + dz, 0.3, 3.6, 0.3)
    B(wood, cu, y + 0.55, cz - 2.6, 7, 1.1, 0.9); B(white, cu, y + 1.13, cz - 2.6, 7.2, 0.06, 1.1)
    for (const [du, dz] of [[-3, 1], [0.5, 2], [3.5, 0.6]] as const) { B(dark, cu + du, y + 0.53, cz + dz, 0.12, 1.05, 0.12, 0, cyl); B(white, cu + du, y + 1.07, cz + dz, 0.9, 0.04, 0.9, 0, cyl) }
    for (const [du, dz, f] of [[-3.6, 1.5, 2.4], [-2.4, 0.6, -0.8], [1.1, 2.6, 2.2], [4, 0, -1]] as const) stand.push(M4(cu + du, y, cz + dz, 1, 0.92 + rnd() * 0.1, 1, f))
  }

  // ---- 船尾の端: 客室区画へ通じる出入口の壁（装飾。扉は開かない） ----
  {
    const y = level(4), wx = END + 0.5, F = END, DW = 6, DH = 4, WH = 10
    B(white, wx, y + WH / 2, -(HW + DW / 2) / 2, 1, WH, HW - DW / 2)
    B(white, wx, y + WH / 2, (HW + DW / 2) / 2, 1, WH, HW - DW / 2)
    B(white, wx, y + (WH + DH) / 2, 0, 1, WH - DH, DW)
    B(amber, wx - 0.51, y + WH - 0.2, 0, 0.04, 0.08, HW * 2)
    for (const sz of [-1, 1]) { B(dark, F - 0.1, y + (DH + 0.1) / 2, sz * (DW / 2 + 0.15), 0.3, DH + 0.1, 0.4); B(dark, wx + 0.1, y + (DH - 0.06) / 2 + 0.01, sz * DW / 4, 0.12, DH - 0.06, DW / 2 - 0.04) }
    B(dark, F - 0.1, y + DH + 0.15, 0, 0.3, 0.4, DW + 0.7)
    B(warm, wx - 0.02, y + DH / 2, 0, 0.03, DH - 0.2, 0.04)
    for (const sz of [-1, 1]) B(blue, F - 0.03, y + 1.3, sz * (DW / 2 + 0.8), 0.04, 0.3, 0.12)
    B(white, F - 1.8, y + DH + 0.6, 0, 3.6, 0.25, DW + 3)
    B(warm, F - 1.8, y + DH + 0.45, 0, 2.6, 0.02, DW + 2)
    B(stone, F + 0.25, y - 0.3, 0, 1.5, 0.6, 2 * HW) // 壁の足もとの床
    for (const sz of [-1, 1]) {
      B(stone, F - 1.4, y + 0.35, sz * 8, 1.6, 0.7, 3)
      for (let i = 0; i < 4; i++) B(i % 2 ? leaf : leaf2, F - 1.4 + (rnd() - 0.5) * 0.9, y + 1.0 + rnd() * 0.5, sz * 8 + (rnd() - 0.5) * 2, 1.0, 0.9, 1.0, 0, ball)
      lamp(F - 5, y, sz * 11)
    }
    parts.push(new THREE.Mesh(new THREE.PlaneGeometry(9, 1.3).rotateY(-Math.PI / 2).translate(F - 0.03, y + 6.6, 0),
      patch(new THREE.MeshBasicMaterial({ map: textTexture('客室区画　CABINS', 1280, 184, '#14171c', '#ffd9a8', 108), color: new THREE.Color(1.5, 1.5, 1.5) }), { key: 'sign' })))
  }

  // ---- 船首側の格納庫: 船を横切る筒。両舷の扉が開閉し、連絡艇は北（-Z）の扉から入って中央の甲板に降り、南の扉から出る ----
  // 壁・天井・扉・口の内張りは船内にいる間も描く（ギャラリーからも、外から口越しにも見える）
  const { x0: HX0, x1: HX1, z: HZ, top: HY } = HANGAR, hc = (HX0 + HX1) / 2, fy = yb
  const wallH = s.roomMat(0x8d939c, 0.55, 0.4, '{ vec2 q=vOP.zy*uS; vec2 f=abs(fract(q/vec2(9.,6.))-.5); diffuseColor.rgb*=(.8+.2*vn(q*.3))*(1.-.3*smoothstep(.46,.5,max(f.x,f.y))); }')
  const doorM = s.roomMat(0xd2ccc6, 0.45, 0.3, '{ vec2 q=vOP.xy*uS; diffuseColor.rgb*=.85+.15*step(.5,fract(q.y/3.)); }'), lightH = glowMat(0xdfe8ff, 2.6)
  const hide = new Set<THREE.Material>([wallH, lightH])
  B(dark, hc, fy - 0.4, 0, HX1 - HX0, 0.8, 2 * HZ) // 着艇甲板
  B(inlay, hc, fy + 0.005, 0, 14, 0.01, 2 * HZ - 4) // 艇の通り道
  mesh(new THREE.RingGeometry(13, 13.4, 64).rotateX(-Math.PI / 2).translate(hc, fy + 0.02, 0), amber, false)
  for (let z = -HZ + 10; z <= HZ - 10; z += 20) for (const du of [-9, 9]) B(blue, hc + du, fy + 0.03, z, 0.5, 0.04, 2.4)
  // 壁と天井。船尾側の壁は橋の口を空ける
  const H = HY - fy
  B(wallH, HX0 - 0.5, fy + H / 2, 0, 1, H, 2 * HZ)
  for (const sg of [-1, 1]) B(wallH, HX1 + 0.5, fy + H / 2, sg * (HZ + BW / 2 + 0.5) / 2, 1, H, HZ - BW / 2 - 0.5)
  B(wallH, HX1 + 0.5, fy + 4.5 + (H - 4.5) / 2, 0, 1, H - 4.5, BW + 1.2)
  B(dark, HX1 + 0.5, fy - 0.4, 0, 1.4, 0.8, BW + 1.2) // 橋の口の敷居
  B(wallH, hc, HY + 0.5, 0, HX1 - HX0 + 2, 1, 2 * HZ)
  for (const du of [-20, 0, 20]) B(lightH, hc + du, HY - 0.1, 0, 1, 0.12, 2 * HZ - 12)
  // 扉: 両舷に 2 枚ずつ。左右へ滑って開く（開き具合は連絡艇が近づくと Tenders が決める）
  const leaves: { o: THREE.Mesh; sg: number }[] = []
  for (const zs of [-1, 1]) for (const sg of [-1, 1]) {
    const w = (HX1 - HX0) / 2 + 0.6, o = new THREE.Mesh(new THREE.BoxGeometry(w, H + 0.6, 1.4).translate(hc + sg * w / 2, fy + H / 2, zs * (HZ + 0.9)), doorM)
    o.castShadow = o.receiveShadow = true
    o.userData.outside = true
    parts.push(o); leaves.push({ o, sg })
  }
  // 口の内張り: 扉の外から外殻の表面まで、切り欠きと同じ角丸の四角の筒でふさぐ（外殻の厚みや裏側が見えないように）。
  // 筒の外の端は外殻の表面の位置を 1 点ずつ求めて合わせる。扉の側は、広間の外形との間を板でふさぐ
  {
    const y0 = fy - 0.8, Rr = HANGAR.r, prof: THREE.Vector2[] = []
    const cs = [[HX1 - Rr, HY - Rr], [HX0 + Rr, HY - Rr], [HX0 + Rr, y0 + Rr], [HX1 - Rr, y0 + Rr]] as const
    cs.forEach(([cx, cy], k) => {
      for (let i = 0; i <= 8; i++) { const a = ((k + i / 8) * Math.PI) / 2; prof.push(new THREE.Vector2(cx + Rr * Math.cos(a), cy + Rr * Math.sin(a))) }
      const a1 = ((k + 1) * Math.PI) / 2, [nx, ny] = cs[(k + 1) % 4]!, p0 = prof[prof.length - 1]!, p1 = new THREE.Vector2(nx + Rr * Math.cos(a1), ny + Rr * Math.sin(a1))
      const n = Math.max(1, Math.round(p0.distanceTo(p1) / 3))
      for (let i = 1; i < n; i++) prof.push(p0.clone().lerp(p1, i / n))
    })
    const S = s.scale, c0 = new THREE.Vector3(...room.c), Z0 = HZ + 1.7, ray = new THREE.Ray()
    const bvhs = s.group.children.filter((o): o is THREE.Mesh => o instanceof THREE.Mesh && !!o.userData.outer).map(o => new MeshBVH(o.geometry, { indirect: true }))
    const lin = s.roomMat(0x7c828b, 0.45, 0.55, '{ vec3 p=vOP*uS; diffuseColor.rgb*=.9+.1*step(.5,fract(p.z/2.4)); }')
    const lite = (g: THREE.BufferGeometry, m: THREE.Material) => { const o = new THREE.Mesh(g, m); o.userData.outside = true; parts.push(o); return o }
    for (const sz of [-1, 1]) {
      const dir = new THREE.Vector3(0, 0, sz)
      const zs = prof.map(p => {
        ray.set(new THREE.Vector3(p.x, p.y, sz * Z0).divideScalar(S).add(c0), dir)
        let best = Infinity
        for (const b of bvhs) { const h = b.raycastFirst(ray, THREE.DoubleSide); if (h) best = Math.min(best, h.distance) }
        return sz * (Number.isFinite(best) ? Z0 + best * S + 0.3 : Z0 + 12)
      })
      const pos: number[] = [], idx: number[] = [], glow: number[] = []
      prof.forEach((p, i) => {
        pos.push(p.x, p.y, sz * Z0, p.x, p.y, zs[i]!)
        const nx = p.x - hc, ny = p.y - (y0 + HY) / 2, l = Math.hypot(nx, ny) || 1
        glow.push(p.x - (nx / l) * 0.02, p.y - (ny / l) * 0.02, zs[i]! - sz * 1.2, p.x - (nx / l) * 0.02, p.y - (ny / l) * 0.02, zs[i]! - sz * 1.6)
      })
      for (let i = 0; i < prof.length; i++) { const a = i * 2, b = ((i + 1) % prof.length) * 2; idx.push(a, b, a + 1, a + 1, b, b + 1) }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals()
      lite(g, lin).receiveShadow = true
      const gg = new THREE.BufferGeometry(); gg.setAttribute('position', new THREE.Float32BufferAttribute(glow, 3)); gg.setIndex(idx.slice())
      lite(gg, amber)
      // 扉の外の板（広間の外形より広い四角から、口を抜いたもの。滑って開いた扉を隠す）
      const plate = new THREE.Shape([new THREE.Vector2(HX0 - 36, y0 - 6), new THREE.Vector2(HX1 + 36, y0 - 6), new THREE.Vector2(HX1 + 36, HY + 6), new THREE.Vector2(HX0 - 36, HY + 6)])
      plate.holes.push(new THREE.Path(prof.slice().reverse()))
      lite(new THREE.ShapeGeometry(plate).translate(0, 0, sz * Z0), lin)
    }
  }
  // 橋の付け根の自動扉: 格納庫の船尾側の壁の口に付け、近づくと左右の壁の中へ引き込む。扉の板は当たり判定なし
  const DA = HX1 + 0.5, AW = BW / 2 + 0.6
  const doors: { o: THREE.Mesh; sg: number }[] = []
  for (const sg of [-1, 1]) {
    const a = new THREE.Mesh(new THREE.BoxGeometry(0.2, 4.5, AW).translate(DA, fy + 2.25, (sg * AW) / 2), doorM)
    a.castShadow = a.receiveShadow = true; a.userData.outside = a.userData.lite = true
    parts.push(a); doors.push({ o: a, sg })
  }
  let dOpen = 0
  // 甲板から展望バルコニーへ渡る橋（床・桁・ガラスの手すり・足もとの灯り）
  {
    const u0 = HX1 + 1, u1 = -END - HW + 0.4, L2 = u1 - u0, uc = (u0 + u1) / 2
    B(stone, uc, fy - 0.25, 0, L2, 0.5, BW)
    B(dark, uc, fy - 1.0, 0, L2 + 2, 1.0, 1.6)
    for (const sg of [-1, 1]) {
      mesh(new THREE.PlaneGeometry(L2, 1.05).translate(uc, fy + 0.525, sg * BW / 2), glass, false).renderOrder = 4
      B(steel, uc, fy + 1.08, sg * BW / 2, L2, 0.08, 0.1)
      B(warm, uc, fy + 0.03, sg * (BW / 2 - 0.2), L2, 0.03, 0.06)
      B(amber, uc, fy - 0.5, sg * (BW / 2 + 0.01), L2, 0.06, 0.03)
      for (let u = u0; u <= u1; u += 2.5) B(steel, u, fy + 0.525, sg * BW / 2, 0.06, 1.05, 0.06, 0, cyl)
    }
  }
  // 甲板で艇を待つ人
  for (const [du, z, f] of [[12, 5, -0.4], [13, 6.2, 2.6], [20, -4, -1.6], [24, 2, 1.2]] as const) stand.push(M4(hc + du, fy, z, 1, 0.92 + rnd() * 0.1, 1, f))

  for (const o of k.build()) { if (hide.has((o as THREE.Mesh).material as THREE.Material)) o.userData.outside = true; parts.push(o) }

  // ---- 乗客: 手すりで外を眺める人、写真を撮る人、テラスで話す人、階段を行く人 ----
  for (const [u0, u1, y] of [...merged, [-END - 14, -END + 0.5, yb] as [number, number, number]]) {
    for (let u = u0 + 2 + rnd() * 6; u < u1 - 1; u += 7 + rnd() * 9) {
      const sz = rnd() < 0.5 ? -1 : 1
      ;(rnd() < 0.25 ? photo : stand).push(M4(u, y, sz * (HW - 1.2 - rnd() * 0.4), 1, 0.92 + rnd() * 0.12, 1, (sz > 0 ? 0 : Math.PI) + (rnd() - 0.5) * 0.6))
    }
    for (let u = u0 + 8; u < u1 - 6; u += 15) {
      if (Math.abs(u) < 5) continue
      const z = (rnd() - 0.5) * 8, b = rnd() * Math.PI * 2
      stand.push(M4(u - Math.sin(b) * 0.45, y, z - Math.cos(b) * 0.45, 1, 0.93, 1, b), M4(u + Math.sin(b) * 0.45, y, z + Math.cos(b) * 0.45, 1, 0.9 + rnd() * 0.1, 1, b + Math.PI))
    }
  }
  // 船首のバルコニーで外を見る人
  for (let i = 0; i < 9; i++) {
    const t = Math.PI + (Math.PI * (i + 0.5 + (rnd() - 0.5) * 0.4)) / 9, r = HW - 1.2
    if (Math.abs(t - tip) < 0.3) continue
    ;(i % 3 === 1 ? photo : stand).push(M4(-END + Math.sin(t) * r, yb, Math.cos(t) * r, 1, 0.92 + rnd() * 0.1, 1, t + (rnd() - 0.5) * 0.4))
  }
  // 出入口の前で待つ人
  for (const [dz, f] of [[-2, 1.3], [1.5, 2.0], [3, 1.7]] as const) stand.push(M4(END - 3 - rnd() * 2, level(4), dz, 1, 0.92 + rnd() * 0.1, 1, f))
  for (const [pose, ms] of [['stand', stand], ['photo', photo]] as const) parts.push(...new Crowd(pose, ms, { env: 0.6, still: true }).group.children)

  // ---- 電光掲示板: 両側の内面に沿って、床の弧に合わせて流れる帯 ----
  const TL = 280, TH = 2.2, N = 140
  const strip = (sz: number, y0: number, y1: number, r: number) => {
    const pos: number[] = [], uv: number[] = [], idx: number[] = []
    let len = 0, prev: [number, number] | null = null
    const us: number[] = []
    for (let i = 0; i <= N; i++) {
      const u = -TL / 2 + (TL * i) / N, y = ax(u)
      if (prev) len += Math.hypot(u - prev[0], y - prev[1])
      prev = [u, y]; us.push(len)
      pos.push(u, y + y0, sz * r, u, y + y1, sz * r)
    }
    // 見る人の右へ u が増えるように: +Z 側の面は -X が右、-Z 側は +X が右
    for (let i = 0; i <= N; i++) { const t = us[i]! / len, w = sz > 0 ? 1 - t : t; uv.push(w, 0, w, 1) }
    for (let i = 0; i < N; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2) }
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx)
    g.computeVertexNormals()
    return g
  }
  const TR = R - 0.9
  const ticker = new Ticker(TL, TH, [-1, 1].map(sz => strip(sz, -TH / 2, TH / 2, TR)), TAGS[3]!, false,
    [-1, 1].flatMap(sz => [strip(sz, -TH / 2 - 0.14, -TH / 2, TR), strip(sz, TH / 2, TH / 2 + 0.14, TR)]))

  // 船体の中なので日は差さない。筒を覆う箱の殻で影だけ落とす
  parts.push(shellOf(new THREE.BoxGeometry(372, 96, 66).translate(0, -5, 0)), shellOf(new THREE.BoxGeometry(220, 76, 2 * HZ + 12).translate((HX0 - 6 - END - HW) / 2, 4, 0)))
  const c0r = new THREE.Vector3(...room.c)
  mountRoom(s, parts, {
    c: room.c, spawn: new THREE.Vector3(-4, 0.05, 0), ticker, name: 'グランドギャラリー',
    tick: (p, inside, dt) => {
      // 自動扉: 立っている位置（部屋の m）が扉から 6m 以内なら開く（1 秒で開閉）
      const q = inside && p ? p.clone().sub(c0r).multiplyScalar(s.scale) : null
      const near = !!q && Math.abs(q.x - DA) < 6 && Math.abs(q.z) < 6 && Math.abs(q.y - fy - 1) < 4
      dOpen = THREE.MathUtils.clamp(dOpen + (near ? dt : -dt), 0, 1)
      for (const d of doors) d.o.position.z = (d.sg * AW * THREE.MathUtils.smootherstep(dOpen, 0, 1)) / s.scale
    },
    has: q => (Math.abs(q.x) < 186 && Math.abs(q.z) < 33 && q.y > -53 && q.y < 43) || (q.x > HX0 - 6 && q.x < -150 && Math.abs(q.z) < HZ + 6 && q.y > -34 && q.y < HY + 6),
  })
  // 連絡艇が着く場所（船の座標）と経路、扉の開閉。艇は北（-Z）の扉から入って甲板に止まり、南の扉から出て船首の前を回って北へ戻る
  const S = s.scale, c0 = new THREE.Vector3(...room.c), stop = new THREE.Vector3(hc, fy, 7.6).divideScalar(S).add(c0), reach = (HZ + 2) / S
  const hp = (dz: number, dy = 0) => stop.clone().add(new THREE.Vector3(0, dy, dz))
  s.hangar = {
    name: '乗船口', stop,
    inn: [hp(-330, 12.5), hp(-200, 7.5), hp(-140), hp(-95), hp(-40)],
    out: [hp(40), hp(95), hp(140), hp(200, 7.5), hp(330, 12.5), ...([[-351, 216, 311], [-618, 216, 0], [-351, 210, -311]] as const).map(a => new THREE.Vector3(...a))],
    inside: q => Math.abs(q.z - stop.z) < reach && Math.abs(q.x - stop.x) < 8 && Math.abs(q.y - stop.y) < 10,
    open: (k) => { for (const { o, sg } of leaves) o.position.x = (sg * k * ((HX1 - HX0) / 2 + 1)) / S },
  }
}
