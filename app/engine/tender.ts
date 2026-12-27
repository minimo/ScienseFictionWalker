import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { MeshBVH } from 'three-mesh-bvh'
import { patch } from './atmosphere'
import { M4, glowMat, instanced } from './city'
import { textTexture } from './landmarks'
import { Crowd } from './people'
import type { Fleet } from './ships/fleet'
import { Loft, pchip, type Ship } from './ships/kit'
import { STREET_Y, rng } from './world'

/**
 * 連絡艇: 離島ターミナル沖の連絡船発着場から飛び立ち、連絡船の格納庫口から直接乗り入れる、トラムのような客室を持つ飛行艇。
 * 艇の座標は +X が前、+Y が上、客室の床が y = 0（接地脚の下端は y = -LEG）。
 * 停泊すると脚を縮めて KNEEL だけ低く構え（床は地面から LEG - KNEEL）、左舷の乗降扉を開けて踏み段を下ろす。乗り降りは踏み段を歩いて行う
 */
const LEG = 1.6, KNEEL = 0.9
/** 踏み段の高さ（構えたときの床の高さ） */
const RISE = LEG - KNEEL
const VMAX = 330, ACC = 15, DWELL = 35
/** 呼んだ艇が着くまでの秒数 */
const CALL = 20

type P3 = readonly [number, number, number]
/**
 * 航路（格納庫を持つ連絡船ごと）: spots は発着場で艇が降りる場所（艇ごとに 1 か所、地面の x, z）、
 * out は発着場の上空から船の近くまでの往路、back は船の近くから発着場の上空までの復路（世界座標）。
 * どちらも LN-057 の船底より下を南へ抜けてから昇る。
 * 降りる場所は発着場（中心 PAD、半径 58m）の上に、半径 40m の円に沿って 45° おきに 8 か所。2 か所ずつ北東・南東・南西・北西に分け、
 * 北の桟橋の付け根と、中央の LN-057 の光柱（南へ発つ航路が北西から横切らないよう）を避ける
 */
const PAD = [160, -380] as const
const spot = (deg: number): [number, number] => [PAD[0] + 40 * Math.sin((deg * Math.PI) / 180), PAD[1] + 40 * Math.cos((deg * Math.PI) / 180)]
const ROUTES: Record<string, { spots: [number, number][]; out: P3[]; back: P3[] }> = {
  'LN-003 グランドアーク': {
    spots: [spot(22.5), spot(67.5)],
    out: [[330, 95, -540], [700, 350, -1300], [2500, 900, -3500]],
    back: [[3300, 800, -3000], [900, 300, -1000], [380, 120, -650]],
  },
  // C1 へは LN-003 の上を越えて行く
  'C1 アンヴィル': {
    spots: [spot(202.5), spot(247.5)],
    out: [[250, 110, -560], [1400, 1300, -2800], [3600, 2350, -6200]],
    back: [[3900, 2350, -6000], [1600, 1250, -2600], [430, 140, -640]],
  },
  // T-03 へは LN-057 の船底の下を南南西へ抜ける（その西に並ぶ脚の間を通る）
  'T-03 モノリス': {
    spots: [spot(292.5), spot(337.5)],
    out: [[40, 100, -520], [-30, 700, -2600]],
    back: [[-30, 700, -2600], [40, 110, -520]],
  },
  // M-7 へは LN-003 の北を東へ越え、竹富島の沖から M-7 の船尾の側へ回る
  'M-7 メリディアン': {
    spots: [spot(112.5), spot(157.5)],
    out: [[320, 100, -520], [2500, 1500, -2300]],
    back: [[2500, 1500, -2200], [420, 130, -560]],
  },
}

/**
 * 乗降扉の踏み段（艇の座標）: 扉口の中心 xc、歩ける幅 x0〜x1、敷居 z0（床の端）から段の下端 z1 まで。
 * 扉口は左舷の後ろ（x -8.75〜-6.65）
 */
export const STEP = { xc: -7.7, x0: -8.25, x1: -7.15, z0: -2.15, z1: -2.82 }
/** 踏み段の上の床の高さ（艇の座標、敷居より内側は 0） */
export const stepY = (z: number) => -RISE * THREE.MathUtils.clamp((STEP.z0 - z) / (STEP.z0 - STEP.z1), 0, 1)
/** 踏み段をしまうときの回し角（扉の内側に立つ） */
const STOW = 2.37

/**
 * 胴の外板の区分（艇の座標、シェーダーで画素ごとに判定）: 0 外板・1 窓・2 乗降扉（左舷の後ろ）。
 * 窓は角の丸い 7 枚の並びと、前の操縦席を包むガラス
 */
const KIND_GLSL = `
float tRR(vec2 p, vec2 a, vec2 b, float r){ vec2 q=max(max(a+r-p,p-(b-r)),0.); return length(q)-r; }
int tKind(vec3 p){
  if(p.z<0. && tRR(p.xy, vec2(-8.75,.02), vec2(-6.65,2.25), .35)<0.) return 2;
  if(p.y>.85 && p.x>8.5-(p.y-.85)*.7) return 1;
  if(abs(p.z)>1.3){ float i=floor((p.x+6.2)/2.); if(i>=0.&&i<7.&&tRR(vec2(p.x+6.2-i*2.,p.y), vec2(.16,1.), vec2(1.84,2.2), .3)<0.) return 1; }
  return 0;
}`

/**
 * 客室の内張り（trim）: 窓の下は木の腰板と細い金属の見切り、窓のまわりは濃い灰色の枠、窓の間に縦の継ぎ目、
 * 荷棚より上は明るい天井に板の継ぎ目
 */
const TRIM_GLSL = `{ vec3 p=vOP; vec3 c=diffuseColor.rgb;
  float i=clamp(floor((p.x+6.2)/2.),0.,6.), dw=(p.x>-6.4&&p.x<7.9)?tRR(vec2(p.x+6.2-i*2.,p.y), vec2(.16,1.), vec2(1.84,2.2), .3):9.;
  if(p.y<.92){ float g=fract(p.x/.6); c=vec3(.21,.13,.08)*(.85+.15*vn(vec2(p.x*.6,p.y*14.)))*(1.-.35*smoothstep(.47,.5,abs(g-.5))); }
  else if(p.y<.96) c=vec3(.55,.56,.58);
  else if(p.y<2.42){ if(abs(fract((p.x+6.2)/2.+.5)-.5)*2.<.012&&p.x>-6.2&&p.x<7.8) c*=.7; }
  else { c*=1.06; if(abs(fract(p.x/1.2)-.5)>.49) c*=.82; }
  if(dw<.11) c=dw>.085?vec3(.6,.6,.62):vec3(.13,.14,.16);
  diffuseColor.rgb=c; }`

/** 外板と内張りの間の厚み */
const WALL = 0.18
let JAMBS: { win: THREE.BufferGeometry; door: THREE.BufferGeometry; rim: THREE.BufferGeometry } | null = null
/**
 * 外板と内張りの間をふさぐ帯。窓と扉口は輪郭に沿って胴の中心線から横へ、操縦席のガラスはその縁の 2 枚の平面の中で放射状に、
 * 光線を内張りと外板へ当てて、当たった 2 点を結ぶ。rim は扉の板の縁（扉と一緒に動く。少し内側）
 */
