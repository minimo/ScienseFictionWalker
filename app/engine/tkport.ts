import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { GlowField, patch } from './atmosphere'
import type { P2 } from './buildings'
import { M4, glowMat, hipGeometry, simpleMat, tileMaterial } from './city'
import { FERRY, ferryModel, plankGeo, type Plank } from './ferry'
import { Kit, board, frame, textMat, textTexture } from './landmarks'
import { pierConcrete } from './taketomi'
import { CROWD, DECKS, DOCK, NO_TREES, PARKED, QUAY_RY, STREET_Y, TK_APRON, TK_QUAY, addCollider, height, quaySouth, rng } from './world'

/**
 * 竹富港（竹富東港）: 石垣島から高速船が着く竹富島の玄関口。
 * OSM の岸壁・浮桟橋・駐車場・建物の輪郭と、航空写真で見た配置に合わせる:
 * 北東の岸壁から海へ直角に浮桟橋が出て、高速船はその南西の側に着く。岸壁沿いの屋根付きの通路が、
 * 浮桟橋の渡り橋から入り江の奥の待合所（赤瓦の屋根と白い陸屋根）へ続く。待合所の西が駐車場、南にゆがふ館。
 */

/** エプロン（岸壁の天端）の高さ */
const Y = STREET_Y + 0.02
/** 浮桟橋: 中心、向き（局所 x が岸壁へ向かう長手）、長さ、幅、床の高さ */
const PONT = { x: 6439.3, z: -109.3, ry: 0.6569, len: 39.3, w: 9.8, y: 1.6 }
/** 浮桟橋の岸壁（TK_QUAY の 13 番目の辺）: 入り江の奥の角から北東へ */
const QA = TK_QUAY[13]!, QB = TK_QUAY[14]!, QL = Math.hypot(QB[0] - QA[0], QB[1] - QA[1])
/** その岸壁に沿う局所座標: t = 角から北東へ、n = 陸へ */
const QT: P2 = [(QB[0] - QA[0]) / QL, (QB[1] - QA[1]) / QL], QN: P2 = [QT[1], -QT[0]]
const onQuay = (t: number, n: number): P2 => [QA[0] + QT[0] * t + QN[0] * n, QA[1] + QT[1] * t + QN[1] * n]
/** 待合所（てぃどぅんかりゆし館）: 局所 u = 長手（-u が北の端で、屋根付きの通路につながる）、+v = 西（駐車場と道の側） */
const TERM = { x: 6431, z: -198, ry: 2.25, w: 48.9, d: 23.7 }

const prism = (poly: P2[], y0: number, y1: number) => {
  const s = new THREE.Shape(poly.map(([x, z]) => new THREE.Vector2(x, -z)))
  const g = new THREE.ExtrudeGeometry(s, { depth: y1 - y0, bevelEnabled: false }).rotateX(-Math.PI / 2).translate(0, y0, 0)
  g.deleteAttribute('uv')
  return g.index ? g.toNonIndexed() : g
}
/** 多角形を半平面（a を通り、法線 n の向き）で切る */
const clipHalf = (poly: P2[], a: P2, n: P2) => poly.flatMap((p, i): P2[] => {
  const q = poly[(i + 1) % poly.length]!, fp = (p[0] - a[0]) * n[0] + (p[1] - a[1]) * n[1], fq = (q[0] - a[0]) * n[0] + (q[1] - a[1]) * n[1]
  const out: P2[] = fp >= 0 ? [p] : []
  if (fp >= 0 !== fq >= 0) { const t = fp / (fp - fq); out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]) }
  return out
})
const inPoly = (g: P2[], x: number, z: number) => {
  let c = false
  for (let i = 0, j = g.length - 1; i < g.length; j = i++) {
    const [ax, az] = g[i]!, [bx, bz] = g[j]!
    if (az > z !== bz > z && x < ((bx - ax) * (z - az)) / (bz - az) + ax) c = !c
  }
  return c
}

/** 岸壁: 岸壁の線から陸へ TK_APRON m の帯を海底から立ち上げる（地形はこの床の下で海底へ落としてある）。
 *  岬のように陸が尖る角では隣の辺の陸側で切り、入り江の角では隙間を三角で埋める */
function apronGeometry() {
  const Q = TK_QUAY, W = TK_APRON, parts: THREE.BufferGeometry[] = []
  const dir = (i: number): P2 => { const [ax, az] = Q[i]!, [bx, bz] = Q[i + 1]!, L = Math.hypot(bx - ax, bz - az); return [(bx - ax) / L, (bz - az) / L] }
  const nrm = (i: number): P2 => { const [dx, dz] = dir(i); return [dz, -dx] }
  const convex = (i: number) => { const n = nrm(i - 1), d = dir(i); return n[0] * d[0] + n[1] * d[1] > 0 } // 頂点 i で陸が尖るか
  for (let i = 0; i < Q.length - 1; i++) {
    const [ax, az] = Q[i]!, [bx, bz] = Q[i + 1]!, [nx, nz] = nrm(i)
    let poly: P2[] = [[ax, az], [bx, bz], [bx + nx * W, bz + nz * W], [ax + nx * W, az + nz * W]]
    if (i > 0 && convex(i)) poly = clipHalf(poly, Q[i]!, nrm(i - 1))
    if (i < Q.length - 2 && convex(i + 1)) poly = clipHalf(poly, Q[i + 1]!, nrm(i + 1))
    if (poly.length > 2) parts.push(prism(poly, -6, Y))
    if (i > 0 && !convex(i)) { const [px, pz] = nrm(i - 1); parts.push(prism([[ax, az], [ax + px * W, az + pz * W], [ax + nx * W, az + nz * W]], -6, Y)) }
  }
  return parts
}

