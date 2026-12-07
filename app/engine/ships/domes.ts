import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { MeshBVH } from 'three-mesh-bvh'
import { Grove, groveMats } from './trees'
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
 * 連絡艇で乗り入れる船（C1 アンヴィル・T-03 モノリス・M-7 メリディアン）の船内: 右舷の外板に口を開けた乗船口と、その奥の展望ドーム。
 * ドームは LN-057・LN-003 と同じく、内面が船外カメラの映像を映すという設定で、中にいる間は船体を描かずに外の景色を見せる。
 * 乗船口は連絡艇が着く場所で、艇を降りたら奥の壁の口から短い通路を歩いてドームへ入る。
 * c は部屋の原点（乗船口の床の中央）の船の座標。部屋の中は m 単位で、+X が船首、+Z が乗船口の外。
 * flip なら部屋を船の座標で 180° 回して置く（船首が -X の船で、口が -Z、部屋の +X が船首）。
 * tag は掲示板の船名、bz1 は乗船口の口の手前の z（外板より内側）。
 * carve は部屋をまたぐ機械部を抜く（Ship.carve）: 'all' は外殻の厚みも口の側で抜く、'core' は機械部だけ（ドームまで）。
 * far は連絡艇の遠くの経路（m、部屋の座標）: inn は口の前へ来るまで（遠い順）、out は口を出てから（近い順）。
 * kind はドームの意匠
 */
export interface DomeShip { c: P3; flip?: boolean; tag: number; bz1: number; carve?: 'all' | 'core'; far: { inn: P3[]; out: P3[] }; kind: 'ring' | 'hall' | 'isles' }
/** C1 は船体の中ほど。円い回廊のリング・プロムナード */
export const ANVIL: DomeShip = {
  c: [560, 163, 75], tag: 11, bz1: 158, carve: 'all', kind: 'ring',
  far: { inn: [[-22, 1050, 3600], [-22, 300, 1200]], out: [[10, 320, 1200], [10, 1100, 3600]] },
}
/** T-03 は角ばった船首の下の方（中は空き）。LN-003 の船尾の西を抜け、船の右舷に沿って船首へ飛ぶ。高い箱の広間のモノリス・ホール */
export const MONOLITH: DomeShip = {
  c: [955, 166, 124], tag: 303, bz1: 152, kind: 'hall',
  far: { inn: [[-8775, 300, 1925], [-3000, 150, 1925], [-600, 60, 1000]], out: [[-500, 150, 1300], [-3000, 300, 2100], [-8775, 450, 2100]] },
}
/** M-7 は船尾の外殻の右舷（船首が -X なので -Z、島の側）。中を通る機械部（船底の暗い胴）は部屋の範囲だけ抜く。船尾の側から回り込んで入る。浮き島を橋でつないだアーキペラゴ */
export const MERIDIAN: DomeShip = {
  c: [380, 190, -119], flip: true, tag: 707, bz1: 152, carve: 'core', kind: 'isles',
  far: { inn: [[-2860, 330, 2100], [-990, 110, 1660]], out: [[-990, 160, 1800], [-2860, 450, 2250]] },
}
/** 乗船口の口（外板の切り欠き。船の座標）。乗船口の広間の断面（幅 ±MX・高さ 0〜MH）に合わせた角丸の四角で、乗船口の側の舷だけを抜く。S は船の拡大率 */
export const boardCut = (d: DomeShip, S: number): Cut => [d.c[0] - MX / S, d.c[1], d.c[0] + MX / S, d.c[1] + MH / S, -MR / S, d.flip ? -1 : 1, 0.6]
/** 口の半幅・高さ・角の半径（m） */
const MX = 45, MH = 34, MR = 7

/** 乗船口: 幅 ±BX、奥の壁 BZ0 から口の手前 bz1 まで、天井 BH。扉は bz1 の 4m 手前 */
const BX = 45, BZ0 = -40, BH = 34
/** ドームへの通路の中心 x（奥の壁の口） */
const CW = 28
/** 艇の通り道: 入るときは x = IN、口から奥へ進んで回り込み、x = OUT を口の方へ向いて STOP に止まる */
const IN = -22, OUT = 10, STOP = 30

/** 部品を置く道具（m 単位・部屋の原点基準） */
interface Tools {
  s: Ship
  rnd: () => number
  /** 中心と寸法で箱を置く（ry は Y 軸まわり、rz はその前に Z 軸まわりに傾ける） */
  B: (m: THREE.Material, x: number, y: number, z: number, w: number, h: number, d: number, ry?: number, geo?: THREE.BufferGeometry, rz?: number) => void
  /** 2 点の範囲で箱を置く */
  R: (m: THREE.Material, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) => void
  mesh: (g: THREE.BufferGeometry, m: THREE.Material, cast?: boolean) => THREE.Mesh
  /** 描くだけで当たり判定に入れない */
  lite: (g: THREE.BufferGeometry, m: THREE.Material, cast?: boolean) => THREE.Mesh
  sign: (text: string, w: number, h: number, x: number, y: number, z: number, ry: number) => void
  stand: THREE.Matrix4[]
  photo: THREE.Matrix4[]
  glass: THREE.Material
  cyl: THREE.BufferGeometry
  ball: THREE.BufferGeometry
  warm: THREE.Material
  amber: THREE.Material
  steel: THREE.Material
  dark: THREE.Material
  leaf: THREE.Material[]
  bark: THREE.Material
  /** 木と低木（枝ぶりと葉の房の板で作る。最後にまとめて部屋に入れる） */
  grove: Grove
}
/** ドームの作り: name は場所の名前、gz は通路がドームに入る z、has は中か、box は範囲（m） */
interface Dome { name: string; en: string; gz: number; spawn: THREE.Vector3; ticker: Ticker; has: (q: THREE.Vector3) => boolean; box: THREE.Box3; shell: THREE.BufferGeometry }

/** 4 点の面（p0→p1 を下辺、p3→p2 を上辺とする帯の 1 区画をつなげたもの） */
function strip(bottom: THREE.Vector3[], top: THREE.Vector3[]) {
  const pos: number[] = [], idx: number[] = []
  bottom.forEach((b, i) => { const t = top[i]!; pos.push(b.x, b.y, b.z, t.x, t.y, t.z) })
  for (let i = 0; i < bottom.length - 1; i++) { const a = i * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3) }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setIndex(idx)
  g.computeVertexNormals()
  return g
}
/** 木（h は幹の高さの目安。樹冠を含めた高さは h + 3m） */
function tree(t: Tools, x: number, y: number, z: number, h: number) {
  t.grove.tree(x, y, z, h + 3)
}