function jambs(outer: THREE.BufferGeometry, inner: THREE.BufferGeometry) {
  const bo = new MeshBVH(outer, { indirect: true }), bi = new MeshBVH(inner, { indirect: true }), ray = new THREE.Ray()
  const hit = (b: MeshBVH, o: THREE.Vector3, d: THREE.Vector3) => { ray.set(o, d); const h = b.raycastFirst(ray, THREE.DoubleSide); return h ? h.point.clone() : null }
  // rays: [起点, 向き]（輪郭の順）。ok なら使う。closed なら輪を閉じる
  const strip = (rays: [THREE.Vector3, THREE.Vector3][], closed: boolean, ok = (_: THREE.Vector3) => true) => {
    const pr = rays.map(([o, d]) => { const a = hit(bi, o, d), b = hit(bo, o, d); return a && b && ok(a) && ok(b) ? [a, b.addScaledVector(d, -0.003)] as const : null })
    const v: number[] = [], n = pr.length
    for (let k = 0; k < (closed ? n : n - 1); k++) {
      const p = pr[k], q = pr[(k + 1) % n]
      if (!p || !q) continue
      for (const w of [p[0], p[1], q[0], q[1], q[0], p[1]]) v.push(w.x, w.y, w.z)
    }
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); g.computeVertexNormals()
    return g
  }
  // 角の丸い四角の輪郭（x, y）。辺は 0.2m おきに刻む
  const rr = (x0: number, y0: number, x1: number, y1: number, r: number) => {
    const pts: [number, number][] = []
    const cs = [[x1 - r, y1 - r], [x0 + r, y1 - r], [x0 + r, y0 + r], [x1 - r, y0 + r]]
    cs.forEach(([cx, cy], i) => {
      for (let k = 0; k <= 8; k++) { const a = ((i + k / 8) * Math.PI) / 2; pts.push([cx! + r * Math.cos(a), cy! + r * Math.sin(a)]) }
      const [nx, ny] = cs[(i + 1) % 4]!, a1 = ((i + 1) * Math.PI) / 2, ex = cx! + r * Math.cos(a1), ey = cy! + r * Math.sin(a1)
      const fx = nx! + r * Math.cos(a1), fy = ny! + r * Math.sin(a1), m = Math.floor(Math.hypot(fx - ex, fy - ey) / 0.2)
      for (let k = 1; k < m; k++) pts.push([ex + ((fx - ex) * k) / m, ey + ((fy - ey) * k) / m])
    })
    return pts
  }
  const side = (pts: [number, number][], sz: number) => pts.map(([x, y]) => [new THREE.Vector3(x, y, 0), new THREE.Vector3(0, 0, sz)] as [THREE.Vector3, THREE.Vector3])
  const win: THREE.BufferGeometry[] = []
  for (const sz of [-1, 1]) for (let i = 0; i < 7; i++) win.push(strip(side(rr(-6.2 + i * 2 + 0.16, 1, -6.2 + i * 2 + 1.84, 2.2, 0.3), sz), true))
  // 操縦席のガラス: 後ろの縁は平面 x + 0.7y = 9.095（y > 0.85）、下の縁は平面 y = 0.85（x > 8.5）
  const e2 = new THREE.Vector3(-0.7, 1, 0).normalize(), c1 = new THREE.Vector3(7.975, 1.6, 0), r1: [THREE.Vector3, THREE.Vector3][] = []
  for (let k = 0; k <= 160; k++) { const t = -Math.PI / 2 + (Math.PI * 2 * k) / 160; r1.push([c1, new THREE.Vector3(0, 0, Math.cos(t)).addScaledVector(e2, Math.sin(t))]) }
  win.push(strip(r1, false, p => p.y > 0.85))
  const c2 = new THREE.Vector3(8.5, 0.85, 0), r2: [THREE.Vector3, THREE.Vector3][] = []
  for (let k = 0; k <= 80; k++) { const t = -Math.PI / 2 + (Math.PI * k) / 80; r2.push([c2, new THREE.Vector3(Math.cos(t), 0, Math.sin(t))]) }
  win.push(strip(r2, false))
  const door = strip(side(rr(-8.75, 0.02, -6.65, 2.25, 0.35), -1), true), rim = strip(side(rr(-8.74, 0.03, -6.66, 2.24, 0.34), -1), true)
  return { win: mergeGeometries(win), door, rim }
}

/**
 * 胴の材質。part の区分だけを描く（ほかは捨てる）。-1 は遠景用で全部を 1 枚で描き、窓は暗いガラスの色で塗る。
 * skin は宇宙船と同じく明るい灰色に板の継ぎ目と、舷側の琥珀色の灯りの線
 */
function hullMat(part: -1 | 0 | 1 | 2, m: THREE.MeshStandardMaterial, skin: boolean, direct?: string, trim = false) {
  return patch(m, {
    key: `tender${part}${skin ? 's' : m.side}${direct ?? ''}${trim ? 't' : ''}`, direct, vertPars: 'varying vec3 vOP;', vert: 'vOP=position;', fragPars: `varying vec3 vOP;${KIND_GLSL}`,
    color: (part < 0 ? 'int tK=tKind(vOP);' : `if(tKind(vOP)!=${part}) discard;`) + (skin ? `{ vec3 p=vOP; float a=abs(fract(p.x/1.7)-.5), b=abs(fract((p.y*.8+abs(p.z)*.6)/.9)-.5);
      float l=max(smoothstep(.475,.5,a), smoothstep(.465,.5,b)*step(.3,fract(p.x/3.4)));
      diffuseColor.rgb*=(1.-.22*l)*(.93+.07*vn(p.xz*1.3+p.y));
      if(p.y>.5&&p.y<.85&&abs(p.z)>1.4) diffuseColor.rgb*=.42;
      if(p.y<-.35) diffuseColor.rgb*=.75; }` : '') + (trim ? TRIM_GLSL : '') + (part < 0 ? 'if(tK==1) diffuseColor.rgb=vec3(.07,.09,.11);' : ''),
    emis: (skin ? `if(abs(vOP.y-.42)<.03&&abs(vOP.z)>1.4) totalEmissiveRadiance+=vec3(1.,.8,.52)*2.2;` : '') + (part < 0 ? 'if(tK==1) totalEmissiveRadiance+=vec3(1.,.86,.66)*.3;' : ''),
  })
}
/** 機関ポッドと翼の外板 */
function podMat(color: number) {
  return patch(new THREE.MeshStandardMaterial({ color, roughness: 0.3, metalness: 0.25 }), {
    key: 'tender-pod', vertPars: 'varying vec3 vOP;', vert: 'vOP=position;', fragPars: 'varying vec3 vOP;',
    color: `{ vec3 p=vOP; float a=abs(fract(p.x/1.4)-.5); diffuseColor.rgb*=(1.-.2*smoothstep(.47,.5,a))*(.93+.07*vn(p.xz*1.3+p.y)); }`,
  })
}