/** 待合所・岸壁・浮桟橋など、動かないもの */
export function makeTkPort(glow: GlowField) {
  const g = new THREE.Group(), k = new Kit(), r = rng(4417)
  const con = pierConcrete(), white = simpleMat(0xe8e4da, 0.75), steel = simpleMat(0x9aa0a4, 0.45, 0.4), dark = simpleMat(0x2b2d2f, 0.85), rubber = simpleMat(0x151515, 0.9)
  const tile = tileMaterial(), hip = hipGeometry(), cyl = new THREE.CylinderGeometry(0.5, 0.5, 1, 14), glass = simpleMat(0x1a2a30, 0.1, 0.4)
  const yellow = simpleMat(0xd8a91c, 0.6), blue = simpleMat(0x2c5d8a, 0.5)

  // ---- 岸壁とエプロン ----
  const deck = apronGeometry()
  // 突堤の構内（入り江の奥の角から北西の突端まで）は全面コンクリート
  deck.push(prism([[6376, -230], [6299, -167], [6343, -112], [6425, -175], [6420, -190], [6402, -214]], Y - 0.5, Y))
  const ap = new THREE.Mesh(mergeGeometries(deck)!, con)
  ap.geometry.computeVertexNormals()
  ap.receiveShadow = ap.castShadow = true
  g.add(ap)
  NO_TREES.push({ x: 6360, z: -170, r: 70 })

  // 係船柱と防舷材（高速船や貨物船の着く、突堤の北西の端から浮桟橋の岸壁まで）
  const bitt = mergeGeometries([new THREE.CylinderGeometry(0.2, 0.26, 0.55, 12).translate(0, 0.275, 0), new THREE.CylinderGeometry(0.32, 0.32, 0.12, 12).translate(0, 0.6, 0)])!
  for (let e = 11; e < 14; e++) {
    const [ax, az] = TK_QUAY[e]!, [bx, bz] = TK_QUAY[e + 1]!, L = Math.hypot(bx - ax, bz - az), tx = (bx - ax) / L, tz = (bz - az) / L, ry = Math.atan2(tx, tz)
    for (let t = 6; t < L - 4; t += 6) {
      const x = ax + tx * t, z = az + tz * t
      // 防舷材: 黒いゴムの板を岸壁の面に縦に（局所 z が岸壁に沿う）
      k.put(rubber, M4(x - tz * 0.22, Y - 1.1, z + tx * 0.22, 0.35, 1.9, 0.9, ry))
      if (Math.round(t / 6) % 2 === 0) { k.put(dark, M4(x + tz * 0.9, Y, z - tx * 0.9, 1, 1, 1), bitt); addCollider(x + tz * 0.9, z - tx * 0.9, 0.6, 0.6) }
    }
  }
  // 北東の浅瀬の側は捨石の護岸
  const rock = new THREE.DodecahedronGeometry(1, 0), rocks: THREE.Matrix4[] = []
  const RIP: P2[] = [[6500, -81], [6550, -125], [6617, -67], [6638, -39]]
  for (let e = 0; e < RIP.length - 1; e++) {
    const [ax, az] = RIP[e]!, [bx, bz] = RIP[e + 1]!, L = Math.hypot(bx - ax, bz - az), tx = (bx - ax) / L, tz = (bz - az) / L
    for (let t = 0; t < L; t += 1.1) for (let q = 0; q < 3; q++) {
      const o = -0.5 - q * 1.6 - r() * 1.2, x = ax + tx * t - tz * o + (r() - 0.5), z = az + tz * t + tx * o + (r() - 0.5), s = 0.6 + r() * 0.6
      rocks.push(M4(x, height(x, z) - 0.2 - q * 0.3, z, s * (1 + r() * 0.4), s * 0.75, s, r() * 6.28, r() * 0.6, r() * 0.6))
    }
  }
  const stone = simpleMat(0x8d887d, 0.95, 0, 'tkrip')
  for (const m of rocks) k.put(stone, m, rock)

  // ---- 屋根付きの通路: 浮桟橋の渡り橋の付け根から、岸壁沿いに待合所の北の端まで ----
  const WALK = { t0: 9, t1: 63, n0: 2.2, n1: 6.6, h: 3.1 }
  {
    const ry = Math.atan2(QT[0], QT[1]), mid = (WALK.t0 + WALK.t1) / 2, len = WALK.t1 - WALK.t0, wn = (WALK.n0 + WALK.n1) / 2, ww = WALK.n1 - WALK.n0
    const [cx, cz] = onQuay(mid, wn)
    k.put(white, M4(cx, Y + WALK.h + 0.12, cz, ww + 1.2, 0.18, len + 0.6, ry))
    k.put(simpleMat(0xb9bcbc, 0.5, 0.2), M4(cx, Y + WALK.h + 0.27, cz, ww + 0.9, 0.12, len + 0.3, ry, 0, 0.04)) // 屋根の折板
    for (let t = WALK.t0 + 0.5; t <= WALK.t1; t += 4.5) for (const n of [WALK.n0, WALK.n1]) {
      const [x, z] = onQuay(t, n)
      k.put(white, M4(x, Y + WALK.h / 2, z, 0.18, WALK.h, 0.18, ry)); addCollider(x, z, 0.25, 0.25)
    }
    for (let t = WALK.t0 + 3; t < WALK.t1; t += 9) { const [x, z] = onQuay(t, wn); glow.add(x, Y + WALK.h - 0.1, z, 0xfff1d6, 3.2, 0.9) }
    // 海側の手すり（渡り橋の口は空ける）
    for (let t = WALK.t0; t < WALK.t1 - 6; t += 3) {
      const [x, z] = onQuay(t + 1.5, 0.6)
      k.put(steel, M4(x, Y + 1.05, z, 0.06, 0.06, 3, ry)); k.put(steel, M4(x, Y + 0.55, z, 0.04, 0.04, 3, ry))
      const [px, pz] = onQuay(t, 0.6)
      k.put(steel, M4(px, Y + 0.53, pz, 0.06, 1.06, 0.06, ry))
    }
    const sign = textMat(textTexture('のりば  ←  BOARDING', 1024, 128, '#1d4f9c', '#ffffff', 72))
    const [sx, sz] = onQuay(WALK.t1 - 2, wn)
    board(g, sign, M4(sx, Y + WALK.h - 0.55, sz, 3.6, 0.45, 1, ry + Math.PI))
    board(g, sign, M4(sx, Y + WALK.h - 0.55, sz, 3.6, 0.45, 1, ry))
  }

  // ---- 浮桟橋と渡り橋 ----
  {
    const P = frame(PONT.x, PONT.z, PONT.ry), L = PONT.len, W = PONT.w, PY = PONT.y
    // 台船（コンクリートの函）と床、黄色い縁
    k.put(simpleMat(0x7d7c78, 0.9), P.M(0, PY - 1.45, 0, L, 2.9, W))
    k.put(simpleMat(0x5c5d5b, 0.85), P.M(0, PY - 0.03, 0, L - 0.3, 0.06, W - 0.3))
    for (const s of [-1, 1]) k.put(yellow, P.M(0, PY + 0.01, s * (W / 2 - 0.2), L - 0.4, 0.04, 0.2))
    // 船の着く南西の側（局所 -v）: 防舷材と係船柱。反対の側と沖の端は手すり
    for (let u = -L / 2 + 3; u < L / 2 - 2; u += 4.5) {
      k.put(rubber, P.M(u, PY - 0.7, -W / 2 - 0.25, 1.6, 0.9, 0.5))
    }
    for (const u of [-14, 0, 14]) k.put(dark, P.M(u, PY, -W / 2 + 0.7, 1, 1, 1), bitt)
    for (let u = -L / 2 + 0.3; u < L / 2 - 1; u += 2.6) {
      k.put(steel, P.M(u, PY + 0.55, W / 2 - 0.2, 0.06, 1.1, 0.06)); k.put(steel, P.M(u + 1.3, PY + 1.1, W / 2 - 0.2, 2.6, 0.06, 0.06))
    }
    for (let v = -W / 2 + 0.3; v < W / 2; v += 2.4) { k.put(steel, P.M(-L / 2 + 0.2, PY + 0.55, v, 0.06, 1.1, 0.06)); k.put(steel, P.M(-L / 2 + 0.2, PY + 1.1, v + 1.2, 0.06, 0.06, 2.4)) }
    // 待合の屋根: 白い屋根を細い柱で支える（航空写真で白く見える）
    for (let u = -L / 2 + 4; u <= L / 2 - 4; u += 6.2) for (const v of [-2.6, 2.6]) {
      k.put(white, P.M(u, PY + 1.6, v, 0.16, 3.2, 0.16))
      const [x, z] = P.at(u, v); addCollider(x, z, 0.25, 0.25)
    }
    k.put(white, P.M(0, PY + 3.3, 0, L - 5, 0.16, 7.4)); k.put(simpleMat(0xaeb2b2, 0.55, 0.2), P.M(0, PY + 3.45, 0, L - 5.4, 0.1, 7))
    for (let u = -12; u <= 12; u += 8) { const [x, z] = P.at(u, 0); glow.add(x, PY + 3.1, z, 0xfff1d6, 3.2, 0.9) }
    // 腰掛け
    for (const u of [-9, 0, 9]) { k.put(simpleMat(0x8a5a36, 0.8), P.M(u, PY + 0.45, 2.2, 4, 0.08, 0.45)); k.put(steel, P.M(u, PY + 0.22, 2.2, 3.6, 0.44, 0.08)) }
    // 台船を留める杭（陸から見て右手の外側）
    for (const u of [-11, 11]) { k.put(blue, P.M(u, 2, W / 2 + 0.9, 1.1, 14, 1.1), cyl); k.put(dark, P.M(u, PY + 0.2, W / 2 + 0.4, 1.8, 0.5, 1.4)) }
    const name = textMat(textTexture('竹富港  のりば', 1024, 128, '#f2efe6', '#1c3470', 84))
    board(g, name, P.M(-L / 2 + 2.55, PY + 3.05, 0, 5.4, 0.62, 1, -Math.PI / 2))
    DECKS.push({ ax: P.at(L / 2 - 0.3, 0)[0], az: P.at(L / 2 - 0.3, 0)[1], bx: P.at(-L / 2 + 0.3, 0)[0], bz: P.at(-L / 2 + 0.3, 0)[1], hw: W / 2 - 0.25, y: PY })
    // 渡り橋: 岸壁のエプロンの上（陸へ 2 m）から、台船の岸壁側の端へ下る
    const [ex, ez] = P.at(L / 2 - 0.6, 0), tq = (ex - QA[0]) * QT[0] + (ez - QA[1]) * QT[1], [gx, gz] = onQuay(tq, 2.2)
    const gl = Math.hypot(ex - gx, ez - gz), gry = Math.atan2(gx - ex, gz - ez), pitch = Math.atan2(Y - PY, gl), mx = (gx + ex) / 2, mz = (gz + ez) / 2, my = (Y + PY) / 2
    const G = (s: number, y: number, w: number, h: number) => M4(mx + Math.cos(gry) * s, my + y, mz - Math.sin(gry) * s, w, h, gl / Math.cos(pitch) + 0.4, gry, pitch)
    k.put(simpleMat(0x6d706f, 0.7, 0.3), G(0, -0.06, 2.4, 0.12))
    for (const s of [-1.2, 1.2]) { k.put(white, G(s, 1.05, 0.07, 0.07)); k.put(white, G(s, 0.55, 0.05, 0.05)); k.put(white, G(s, 0.15, 0.08, 0.3)) }
    DECKS.unshift({ ax: gx, az: gz, bx: ex - (gx - ex) / gl * 0.4, bz: ez - (gz - ez) / gl * 0.4, hw: 1.15, y: Y, y1: PY })
    // 浮桟橋で待つ人
    for (const [u, v, a] of [[-6, 1.2, -1.6], [-5.2, 1.8, -2.2], [3, -1.5, -1.4], [10, 0.6, 1.5], [10.6, 1.4, 2.1]] as const) { const [x, z] = P.at(u, v); CROWD.push({ x, z, a: a + PONT.ry, y: PY }) }
  }

  // ---- 待合所（竹富港ターミナル てぃどぅんかりゆし館） ----
  {
    const F = frame(TERM.x, TERM.z, TERM.ry), H = 3.6, hu = TERM.w / 2, hv = TERM.d / 2
    const wall = simpleMat(0xece6d8, 0.85), floor = simpleMat(0xb9ad98, 0.8), wood = simpleMat(0x7a5233, 0.75), roofFlat = simpleMat(0xd9d8d2, 0.7)
    k.put(floor, F.M(0, Y + 0.02, 0, TERM.w, 0.04, TERM.d))
    // 南の半分: 切符売り場と事務所。白い壁に窓の帯、陸屋根
    k.put(wall, F.M(hu / 2 + 0.4, Y + H / 2, 0, hu - 0.8, H, TERM.d - 0.6))
    { const [x, z] = F.at(hu / 2 + 0.4, 0); addCollider(x, z, hu - 0.4, TERM.d - 0.2, TERM.ry) }
    for (const s of [-1, 1]) for (let u = 3; u < hu - 2; u += 4.2) k.put(glass, F.M(u, Y + 2, s * (hv - 0.27), 2.6, 1.3, 0.04))
    k.put(roofFlat, F.M(hu / 2, Y + H + 0.2, 0, hu + 0.6, 0.4, TERM.d + 0.6))
    for (const s of [-1, 1]) k.put(wall, F.M(hu / 2, Y + H + 0.55, s * (hv + 0.25), hu + 0.6, 0.5, 0.15))
    // 北の半分: 待合の広間。三方が開いた広い軒下に赤瓦の寄棟を三つ（白い陸屋根の上に）、丸柱
    k.put(roofFlat, F.M(-hu / 2, Y + H + 0.15, 0, hu + 1.6, 0.3, TERM.d + 1.6))
    for (const [u, v] of [[-hu + 6, -hv + 6], [-hu + 6, hv - 6], [-hu + 17.5, hv - 6]] as const) {
      k.put(tile, F.M(u, Y + H + 0.3, v, 12.4, 3.3, 12.4), hip)
      k.put(white, F.M(u, Y + H + 0.32, v, 12.6, 0.12, 12.6))
      // シーサー（屋根の頂の小さな像）
      k.put(simpleMat(0x8a3a22, 0.9), F.M(u, Y + H + 3.55, v, 0.5, 0.75, 0.5))
    }
    for (let u = -hu + 0.6; u < -1; u += 4.8) for (const v of [-hv + 0.6, hv - 0.6]) {
      k.put(white, F.M(u, Y + H / 2, v, 0.42, H, 0.42), cyl); const [x, z] = F.at(u, v); addCollider(x, z, 0.45, 0.45)
    }
    for (const v of [-6, 0, 6]) { k.put(white, F.M(-hu + 0.6, Y + H / 2, v, 0.42, H, 0.42), cyl); const [x, z] = F.at(-hu + 0.6, v); addCollider(x, z, 0.45, 0.45) }
    for (let u = -hu + 3; u < -2; u += 6) for (let v = -hv + 3; v < hv - 2; v += 6) { const [x, z] = F.at(u, v); glow.add(x, Y + H - 0.2, z, 0xffe9c8, 4, 1) }
    // 腰掛けの列
    for (let u = -hu + 4; u < -4; u += 3.2) for (const v of [-7, -2.5, 2.5, 7]) {
      k.put(wood, F.M(u, Y + 0.45, v, 0.5, 0.07, 3.4)); k.put(wood, F.M(u + 0.22, Y + 0.7, v, 0.06, 0.45, 3.4)); k.put(steel, F.M(u, Y + 0.22, v, 0.4, 0.44, 0.08))
      const [x, z] = F.at(u, v); addCollider(x, z, 0.7, 3.4, TERM.ry)
    }
    // 切符売り場の窓口（南の棟の北の壁）と自動販売機
    const counter = textMat(textTexture('乗船券 TICKETS', 1024, 128, '#1c3470', '#ffffff', 76))
    for (const v of [-6.5, 0, 6.5]) {
      k.put(glass, F.M(0.55, Y + 1.7, v, 0.05, 1.2, 3.4)); k.put(wood, F.M(0.1, Y + 1.0, v, 0.6, 0.08, 3.6))
      board(g, counter, F.M(0.52, Y + 2.75, v, 3.2, 0.4, 1, -Math.PI / 2))
      const [x, z] = F.at(0.4, v); glow.add(x, Y + 2.2, z, 0xfff4e0, 2.5, 0.8)
    }
    for (const [v, c] of [[-10, 0xc8372d], [-9, 0x1d4f9c], [9.4, 0xd8d6cf]] as const) {
      k.put(simpleMat(c, 0.4), F.M(0.4, Y + 0.92, v, 0.75, 1.84, 0.9)); k.put(glowMat(0xf4f8ff, 1.6), F.M(0.01, Y + 1.25, v, 0.02, 0.9, 0.6))
    }
    // 看板
    const name = textMat(textTexture('竹富港ターミナル', 1024, 128, '#f2efe6', '#7a2a1a', 88)), kana = textMat(textTexture('てぃどぅんかりゆし館', 1024, 128, '#f2efe6', '#1c3470', 80))
    board(g, name, F.M(-hu - 0.82, Y + H + 0.15, 0, 9, 1.1, 1, -Math.PI / 2))
    board(g, kana, F.M(-hu / 2, Y + H + 0.15, hv + 0.82, 10, 1.25, 1))
    board(g, name, F.M(hu / 2, Y + H + 0.55, -hv - 0.34, 9, 1.1, 1, Math.PI))
    NO_TREES.push({ x: TERM.x, z: TERM.z, r: 30 })
    // 待合の人
    for (const [u, v, a] of [[-20, 4, 1.4], [-19.2, 4.6, 2.3], [-14, -8.8, -0.2], [-8, 9.5, 3], [-3, 2, -1.57], [-3, -6.3, -1.4], [-22.5, -4, -1.57]] as const) { const [x, z] = F.at(u, v); CROWD.push({ x, z, a: a + TERM.ry }) }
  }

  // ---- 西表国立公園 竹富島ビジターセンター ゆがふ館: 赤瓦の寄棟が二つ重なる平屋 ----
  {
    const V = frame(6512.4, -226.4, -0.763), wall = simpleMat(0xeee7d6, 0.85)
    for (const [u, v, w, d] of [[2, 10.2, 27, 15.5], [-4.3, -7.6, 22.5, 20.5]] as const) {
      const y0 = Math.min(height(...V.at(u - w / 2, v - d / 2)), height(...V.at(u + w / 2, v + d / 2))) - 0.3
      k.put(wall, V.M(u, y0 + 2, v, w - 1.6, 4, d - 1.6)); k.put(tile, V.M(u, y0 + 3.9, v, w + 1, 4.6, d + 1), hip); k.put(white, V.M(u, y0 + 3.92, v, w + 1.2, 0.14, d + 1.2))
      for (let q = -w / 2 + 2.4; q < w / 2 - 2; q += 3.6) for (const s of [-1, 1]) k.put(glass, V.M(q, y0 + 1.9, s * (d / 2 - 0.78), 2.2, 1.7, 0.04))
      const [x, z] = V.at(u, v); addCollider(x, z, w - 1.4, d - 1.4, -0.763)
    }
    const sign = textMat(textTexture('竹富島ビジターセンター ゆがふ館', 1024, 128, '#3a2a1c', '#f2e8d2', 60))
    board(g, sign, V.M(2, height(...V.at(2, 17)) + 2.6, 17.2, 7, 0.88, 1))
    NO_TREES.push({ x: 6512, z: -226, r: 24 })
  }

  // ---- 駐車場: アスファルトに白線、停めてある車 ----
  {
    const PK: P2[] = [[6519.3, -148.1], [6474.9, -189.4], [6449.8, -166.2], [6484.3, -119.1]]
    const asphalt = patch(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92 }), {
      key: 'tkpark', color: 'diffuseColor.rgb=vec3(.26,.26,.25)*(.8+.35*vn(vWP.xz*.7))*(.9+.15*vn(vWP.xz*9.));',
    })
    const pk = new THREE.Mesh(prism(PK, Y - 0.3, Y + 0.01), asphalt)
    pk.geometry.computeVertexNormals()
    pk.receiveShadow = true
    g.add(pk)
    const line = simpleMat(0xe8e8e2, 0.7), F = frame(6480.8, -153.1, 2.3921)
    for (const v0 of [-14, 0, 14]) {
      k.put(line, F.M(0, Y + 0.025, v0, 54, 0.01, 0.14))
      for (let u = -27; u <= 27; u += 2.5) for (const s of [-1, 1]) {
        const [x, z] = F.at(u, v0 + s * 2.5), [x1, z1] = F.at(u + 1.25, v0 + s * 2.5)
        if (!inPoly(PK, x, z) || !inPoly(PK, ...F.at(u, v0 + s * 5.2))) continue
        k.put(line, F.M(u, Y + 0.025, v0 + s * 2.5, 0.12, 0.01, 5))
        if (u < 27 && inPoly(PK, x1, z1) && inPoly(PK, ...F.at(u + 2.5, v0 + s * 5.2)) && r() < 0.42) PARKED.push({ x: x1, z: z1, a: F.ry + (s > 0 ? 0 : Math.PI) })
      }
    }
    NO_TREES.push({ x: 6484, z: -154, r: 34 })
  }

  // ---- 灯柱（エプロンと駐車場） ----
  for (const [x, z] of [onQuay(30, 9), onQuay(55, 9), onQuay(80, 9), [6395, -165], [6365, -140], [6345, -190], [6470, -175], [6500, -140]] as P2[]) {
    k.put(steel, M4(x, Y + 4, z, 0.2, 8, 0.2)); k.put(steel, M4(x, Y + 8, z, 1.1, 0.18, 0.4))
    glow.add(x, Y + 7.8, z, 0xfff0d8, 7, 1.3); addCollider(x, z, 0.3, 0.3)
  }

  // ---- 漁港の小舟（南の入り江の岸壁に舫う） ----
  {
    // 船体は平面形（船首が尖る）を押し出す。船首は局所 -z
    const hull = prism([[-1.1, 3], [1.1, 3], [1.1, -1.6], [0, -4.2], [-1.1, -1.6]], -0.35, 0.65)
    hull.computeVertexNormals()
    const cab = new THREE.BoxGeometry(1.6, 1.3, 1.8), boatMats = [0xe9ecea, 0xd9e2e6, 0x2f6fa0].map(c => simpleMat(c, 0.5)), cabMat = simpleMat(0xf2f2ee, 0.6)
    for (const [e, t, side] of [[10, 12, 1], [10, 24, 1], [10, 50, 1], [9, 8, 1], [5, 20, 1], [5, 30, 1]] as const) {
      const [ax, az] = TK_QUAY[e]!, [bx, bz] = TK_QUAY[e + 1]!, L = Math.hypot(bx - ax, bz - az)
      if (t > L - 4) continue
      const tx = (bx - ax) / L, tz = (bz - az) / L, x = ax + tx * t - tz * 2.4 * side, z = az + tz * t + tx * 2.4 * side, ry = Math.atan2(tx, tz) + (r() < 0.5 ? Math.PI : 0)
      k.put(boatMats[Math.floor(r() * 3)]!, M4(x, 0, z, 1, 1, 1, ry), hull)
      k.put(cabMat, M4(x + Math.sin(ry) * 0.8, 1.3, z + Math.cos(ry) * 0.8, 1, 1, 1, ry), cab)
    }
  }

  g.add(...k.build())
  return g
}