export function addDomeShip(s: Ship, d: DomeShip) {
  const BZ1 = d.bz1, DZ = BZ1 - 4
  const S = s.scale, rnd = rng(1101 + d.tag), parts: THREE.Object3D[] = []
  let k = new Kit()
  // 部屋（m）→ 船の座標。flip なら 180° 回す
  const c0 = new THREE.Vector3(...d.c), f = d.flip ? -1 : 1
  const room = (q: THREE.Vector3) => q.clone().sub(c0).multiplyScalar(S * f).setY((q.y - c0.y) * S)
  const L = (x: number, y: number, z: number) => new THREE.Vector3(f * x, y, f * z).divideScalar(S).add(c0)
  const B: Tools['B'] = (m, x, y, z, w, h, dd, ry = 0, geo, rz = 0) =>
    k.put(m, new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, ry, rz, 'YXZ')), new THREE.Vector3(w, h, dd)), geo)
  const R: Tools['R'] = (m, x0, y0, z0, x1, y1, z1) => B(m, (x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2, x1 - x0, y1 - y0, z1 - z0)
  const mesh: Tools['mesh'] = (g, m, cast = true) => { const o = new THREE.Mesh(g, m); o.castShadow = cast; o.receiveShadow = true; parts.push(o); return o }
  const lite: Tools['lite'] = (g, m, cast = false) => { const o = mesh(g, m, cast); o.userData.lite = true; return o }
  const sign: Tools['sign'] = (text, w, h, x, y, z, ry) => {
    const px = 1536, ph = Math.round((px * h) / w)
    const m = patch(new THREE.MeshBasicMaterial({ map: textTexture(text, px, ph, '#14171c', '#ffd9a8', ph * 0.58), color: new THREE.Color(1.5, 1.5, 1.5) }), { key: 'sign' })
    lite(new THREE.PlaneGeometry(w, h).rotateY(ry).translate(x, y, z), m)
  }
  const t: Tools = {
    s, rnd, B, R, mesh, lite, sign, stand: [], photo: [],
    glass: patch(new THREE.MeshStandardMaterial({ color: 0xb4c8d6, roughness: 0.05, metalness: 0.2, transparent: true, opacity: 0.18, depthWrite: false, side: THREE.DoubleSide }), { key: 'dome-glass' }),
    cyl: new THREE.CylinderGeometry(0.5, 0.5, 1, 16), ball: new THREE.SphereGeometry(0.5, 14, 10),
    warm: glowMat(0xffd6a0, 3.5), amber: glowMat(0xffb070, 3), steel: s.roomMat(0xb8bcc2, 0.3, 0.8), dark: s.roomMat(0x2b2e33, 0.45, 0.6),
    leaf: [s.roomMat(0x46703c, 0.85), s.roomMat(0x5f8a43, 0.85)], bark: s.roomMat(0x5a4636, 0.9),
    grove: new Grove(rnd),
  }
  const gm = groveMats(s)
  const { stand, warm, amber, steel, dark } = t
  /** 自動扉まわりと通路の足もとの灯り（眩しくないよう控えめに） */
  const soft = glowMat(0xffd6a0, 1.3)

  // ---- 乗船口: 連絡艇が着く広間。艇は口から入って奥で回り、のりばの前に止まる ----
  const deck = s.roomMat(0x5a5e64, 0.6, 0.35, '{ vec2 q=vOP.xz*uS; vec2 f=abs(fract(q/vec2(6.,6.))-.5); diffuseColor.rgb*=(.85+.2*vn(q*.4))*(1.-.35*smoothstep(.47,.5,max(f.x,f.y))); }')
  const floor = s.roomMat(0xcfc6b8, 0.55, 0, '{ vec2 q=vOP.xz*uS; vec2 f=abs(fract(q/vec2(1.2,1.2))-.5); diffuseColor.rgb*=(.9+.12*vn(q*.7))*(1.-.18*smoothstep(.46,.5,max(f.x,f.y))); }')
  const wall = s.roomMat(0xdcd8d0, 0.6, 0.1, '{ vec3 p=vOP*uS; vec2 q=abs(dFdx(vOP.x))+abs(dFdy(vOP.x))>abs(dFdx(vOP.z))+abs(dFdy(vOP.z))?p.xy:p.zy; vec2 f=abs(fract(q/vec2(4.,3.))-.5); diffuseColor.rgb*=(.9+.1*vn(q*.25))*(1.-.22*smoothstep(.47,.5,max(f.x,f.y))); }')
  const wood = s.roomMat(0x94704f, 0.6), yellow = s.roomMat(0xd8b43a, 0.6), lamp = glowMat(0xfff0dc, 2.6), blue = glowMat(0x9db8ff, 2.4)
  R(deck, -BX - 1, -0.8, BZ0 - 1, 16, 0, BZ1 - 1) // 艇の通る甲板
  R(floor, 16, -0.8, BZ0 - 1, BX + 1, 0, BZ1 - 1) // のりばの床（石）
  R(wall, -BX - 1, 0, BZ0, -BX, BH, BZ1 - 1) // 船尾側の壁
  R(wall, BX, 0, BZ0, BX + 1, BH, BZ1 - 1) // 船首側の壁
  // 奥の壁: ドームへの口（x = CW ± 4、高さ 4.5）
  R(wall, -BX - 1, 0, BZ0 - 1, CW - 4, BH, BZ0); R(wall, CW + 4, 0, BZ0 - 1, BX + 1, BH, BZ0); R(wall, CW - 4, 4.5, BZ0 - 1, CW + 4, BH, BZ0)
  R(wall, -BX - 1, BH, BZ0 - 1, BX + 1, BH + 1, BZ1 - 1) // 天井
  for (const x of [-36, -24, -12, 0, 12, 24, 36]) R(lamp, x - 0.5, BH - 0.12, BZ0 + 6, x + 0.5, BH, BZ1 - 6)
  for (const sg of [-1, 1]) R(amber, sg * (BX - 0.02) - 0.02, 6, BZ0 + 2, sg * (BX - 0.02) + 0.02, 6.1, BZ1 - 2) // 壁の灯りの帯
  // 甲板の印: 艇の通り道（入る側は青、出る側は琥珀）、止まる位置の輪、のりばの縁の黄色い線
  for (let z = BZ0 + 30; z < BZ1 - 4; z += 8) { R(blue, IN - 0.25, 0, z, IN + 0.25, 0.03, z + 3); R(amber, OUT - 0.25, 0, z + 2, OUT + 0.25, 0.03, z + 5) }
  lite(new THREE.RingGeometry(13, 13.4, 64).rotateX(-Math.PI / 2).translate(OUT, 0.02, STOP), amber)
  R(yellow, 16, 0, BZ0, 16.4, 0.03, 70)
  R(yellow, 16, 0, 70, BX, 0.03, 70.4)
  // のりば: 待合のベンチと植え込み
  for (const z of [0, 40]) for (const dx of [0, 6]) {
    B(wood, 30 + dx, 0.45, z, 0.6, 0.08, 4.4); B(dark, 30 + dx, 0.22, z, 0.5, 0.44, 4); B(wood, 30 + dx + 0.3, 0.8, z, 0.08, 0.6, 4.4)
  }
  for (const z of [-28, 20, 60]) {
    R(wall, BX - 4, 0, z - 3, BX - 0.01, 0.8, z + 3)
    for (const dz of [-1.6, 0, 1.6]) t.grove.bush(BX - 2 + (rnd() - 0.5) * 0.6, 0.8, z + dz, 1.0 + rnd() * 0.3)
  }
  // 扉: 2 枚が少し奥へ引いてから船首・船尾へ滑って開く（開き具合は連絡艇が近づくと Tenders が決める）
  const doorM = s.roomMat(0xd2ccc6, 0.45, 0.3, '{ vec2 q=vOP.xy*uS; diffuseColor.rgb*=.85+.15*step(.5,fract(q.y/3.)); }')
  const leaves: { o: THREE.Mesh; sg: number }[] = []
  for (const sg of [-1, 1]) {
    const w = BX + 1.5, o = new THREE.Mesh(new THREE.BoxGeometry(w, BH + 0.6, 1.4).translate(sg * w / 2, BH / 2, DZ), doorM)
    o.castShadow = o.receiveShadow = true
    o.userData.outside = true // 外から見える扉は、船内の部屋を描かない間も描く
    parts.push(o); leaves.push({ o, sg })
  }
  sign(`${s.name}　乗船口　BOARDING`, 30, 3, -BX + 0.03, 14, 60, Math.PI / 2)
  // 口の内張り: 広間の口から外殻の表面まで、切り欠きと同じ角丸の四角の筒でふさぐ（外殻の厚みや裏側が見えないように）。
  // 筒の外の端は、外殻の表面の位置を 1 点ずつ求めて合わせる。広間の側は、広間の外形との間を板でふさぐ
  {
    const prof: THREE.Vector2[] = [], cx = 0, cy = MH / 2, hx = MX - MR, hy = MH / 2 - MR
    const corner = [[1, 1], [-1, 1], [-1, -1], [1, -1]] as const
    for (let k4 = 0; k4 < 4; k4++) {
      const [sx, sy] = corner[k4]!, a0 = (k4 * Math.PI) / 2
      for (let i = 0; i <= 10; i++) { const a = a0 + (i / 10) * (Math.PI / 2); prof.push(new THREE.Vector2(cx + sx * hx + Math.cos(a) * MR, cy + sy * hy + Math.sin(a) * MR)) }
      // 次の角までの直線を 3m おきに刻む（外殻の曲がりに沿わせる）
      const [nx, ny] = corner[(k4 + 1) % 4]!, p0 = prof[prof.length - 1]!, p1 = new THREE.Vector2(cx + nx * hx + Math.cos(a0 + Math.PI / 2) * MR, cy + ny * hy + Math.sin(a0 + Math.PI / 2) * MR)
      const n = Math.max(1, Math.round(p0.distanceTo(p1) / 3))
      for (let i = 1; i < n; i++) prof.push(p0.clone().lerp(p1, i / n))
    }
    // 外殻の表面: 口の側の外殻（外側の面）だけに当てる
    const hulls = s.group.children.filter((o): o is THREE.Mesh => o instanceof THREE.Mesh && !!o.userData.outer)
    const bvhs = hulls.map(o => new MeshBVH(o.geometry, { indirect: true }))
    const Z0 = BZ1 - 1, ray = new THREE.Ray(), dir = new THREE.Vector3(0, 0, f)
    const skin = (x: number, y: number) => {
      ray.set(L(x, y, Z0), dir)
      let best = Infinity
      for (const b of bvhs) { const h = b.raycastFirst(ray, THREE.DoubleSide); if (h) best = Math.min(best, h.distance) }
      return Number.isFinite(best) ? Z0 + best * S + 0.12 : Z0 + 12
    }
    const zs = prof.map(p => skin(p.x, p.y))
    const lin = s.roomMat(0x7c828b, 0.45, 0.55, '{ vec3 p=vOP*uS; float t=abs(dFdx(vOP.z))+abs(dFdy(vOP.z)); diffuseColor.rgb*=.9+.1*step(.5,fract(p.z/2.4)); }')
    const pos: number[] = [], idx: number[] = []
    prof.forEach((p, i) => pos.push(p.x, p.y, Z0, p.x, p.y, zs[i]!))
    for (let i = 0; i < prof.length; i++) { const a = i * 2, b = ((i + 1) % prof.length) * 2; idx.push(a, b, a + 1, a + 1, b, b + 1) }
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals()
    mesh(g, lin)
    // 広間の側の板（広間の外形の四角から、口の角丸の四角を抜いたもの）
    const plate = new THREE.Shape([new THREE.Vector2(-BX - 1.5, -1.5), new THREE.Vector2(BX + 1.5, -1.5), new THREE.Vector2(BX + 1.5, BH + 1.5), new THREE.Vector2(-BX - 1.5, BH + 1.5)])
    plate.holes.push(new THREE.Path(prof.slice().reverse()))
    mesh(new THREE.ShapeGeometry(plate).translate(0, 0, Z0), lin)
    // 口の縁の灯り（内張りの外の端に沿う細い光）
    const glow: number[] = [], gi: number[] = []
    prof.forEach((p, i) => { const q = prof[(i + 1) % prof.length]!; const nx = p.x - cx, ny = p.y - cy, l = Math.hypot(nx, ny) || 1; glow.push(p.x - (nx / l) * 0.01, p.y - (ny / l) * 0.01, zs[i]! - 0.6, p.x - (nx / l) * 0.01, p.y - (ny / l) * 0.01, zs[i]! - 0.9); void q })
    for (let i = 0; i < prof.length; i++) { const a = i * 2, b = ((i + 1) % prof.length) * 2; gi.push(a, b, a + 1, a + 1, b, b + 1) }
    const gg = new THREE.BufferGeometry(); gg.setAttribute('position', new THREE.Float32BufferAttribute(glow, 3)); gg.setIndex(gi)
    lite(gg, amber)
  }
  for (const [x, z, f] of [[22, 18, -Math.PI / 2], [23, 21, -2.2], [27, 40, -1.4], [33, 1, -0.8], [24, -12, 2.9], [30, -30, Math.PI]] as const) stand.push(M4(x, 0, z, 1, 0.92 + rnd() * 0.1, 1, f))
  // 奥の壁の口の上に、ドームの名前
  const names = { ring: ['リング・プロムナード', 'RING PROMENADE'], hall: ['モノリス・ホール', 'MONOLITH HALL'], isles: ['アーキペラゴ', 'ARCHIPELAGO'] }[d.kind]
  sign(`${names[0]}　${names[1]}`, 16, 1.6, CW, 6.4, BZ0 + 0.03, 0)
  for (const sg of [-1, 1]) B(dark, CW + sg * 4.3, 2.4, BZ0 + 0.15, 0.6, 4.8, 0.3)
  B(dark, CW, 4.95, BZ0 + 0.15, 9.2, 0.5, 0.3)
  // 口の上の梁の正面の灯りの帯（細すぎると画素より細くなってちらつくので幅を持たせ、梁の面から少し離す）
  R(soft, CW - 4.4, 4.76, BZ0 + 0.36, CW + 4.4, 4.92, BZ0 + 0.4)
  // ここまでが乗船口。ドームと通路の中で乗船口側の扉が閉じている間は描かない（全方位の眺めを遮らないように。当たり判定は残る）
  parts.push(...k.build(), ...new Crowd('stand', stand.splice(0), { env: 0.6, still: true }).group.children)
  // 乗船口の植え込みはここで入れる（乗船口と一緒に出し入れする）。ドームの木は新しく束ねる
  parts.push(...t.grove.build(gm))
  t.grove = new Grove(rnd)
  const bay = parts.slice()
  for (const o of bay) o.userData.managed = true
  k = new Kit()

  const dome = d.kind === 'ring' ? ring(t) : d.kind === 'hall' ? hall(t) : isles(t)
  // 通路: 奥の壁からドームまで。白い壁と天井、足もとの灯り
  const gz = dome.gz
  R(floor, CW - 4, -0.8, gz, CW + 4, 0, BZ0 - 1)
  for (const sg of [-1, 1]) {
    R(wall, CW + sg * 4 - (sg > 0 ? 0 : 1), 0, gz, CW + sg * 4 + (sg > 0 ? 1 : 0), 5, BZ0 - 1)
    R(soft, CW + Math.min(sg * 3.93, sg * 3.99), 0.28, gz + 0.5, CW + Math.max(sg * 3.93, sg * 3.99), 0.38, BZ0 - 1.5)
  }
  R(wall, CW - 5, 5, gz, CW + 5, 5.4, BZ0 - 1)
  R(glowMat(0xfff0dc, 1.1), CW - 0.6, 4.94, gz + 1, CW + 0.6, 5, BZ0 - 2) // 通路の天井の灯り（狭い通路で眩しくないよう控えめに）
  // 通路の両端の自動扉（二重扉）。乗船口側（A）は奥の壁の口に、ドーム側（B）は通路の出口の門に付け、近づくと左右へ滑って開く。
  // 2 枚が同時に開くことはないので、乗船口からドームは見えず、ドームから乗船口も見えない。
  // 乗船口の広間は A が閉じている間だけ描かずに済ませる（切り替わるのは必ず閉じた扉の陰）
  const AZ = BZ0 - 0.5, BZ = gz + 1, DW = 3.9, DH = 4.4
  // A の枠（奥の壁の口を少し狭める。乗船口を描かない間も通路の側から見える）
  for (const sg of [-1, 1]) R(wall, sg > 0 ? CW + DW : CW - 4.6, 0, BZ0 - 1.1, sg > 0 ? CW + 4.6 : CW - DW, DH, BZ0 + 0.1)
  R(wall, CW - 4.6, DH, BZ0 - 1.1, CW + 4.6, 5.6, BZ0 + 0.1)
  // B の門（扉の袖を収める厚い枠）
  for (const sg of [-1, 1]) R(wall, sg > 0 ? CW + DW : CW - 9, 0, BZ - 0.6, sg > 0 ? CW + 9 : CW - DW, 5.8, BZ + 0.6)
  R(wall, CW - DW, DH, BZ - 0.6, CW + DW, 5.8, BZ + 0.6)
  // 門の両面の上の灯りの帯（門の上面とは重ねず、面から少し離す）
  for (const sz of [-1, 1]) R(soft, CW - 8.6, 5.3, BZ + sz * 0.64, CW + 8.6, 5.48, BZ + sz * 0.68)
  const doors: { o: THREE.Mesh; sg: number; at: 0 | 1 }[] = []
  for (const [at, z] of [[0, AZ], [1, BZ]] as const) for (const sg of [-1, 1]) {
    const g = new THREE.BoxGeometry(DW, DH, 0.2).translate(CW + sg * DW / 2, DH / 2, z)
    const o = new THREE.Mesh(g, doorM); o.castShadow = o.receiveShadow = true; o.userData.lite = true
    parts.push(o); doors.push({ o, sg, at })
  }

  parts.push(...k.build())
  for (const [pose, ms] of [['stand', t.stand], ['photo', t.photo]] as const) parts.push(...new Crowd(pose, ms, { env: 0.6, still: true }).group.children)

  // 船体の中なので日は差さない。部屋を覆う殻で影だけ落とす
  parts.push(shellOf(new THREE.BoxGeometry(2 * BX + 8, BH + 6, BZ1 - BZ0 + 10).translate(0, BH / 2, (BZ0 + BZ1) / 2)))
  parts.push(shellOf(new THREE.BoxGeometry(12, 8, BZ0 - gz + 2).translate(CW, 2.5, (BZ0 + gz) / 2)))
  parts.push(shellOf(dome.shell))
  const inBay = (q: THREE.Vector3) => Math.abs(q.x) < BX + 1 && q.z > BZ0 - 1 && q.z < BZ1 + 5 && q.y > -1 && q.y < BH + 1
  const inWay = (q: THREE.Vector3) => Math.abs(q.x - CW) < 5 && q.z > gz && q.z < BZ0 && q.y > -1 && q.y < 6
  // 展望室として扱う範囲: ドームと、A より内側の通路（ここでは船体を描かない）
  // （ドームの範囲は扉 A より奥に限る。アーキペラゴの円などが乗船口の広間まで届いても、扉をくぐるまでは船体を描く）
  const inLounge = (q: THREE.Vector3) => (dome.has(q) && q.z < AZ) || (Math.abs(q.x - CW) < 5 && q.z > gz - 0.5 && q.z < AZ && q.y > -1 && q.y < 6)
  // 自動扉: 近づくと開く（1 秒で開閉）。もう一方が閉じきるまでは開かない
  const open = [0, 0], near = (q: THREE.Vector3, z: number) => Math.abs(q.x - CW) < 8 && Math.abs(q.z - z) < 6 && q.y > -1 && q.y < 6
  const tick = (p: THREE.Vector3 | null, inside: boolean, dt: number) => {
    const q = p && room(p)
    const want = [!!q && near(q, AZ) && open[1]! < 0.01, !!q && near(q, BZ) && open[0]! < 0.01]
    for (const i of [0, 1]) open[i] = THREE.MathUtils.clamp(open[i]! + (want[i] ? dt : -dt), 0, 1)
    for (const { o, sg, at } of doors) o.position.x = (f * sg * DW * THREE.MathUtils.smootherstep(open[at]!, 0, 1)) / S
    // ドームと通路の中で A が閉じていれば、乗船口と中に停まった艇を描かない
    const hide = inside && open[0]! < 0.001
    for (const o of bay) o.visible = !hide
    s.hangar!.hidden = hide
  }
  parts.push(...t.grove.build(gm))
  mountRoom(s, parts, { c: d.c, ry: d.flip ? Math.PI : 0, spawn: dome.spawn, look: dome.spawn.clone().add(new THREE.Vector3(0, 0, -100)), ticker: dome.ticker, name: dome.name, has: inLounge, tick })

  // 部屋が外殻や機械部をまたぐ船では、その範囲を抜く（外板は口の切り欠きで抜く）。'core' は部屋全体を囲む箱で機械部だけ
  if (d.carve === 'all') s.carve(new THREE.Box3().setFromPoints([L(-BX - 3, -3.6, BZ0 - 5), L(BX + 6, BH + 3, 210)]), L(0, 0, 153).z)
  if (d.carve === 'core') {
    const b = dome.box.clone().union(new THREE.Box3(new THREE.Vector3(-BX - 3, -3.6, BZ0 - 5), new THREE.Vector3(BX + 6, BH + 3, 210)))
    s.carve(new THREE.Box3().setFromPoints([L(b.min.x, b.min.y, b.min.z), L(b.max.x, b.max.y, b.max.z)]), -1e9)
  }

  // 連絡艇: 口から x = IN を奥へ進み、奥で回り込んで x = OUT を口の方へ向いて止まる。出るときはそのまま口から出る
  const arc = (a: number) => L(-6 + Math.cos(a) * 16, 0, -6 + Math.sin(a) * 16)
  s.hangar = {
    name: '乗船口', stop: L(OUT, 0, STOP), slow: true,
    inn: [...d.far.inn.map(p => L(...p)), L(IN, 14, 420), L(IN, 1, 250), L(IN, 0, 165), L(IN, 0, 80), L(IN, 0, 10), arc(Math.PI), arc(Math.PI * 1.25), arc(Math.PI * 1.5), arc(Math.PI * 1.75), arc(0), L(OUT, 0, 10)],
    out: [L(OUT, 0, 80), L(OUT, 0, 165), L(OUT, 2, 250), L(OUT, 20, 420), ...d.far.out.map(p => L(...p))],
    // 乗船口の中か（ドームへの通路も含める）
    inside: q => { const m = room(q); return inBay(m) || inWay(m) },
    open: (k) => { for (const { o, sg } of leaves) o.position.set((f * sg * (BX + 2) * THREE.MathUtils.smoothstep(k, 0.15, 1)) / S, 0, (-6 * f * THREE.MathUtils.smoothstep(k, 0, 0.15)) / S) },
  }
}