/**
 * 艇の形。宇宙船と同じ断面のロフトで作る流線形の胴（客室）に、窓の帯、左右の機関ポッド、接地脚。
 * near は近景（外装と、その中の客室 cabin）、far は画面で小さいときの粗い外装だけの形（Tenders.updateLod で切り替える）
 */
function model() {
  const g = new THREE.Group(), near = new THREE.Group(), cabin = new THREE.Group(), far = new THREE.Group(), r = rng(57)
  g.add(near, far); near.add(cabin)
  far.visible = false
  const std = (c: number, rough: number, metal: number, side: THREE.Side = THREE.FrontSide, o: THREE.MeshStandardMaterialParameters = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: rough, metalness: metal, side, ...o })
  // 客室の内装は太陽の影を受けない（速く動く艇では影マップの格子で影がちらつくので）。代わりに直射光を弱めて窓越しの明るさにする
  const IN = '.22'
  const inMat = (c: number, rough: number, metal = 0, side: THREE.Side = THREE.FrontSide) => patch(new THREE.MeshStandardMaterial({ color: c, roughness: rough, metalness: metal, side }), { key: 'tender-in', direct: IN })
  const floor = inMat(0x6a655e, 0.75), dark = inMat(0x1d2024, 0.5, 0.6), pod = podMat(0xc9cbd0)
  const glassP: THREE.MeshStandardMaterialParameters = { transparent: true, opacity: 0.13, depthWrite: false }
  const glass = patch(new THREE.MeshStandardMaterial({ color: 0x9fb8cc, roughness: 0.05, metalness: 0.4, side: THREE.DoubleSide, ...glassP }), { key: 'dome-glass' })
  const add = (geo: THREE.BufferGeometry, m: THREE.Material, cast = true, to: THREE.Object3D = near) => { const o = new THREE.Mesh(geo, m); o.castShadow = cast; o.receiveShadow = true; to.add(o); return o }
  // 胴: [x, 幅, 上高, 下高, 中心 z, 中心 y, 超楕円指数]。外板と内張りの 2 枚で、窓と扉はシェーダーで抜く
  const body = new Loft([
    [-12.2, 2.2, 1.1, 0.8, 0, 1.25, 2.2], [-11, 3.7, 1.85, 1.25, 0, 1.1, 2.4], [-8.5, 4.75, 2.38, 1.65, 0, 1.0, 2.7], [0, 4.95, 2.45, 1.75, 0, 0.95, 2.8],
    [7, 4.8, 2.4, 1.7, 0, 0.95, 2.7], [9.5, 4.0, 1.95, 1.45, 0, 0.95, 2.4], [11.6, 2.5, 1.2, 1.0, 0, 0.85, 2.1], [12.6, 0.5, 0.3, 0.3, 0, 0.75, 2],
  ])
  const outer = body.geo(200, 72), inner = body.geo(200, 72, -WALL), mid = body.geo(200, 72, -WALL / 2)
  // 窓・扉口・操縦席のガラスの縁の抱き（外板と内張りの間をふさぐ）。どの艇も同じ形なので 1 度だけ作る
  JAMBS ??= jambs(outer, inner)
  const skin = hullMat(0, std(0xdcdcde, 0.3, 0.25), true)
  add(outer, skin); add(inner, hullMat(0, std(0xd6d0c6, 0.7, 0, THREE.BackSide), false, IN, true), false, cabin)
  add(mid, hullMat(1, std(0x9fb8cc, 0.05, 0.4, THREE.DoubleSide, glassP), false), false).renderOrder = 4
  // 乗降扉: 停泊中は外へ少し出て後ろへ滑る
  const dg = new THREE.Group()
  add(outer, hullMat(2, std(0xdcdcde, 0.3, 0.25), true), false, dg); add(inner, hullMat(2, std(0xd6d0c6, 0.7, 0, THREE.BackSide), false, IN, true), false, dg)
  near.add(dg)
  add(JAMBS.win, inMat(0x8f9298, 0.45, 0.3, THREE.DoubleSide), false)
  add(JAMBS.door, inMat(0x3a3e44, 0.45, 0.5, THREE.DoubleSide), false)
  add(JAMBS.rim, std(0xc4c4c6, 0.35, 0.3, THREE.DoubleSide), false, dg)
  // 胴の断面（艇の座標 x での内側の輪郭、壁の内寄り inset）に沿った仕切り。door があれば床から幅 2·door[0]、高さ door[1] の口を開ける
  const bulk = (x: number, inset: number, door?: [number, number]) => {
    const st = body.st, w = pchip(st, x, 1) / 2 - inset, top = pchip(st, x, 2) - inset, bot = pchip(st, x, 3) - inset
    const cy = pchip(st, x, 5), e = 2 / Math.max(0.8, pchip(st, x, 6)), pts: THREE.Vector2[] = []
    for (let i = 0; i <= 96; i++) {
      const th = -0.6 + ((Math.PI + 1.2) * i) / 96, c = Math.cos(th), sn = Math.sin(th)
      const y = cy + Math.sign(sn) * Math.pow(Math.abs(sn), e) * (sn > 0 ? top : bot)
      if (y > 0.005) pts.push(new THREE.Vector2(Math.sign(c) * Math.pow(Math.abs(c), e) * w, y))
    }
    if (door) pts.push(new THREE.Vector2(-door[0], 0), new THREE.Vector2(-door[0], door[1]), new THREE.Vector2(door[0], door[1]), new THREE.Vector2(door[0], 0))
    return new THREE.ShapeGeometry(new THREE.Shape(pts)).rotateY(-Math.PI / 2).translate(x, 0, 0)
  }
  // 客室の材質: 床の通路の紺の絨毯、後ろの乗降口まわりの明るい床、座席の紺の布・白い背の殻・生成りの枕カバー、木の板、白い化粧板
  const carpet = inMat(0x26314a, 0.95), tile = inMat(0x9a958c, 0.55), fabric = inMat(0x2e4470, 0.85), shell = inMat(0xe9e7e2, 0.35)
  const cover = inMat(0xd8cfbd, 0.7), wood = inMat(0x6b4a32, 0.5, 0, THREE.DoubleSide), panel = inMat(0xe4e1da, 0.5, 0, THREE.DoubleSide)
  const steel = inMat(0xc8ccd2, 0.25, 0.9), warm = glowMat(0xffd7a3, 1.5)
  // 床: 灰色の床板に、通路の絨毯とその縁の足元灯、後ろの乗降口の前は明るい床と、敷居の琥珀色の灯り
  add(new THREE.BoxGeometry(19.6, 0.3, 4.3).translate(0.4, -0.15, 0), floor, true, cabin)
  add(new THREE.BoxGeometry(13.1, 0.012, 0.92).translate(0.25, 0.006, 0), carpet, false, cabin)
  for (const sz of [-1, 1]) add(new THREE.BoxGeometry(13.1, 0.016, 0.025).translate(0.25, 0.008, sz * 0.47), glowMat(0xffcf94, 1.4), false, cabin)
  add(new THREE.BoxGeometry(2.7, 0.012, 3.9).translate(-7.65, 0.006, 0), tile, false, cabin)
  add(new THREE.BoxGeometry(1.7, 0.02, 0.05).translate(STEP.xc, 0.03, STEP.z0 + 0.25), glowMat(0xffb35c, 2.4), false, cabin)
  // 座席: 1 人掛けを通路の両側に 2 脚ずつ、前向きに 8 列。座面と背もたれは布、背の後ろは白い殻、枕カバー、肘掛けと脚は金属
  const RB = (w: number, h: number, d: number, rad: number, x: number, y: number, z: number, rz = 0) => new RoundedBoxGeometry(w, h, d, 2, rad).rotateZ(rz).translate(x, y, z)
  const merge = (gs: THREE.BufferGeometry[]) => mergeGeometries(gs.map(q => (q.index ? q.toNonIndexed() : q)))
  const sFab = merge([RB(0.5, 0.12, 0.58, 0.045, 0, 0.43, 0), RB(0.11, 0.72, 0.58, 0.045, -0.25, 0.88, 0, 0.12)])
  const sHead = RB(0.12, 0.22, 0.44, 0.05, -0.31, 1.37, 0, 0.12), sShell = RB(0.05, 0.94, 0.62, 0.02, -0.34, 0.84, 0, 0.12)
  const sPocket = merge([new THREE.BoxGeometry(0.03, 0.34, 0.46).rotateZ(0.12).translate(-0.37, 0.72, 0), new THREE.BoxGeometry(0.035, 0.03, 0.5).rotateZ(0.12).translate(-0.375, 1.02, 0)])
  const sMetal = merge([0.31, -0.31].map(z => new THREE.BoxGeometry(0.44, 0.05, 0.06).translate(-0.02, 0.66, z)).concat([new THREE.BoxGeometry(0.26, 0.38, 0.08).translate(-0.04, 0.19, 0), new THREE.BoxGeometry(0.4, 0.03, 0.5).translate(-0.02, 0.36, 0)]))
  const seatM: THREE.Matrix4[] = [], seatAt: [number, number][] = []
  for (let i = 0; i < 8; i++) for (const z of [-1.6, -0.92, 0.92, 1.6]) { const x = -5.3 + i * 1.45; seatM.push(M4(x, 0, z)); seatAt.push([x, z]) }
  seatM.push(M4(9.25, 0, 0)) // 操縦席
  cabin.add(instanced(sFab, fabric, seatM), instanced(sHead, cover, seatM), instanced(sShell, shell, seatM), instanced(sMetal, dark, seatM), instanced(sPocket, inMat(0x3a3f47, 0.7), seatM))
  // 荷棚: 窓の上に左右 1 本ずつ。前の縁と、下を照らす灯り
  for (const sz of [-1, 1]) {
    add(new THREE.BoxGeometry(13.2, 0.04, 0.44).translate(-0.1, 2.52, sz * 1.66), shell, false, cabin)
    add(new THREE.BoxGeometry(13.2, 0.11, 0.035).translate(-0.1, 2.49, sz * 1.44), dark, false, cabin)
    add(new THREE.BoxGeometry(13.2, 0.012, 0.05).translate(-0.1, 2.494, sz * 1.52), warm, false, cabin)
  }
  // 天井: 中央に座席の列ごとの光る天井板と、その縁
  const lit: THREE.Matrix4[] = []
  for (let i = 0; i < 9; i++) lit.push(M4(-6.05 + i * 1.45, 3.205, 0, 1.25, 0.03, 0.66))
  cabin.add(instanced(new THREE.BoxGeometry(1, 1, 1), glowMat(0xffe6c4, 0.42), lit))
  for (const sz of [-1, 1]) add(new THREE.BoxGeometry(13.6, 0.06, 0.04).translate(-0.3, 3.19, sz * 0.42), dark, false, cabin)
  // 後ろの壁は木の板。艇名と、右舷の荷物棚（スーツケース）。乗降口の両脇の握り棒と、扉の上の案内灯
  add(bulk(-9.1, WALL + 0.02), wood, false, cabin)
  const logo = patch(new THREE.MeshBasicMaterial({ map: textTexture('連絡艇 はやて', 768, 128, 'rgba(0,0,0,0)', '#f3dcb8', 84), transparent: true, color: new THREE.Color(1.3, 1.3, 1.3) }), { key: 'sign' })
  add(new THREE.PlaneGeometry(1.9, 0.32).rotateY(Math.PI / 2).translate(-9.08, 1.9, 0), logo, false, cabin)
  add(new THREE.BoxGeometry(1.4, 0.04, 0.42).translate(-7.75, 0.55, 1.83), wood, false, cabin)
  add(new THREE.BoxGeometry(1.4, 0.04, 0.42).translate(-7.75, 1.15, 1.83), wood, false, cabin)
  for (const x of [-8.43, -7.07]) add(new THREE.BoxGeometry(0.04, 1.15, 0.42).translate(x, 0.575, 1.83), wood, false, cabin)
  for (const [x, y, h, c] of [[-8.1, 0.57, 0.5, 0x8a3b2e], [-7.55, 0.57, 0.42, 0x2f5d6b], [-7.9, 1.17, 0.34, 0xb59a6a]] as const) add(new THREE.BoxGeometry(0.42, h, 0.26).translate(x, y + h / 2, 1.84), inMat(c, 0.5), false, cabin)
  for (const x of [STEP.xc - 1.0, STEP.xc + 1.0]) add(new THREE.CylinderGeometry(0.022, 0.022, 2.2, 12).translate(x, 1.1, -1.82), steel, false, cabin)
  const exit = patch(new THREE.MeshBasicMaterial({ map: textTexture('乗降口', 384, 120, '#10161c', '#7fe0a8', 70), color: new THREE.Color(1.5, 1.5, 1.5) }), { key: 'sign' })
  add(new THREE.PlaneGeometry(0.62, 0.19).translate(STEP.xc, 2.42, -1.78), exit, false, cabin)
  // 前の仕切り: 白い化粧板に操縦席へのガラスの口、その上に行き先の表示（Tender が付ける）。手前の左右に荷物置き
  add(bulk(7.3, WALL + 0.02, [0.78, 2.2]), panel, false, cabin)
  add(new THREE.PlaneGeometry(1.56, 2.2).rotateY(Math.PI / 2).translate(7.3, 1.1, 0), glass, false, cabin).renderOrder = 4
  add(new THREE.BoxGeometry(0.06, 0.4, 1.7).translate(7.25, 2.5, 0), dark, false, cabin)
  for (const sz of [-1, 1]) {
    add(new THREE.BoxGeometry(0.9, 0.04, 0.5).translate(6.75, 0.5, sz * 1.75), wood, false, cabin)
    add(new THREE.BoxGeometry(0.9, 0.04, 0.5).translate(6.75, 1.05, sz * 1.75), wood, false, cabin)
    add(new THREE.BoxGeometry(0.04, 1.07, 0.5).translate(6.32, 0.535, sz * 1.75), wood, false, cabin)
  }
  // 操縦席: 計器盤と、その上の光る画面
  add(new THREE.BoxGeometry(0.9, 0.95, 1.8).translate(10.2, 0.47, 0), dark, true, cabin)
  for (const z of [-0.45, 0.45]) add(new THREE.PlaneGeometry(0.6, 0.34).rotateY(-Math.PI / 2).rotateZ(-0.6).translate(9.8, 1.05, z), glowMat(0x6fc6ff, 1.3), false, cabin)
  // 左右の機関ポッドと、胴とつなぐ短い翼。下面に浮上ファンの光、後ろに推進器の光
  const pods: Loft[] = [], wings: Loft[] = []
  for (const sz of [-1, 1]) {
    const z = sz * 3.6
    pods.push(new Loft([[-5.5, 0.5, 0.25, 0.25, z, 0.7, 2], [-4.6, 1.3, 0.62, 0.6, z, 0.7, 2.3], [3.5, 1.45, 0.7, 0.66, z, 0.7, 2.4], [5.8, 1.2, 0.55, 0.5, z, 0.65, 2.2], [6.6, 0.4, 0.2, 0.2, z, 0.6, 2]]))
    add(pods.at(-1)!.geo(80, 40), pod)
    add(new THREE.CircleGeometry(0.45, 24).rotateY(-Math.PI / 2).translate(-5.52, 0.7, z), glowMat(0xa8c8ff, 4), false)
    for (const x of [-2.5, 2]) add(new THREE.CircleGeometry(0.5, 24).rotateX(Math.PI / 2).translate(x, 0.02, z), glowMat(0x9fc4ff, 2.6), false)
    for (const x of [-4.4, 5.3]) add(new THREE.SphereGeometry(0.09, 8, 6).translate(x, 1.12, z), glowMat(0xffd08a, 5), false)
  }
  // 翼は胴の外板と内張りの間から生やす（客室の中には出さない）
  for (const sz of [-1, 1]) {
    const st: [number, number, number, number, number, number, number][] = [[2.38, 3.4, 0.16, 0.14, 0, 0.75, 2.6], [3.0, 3.1, 0.15, 0.13, -0.2, 0.75, 2.6], [3.4, 2.9, 0.14, 0.12, -0.3, 0.75, 2.6]]
    wings.push(new Loft(sz > 0 ? st : st.map(([z, ...r]) => [-z, ...r] as typeof st[number]).reverse(), 'z'))
    add(wings.at(-1)!.geo(20, 24), pod)
  }
  // 接地脚（ポッドの下に 2 本ずつと、船首の下に 1 本）。停泊中は縮む（脚は上端 y = 0.4 を軸に縮め、足は下端と一緒に上がる）
  const legs = new THREE.Group(), feet = new THREE.Group()
  near.add(legs, feet)
  for (const [x, z] of [[-2.8, -3.6], [-2.8, 3.6], [3, -3.6], [3, 3.6], [9.6, 0]] as const) {
    add(new THREE.CylinderGeometry(0.1, 0.13, LEG + 0.4, 10).translate(x, -LEG / 2 + 0.2, z), dark, true, legs)
    add(new THREE.CylinderGeometry(0.34, 0.4, 0.12, 16).translate(x, -LEG + 0.06, z), dark, true, feet)
  }
  // 乗降扉の踏み段（敷居を軸に回して下ろす。しまうときは扉の内側に立てる）
  const stair = new THREE.Group(), stp = inMat(0x8d9096, 0.45, 0.6)
  stair.position.set(STEP.xc, -0.02, STEP.z0)
  near.add(stair)
  const run = STEP.z0 - STEP.z1
  for (let i = 1; i <= 2; i++) {
    const y = -(RISE * i) / 3, z = -0.04 - (run / 3) * (i - 0.5)
    add(new THREE.BoxGeometry(1.5, 0.05, run / 3 + 0.04).translate(0, y - 0.025, z), stp, true, stair)
    add(new THREE.BoxGeometry(1.5, 0.014, 0.03).translate(0, y + 0.002, z - run / 6 + 0.015), glowMat(0xffc27a, 2.2), false, stair)
  }
  add(new THREE.BoxGeometry(1.5, 0.05, 0.08).translate(0, -0.025, -0.04), stp, true, stair)
  const sideS = new THREE.Shape([new THREE.Vector2(0.02, 0.02), new THREE.Vector2(-run - 0.06, -RISE + 0.02), new THREE.Vector2(-run - 0.06, -RISE + 0.12), new THREE.Vector2(-run + 0.1, -RISE + 0.12), new THREE.Vector2(0.02, -0.14)])
  for (const sx of [-1, 1]) add(new THREE.ExtrudeGeometry(sideS, { depth: 0.04, bevelEnabled: false }).rotateY(-Math.PI / 2).translate(sx * 0.77 + 0.02, 0, 0), dark, true, stair)
  // 航海灯と艇名
  add(new THREE.SphereGeometry(0.12, 10, 8).translate(11.2, 1.0, -1.35), glowMat(0xff3030, 4), false)
  add(new THREE.SphereGeometry(0.12, 10, 8).translate(11.2, 1.0, 1.35), glowMat(0x30ff70, 4), false)
  add(new THREE.SphereGeometry(0.12, 10, 8).translate(-12.25, 1.25, 0), glowMat(0xffffff, 4), false)
  const name = patch(new THREE.MeshBasicMaterial({ map: textTexture('連絡艇 はやて', 768, 128, 'rgba(0,0,0,0)', '#e8e5df', 80), transparent: true }), { key: 'sign' })
  for (const sz of [-1, 1]) add(new THREE.PlaneGeometry(2.6, 0.36).rotateY(sz > 0 ? 0 : Math.PI).translate(2.8, 0.68, sz * 2.5), name, false)
  // 後ろの立ち席の乗客、座席の乗客、操縦士
  const stand: THREE.Matrix4[] = [], sit: THREE.Matrix4[] = [M4(9.25, 0, 0, 1, 1, 1, Math.PI / 2)]
  for (const [x, z, a] of [[-8.4, 0.8, -Math.PI / 2 - 0.3], [-6.6, 1.3, 2.4]] as const) stand.push(M4(x, 0, z, 1, 0.92 + r() * 0.1, 1, a))
  const free = seatAt.slice()
  for (let i = 0; i < 11; i++) { const [x, z] = free.splice(Math.floor(r() * free.length), 1)[0]!; sit.push(M4(x - 0.06, 0, z, 1, 0.95 + r() * 0.08, 1, Math.PI / 2 + (r() - 0.5) * 0.16)) }
  cabin.add(new Crowd('stand', stand, { env: 0.6, still: true }).group, new Crowd('sit', sit, { env: 0.6, still: true }).group)
  // 胴の外板より内側のもの（客室）は影を受けない
  const box = new THREE.Box3(new THREE.Vector3(-12.3, -0.35, -2.4), new THREE.Vector3(12.7, 3.45, 2.4)), c = new THREE.Vector3()
  g.traverse(o => {
    const m = o as THREE.Mesh
    if (!m.isMesh) return
    const mm = Array.isArray(m.material) ? m.material[0] : m.material
    if (m.geometry === outer || m.geometry === mid || mm === pod) return
    m.geometry.computeBoundingBox()
    if (box.containsPoint(m.geometry.boundingBox!.getCenter(c)) || (o as THREE.InstancedMesh).isInstancedMesh || (o.parent !== near && o.parent !== cabin)) m.receiveShadow = false
  })
  // 遠景: 胴は窓も 1 枚で塗る粗いロフト、ポッドと翼は 1 つにまとめ、灯りは色ごとにまとめる（客室・脚・艇名は省く）
  const fm = (geo: THREE.BufferGeometry, m: THREE.Material, cast = true) => { const o = new THREE.Mesh(geo, m); o.castShadow = cast; o.receiveShadow = cast; far.add(o) }
  fm(body.geo(56, 24), hullMat(-1, std(0xdcdcde, 0.3, 0.25), true))
  fm(mergeGeometries([...pods.map(l => l.geo(16, 12)), ...wings.map(l => l.geo(4, 8))]), pod)
  const disc = (rad: number, f: (g: THREE.BufferGeometry) => THREE.BufferGeometry) => f(new THREE.CircleGeometry(rad, 10))
  const thr: THREE.BufferGeometry[] = [], fans: THREE.BufferGeometry[] = []
  for (const sz of [-1, 1]) {
    const z = sz * 3.6
    thr.push(disc(0.45, q => q.rotateY(-Math.PI / 2).translate(-5.52, 0.7, z)))
    for (const x of [-2.5, 2]) fans.push(disc(0.5, q => q.rotateX(Math.PI / 2).translate(x, 0.02, z)))
  }
  fm(mergeGeometries(thr), glowMat(0xa8c8ff, 4), false)
  fm(mergeGeometries(fans), glowMat(0x9fc4ff, 2.6), false)
  return { g, door: dg, near, far, cabin, legs, feet, stair }
}