// ---- 高速船: 石垣港離島ターミナルと竹富港を結ぶ ----

/** 竹富港の着岸位置: 浮桟橋の南西の側。船首を岸壁へ向ける */
const PA: P2 = [-Math.cos(PONT.ry), Math.sin(PONT.ry)] // 浮桟橋の長手の沖の向き
const TK_BERTH = (() => {
  const P = frame(PONT.x, PONT.z, PONT.ry), [x, z] = P.at(-1.5, -(PONT.w / 2 + FERRY.beam / 2 + 0.6))
  return { x, z }
})()
/** 石垣港の着岸位置: 船のいない 3 番目の浮桟橋（x = 206）の西の側。船首を岸壁（北）へ */
const IG = (() => { const D = frame(206, quaySouth(206), QUAY_RY); return { at: D.at, ry: QUAY_RY, u: DOCK.w / 2 + FERRY.beam / 2 + 0.6 } })()
/** 実際の航路（OSM の「石垣～竹富島」）の中ほど。石垣港から竹富港への向き */
const ROUTE: P2[] = [[237, -237], [284, -251], [1126, -262], [1731, -396], [2104, -410], [2428, -383], [5345, -378], [5738, -318], [6099, -215], [6308, -92]]
const yawOf = (dx: number, dz: number) => Math.atan2(-dx, -dz) // 船首（局所 -z）を (dx, dz) へ向ける