/** 円周に沿った手すり（ガラスの腰壁・笠木・支柱）。O は円の中心、y は床の高さ。gaps は空ける角度 [中心, 半幅]（θ: x = sinθ, z = cosθ） */
function arcRail(t: Tools, ox: number, oz: number, r: number, y: number, gaps: [number, number][]) {
  // 円弧の手すり（ガラスの腰壁・笠木・支柱）。gaps は [口の中心の角, 半角] で、口の縁でちょうど切る（両端に支柱）。高さは橋の手すりと同じ
  const { B, mesh, steel, cyl } = t, TAU = Math.PI * 2
  const gs = gaps.map(([c, h]) => [((c % TAU) + TAU) % TAU, h] as const).sort((a, b) => a[0] - b[0])
  const runs: [number, number][] = gs.length ? gs.map(([c, h], i) => { const [nc, nh] = gs[(i + 1) % gs.length]!; return [c + h, (i + 1 < gs.length ? nc : nc + TAU) - nh] }) : [[0, TAU]]
  for (const [a0, a1] of runs) {
    if (a1 - a0 < 0.01) continue
    const n = Math.max(1, Math.ceil(((a1 - a0) * r) / 2.5)), da = (a1 - a0) / n
    mesh(new THREE.CylinderGeometry(r, r, 1.0, Math.max(2, n * 2), 1, true, a0, a1 - a0).translate(ox, y + 0.55, oz), t.glass, false).renderOrder = 4
    for (let i = 0; i <= n; i++) {
      const a = a0 + i * da, m = a + da / 2
      if (i < n) B(steel, ox + Math.sin(m) * r, y + 1.08, oz + Math.cos(m) * r, 2 * r * Math.sin(da / 2) + 0.04, 0.08, 0.1, m)
      B(steel, ox + Math.sin(a) * r, y + 0.55, oz + Math.cos(a) * r, 0.06, 1.1, 0.06, 0, cyl)
    }
  }
}