/** 1 区間の経路: 弧長と、場所ごとの速さの上限から求めた時刻表 */
class Leg {
  curve: THREE.CatmullRomCurve3
  t: number[] = []
  T: number
  constructor(pts: THREE.Vector3[], cap: (p: THREE.Vector3) => number) {
    this.curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal')
    const N = 4000, a = new THREE.Vector3(), b = new THREE.Vector3(), s: number[] = [0], ps: THREE.Vector3[] = []
    this.curve.getPoint(0, a)
    ps.push(a.clone())
    for (let i = 1; i <= N; i++) { this.curve.getPoint(i / N, b); s.push(s[i - 1]! + a.distanceTo(b)); a.copy(b); ps.push(b.clone()) }
    const l = s[N]!
    let t = 0
    this.t.push(0)
    for (let i = 1; i <= N; i++) {
      const ds = s[i]! - s[i - 1]!, sm = (s[i]! + s[i - 1]!) / 2
      const v = Math.max(0.8, Math.min(VMAX, cap(ps[i]!), Math.sqrt(2 * ACC * sm), Math.sqrt(2 * ACC * (l - sm))))
      t += ds / v
      this.t.push(t)
    }
    this.T = t
  }
  /** 出発から t 秒後の位置と進む向き */
  at(t: number, p: THREE.Vector3, d: THREE.Vector3) {
    let lo = 0, hi = this.t.length - 1
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (this.t[m]! < t) lo = m; else hi = m }
    const k = THREE.MathUtils.clamp(this.t[hi]! > this.t[lo]! ? (t - this.t[lo]!) / (this.t[hi]! - this.t[lo]!) : 0, 0, 1)
    const u = THREE.MathUtils.clamp((lo + k) / (this.t.length - 1), 0, 1)
    this.curve.getPoint(u, p)
    this.curve.getTangent(u, d)
  }
}