/** 一回の航走: 曲線と、加減速を考えた時刻表 */
class Run {
  curve: THREE.CatmullRomCurve3
  L: number
  T: number
  private tab: Float32Array
  private ds: number
  constructor(pts: P2[], vmax: number, acc: number, vmin: number) {
    this.curve = new THREE.CatmullRomCurve3(pts.map(([x, z]) => new THREE.Vector3(x, 0, z)), false, 'centripetal')
    this.curve.arcLengthDivisions = Math.max(200, Math.ceil(this.curve.getLength() / 4))
    this.L = this.curve.getLength()
    const n = Math.max(8, Math.ceil(this.L / 2)), tab = new Float32Array(n + 1)
    this.ds = this.L / n
    for (let i = 0; i < n; i++) tab[i + 1] = tab[i]! + this.ds / this.speed((i + 0.5) * this.ds, vmax, acc, vmin)
    this.tab = tab; this.T = tab[n]!
    this.v = (s: number) => this.speed(s, vmax, acc, vmin)
  }
  v: (s: number) => number
  private speed(s: number, vmax: number, acc: number, vmin: number) {
    return Math.min(vmax, vmin + Math.sqrt(2 * acc * s), vmin + Math.sqrt(2 * acc * Math.max(0, this.L - s)))
  }
  /** 経過時間 t の道のり */
  at(t: number) {
    const a = this.tab
    let lo = 0, hi = a.length - 1
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (a[m]! <= t) lo = m; else hi = m }
    return Math.min(this.L, (lo + (t - a[lo]!) / Math.max(1e-6, a[hi]! - a[lo]!)) * this.ds)
  }
}