/**
 * C1 アンヴィル「リング・プロムナード」: 直径 300m の円い回廊（幅 44m）に、楕円の肋骨が並んで架かる。
 * 回廊の内側は 8m 下がった中庭で、芝生と木立、水盤の中に交差する 2 つの輪の彫刻。中庭へは四方の大階段で下りる
 */
function ring(t: Tools): Dome {
  const { s, B, R, mesh, lite, rnd, stand, photo, warm, amber, steel, dark, cyl, ball } = t
  const RI = 108, RO = 152, CY = -8, PR = 50, O = new THREE.Vector3(CW, 0, BZ0 - 20 - RO)
  const P = (a: number, r: number) => [O.x + Math.sin(a) * r, O.z + Math.cos(a) * r] as const
  const pave = s.roomMat(0xbdb5a8, 0.75, 0, '{ vec2 q=vOP.xz*uS; vec2 f=abs(fract(q/vec2(1.6,.8))-.5); diffuseColor.rgb*=(.86+.18*vn(q*1.5))*(1.-.2*smoothstep(.45,.5,max(f.x,f.y))); }')
  const stone = s.roomMat(0x8f8a82, 0.8, 0, '{ vec2 q=vOP.xz*uS+vOP.y*uS; diffuseColor.rgb*=.85+.2*vn(q*.9); }')
  const grass = s.roomMat(0x557241, 0.95, 0, '{ vec2 q=vOP.xz*uS; diffuseColor.rgb*=.78+.3*vn(q*.6)+.12*vn(q*4.); }')
  const water = s.roomMat(0x1a3644, 0.05, 0.6, '{ vec2 q=vOP.xz*uS; diffuseColor.rgb*=.8+.3*vn(q*.35+vn(q*1.7)); }')
  const tile = s.roomMat(0x2c5560, 0.4, 0.1)
  const chrome = s.roomMat(0xd8dce2, 0.15, 0.95), wood = s.roomMat(0x9a7350, 0.6)
  const cyan = glowMat(0x8fd0ff, 2.2)
  const lathe = (prof: [number, number][], m: THREE.Material, segs = 256) => mesh(new THREE.LatheGeometry(prof.map(([r, y]) => new THREE.Vector2(r, y)), segs).translate(O.x, 0, O.z), m)

  // 回廊の床と、内側の縁の壁（中庭へ 8m 落ちる）
  lathe([[RI - 0.6, -0.6], [RO, -0.6], [RO, 0], [RI - 0.6, 0], [RI - 0.6, -0.6]], pave)
  lathe([[RI - 1.2, CY - 0.5], [RI - 0.6, CY - 0.5], [RI - 0.6, -0.6], [RI - 1.2, -0.6], [RI - 1.2, CY - 0.5]], stone)
  { const g = 4.6 / RO; mesh(new THREE.LatheGeometry([[RO, -0.6], [RO + 0.6, -0.6], [RO + 0.6, 2.2], [RO, 2.2], [RO, -0.6]].map(([r, y]) => new THREE.Vector2(r, y)), 256, g, Math.PI * 2 - 2 * g).translate(O.x, 0, O.z), stone) } // 外周の縁の低い壁（手すりの外。通路の口を空ける）
  // 床の象嵌の輪と、内縁の下の灯り
  for (const r of [118, 142]) lite(new THREE.RingGeometry(r - 0.15, r + 0.15, 256).rotateX(-Math.PI / 2).translate(O.x, 0.015, O.z), amber)
  lite(new THREE.TorusGeometry(RI - 1.25, 0.1, 6, 256).rotateX(Math.PI / 2).translate(O.x, CY + 1.2, O.z), amber)
  // 中庭: 芝生、水盤のまわりの石の輪、階段の下から水盤へ向かう小道
  lathe([[PR + 6, CY - 0.6], [RI - 1.2, CY - 0.6], [RI - 1.2, CY], [PR + 6, CY], [PR + 6, CY - 0.6]], grass)
  lathe([[PR + 0.8, CY - 0.6], [PR + 6, CY - 0.6], [PR + 6, CY + 0.02], [PR + 0.8, CY + 0.02], [PR + 0.8, CY - 0.6]], pave)
  // 水盤: 縁石、底、水面（水面は描くだけで、底が当たり判定）
  lathe([[PR, CY - 1.5], [PR + 0.8, CY - 1.5], [PR + 0.8, CY + 0.45], [PR, CY + 0.45], [PR, CY - 1.5]], stone, 192)
  mesh(new THREE.CylinderGeometry(PR, PR, 0.3, 128).translate(O.x, CY - 1.65, O.z), tile)
  lite(new THREE.CircleGeometry(PR, 128).rotateX(-Math.PI / 2).translate(O.x, CY - 0.25, O.z), water)
  // 交差する 2 つの輪の彫刻。下は水に沈む。外周に沿う光の線
  for (const sg of [-1, 1]) {
    const ry = sg * 0.45, cy = CY + 16
    mesh(new THREE.TorusGeometry(24, 0.9, 16, 160).rotateY(ry).translate(O.x, cy, O.z), chrome)
    lite(new THREE.TorusGeometry(24.95, 0.12, 6, 160).rotateY(ry).translate(O.x, cy, O.z), cyan)
  }
  for (let i = 0; i < 12; i++) { const [x, z] = P((i / 12) * Math.PI * 2, 30); B(cyan, x, CY - 0.3, z, 1.2, 0.08, 1.2, 0, cyl) } // 水の中の灯り
  // 大階段（四方の斜め）: 回廊の縁から中庭まで 50 段。両脇にガラスの手すり
  const stairs = [0.25, 0.75, 1.25, 1.75].map(f => f * Math.PI), SW = 6, r0 = RI - 0.6, run = 0.32, rise = 0.16, n = 50, r1 = r0 - n * run
  for (const a of stairs) {
    for (let i = 0; i < n - 1; i++) {
      const top = -rise * (i + 1), [x, z] = P(a, r0 - run * (i + 0.5))
      B(stone, x, (top + CY - 0.6) / 2, z, run + 0.01, top - CY + 0.6, SW, a - Math.PI / 2)
    }
    const [px, pz] = P(a, (PR + 6 + r1) / 2)
    B(pave, px, CY - 0.01, pz, r1 - PR - 6 + 0.02, 0.06, SW, a - Math.PI / 2) // 階段の下から水盤の縁の石の輪まで
    // 手すり: 段の両脇の斜めのガラスと笠木
    const tan = new THREE.Vector3(Math.cos(a), 0, -Math.sin(a)), rad = new THREE.Vector3(Math.sin(a), 0, Math.cos(a))
    for (const sg of [-1, 1]) {
      const off = tan.clone().multiplyScalar(sg * (SW / 2 + 0.05)), p = (r: number, y: number) => O.clone().addScaledVector(rad, r).add(off).setY(y)
      mesh(strip([p(r0, 0), p(r1, CY)], [p(r0, 1.05), p(r1, CY + 1.05)]), t.glass, false).renderOrder = 4
      const m = p((r0 + r1) / 2, (CY + 2.1) / 2)
      B(steel, m.x, m.y, m.z, Math.hypot(r0 - r1, CY) + 0.1, 0.08, 0.1, a - Math.PI / 2, undefined, Math.atan2(-CY, r0 - r1))
    }
  }
  // 手すり: 内縁（階段の口を空ける）と外縁（通路の口を空ける）
  arcRail(t, O.x, O.z, RI - 0.3, 0, stairs.map(a => [a, (SW / 2 + 0.1) / RI]))
  arcRail(t, O.x, O.z, RO - 0.3, 0, [[0, 4.6 / RO]])

  // 肋骨: 回廊を跨ぐ楕円の弧 48 本（通路の口の 1 本は除く）。頂部と中ほどを輪でつなぐ
  const ribs: THREE.BufferGeometry[] = [], NR = 48
  for (let i = 1; i < NR; i++) {
    const a = (i / NR) * Math.PI * 2, dir = new THREE.Vector3(Math.sin(a), 0, Math.cos(a))
    const pts = Array.from({ length: 25 }, (_, j) => { const u = (j / 24) * Math.PI; return O.clone().addScaledVector(dir, 130 - 21 * Math.cos(u)).setY(30 * Math.sin(u)) })
    ribs.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 32, 0.45, 6))
    for (const r of [109, 151]) { const [x, z] = P(a, r); B(dark, x, 0.4, z, 1.2, 0.8, 1.2, a) }
  }
  lite(mergeGeometries(ribs)!, steel, true)
  for (const [r, y, w] of [[130, 30, 0.4], [130 - 21 * Math.SQRT1_2, 21.2, 0.3], [130 + 21 * Math.SQRT1_2, 21.2, 0.3]] as const) lite(new THREE.TorusGeometry(r, w, 6, 384).rotateX(Math.PI / 2).translate(O.x, y, O.z), steel, true)
  lite(new THREE.TorusGeometry(130, 0.12, 6, 384).rotateX(Math.PI / 2).translate(O.x, 29.45, O.z), warm)

  // 回廊: 肋骨の間に 1 つおきに植え込みと木、両脇にベンチ。内縁と外縁に街灯
  for (let i = 0; i < NR; i++) {
    const a = ((i + 0.5) / NR) * Math.PI * 2, [x, z] = P(a, 130)
    if (i % 2 === 0) {
      B(stone, x, 0.35, z, 4.6, 0.7, 4.6, a)
      B(t.leaf[0]!, x, 0.72, z, 4.2, 0.06, 4.2, a)
      tree(t, x, 0.7, z, 4 + rnd() * 2)
      for (const sg of [-1, 1]) { const [bx, bz] = P(a, 130 + sg * 4.2); B(wood, bx, 0.45, bz, 3.2, 0.08, 0.6, a); B(dark, bx, 0.22, bz, 3, 0.44, 0.5, a) }
    } else {
      for (const r of [113, 147]) { const [lx, lz] = P(a, r); B(dark, lx, 2, lz, 0.14, 4, 0.14, 0, cyl); B(warm, lx, 4.05, lz, 0.36, 0.2, 0.36, 0, ball) }
    }
  }
  // 中庭の木立（小道と彫刻を避けて）と、水盤の縁のベンチ
  for (let i = 0, m = 0; i < 300 && m < 40; i++) {
    const a = rnd() * Math.PI * 2, r = PR + 10 + rnd() * (RI - PR - 16), [x, z] = P(a, r)
    if (stairs.some(sa => Math.abs(Math.atan2(Math.sin(a - sa), Math.cos(a - sa))) * r < 6)) continue
    m++
    tree(t, x, CY, z, 3.5 + rnd() * 3)
  }
  for (let i = 0; i < 16; i++) {
    const a = ((i + 0.5) / 16) * Math.PI * 2, [x, z] = P(a, PR + 3.4)
    B(wood, x, CY + 0.45, z, 2.8, 0.08, 0.6, a); B(dark, x, CY + 0.22, z, 2.6, 0.44, 0.5, a)
  }

  // 人: 外縁の手すりで外を眺める人と写真を撮る人、回廊を歩く 2 人連れ、中庭の人
  const face = (a: number) => a // 人の前は +Z。角度 a の外向き（sin a, cos a）を向く
  for (let i = 0; i < 40; i++) {
    const a = ((i + rnd() * 0.7) / 40) * Math.PI * 2
    if (Math.abs(Math.atan2(Math.sin(a), Math.cos(a))) < 0.05) continue
    const [x, z] = P(a, RO - 1.3 - rnd() * 0.4)
    ;(i % 4 === 1 ? photo : stand).push(M4(x, 0, z, 1, 0.92 + rnd() * 0.12, 1, face(a) + (rnd() - 0.5) * 0.5))
  }
  for (let i = 0; i < 14; i++) {
    const a = rnd() * Math.PI * 2, [x, z] = P(a, 118 + rnd() * 6), b = a + Math.PI / 2 + (rnd() < 0.5 ? 0 : Math.PI)
    for (const sg of [-1, 1]) stand.push(M4(x + Math.sin(a) * sg * 0.35, 0, z + Math.cos(a) * sg * 0.35, 1, 0.9 + rnd() * 0.1, 1, b))
  }
  for (let i = 0; i < 14; i++) { const a = rnd() * Math.PI * 2, [x, z] = P(a, PR + 2 + rnd() * 3); stand.push(M4(x, CY, z, 1, 0.9 + rnd() * 0.12, 1, face(a) + Math.PI + (rnd() - 0.5))) }
  for (let i = 0; i < 6; i++) { const a = rnd() * Math.PI * 2, [x, z] = P(a, RI - 1.2); photo.push(M4(x, 0, z, 1, 0.92 + rnd() * 0.1, 1, a + Math.PI)) }

  // 彫刻を巻く輪の電光掲示板（回廊から外側の面を見る）
  const tr = 40, th = 3, ty = CY + 30, rim = [ty - th / 2 - 0.08, ty + th / 2 + 0.08].map(e => new THREE.TorusGeometry(tr, 0.1, 6, 192).rotateX(Math.PI / 2).translate(O.x, e, O.z))
  const ticker = new Ticker(2 * Math.PI * tr, th, [new THREE.CylinderGeometry(tr, tr, th, 192, 1, true).translate(O.x, ty, O.z)], TAGS[11]!, false, rim)

  return {
    name: 'リング・プロムナード', en: 'RING PROMENADE', gz: O.z + RO, spawn: new THREE.Vector3(CW, 0.05, O.z + RO - 8), ticker,
    has: q => Math.hypot(q.x - O.x, q.z - O.z) < RO + 3 && q.y > CY - 4 && q.y < 40,
    box: new THREE.Box3(new THREE.Vector3(O.x - RO - 3, CY - 4, O.z - RO - 3), new THREE.Vector3(O.x + RO + 3, 40, O.z + RO + 3)),
    shell: new THREE.CylinderGeometry(RO + 4, RO + 4, 50, 64).translate(O.x, 14, O.z),
  }
}