/** 歩ける客室の床（艇の座標）: 中央の通路と、後ろの立ち席 */
export const CABIN = { x0: -8.6, x1: 6.6, aisle: 0.5, rear: -6.3, rearZ: 1.6 }

const ramp = (d: number, r0: number, r1: number, v0: number) => v0 + (VMAX - v0) * THREE.MathUtils.smoothstep(d, r0, r1)

export class Tender {
  private m = model()
  group = this.m.g
  /** 乗降扉の開き具合 0〜1 */
  private open = 0
  /** legs[0]: 発着場 → 格納庫、legs[1]: 格納庫 → 発着場 */
  legs: Leg[]
  cycle: number
  t = 0
  private yaw: number
  private bank = 0
  constructor(public spot: THREE.Vector3, public ship: Ship, out: P3[], back: P3[]) {
    const H = ship.hangar!, lift = LEG / ship.scale
    // 格納庫の経路は甲板の高さで指してあるので、客室の床の高さへ上げる
    const L = (v: THREE.Vector3) => v.clone().setY(v.y + lift).applyMatrix4(ship.home), W = (a: P3) => new THREE.Vector3(...a)
    const stop = L(H.stop), up = spot.clone().setY(spot.y + 40)
    // 発着場と格納庫の近くでは速さを落とす（中で向きを変える格納庫では、さらに落とす）
    const cap = (p: THREE.Vector3) => {
      const d = p.distanceTo(stop)
      return Math.min(ramp(p.distanceTo(spot), 40, 900, 11), ramp(d, 600, 2400, 34), H.slow ? ramp(d, 25, 260, 7) : VMAX)
    }
    this.legs = [
      new Leg([spot, up, ...out.map(W), ...H.inn.map(L), stop], cap),
      new Leg([stop, ...H.out.map(L), ...back.map(W), up, spot], cap),
    ]
    this.cycle = this.legs.reduce((k, l) => k + DWELL + l.T, 0)
    // 客室の前の仕切りの上の表示
    const sc = patch(new THREE.MeshBasicMaterial({ map: textTexture(`連絡船発着場 ⇄ ${ship.name}`, 1024, 200, '#0d1218', '#9fd6ff', 76), color: new THREE.Color(1.6, 1.6, 1.6) }), { key: 'sign' })
    this.m.cabin.add(new THREE.Mesh(new THREE.PlaneGeometry(1.5, 0.29).rotateY(-Math.PI / 2).translate(7.2, 2.5, 0), sc))
    this.yaw = Math.atan2(-(out[0]![2] - spot.z), out[0]![0] - spot.x)
  }
  /** 客室（反射では描かない） */
  get cabin() { return this.m.cabin }
  /** 近景（外装と客室）か、遠景（粗い外装だけ）か */
  setNear(on: boolean) { this.m.near.visible = on; this.m.far.visible = !on }
  /** 行き先の名前（0 発着場 / 1 連絡船。船の乗船口に着く） */
  stopName(i: number) { return i ? this.ship.name : '連絡船発着場' }
  /** 今どこにいるか: 停泊中ならその場所 at（0 発着場 / 1 格納庫）と出発までの wait、飛んでいれば区間 leg と経過 run、到着までの eta */
  state() {
    let t = ((this.t % this.cycle) + this.cycle) % this.cycle
    for (let i = 0; i < 2; i++) {
      if (t < DWELL) return { at: i, eta: 0, wait: DWELL - t, run: 0, leg: -1 }
      t -= DWELL
      if (t < this.legs[i]!.T) return { at: -1, eta: this.legs[i]!.T - t, wait: 0, run: t, leg: i }
      t -= this.legs[i]!.T
    }
    return { at: 0, eta: 0, wait: DWELL, run: 0, leg: -1 }
  }
  /** 停泊地 i に次に着くまでの秒数（0 なら停泊中） */
  eta(i: number) {
    const s = this.state()
    if (s.at === i) return 0
    if (s.at >= 0) return s.wait + this.legs[s.at]!.T
    return s.leg === 1 - i ? s.eta : s.eta + DWELL + this.legs[1 - i]!.T
  }
  /** 停泊地 i を出るまでの秒数（停泊中でなければ -1） */
  leaving(i: number) { const s = this.state(); return s.at === i ? s.wait : -1 }
  /** ready: 船が停泊していて乗り入れられるか。そうでなければ発着場・格納庫で出発を待つ（格納庫にいれば船と一緒に行く） */
  update(dt: number, ready: boolean) {
    const s = this.state(), sh = this.ship
    // 船へ向かう途中で船が出たら、遠いうちはその場で待つ（近ければそのまま格納庫に入って船と一緒に行く）
    const far = s.leg === 0 && this.group.position.distanceTo(sh.hangar!.stop.clone().applyMatrix4(sh.home)) > 2500
    if (ready || (s.at < 0 && !far) || s.wait > dt + 0.5) this.t += dt
    this.place(dt)
  }
  place(dt: number) {
    const s = this.state(), p = new THREE.Vector3(), d = new THREE.Vector3(), o = this.group, sh = this.ship
    if (s.at === 0) this.legs[0]!.at(0, p, d)
    else if (s.at === 1) this.legs[1]!.at(0, p, d)
    else this.legs[s.leg]!.at(s.run, p, d)
    // 船の近くでは、停泊位置から動いた船に合わせて動く
    const stop = sh.hangar!.stop.clone().applyMatrix4(sh.home)
    const w = 1 - THREE.MathUtils.smoothstep(p.distanceTo(stop), 900, 2500), q = new THREE.Quaternion()
    if (w > 0 && sh.away) {
      p.lerp(p.clone().applyMatrix4(sh.delta), w)
      d.lerp(d.clone().transformDirection(sh.delta), w)
      q.setFromRotationMatrix(sh.delta).slerp(new THREE.Quaternion(), 1 - w)
    }
    // 水平に進んでいるときだけ向きを変える（垂直に昇り降りする間は保つ）。曲がる向きへ少し傾く
    const hz = Math.hypot(d.x, d.z)
    if (hz > 0.35) {
      const yaw = Math.atan2(-d.z, d.x), turn = Math.atan2(Math.sin(yaw - this.yaw), Math.cos(yaw - this.yaw))
      this.yaw = yaw
      if (dt > 0 && s.at < 0) this.bank = THREE.MathUtils.lerp(this.bank, THREE.MathUtils.clamp((turn / dt) * 0.6, -0.2, 0.2), 1 - Math.exp(-dt * 1.5))
    } else this.bank *= Math.exp(-dt * 2)
    if (s.at < 0) p.y += Math.sin(this.t * 1.3) * 0.04 * THREE.MathUtils.clamp(s.run / 10, 0, 1)
    const pitch = s.at >= 0 ? 0 : THREE.MathUtils.clamp(Math.atan2(d.y, Math.max(hz, 1e-3)) * 0.2, -0.1, 0.1)
    // 停泊すると脚を縮めて低く構え、乗降扉を開け（外へ少し出て後ろへ滑る）、踏み段を下ろす。出発の前に逆の順で戻す（5 秒ずつ）
    const want = s.at >= 0 && s.wait > 7 && s.wait < DWELL - 1 ? 1 : 0
    this.open = dt > 0 ? this.open + Math.sign(want - this.open) * Math.min(Math.abs(want - this.open), dt * 0.2) : want
    const S = THREE.MathUtils.smootherstep, kn = KNEEL * S(this.open, 0, 0.35), k = S(this.open, 0.35, 0.72), m = this.m
    m.door.position.set(-2.1 * THREE.MathUtils.smoothstep(k, 0.25, 1), 0, -0.14 * THREE.MathUtils.smoothstep(k, 0, 0.25))
    m.stair.rotation.x = STOW * (1 - S(this.open, 0.74, 1))
    m.stair.visible = this.open > 0.36
    const ls = (LEG + 0.4 - kn) / (LEG + 0.4)
    m.legs.scale.y = ls; m.legs.position.y = 0.4 * (1 - ls); m.feet.position.y = kn
    p.y -= kn
    o.position.copy(p)
    o.quaternion.copy(q).multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(-this.bank, this.yaw, pitch, 'YXZ')))
    o.updateMatrixWorld(true)
  }
  /** 格納庫の扉を開けておく距離にいるか */
  nearHangar() {
    const sh = this.ship, st = sh.hangar!.stop.clone().applyMatrix4(sh.home)
    if (sh.away) st.applyMatrix4(sh.delta)
    return this.group.position.distanceTo(st) < 1300
  }
  /** 踏み段が下りきっていて、歩いて乗り降りできるか */
  get walkable() { return this.open >= 1 && this.state().at >= 0 }
  /** 乗降扉を開ける途中か（停泊中で、まだ歩いて乗り降りできない） */
  get opening() { const s = this.state(); return s.at >= 0 && s.wait > 7 && this.open < 1 }
}