interface Step { T: number; run?: Run; back?: boolean; from?: number; to?: number; x?: number; z?: number; yaw?: number }

/** 港: 名前、着いている間に掛けるタラップ（舷は作るときに決める）、のりばの範囲 */
interface Port { name: string; plank: Plank; x: number; z: number; r: number; y0: number; y1: number }
const PORTS: Port[] = [
  // 竹富港: 浮桟橋の床（1.6 m）へ、ほぼ平らな渡し板
  { name: '竹富港', plank: { s: 1, x0: 3.55, x1: 5.5, y1: PONT.y }, x: PONT.x, z: PONT.z, r: 24, y0: 0.5, y1: 3 },
  // 石垣港: 浮桟橋の床（STREET_Y）まで上るタラップ
  { name: '石垣港離島ターミナル', plank: { s: 1, x0: 1.35, x1: 5.6, y1: STREET_Y }, ...(() => { const [x, z] = IG.at(0, -(DOCK.gang + DOCK.len / 2)); return { x, z } })(), r: 26, y0: 3, y1: 5.5 },
]
/** 高速船の状態: at = 着いている港（0 竹富、1 石垣、-1 航行中）、wait = 出発まで、eta = 次の港まで、open = タラップを渡れる */
export interface FerryState { at: number; to: number; wait: number; eta: number; open: boolean }
const NAMES = ['みなかぜ', 'あおしお', 'ゆうなぎ']