/**
 * T-03 モノリス「モノリス・ホール」: 72m 四方・高さ 24m の、四方の壁と天井がガラス（船外カメラの映像）の広間。全方位の景色が見える。
 * 床は一面の石で、中央に黒い石碑が立つ。縁にはガラスへ向いた長椅子
 */
function hall(t: Tools): Dome {
  const { s, B, R, mesh, lite, rnd, stand, photo, warm, amber, steel, dark } = t
  const HX = CW, W = 36, ZF = -60, ZB = ZF - 2 * W, H = 24, MZ = (ZF + ZB) / 2, P = 7
  const X = (xr: number) => HX + xr
  const slab = s.roomMat(0x8f8a84, 0.7, 0, '{ vec2 q=vOP.xz*uS; vec2 f=abs(fract(q/vec2(3.,1.5))-.5); diffuseColor.rgb*=(.84+.18*vn(q*.6))*(1.-.25*smoothstep(.46,.5,max(f.x,f.y))); }')
  const wood = s.roomMat(0x9a7350, 0.6)
  const black = s.roomMat(0x07080a, 0.12, 0.6)
  const inlay = s.roomMat(0x2a2c30, 0.25, 0.4)
  const cyan = glowMat(0x9fd8ff, 2.4)

  // 床: 一面の石の床。中央の石碑のまわりに暗い石の象嵌と、縁の光の線
  R(slab, X(-W), -1.6, ZB, X(W), 0, ZF)
  R(inlay, X(-P), -0.2, MZ - P, X(P), 0.01, MZ + P)
  for (const [x0, z0, x1, z1] of [[-P, -P, P, -P], [-P, P, P, P], [-P, -P, -P, P], [P, -P, P, P]] as const) R(amber, X(x0) - 0.06, 0, MZ + z0 - 0.06, X(x1) + 0.06, 0.02, MZ + z1 + 0.06)
  // 黒い石碑（幅 5・高さ 13・厚さ 1.2m）。足もとに青白い光の枠
  B(black, HX, 6.5, MZ, 5, 13, 1.2)
  for (const sg of [-1, 1]) { B(cyan, HX, 0.03, MZ + sg * 1.6, 6.4, 0.04, 0.1); B(cyan, X(sg * 3.2), 0.03, MZ, 0.1, 0.04, 3.3) }

  // 四方の壁と天井はガラス。細い縦の方立と、天井の格子の梁だけ。手前の壁には通路の口（幅 8m・高さ 4.5m）
  const pane = (w: number, h: number, x: number, y: number, z: number, ry: number) => { mesh(new THREE.PlaneGeometry(w, h).rotateY(ry).translate(x, y, z), t.glass, false).renderOrder = 4 }
  pane(2 * W, H - 0.4, HX, (H + 0.4) / 2, ZB, 0)
  for (const sg of [-1, 1]) pane(2 * W, H - 0.4, X(sg * W), (H + 0.4) / 2, MZ, Math.PI / 2)
  pane(W - 4, H - 0.4, X(-(W + 4) / 2), (H + 0.4) / 2, ZF, 0); pane(W - 4, H - 0.4, X((W + 4) / 2), (H + 0.4) / 2, ZF, 0); pane(8, H - 4.5, HX, (H + 4.5) / 2, ZF, 0)
  lite(new THREE.PlaneGeometry(2 * W, 2 * W).rotateX(Math.PI / 2).translate(HX, H, MZ), t.glass).renderOrder = 4
  // 足もとの低い框（縁に沿う灯り）と、四隅の柱、方立（8m おき）
  for (const sg of [-1, 1]) {
    R(dark, X(sg * W) - 0.2, 0, ZB, X(sg * W) + 0.2, 0.4, ZF)
    R(warm, X(sg * (W - 0.25)) - 0.03, 0.36, ZB + 0.5, X(sg * (W - 0.25)) + 0.03, 0.4, ZF - 0.5)
  }
  R(dark, X(-W), 0, ZB - 0.2, X(W), 0.4, ZB + 0.2); R(warm, X(-W) + 0.5, 0.36, ZB + 0.22, X(W) - 0.5, 0.4, ZB + 0.28)
  R(dark, X(-W), 0, ZF - 0.2, X(-4.5), 0.4, ZF + 0.2); R(dark, X(4.5), 0, ZF - 0.2, X(W), 0.4, ZF + 0.2)
  for (const [x, z] of [[-W, ZB], [W, ZB], [-W, ZF], [W, ZF]] as const) B(dark, X(x), H / 2, z, 0.8, H, 0.8)
  for (let u = -W + 8; u < W - 1; u += 8) {
    B(steel, X(u), H / 2, ZB, 0.14, H, 0.3)
    for (const sg of [-1, 1]) B(steel, X(sg * W), H / 2, MZ + u, 0.3, H, 0.14)
    if (Math.abs(u) > 5) B(steel, X(u), H / 2, ZF, 0.14, H, 0.3)
  }
  for (const sg of [-1, 1]) B(dark, X(sg * 4.4), 2.6, ZF - 0.15, 0.8, 5.2, 0.3)
  R(dark, X(-W), H - 0.6, ZF - 0.3, X(W), H, ZF + 0.3)
  B(dark, HX, 5, ZF - 0.15, 9.6, 0.6, 0.3)
  R(dark, X(-W), H - 0.6, ZB - 0.3, X(W), H, ZB + 0.3)
  for (const sg of [-1, 1]) R(dark, X(sg * W) - 0.3, H - 0.6, ZB, X(sg * W) + 0.3, H, ZF)
  for (let u = -W + 12; u < W - 1; u += 12) { B(dark, X(u), H - 0.35, MZ, 0.3, 0.7, 2 * W); B(dark, HX, H - 0.35, MZ + u, 2 * W, 0.7, 0.3) }

  // 縁の通路: ガラスへ向いた長椅子と、足もと灯
  for (let u = -W + 12; u < W - 6; u += 12) {
    for (const sg of [-1, 1]) {
      const x = X(sg * (W - 4)), z = MZ + u
      B(wood, x, 0.45, z, 0.6, 0.08, 4.4); B(dark, x, 0.22, z, 0.5, 0.44, 4); B(wood, x - sg * 0.3, 0.8, z, 0.08, 0.6, 4.4)
    }
    B(wood, X(u), 0.45, ZB + 4, 4.4, 0.08, 0.6); B(dark, X(u), 0.22, ZB + 4, 4, 0.44, 0.5); B(wood, X(u), 0.8, ZB + 4.3, 4.4, 0.6, 0.08)
  }

  // 人: ガラス際で外を眺める人と写真を撮る人、広間の中、石碑の前
  const edge = (i: number): [number, number, number] => {
    const side = i % 4, u = (rnd() - 0.5) * 2 * (W - 3)
    return side === 0 ? [X(u), ZB + 1.2, Math.PI] : side === 1 ? [X(W - 1.2), MZ + u, Math.PI / 2] : side === 2 ? [X(-W + 1.2), MZ + u, -Math.PI / 2] : [X(u * 0.9), ZF - 1.2, 0]
  }
  for (let i = 0; i < 24; i++) {
    const [x, z, f] = edge(i)
    if (i % 4 === 3 && Math.abs(x - HX) < 6) continue
    ;(i % 3 === 1 ? photo : stand).push(M4(x, 0, z, 1, 0.9 + rnd() * 0.12, 1, f + (rnd() - 0.5) * 0.4))
  }
  for (const [x, z, f] of [[0.4, MZ + 18, Math.PI], [-0.5, MZ - 15, 0], [16, MZ + 0.4, -Math.PI / 2]] as const) stand.push(M4(X(x), 0, z, 1, 0.92 + rnd() * 0.1, 1, f))
  for (let i = 0; i < 6; i++) { const a = ((i + 0.5) / 6) * Math.PI * 2; (i % 3 === 0 ? photo : stand).push(M4(HX + Math.sin(a) * 5, 0, MZ + Math.cos(a) * 4.5, 1, 0.9 + rnd() * 0.1, 1, a + Math.PI)) }

  // 天井の縁に沿って内側を向く電光掲示板（四方）。中から見て右へ u が増える
  const TL = 2 * W - 6, TH = 1.6, TY = H - 2.2, inset = W - 0.8
  const side = (ry: number, x: number, z: number, h = TH, dy = 0, off = 0) => new THREE.PlaneGeometry(TL, h).rotateY(ry).translate(x - Math.sin(ry) * off, TY + dy, z - Math.cos(ry) * off)
  const faces = [[0, HX, MZ - inset], [Math.PI, HX, MZ + inset], [Math.PI / 2, X(-inset), MZ], [-Math.PI / 2, X(inset), MZ]] as const
  const ticker = new Ticker(TL, TH, faces.map(([ry, x, z]) => side(ry, x, z)), TAGS[303]!, false,
    faces.flatMap(([ry, x, z]) => [-1, 1].map(e => side(ry, x, z, 0.12, e * (TH / 2 + 0.06), 0.01))))

  return {
    name: 'モノリス・ホール', en: 'MONOLITH HALL', gz: ZF, spawn: new THREE.Vector3(CW, 0.05, ZF - 5), ticker,
    has: q => Math.abs(q.x - HX) < W + 1 && q.z < ZF + 0.5 && q.z > ZB - 1 && q.y > -3 && q.y < H + 2,
    box: new THREE.Box3(new THREE.Vector3(HX - W - 2, -3, ZB - 2), new THREE.Vector3(HX + W + 2, H + 3, ZF + 2)),
    shell: new THREE.BoxGeometry(2 * W + 6, H + 6, 2 * W + 6).translate(HX, H / 2, MZ),
  }
}