/** のりばの前に立っているときの案内: stop 0 は発着場・1 は格納庫、boat はそこに停泊中の艇、eta は次の艇が着くまでの秒数、call で呼ぶ */
export interface Berth { route: Route; stop: number; boat?: Tender; eta: number; call: () => number }

/** 1 航路の運航（2 隻）。発着場と、格納庫を持つ連絡船 1 隻を往復する */
export class Route {
  boats: Tender[] = []
  private door = 0
  /** 出ていった艇のために扉を開けておく残りの秒数 */
  private hold = 0
  constructor(private fleet: Fleet, public ship: Ship, def: (typeof ROUTES)[string], group: THREE.Group) {
    def.spots.forEach(([x, z], i) => {
      const b = new Tender(new THREE.Vector3(x, STREET_Y + LEG, z), ship, def.out, def.back)
      b.t = (b.cycle * i) / 2 + 10; b.place(0); this.boats.push(b); group.add(b.group)
    })
    group.add(padSign(this.boats.map(b => b.spot), ship.name))
  }
  /** 船が停泊していて乗り入れられるか */
  ready() { const s = this.ship, f = this.fleet.flights.find(f => f.ship === s); return !s.away && (f?.phase ?? 'dock') === 'dock' }
  update(dt: number) {
    const ok = this.ready()
    for (const b of this.boats) b.update(dt, ok)
    // 格納庫の扉: 艇が近づくと開き、中に着いたら閉じる。出発の少し前に開け、艇が出て少ししてから閉じる（扉は 4 秒で開閉）
    const H0 = this.ship.hangar!, inv0 = this.ship.group.matrixWorld.clone().invert()
    for (const b of this.boats) { const st = b.state(); if (st.leg === 1 && H0.inside(b.group.position.clone().applyMatrix4(inv0))) this.hold = 6 }
    this.hold = Math.max(0, this.hold - dt)
    const want = this.hold > 0 || this.boats.some(b => { const st = b.state(); return st.at === 1 ? ok && st.wait < 6 : st.leg === 0 && b.nearHangar() }) ? 1 : 0
    this.door += Math.sign(want - this.door) * Math.min(Math.abs(want - this.door), dt * 0.25)
    this.ship.hangar!.open(THREE.MathUtils.smootherstep(this.door, 0, 1))
    this.ship.hangarOpen = this.door
    // 展望室から乗船口を描いていない間は、中に停まった艇も描かない
    const H = this.ship.hangar!, inv = H.hidden ? this.ship.group.matrixWorld.clone().invert() : null
    for (const b of this.boats) b.group.visible = !inv || !H.inside(b.group.position.clone().applyMatrix4(inv))
  }
  /**
   * のりばで艇を呼ぶ。stop 0 は発着場（boat はそののりばの艇）、1 は格納庫（いちばん早く着く艇）。
   * 着くまで CALL 秒より遠ければ、その艇の運航を進めて CALL 秒後に着くようにする。着くまでの秒数を返す（運休中は -1）
   */
  call(stop: number, boat?: Tender) {
    if (!this.ready()) return -1
    const b = boat ?? [...this.boats].sort((p, q) => p.eta(stop) - q.eta(stop))[0]!, e = b.eta(stop)
    if (e <= CALL) return e
    b.t += e - CALL
    // 格納庫は 1 か所なので、もう 1 隻が続けて着くなら間を空ける
    if (stop === 1) for (const o of this.boats) if (o !== b) { const g = CALL + DWELL + 10, eo = o.eta(1); if (eo < g) o.t -= g - eo }
    return CALL
  }
  /** 停泊地の名前 */
  stopName(i: number) { return this.boats[0]!.stopName(i) }
  near(pos: THREE.Vector3, ship: Ship | null): Berth | null {
    if (!ship) {
      if (pos.y < 3 || pos.y > 5) return null
      const b = this.boats.find(b => Math.hypot(pos.x - b.spot.x, pos.z - b.spot.z) < 16)
      return b ? { route: this, stop: 0, boat: b.state().at === 0 ? b : undefined, eta: b.eta(0), call: () => this.call(0, b) } : null
    }
    if (ship !== this.ship) return null
    const st = this.ship.hangar!.stop.clone().applyMatrix4(ship.home)
    if (pos.distanceTo(st) > 45) return null
    return { route: this, stop: 1, boat: this.boats.find(b => b.state().at === 1), eta: Math.min(...this.boats.map(b => b.eta(1))), call: () => this.call(1) }
  }
}