/** 高速船の行き来（3 隻が周期の 3 分の 1 ずつずれて走る）。船は塗色の違う架空の船 */
export class TkFerries {
  group = new THREE.Group()
  boats: { o: THREE.Group; wake: THREE.Mesh; radar: THREE.Mesh; plank: THREE.Mesh[]; ph: number; g0: number; name: string; st: FerryState }[] = []
  static PORTS = PORTS
  /** 船の灯り（船と一緒に動かす）: 局所座標と色・大きさ */
  private glow = new GlowField()
  private static LIGHTS: [number, number, number, number, number][] = [
    [0, 8.6, 3.5, 0xffffff, 1.6], [-3.85, 4.5, -2.5, 0xff2a20, 1.2], [3.85, 4.5, -2.5, 0x30ff70, 1.2], [0, 4.6, 14.9, 0xffffff, 1.1], // 航海灯
    ...[-3, 1.5, 6, 10.5].flatMap(z => [-1, 1].map(s => [s * 3.72, 3.3, z, 0xffdfa8, 1.5] as [number, number, number, number, number])), // 客室の窓の明かり
  ]
  private steps: Step[] = []
  private cycle = 0
  constructor() {
    // 竹富港: 着岸位置、沖へ後進して向きを変える所、入ってくる道
    const tb = TK_BERTH, tIn: P2[] = [[6346, -90], [tb.x + PA[0] * 45, tb.z + PA[1] * 45], [tb.x + PA[0] * 20, tb.z + PA[1] * 20], [tb.x, tb.z]]
    const tOut: P2 = [tb.x + PA[0] * 50, tb.z + PA[1] * 50], tYaw = yawOf(-PA[0], -PA[1])
    // 石垣港: 浮桟橋の脇（v = -33）に船首を北へ向けて着く
    const ib = IG.at(IG.u, -31.5), iIn: P2[] = [[214, -200], IG.at(IG.u, -80), IG.at(IG.u, -56), ib], iOut = IG.at(IG.u, -90), iYaw = yawOf(Math.sin(IG.ry), Math.cos(IG.ry))
    // 中ほどの航路は、すれ違えるよう進む向きの右へ寄せる（両端は少しだけ）
    const keepRight = (pts: P2[]) => pts.map(([x, z], i): P2 => {
      const a = pts[Math.max(0, i - 1)]!, b = pts[Math.min(pts.length - 1, i + 1)]!, dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz), o = i === 0 || i === pts.length - 1 ? 8 : 18
      return [x - (dz / L) * o, z + (dx / L) * o]
    })
    const back = (a: P2, b: P2) => new Run([a, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], b], 1.8, 0.1, 0.25)
    const turnT = (a: number, b: number) => 6 + Math.abs(Math.atan2(Math.sin(b - a), Math.cos(b - a))) / 0.1
    const head = (run: Run, s: number) => { const d = run.curve.getTangentAt(s); return yawOf(d.x, d.z) }
    // 片道は 10 分（桟橋を離れてから向こうの桟橋に着くまで）。後進と回頭の残りの時間で走りきる最高速度を求める
    const TRIP = 10 * 60
    const timed = (pts: P2[], rest: (r: Run) => number) => {
      let lo = 2, hi = 30
      for (let n = 0; n < 24; n++) { const m = (lo + hi) / 2, r = new Run(pts, m, 0.12, 0.6); if (r.T + rest(r) > TRIP) lo = m; else hi = m }
      return new Run(pts, hi, 0.12, 0.6)
    }
    const tBack = back([tb.x, tb.z], tOut), iBack = back(ib, iOut)
    const ret = timed([tOut, ...keepRight([...ROUTE].reverse()), ...iIn], r => tBack.T + turnT(tYaw, head(r, 0)))
    const go = timed([iOut, ...keepRight(ROUTE), ...tIn], r => iBack.T + turnT(iYaw, head(r, 0)))
    const tTurn = turnT(tYaw, head(ret, 0)), iTurn = turnT(iYaw, head(go, 0))
    const DWELL = 150
    this.steps = [
      { T: DWELL, x: tb.x, z: tb.z, yaw: tYaw },
      { T: tBack.T, run: tBack, back: true, yaw: tYaw },
      { T: tTurn, x: tOut[0], z: tOut[1], from: tYaw, to: head(ret, 0) },
      { T: ret.T, run: ret },
      { T: DWELL, x: ib[0], z: ib[1], yaw: iYaw },
      { T: iBack.T, run: iBack, back: true, yaw: iYaw },
      { T: iTurn, x: iOut[0], z: iOut[1], from: iYaw, to: head(go, 0) },
      { T: go.T, run: go },
    ]
    this.cycle = this.steps.reduce((s, q) => s + q.T, 0)
    this.S4 = this.steps.slice(0, 4).reduce((s, q) => s + q.T, 0)
    // タラップを掛ける舷: 着いた船から見て、のりばの中心のある側
    for (const [n, [bx, bz, yaw]] of ([[tb.x, tb.z, tYaw], [ib[0], ib[1], iYaw]] as const).entries()) {
      const P = PORTS[n]!, lx = (P.x - bx) * Math.cos(yaw) - (P.z - bz) * Math.sin(yaw)
      P.plank.s = Math.sign(lx) || 1
    }
    // 引き波: 船尾から後ろへ広がる白い泡
    const c = document.createElement('canvas')
    c.width = 64; c.height = 256
    const x2 = c.getContext('2d')!
    const R = rng(55)
    for (let i = 0; i < 900; i++) {
      const v = R(), spread = 0.12 + v * 0.38, u = 0.5 + (R() < 0.5 ? -1 : 1) * spread * (0.7 + R() * 0.3) * (R() < 0.35 ? R() : 1)
      x2.fillStyle = `rgba(255,255,255,${(1 - v) * 0.5 * R()})`
      x2.beginPath(); x2.arc(u * 64, v * 256, 1 + R() * 3, 0, 6.28); x2.fill()
    }
    const tex = new THREE.CanvasTexture(c)
    const wakeMat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, opacity: 0.8, color: 0xdfe6e6 })
    // 船尾で細く、後ろへ広がる
    const wakeGeo = new THREE.PlaneGeometry(1, 1, 1, 8).rotateX(-Math.PI / 2).translate(0, 0, 0.5), wp = wakeGeo.attributes.position!
    for (let i = 0; i < wp.count; i++) wp.setX(i, wp.getX(i) * (0.4 + 0.6 * Math.sqrt(wp.getZ(i))))
    const colors = [0x1d4f9c, 0x1e8a86, 0xd0742a]
    const plankMat = simpleMat(0x8d9296, 0.55, 0.4, 'ferry'), plankGeos = PORTS.map(P => plankGeo(P.plank))
    colors.forEach((col, i) => {
      const name = NAMES[i]!, nameMat = textMat(textTexture(name, 512, 64, '#dcdedb', '#1c3470', 46))
      const { group: o, radar } = ferryModel(col, nameMat)
      const plank = plankGeos.map((geo, n) => {
        const m = new THREE.Mesh(geo, plankMat)
        m.castShadow = m.receiveShadow = true
        m.visible = false
        m.position.z = (FERRY.gate[0] + FERRY.gate[1]) / 2
        if (PORTS[n]!.plank.s < 0) m.rotation.y = Math.PI
        o.add(m)
        return m
      })
      const wake = new THREE.Mesh(wakeGeo, wakeMat)
      wake.renderOrder = 2
      this.group.add(o, wake)
      const g0 = this.glow.pos.length / 3
      for (const [, , , c, sz] of TkFerries.LIGHTS) this.glow.add(0, -9000, 0, c, sz, 1.2)
      this.boats.push({ o, wake, radar, plank, ph: (i * this.cycle) / colors.length, g0, name, st: { at: -1, to: 0, wait: 0, eta: 0, open: false } })
    })
    const pts = this.glow.build(true)
    pts.frustumCulled = false // 船と一緒に動くので、作ったときの範囲で切らない
    this.group.add(pts)
    this.update(0)
  }
  private p = new THREE.Vector3()
  private S4 = 0
  /** 着いている港のタラップ（渡れるときだけ） */
  plank(i: number) { const st = this.boats[i]!.st; return st.open ? PORTS[st.at]!.plank : null }
  /** のりば（竹富港の浮桟橋か、石垣港の 3 番目の浮桟橋）に立っていれば、その港と、着いている船か次に着く船 */
  near(p: THREE.Vector3) {
    const n = PORTS.findIndex(P => Math.hypot(p.x - P.x, p.z - P.z) < P.r && p.y > P.y0 && p.y < P.y1)
    if (n < 0) return null
    let best = -1, eta = Infinity
    for (const [i, b] of this.boats.entries()) {
      if (b.st.at === n) return { port: n, boat: i, eta: 0 }
      const e = b.st.at < 0 && b.st.to === n ? b.st.eta : Infinity
      if (e < eta) { eta = e; best = i }
    }
    return { port: n, boat: -1, eta, next: best }
  }
  /** のりばからタラップへ歩き入ったか: 乗る船と、船の局所座標での立ち位置 */
  boardAt(p: THREE.Vector3) {
    const inv = new THREE.Matrix4(), q = new THREE.Vector3()
    for (const [i, b] of this.boats.entries()) {
      const k = this.plank(i)
      if (!k || b.o.position.distanceToSquared(p) > 30 * 30) continue
      q.copy(p).applyMatrix4(inv.copy(b.o.matrix).invert())
      const u = q.x * k.s
      if (q.z > FERRY.gate[0] + 0.1 && q.z < FERRY.gate[1] - 0.1 && u > k.x0 && u < k.x1 - 0.35 && Math.abs(q.y - THREE.MathUtils.lerp(FERRY.deck, k.y1, (u - k.x0) / (k.x1 - k.x0))) < 1.2) return { i, local: q.clone() }
    }
    return null
  }
  update(time: number) {
    const gp = this.glow.points?.geometry.attributes.position as THREE.BufferAttribute
    for (const [i, b] of this.boats.entries()) {
      let t = (((time + b.ph) % this.cycle) + this.cycle) % this.cycle, k = 0
      while (k < this.steps.length - 1 && t > this.steps[k]!.T) { t -= this.steps[k]!.T; k++ }
      const st = this.steps[k]!
      // 港での状態
      const tc = (((time + b.ph) % this.cycle) + this.cycle) % this.cycle, at = k === 0 ? 0 : k === 4 ? 1 : -1, wait = at >= 0 ? st.T - t : 0
      b.st.at = at; b.st.wait = wait; b.st.to = at >= 0 ? 1 - at : k < 4 ? 1 : 0
      b.st.eta = at >= 0 ? 0 : k < 4 ? this.S4 - tc : this.cycle - tc
      // タラップ: 着いて 4 秒後から 6 秒で出し、出発の 14 秒前から 6 秒で引き込む
      const ext = at >= 0 ? Math.min(1, Math.max(0, (t - 4) / 6), Math.max(0, (wait - 8) / 6)) : 0
      b.st.open = ext >= 1
      b.plank.forEach((m, n) => {
        m.visible = n === at && ext > 0
        if (m.visible) { const P = PORTS[n]!.plank; m.position.x = -P.s * (1 - ext) * (P.x1 - P.x0) }
      })
      b.radar.rotation.y = time * 2.6 + i
      let x = st.x ?? 0, z = st.z ?? 0, yaw = st.yaw ?? 0, v = 0
      if (st.run) {
        const s = st.run.at(t), q = st.run.curve.getPointAt(s / st.run.L, this.p)
        x = q.x; z = q.z; v = st.run.v(s)
        if (!st.back) { const d = st.run.curve.getTangentAt(s / st.run.L); yaw = yawOf(d.x, d.z) }
      } else if (st.from !== undefined) {
        const f = THREE.MathUtils.smootherstep(t / st.T, 0, 1), d = Math.atan2(Math.sin(st.to! - st.from), Math.cos(st.to! - st.from))
        yaw = st.from + d * f
      }
      // 波に揺られる。走っている間は船首を少し上げる
      const w = time * 1.1 + i * 2.1, fast = st.run && !st.back ? Math.min(1, v / 12) : 0
      // 着いている間は係留されているので揺れを小さくする
      const sway = at >= 0 ? 0.35 : 1
      b.o.position.set(x, sway * 0.05 * Math.sin(w) + 0.12 * fast, z)
      b.o.rotation.set(sway * 0.012 * Math.sin(w * 0.8) + 0.025 * fast, yaw, sway * 0.015 * Math.sin(w * 0.6 + 1), 'YXZ')
      // 引き波は海面に置く（船体の傾きに付いていかない）
      const wk = st.run && !st.back ? Math.min(1, v / 5) : 0
      b.wake.visible = wk > 0.02
      b.wake.position.set(x + Math.sin(yaw) * 15.2, 0.06, z + Math.cos(yaw) * 15.2)
      b.wake.rotation.y = yaw
      b.wake.scale.set(5 + 9 * wk, 1, 10 + 70 * wk)
      b.o.updateMatrix()
      b.o.updateMatrixWorld(true)
      TkFerries.LIGHTS.forEach(([lx, ly, lz], n) => { this.p.set(lx, ly, lz).applyMatrix4(b.o.matrix); gp.setXYZ(b.g0 + n, this.p.x, this.p.y, this.p.z) })
    }
    gp.needsUpdate = true
  }
}