/**
 * M-7 メリディアン「アーキペラゴ」: LN-057 の島を小さくした浮き島の群れ。中央の島（半径 20m）から橋で 3 つの島へ、その先へさらに 4 つの島へ渡る。
 * 島ごとに高さが違い、橋はその間をゆるい坂でつなぐ。中央の島には日時計（指針は石垣の緯度 24°）と、上に浮かぶ輪の電光掲示板
 */
function isles(t: Tools): Dome {
  const { s, B, mesh, lite, rnd, stand, photo, steel, dark, cyl, ball } = t
  // 島の中の灯りは眩しくないよう、ほかのドームの 8 割の明るさにする
  const warm = glowMat(0xffd6a0, 2.8), amber = glowMat(0xffb070, 2.4)
  const gz = -70, O = new THREE.Vector3(CW, 0, -100), W = 3.3
  const grass = s.roomMat(0x557241, 0.95, 0, '{ vec2 q=vOP.xz*uS; diffuseColor.rgb*=.78+.3*vn(q*.6)+.12*vn(q*4.); }')
  const stone = s.roomMat(0x9a938a, 0.8, 0, '{ vec2 q=vOP.xz*uS; vec2 f=abs(fract(q/vec2(1.2,.6))-.5); diffuseColor.rgb*=(.85+.2*vn(q*2.))*(1.-.25*smoothstep(.45,.5,max(f.x,f.y))); }')
  const rock = s.roomMat(0x5d5045, 0.95, 0, '{ vec3 q=vOP*uS; diffuseColor.rgb*=.6+.5*vn(q.xz*.15+q.y*.3)+.2*vn(q.xy*.8); }')
  const wood = s.roomMat(0x9a7350, 0.6), white = s.roomMat(0xe4e1da, 0.5), brass = s.roomMat(0xc9a256, 0.28, 0.9)
  const cyan = glowMat(0x8fd0ff, 1.76), cone = new THREE.ConeGeometry(0.5, 1, 20)

  // 島: 中心（部屋の m、O からの相対）、上面の高さ y、半径 r。parent は橋でつながる内側の島
  interface Isle { x: number; z: number; y: number; r: number; parent?: number; gaps: number[] }
  const L: Isle[] = []
  const add = (x: number, z: number, y: number, r: number, parent?: number) => { L.push({ x: O.x + x, z: O.z + z, y, r, parent, gaps: [] }); return L.length - 1 }
  const deg = Math.PI / 180, from = (i: number, a: number, d: number) => [L[i]!.x - O.x + Math.sin(a * deg) * d, L[i]!.z - O.z + Math.cos(a * deg) * d] as const
  const hub = add(0, 0, 0, 20)
  const east = add(...from(hub, 70, 56), 4, 11, hub), west = add(...from(hub, -70, 56), 2, 11, hub), back = add(...from(hub, 180, 58), -3, 12, hub)
  add(...from(east, 150, 36), 7, 8, east)
  add(...from(west, -140, 36), -1, 8, west)
  add(...from(back, -135, 38), -6, 8, back)
  add(...from(back, 135, 38), 0, 8, back)
  const ang = (a: Isle, b: { x: number; z: number }) => Math.atan2(b.x - a.x, b.z - a.z)
  // 入口（通路の出口）から中央の島へ渡る橋の口
  L[hub]!.gaps.push(0)
  for (const I of L) if (I.parent !== undefined) { const P = L[I.parent]!; P.gaps.push(ang(P, I)); I.gaps.push(ang(I, P)) }
  const hw = (I: Isle) => (W / 2 + 0.15) / (I.r - 0.35)
  const free = (I: Isle, a: number, pad: number) => I.gaps.every(g => Math.abs(Math.atan2(Math.sin(a - g), Math.cos(a - g))) > hw(I) + pad / I.r)
  const at = (I: Isle, a: number, r: number) => [I.x + Math.sin(a) * r, I.z + Math.cos(a) * r] as const

  for (const I of L) {
    const T = I.y, R = I.r
    // 上面の芝生と、縁の石の縁取り（芝生とほぼ同じ高さ。手すりは橋と同じく床から立てる。橋の口を空ける）
    mesh(new THREE.CylinderGeometry(R - 0.6, R - 0.6, 0.6, 96).translate(I.x, T - 0.3, I.z), grass)
    const curb = [[-0.7, T - 1.2], [-0.7, T + 0.04], [0, T + 0.04], [0, T - 1.2], [-0.7, T - 1.2]].map(([x, y]) => new THREE.Vector2(R + x!, y!))
    const gs = I.gaps.slice().sort((a, b) => a - b), h = hw(I)
    for (let i = 0; i < gs.length; i++) {
      const a0 = gs[i]! + h, a1 = (i + 1 < gs.length ? gs[i + 1]! : gs[0]! + Math.PI * 2) - h
      if (a1 - a0 > 0.01) mesh(new THREE.LatheGeometry(curb, Math.max(8, Math.ceil(((a1 - a0) * R) / 1.2)), a0, a1 - a0).translate(I.x, 0, I.z), stone)
      for (const e of [gs[i]! - h, gs[i]! + h]) { const [x, z] = at(I, e, R - 0.35); B(stone, x, T - 0.58, z, 0.7, 1.24, 0.1, e - Math.PI / 2) }
    }
    // 手すりは橋の手すりの位置（橋の中心線から W/2）でちょうど切り、高さも橋とそろえて、橋の手すりにつなぐ
    arcRail(t, I.x, I.z, R - 0.35, T, I.gaps.map(g => [g, Math.asin(W / 2 / (R - 0.35))]))
    // 島の下の先細りの岩塊。輪郭を少しずつ乱す
    const depth = R * 1.5, prof: THREE.Vector2[] = []
    for (let i = 0; i <= 20; i++) { const u = i / 20; prof.push(new THREE.Vector2(Math.max(0.3, R * Math.pow(1 - u, 0.7) * (0.97 + 0.05 * Math.sin(i * 2.3 + R))), T - 1.2 - u * depth)) }
    prof.reverse()
    const g = new THREE.LatheGeometry(prof, 56), p = g.attributes.position!
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i), a = Math.atan2(z, x)
      const f = y < T - 1.6 ? 1 + 0.12 * Math.sin(a * 5 + y * 0.21 + R) + 0.07 * Math.sin(a * 13 - y * 0.5) + 0.05 * Math.sin(a * 29 + y * 1.3) : 1
      p.setX(i, x * f); p.setZ(i, z * f)
    }
    g.computeVertexNormals()
    mesh(g.translate(I.x, 0, I.z), rock)
    lite(new THREE.TorusGeometry(R - 0.2, 0.1, 6, 128).rotateX(Math.PI / 2).translate(I.x, T - 1.4, I.z), amber)
    lite(new THREE.TorusGeometry(Math.max(1, R * 0.15), 0.15, 6, 48).rotateX(Math.PI / 2).translate(I.x, T - 1.2 - depth * 0.97, I.z), cyan)
    // 中心から橋の口へ向かう小道
    const inner = I === L[hub] ? 8 : 2
    for (const a of I.gaps) { const [x, z] = at(I, a, (inner + R - 0.7) / 2); B(stone, x, T + 0.04, z, R - 0.7 - inner, 0.08, W, a - Math.PI / 2) }
    // 縁に沿って外を向いた長椅子と、街灯
    const nb = Math.round(R / 3)
    for (let i = 0; i < nb; i++) {
      const a = ((i + 0.5) / nb) * Math.PI * 2 + R
      if (!free(I, a, 2.5)) continue
      const [x, z] = at(I, a, R - 2.6), [bx, bz] = at(I, a, R - 2.9)
      B(wood, x, T + 0.42, z, 2.4, 0.08, 0.5, a); B(dark, x, T + 0.2, z, 2.2, 0.4, 0.4, a); B(wood, bx, T + 0.75, bz, 2.4, 0.6, 0.08, a)
    }
    for (let i = 0; i < Math.max(2, Math.round(R / 4)); i++) {
      const a = (i / Math.max(2, Math.round(R / 4))) * Math.PI * 2 + 0.4
      if (!free(I, a, 2)) continue
      const [x, z] = at(I, a, R - 4.5); B(dark, x, T + 1.8, z, 0.12, 3.6, 0.12, 0, cyl); B(warm, x, T + 3.65, z, 0.32, 0.18, 0.32, 0, ball)
    }
    // 木（小道と広場を避けて）
    for (let i = 0, n = 0; i < 60 && n < Math.round(R / 3.2); i++) {
      const a = rnd() * Math.PI * 2, r = (I === L[hub] ? 10 : 3.5) + rnd() * (R - (I === L[hub] ? 14 : 7.5)), [x, z] = at(I, a, r)
      if (!free(I, a, 3.5) || r < 3) continue
      n++
      tree(t, x, T, z, 3 + rnd() * 2.5)
    }
    // 外を眺める人
    for (let i = 0; i < Math.round(R / 2.5); i++) {
      const a = rnd() * Math.PI * 2
      if (!free(I, a, 1.5)) continue
      const [x, z] = at(I, a, R - 1.3)
      ;(i % 3 === 1 ? photo : stand).push(M4(x, T, z, 1, 0.9 + rnd() * 0.12, 1, a + (rnd() - 0.5) * 0.5))
    }
  }

  // 橋: 床版・桁・ガラスの手すり・足もとの灯り。両端は島の縁から 1.2m 内側まで。
  // 手すりは両端から t0・t1（水平の長さ）だけ短くして、島の手すりの輪に届く所から始める
  const bridge = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, t0 = 0, t1 = 0) => {
    const dx = x1 - x0, dz = z1 - z0, run = Math.hypot(dx, dz), len = Math.hypot(run, y1 - y0)
    const ry = Math.atan2(-dz, dx), rz = Math.atan2(y1 - y0, run), nx = -dz / run, nz = dx / run
    const mx = (x0 + x1) / 2, my = (y0 + y1) / 2, mz = (z0 + z1) / 2
    B(stone, mx, my - 0.25, mz, len, 0.5, W, ry, undefined, rz)
    B(dark, mx, my - 1.0, mz, len, 1.0, 1.4, ry, undefined, rz)
    const P = (u: number) => [x0 + dx * u, y0 + (y1 - y0) * u, z0 + dz * u] as const, u0 = t0 / run, u1 = 1 - t1 / run
    const [ax, ay, az] = P(u0), [bx, by, bz] = P(u1), rl = len * (u1 - u0)
    for (const sg of [-1, 1]) {
      const ox = nx * sg * W / 2, oz = nz * sg * W / 2, v = (x: number, y: number, z: number) => new THREE.Vector3(x + ox, y, z + oz)
      mesh(strip([v(ax, ay + 0.05, az), v(bx, by + 0.05, bz)], [v(ax, ay + 1.05, az), v(bx, by + 1.05, bz)]), t.glass, false).renderOrder = 4
      B(steel, (ax + bx) / 2 + ox, (ay + by) / 2 + 1.08, (az + bz) / 2 + oz, rl + 0.04, 0.08, 0.1, ry, undefined, rz)
      B(warm, mx + ox * 0.88, my + 0.03, mz + oz * 0.88, len, 0.03, 0.06, ry, undefined, rz)
      B(amber, mx + ox * 1.01, my - 0.5, mz + oz * 1.01, len, 0.06, 0.03, ry, undefined, rz)
      const n = Math.max(1, Math.round(rl / 2))
      for (let i = 0; i <= n; i++) { const [x, y, z] = P(u0 + ((u1 - u0) * i) / n); B(steel, x + ox, y + 0.55, z + oz, 0.06, 1.1, 0.06, 0, cyl) }
    }
    // 橋の上の人
    if (rnd() < 0.7) { const u = 0.3 + rnd() * 0.4; stand.push(M4(x0 + dx * u + nx * 0.6, y0 + (y1 - y0) * u, z0 + dz * u + nz * 0.6, 1, 0.92 + rnd() * 0.1, 1, Math.atan2(nx, nz))) }
  }
  // 島の手すりの輪（半径 r - 0.35）と橋の手すりの線（中心線から W/2）が交わる所までの、床版の端からの長さ
  const trim = (I: Isle) => Math.sqrt((I.r - 0.35) ** 2 - (W / 2) ** 2) - (I.r - 1.2)
  { const H = L[hub]!; bridge(CW, 0, gz, CW, H.y, H.z + H.r - 1.2, 0, trim(H)) }
  for (const I of L) {
    if (I.parent === undefined) continue
    const P = L[I.parent]!, a = ang(P, I)
    bridge(...(([x, z]) => [x, P.y, z] as const)(at(P, a, P.r - 1.2)), ...(([x, z]) => [x, I.y, z] as const)(at(I, a + Math.PI, I.r - 1.2)), trim(P), trim(I))
  }

  // 中央の島: 石の広場と日時計（文字盤の半径 5m、指針は 24° 傾ける）
  const H = L[hub]!, T = H.y
  mesh(new THREE.CylinderGeometry(8, 8, 0.1, 64).translate(H.x, T + 0.05, H.z), stone)
  mesh(new THREE.CylinderGeometry(5, 5, 0.2, 64).translate(H.x, T + 0.15, H.z), brass)
  mesh(new THREE.CylinderGeometry(4.6, 4.6, 0.22, 64).translate(H.x, T + 0.16, H.z), stone)
  for (let i = 0; i <= 12; i++) {
    const a = -Math.PI / 2 + (i / 12) * Math.PI, len = i % 3 === 0 ? 3.6 : 2.6
    lite(new THREE.BoxGeometry(0.1, 0.03, len).translate(0, 0, len / 2 + 0.6).rotateY(a + Math.PI).translate(H.x, T + 0.28, H.z), brass)
  }
  const gn = new THREE.Shape([new THREE.Vector2(-2.6, 0), new THREE.Vector2(2.6, 0), new THREE.Vector2(2.6, 5.2 * Math.tan(24 * deg))])
  mesh(new THREE.ExtrudeGeometry(gn, { depth: 0.2, bevelEnabled: false }).translate(0, 0, -0.1).rotateY(Math.PI / 2).translate(H.x, T + 0.27, H.z), brass)
  lite(new THREE.TorusGeometry(8, 0.06, 6, 96).rotateX(Math.PI / 2).translate(H.x, T + 0.11, H.z), amber)
  for (let i = 0; i < 6; i++) {
    const a = ((i + 0.5) / 6) * Math.PI * 2, [x, z] = at(H, a, 6.6)
    if (!free(H, a, 1)) continue
    B(wood, x, T + 0.42, z, 2.4, 0.08, 0.5, a + Math.PI); B(dark, x, T + 0.2, z, 2.2, 0.4, 0.4, a + Math.PI)
  }
  for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2 + 0.3; (i % 3 === 0 ? photo : stand).push(M4(H.x + Math.sin(a) * 5.8, T, H.z + Math.cos(a) * 5.8, 1, 0.9 + rnd() * 0.1, 1, a + Math.PI)) }

  // 東の島: 白い東屋。奥の島: 小さなカフェ（カウンターとパラソルの卓）
  { const I = L[east]!, y = I.y
    for (const [u, v] of [[-2.6, -2.6], [2.6, -2.6], [-2.6, 2.6], [2.6, 2.6]] as const) B(white, I.x + u, y + 1.6, I.z + v, 0.25, 3.2, 0.25)
    B(white, I.x, y + 3.35, I.z, 6.6, 0.3, 6.6); B(warm, I.x, y + 3.18, I.z, 4.6, 0.03, 4.6)
    B(wood, I.x, y + 0.42, I.z, 3.2, 0.08, 0.6); B(dark, I.x, y + 0.2, I.z, 3, 0.4, 0.5)
    stand.push(M4(I.x - 0.6, y, I.z + 1, 1, 0.93, 1, 2.5), M4(I.x + 0.5, y, I.z + 1.3, 1, 0.9, 1, -2.6)) }
  { const I = L[back]!, y = I.y, a = ang(I, L[hub]!) + Math.PI, [cx, cz] = at(I, a, 4)
    B(wood, cx, y + 0.55, cz, 4.5, 1.1, 0.9, a); B(white, cx, y + 1.13, cz, 4.7, 0.06, 1.1, a)
    for (const [u, v] of [[-4, -2], [3.5, -3], [0, 3]] as const) {
      const x = I.x + u, z = I.z + v
      B(dark, x, y + 0.53, z, 0.12, 1.05, 0.12, 0, cyl); B(white, x, y + 1.07, z, 0.9, 0.04, 0.9, 0, cyl)
      B(dark, x, y + 1.6, z, 0.05, 1.1, 0.05, 0, cyl); B(white, x, y + 2.3, z, 2.6, 0.6, 2.6, 0, cone)
      stand.push(M4(x + 0.7, y, z, 1, 0.9 + rnd() * 0.1, 1, -Math.PI / 2))
    } }

  // 中央の島の上に浮かぶ輪の電光掲示板（内側から見る）
  const tr = 14, th = 1.8, ty = T + 9, rim = [ty - th / 2 - 0.06, ty + th / 2 + 0.06].map(e => new THREE.TorusGeometry(tr, 0.08, 6, 160).rotateX(Math.PI / 2).translate(H.x, e, H.z))
  const ticker = new Ticker(2 * Math.PI * tr, th, [new THREE.CylinderGeometry(tr, tr, th, 160, 1, true).translate(H.x, ty, H.z)], TAGS[707]!, true, rim)

  const RR = 102
  return {
    name: 'アーキペラゴ', en: 'ARCHIPELAGO', gz, spawn: new THREE.Vector3(CW, 0.05, gz - 3), ticker,
    has: q => Math.hypot(q.x - O.x, q.z - O.z) < RR && q.y > -50 && q.y < 40,
    box: new THREE.Box3(new THREE.Vector3(O.x - RR, -50, O.z - RR), new THREE.Vector3(O.x + RR, 40, O.z + RR)),
    shell: new THREE.SphereGeometry(RR + 6, 48, 24).translate(O.x, -5, O.z),
  }
}