/** 連絡艇の運航。格納庫を持つ連絡船（LN-003・C1）ごとに航路を持つ */
export class Tenders {
  group = new THREE.Group()
  routes: Route[]
  constructor(fleet: Fleet) {
    this.routes = fleet.ships.filter(s => s.hangar && ROUTES[s.name]).map(s => new Route(fleet, s, ROUTES[s.name]!, this.group))
  }
  update(dt: number) { for (const r of this.routes) r.update(dt) }
  /** 画面で大きく見える艇（全長が約 110px 超）と、乗っている艇だけを近景の形で描く。pxRad は 1 ラジアンあたりの画素数 */
  updateLod(cam: THREE.Vector3, pxRad: number, ride: Tender | null) {
    for (const r of this.routes) for (const b of r.boats) b.setNear(b === ride || (26 * pxRad) / Math.max(1, b.group.position.distanceTo(cam)) > 110)
  }
  boats() { return this.routes.flatMap(r => r.boats) }
  /** 全艇の客室 */
  cabins() { return this.routes.flatMap(r => r.boats.map(b => b.cabin)) }
  /** 艇の航路 */
  of(b: Tender) { return this.routes.find(r => r.boats.includes(b))! }
  /**
   * 立っている場所の前ののりば。発着場（ship = null、pos は世界座標）か、格納庫の甲板（ship は乗っている船、pos は停泊時の船の座標）
   */
  near(pos: THREE.Vector3, ship: Ship | null) {
    for (const r of this.routes) { const n = r.near(pos, ship); if (n) return n }
    return null
  }
}

/** 発着場の、艇の降りる場所の脇に立てる案内板と、降りる場所の印 */
function padSign(spots: THREE.Vector3[], to: string) {
  const g = new THREE.Group(), posts: THREE.Matrix4[] = []
  const a = spots[0]!, b = spots[1]!, ry = Math.atan2(b.x - a.x, b.z - a.z)
  const n = [Math.cos(ry), -Math.sin(ry)] as const // 板の面の向き（2 か所を結ぶ線に直角）
  // 2 か所の間の、発着場の外寄り（中心から遠い側）に立てる
  const mx = (a.x + b.x) / 2, mz = (a.z + b.z) / 2, side = Math.sign((mx - PAD[0]) * n[0] + (mz - PAD[1]) * n[1]) || 1
  const x = mx + side * n[0] * 12, z = mz + side * n[1] * 12
  const m = patch(new THREE.MeshBasicMaterial({ map: textTexture(`連絡艇のりば　${to} 行き`, 1536, 180, '#14171c', '#ffd9a8', 92), color: new THREE.Color(1.4, 1.4, 1.4) }), { key: 'sign' })
  for (const f of [1, -1]) {
    const p = new THREE.Mesh(new THREE.PlaneGeometry(10, 1.2), m)
    p.rotation.y = ry + Math.PI / 2 + (f < 0 ? Math.PI : 0)
    p.position.set(x + n[0] * 0.07 * f, STREET_Y + 3.6, z + n[1] * 0.07 * f)
    g.add(p)
  }
  const ax = [Math.sin(ry), Math.cos(ry)] as const
  for (const k of [-1, 1]) posts.push(M4(x + ax[0] * k * 5.3, STREET_Y + 2.1, z + ax[1] * k * 5.3, 0.25, 4.2, 0.25, ry))
  posts.push(M4(x, STREET_Y + 3.6, z, 0.1, 1.4, 10.8, ry))
  for (const p of spots) {
    const ring = new THREE.Mesh(new THREE.RingGeometry(10.6, 11, 48).rotateX(-Math.PI / 2), glowMat(0x8cc8ff, 2.2))
    ring.position.set(p.x, STREET_Y + 0.03, p.z)
    g.add(ring)
  }
  g.add(instanced(new THREE.BoxGeometry(1, 1, 1), patch(new THREE.MeshStandardMaterial({ color: 0x24272b, roughness: 0.5, metalness: 0.7 }), { key: 'plain' }), posts, true))
  return g
}
