import * as THREE from 'three'
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'
import { patch, type GlowField } from './atmosphere'
import { lid, parts, walls, type P2, type Part } from './buildings'
import { facadeMaterial, simpleMat } from './city'
import { Kit, board, frame, textMat, textTexture } from './landmarks'
import { roadGap } from './roads'
import { PALM_SPOTS, STREET_Y as Y, addCollider, vnoise } from './world'

// 730 交差点。位置・横断歩道・ホテルの敷地は OpenStreetMap、外観は公開写真を見て作ったもので、寸法は見立て。
const C: P2 = [-67.4, 85.1]

// ---- 信号 ----
/** 停止線の位置と、どちらの組か（0 = 南北、1 = 東西） */
const STOPS: { p: P2; axis: 0 | 1 }[] = [{ p: [-53.1, 102.9], axis: 0 }, { p: [-82.1, 66.2], axis: 0 }, { p: [-44.9, 81.6], axis: 1 }, { p: [-87.5, 90], axis: 1 }]
const inbound = (p: P2): P2 => { const x = C[0] - p[0], z = C[1] - p[1], l = Math.hypot(x, z); return [x / l, z / l] }
const GREEN = 16, YELLOW = 3, CYCLE = 2 * (GREEN + YELLOW + 2)
/** 0 青 1 黄 2 赤 */
export function signal(t: number, axis: 0 | 1) {
  const q = (t + (axis * CYCLE) / 2) % CYCLE
  return q < GREEN ? 0 : q < GREEN + YELLOW ? 1 : 2
}
/** 赤・黄で停止線へ近づく車の速度の倍率（列の後ろほど手前で止まる）。該当しない車は入らない */
export function holdCars(t: number, cars: { x: number; z: number; a: number }[]) {
  const hold = new Map<object, number>()
  for (const { p, axis } of STOPS) {
    if (signal(t, axis) === 0) continue
    const [dx, dz] = inbound(p), q: { c: object; s: number }[] = []
    for (const c of cars) {
      const x = p[0] - c.x, z = p[1] - c.z, s = x * dx + z * dz
      if (s > 1 && s < 32 && Math.abs(x * dz - z * dx) < 7 && Math.sin(c.a) * dx + Math.cos(c.a) * dz > 0.75) q.push({ c, s })
    }
    q.sort((a, b) => a.s - b.s).forEach(({ c, s }, i) => hold.set(c, Math.min(1, Math.max(0, (s - 3.2 - i * 6.5) / 9))))
  }
  return hold
}

// ---- 素材 ----
export const proc = (key: string, rough: number, fragPars: string, color: string, emis?: string) => patch(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: rough }), { key, lamps: true, fragPars, color, emis })
/** 琉球石灰岩 */
export const coralMat = () => proc('coral', 0.95, '', `{ vec3 n=abs(normalize(cross(dFdx(vWP),dFdy(vWP)))); vec2 q=n.y>.7?vWP.xz:vec2(n.z>n.x?vWP.x:vWP.z,vWP.y); float a=vn(q*2.6),b=vn(q*17.),c=vn(q*70.);
  diffuseColor.rgb=mix(vec3(.40,.36,.28),vec3(.62,.58,.49),a)*(.62+.5*b)*(1.-.4*smoothstep(.66,.9,c)*exp(-length(cameraPosition-vWP)*.08)); }`)
/** 芝の目地に石灰岩の乱張り */
const flagMat = () => proc('flag', 0.95, '', `{ vec2 p=vWP.xz*1.7,i=floor(p),f=fract(p); float a=9.,b=9.,id=0.;
  for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++){ vec2 g=vec2(float(x),float(y)); vec2 o=vec2(h21(i+g),h21(i+g+37.))*.8+.1; float d=length(g+o-f); if(d<a){ b=a; a=d; id=h21(i+g+11.); } else b=min(b,d); }
  diffuseColor.rgb=mix(vec3(.05,.085,.025)*(.6+.8*vn(vWP.xz*19.)),vec3(.47,.44,.37)*(.7+.35*id)*(.7+.45*vn(vWP.xz*15.)),smoothstep(.08,.15,b-a)); }`)
const rockMat = () => proc('rock730', 0.95, '', `{ vec2 q=vec2(vWP.x*.6-vWP.z*.8,vWP.y); diffuseColor.rgb=mix(vec3(.035,.030,.026),vec3(.17,.14,.115),smoothstep(.35,.8,vn(q*vec2(5.,1.6))*.6+vn(q*9.)*.4))*(.7+.5*vn(q*31.)); }`)
/** 白く塗った跡の残るれんが */
const brickMat = () => proc('brick', 0.95, '', `{ vec3 n=abs(normalize(cross(dFdx(vWP),dFdy(vWP)))); vec2 q=vec2(n.z>n.x?vWP.x:vWP.z,vWP.y)/vec2(.23,.075); vec2 w=fwidth(q); q.x+=.5*step(.5,fract(q.y*.5)); vec2 i=floor(q),f=abs(fract(q)-.5);
  float far=smoothstep(.35,.9,max(w.x,w.y)), j=max(smoothstep(.44,.48,f.x),smoothstep(.38,.46,f.y))*(1.-far), k=mix(h21(i),.5,far);
  vec3 b=mix(vec3(.20,.075,.05),vec3(.36,.16,.10),k); b=mix(b,vec3(.58,.54,.49),smoothstep(.45,.75,vn(q*vec2(.5,.16))*.3+vn(q*vec2(.09,.05))*.2+h21(i+7.)*.35*(1.-far)+.17*far+smoothstep(6.,12.,vWP.y)*.28)); diffuseColor.rgb=mix(b,vec3(.40,.37,.33),j*.8); }`)

/** 記念碑の面: 青と赤の三角に白い矢印、青い 730 */
function emblem() {
  const c = document.createElement('canvas'), W = 1024, H = 680
  c.width = W; c.height = H
  const g = c.getContext('2d')!
  const tri = (p: number[], f: string) => { g.fillStyle = f; g.beginPath(); for (let i = 0; i < p.length; i += 2) g.lineTo(p[i]!, p[i + 1]!); g.fill() }
  tri([395, 30, 390, 245, 205, 245], '#1f7fd0'); tri([395, 30, 610, 245, 390, 245], '#c8202c')
  g.fillStyle = '#f2f2ee'
  g.beginPath(); g.moveTo(400, 245); g.bezierCurveTo(400, 190, 318, 195, 330, 128); g.lineTo(305, 136); g.lineTo(348, 84); g.lineTo(384, 122); g.lineTo(360, 124); g.bezierCurveTo(356, 170, 520, 165, 575, 245); g.fill()
  g.fillStyle = '#2a86dc'; g.textAlign = 'center'; g.textBaseline = 'middle'
  g.font = '900 190px "Arial Rounded MT Bold","Hiragino Maru Gothic ProN","Hiragino Sans",sans-serif'
  g.fillText('730', 725, 420)
  return decal(c, 0.16) // 足元の照明のぶん、わずかに光らせる
}
/** 透明部分を抜いて貼る絵 */
export function decal(c: HTMLCanvasElement, glow: number) {
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 8
  return patch(new THREE.MeshStandardMaterial({ map: t, roughness: 0.8, alphaTest: 0.5, emissive: 0xffffff, emissiveMap: t, emissiveIntensity: glow }), { key: 'emblem', lamps: true })
}

export interface Crossing { group: THREE.Group; update: (t: number) => void }
export function makeCrossing(glow: GlowField): Crossing {
  const g = new THREE.Group(), k = new Kit(), coral = coralMat(), paint = simpleMat(0xb4b3ab, 0.85), steel = simpleMat(0x9a9d9f, 0.5, 0.4), dark = simpleMat(0x17181a, 0.6), ball = new THREE.SphereGeometry(1, 20, 14), rod = new THREE.CylinderGeometry(1, 1, 1, 14)
  paint.polygonOffset = true; paint.polygonOffsetFactor = paint.polygonOffsetUnits = -3

  // ---- 記念碑の広場（v = 交差点の側、u = 正面から見て右） ----
  const M0 = frame(-34, 95.9, Math.atan2(-0.847, -0.532)), M = M0.M
  const floor = lid(([[-3.6, 1.2], [-3.2, 4.4], [3.4, 4.4], [4, 1.2]] as P2[]).map(p => M0.at(...p)).reverse(), Y + 0.04), flag = flagMat()
  flag.side = THREE.DoubleSide
  flag.polygonOffset = true; flag.polygonOffsetFactor = flag.polygonOffsetUnits = -2
  const plaza = new THREE.Mesh(floor, flag)
  plaza.receiveShadow = true
  g.add(plaza)
  // 台座（裾広がり）
  const plinth = new THREE.CylinderGeometry(0.67, 0.7071, 1, 4).rotateY(Math.PI / 4)
  k.put(coral, M(0.2, Y + 0.36, 0, 5.8, 0.72, 2.5), plinth)
  { const [x, z] = M0.at(0.2, 0); addCollider(x, z, 5.8, 2.5, M0.ry) }
  const plaque = (t: string, u: number) => board(g, textMat(textTexture(t, 128, 128, '#6e3022', '#2f8fe0', 104)), M(u, Y + 0.37, 1.26, 0.46, 0.46, 1, 0, -0.06))
  plaque('石', -1.15); plaque('垣', -0.3); plaque('島', 0.55)
  // 岩
  const rs = new THREE.Shape()
  rs.moveTo(-1.2, 0); rs.bezierCurveTo(-1.5, 0.5, -1.45, 1.3, -0.95, 1.6); rs.bezierCurveTo(-0.5, 1.78, 0.3, 1.72, 0.62, 1.62); rs.bezierCurveTo(1.0, 1.4, 1.3, 0.8, 1.48, 0.45); rs.bezierCurveTo(1.45, 0.2, 1.2, 0.02, 0.9, 0)
  const rock = mergeVertices(new THREE.ExtrudeGeometry(rs, { depth: 0.5, bevelEnabled: true, bevelThickness: 0.22, bevelSize: 0.16, bevelOffset: -0.16, bevelSegments: 6, curveSegments: 14 }).deleteAttribute('uv').deleteAttribute('normal'), 1e-3), rp = rock.attributes.position!
  for (let i = 0; i < rp.count; i++) if (rp.getZ(i) < 0.7) { const f = 0.96 + 0.09 * vnoise(rp.getX(i) * 3 + 20, rp.getY(i) * 3 + 20); rp.setXY(i, rp.getX(i) * f, rp.getY(i) * f) }
  rock.computeVertexNormals()
  k.put(rockMat(), M(0.1, Y + 0.7, -0.55, 1, 1, 1), rock)
  board(g, emblem(), M(0.1, Y + 0.7 + 0.87, 0.18, 2.6, 1.72, 1))
  // シーサー（左が口を閉じ、右が開く）
  const clay = simpleMat(0x7a3226, 0.75), tooth = simpleMat(0xd8d2c2, 0.6), eye = simpleMat(0x101010, 0.3)
  for (const s of [-1, 1]) {
    const u = s < 0 ? -1.95 : 2.0, b = Y + 0.7
    k.put(coral, M(u, b + 0.2, 0.3, 0.85, 0.4, 1.3), plinth)
    const at = (x: number, y: number, z: number, a: number, h: number, d: number, geo: THREE.BufferGeometry, mat: THREE.Material = clay, rx = 0) => k.put(mat, M(u + x, b + 0.4 + y, 0.35 + z, a, h, d, 0, rx), geo)
    at(0, 0.3, -0.12, 0.17, 0.27, 0.26, ball, clay, -0.5); at(0, 0.42, 0.06, 0.18, 0.22, 0.17, ball)
    for (const e of [-1, 1]) {
      at(e * 0.11, 0.17, 0.18, 0.055, 0.36, 0.055, rod); at(e * 0.11, 0.03, 0.22, 0.07, 0.04, 0.1, ball); at(e * 0.17, 0.11, -0.2, 0.09, 0.14, 0.18, ball)
      at(e * 0.075, 0.76, 0.22, 0.035, 0.035, 0.03, ball, tooth); at(e * 0.075, 0.76, 0.245, 0.016, 0.016, 0.014, ball, eye); at(e * 0.14, 0.86, 0.04, 0.05, 0.08, 0.035, ball)
    }
    at(0, 0.71, 0.08, 0.17, 0.16, 0.16, ball); at(0, 0.69, 0.22, 0.12, 0.05, 0.09, ball)
    if (s > 0) { at(0, 0.57, 0.18, 0.11, 0.035, 0.1, ball); at(0, 0.63, 0.2, 0.08, 0.05, 0.06, ball, eye); for (let q = 0; q < 4; q++) at(-0.07 + q * 0.047, 0.645, 0.275, 0.013, 0.028, 0.012, ball, tooth) } else at(0, 0.61, 0.2, 0.11, 0.05, 0.09, ball)
    for (let q = 0; q < 14; q++) { const a = q * 2.4, r = 0.17 + (q % 3) * 0.015; at(Math.cos(a) * r, 0.5 + (q / 14) * 0.36, -0.02 + Math.sin(a) * r * 0.6, 0.055, 0.055, 0.055, ball) } // たてがみ
    for (let q = 0; q < 5; q++) at(-0.12 + q * 0.06, 0.46 - (q % 2) * 0.07, 0.225, 0.026, 0.026, 0.02, ball, tooth)
    at(0, 0.42, -0.36, 0.06, 0.2, 0.06, ball)
  }
  // 背後の石積み
  for (let q = 0; q < 10; q++) { const u = -3.6 + q * 1.02, v = -1.75 + ((u - 1) ** 2) * 0.025; k.put(coral, M(u, Y + 0.72, v, 1.12, 1.44 + (q % 3) * 0.03, 0.4, -(u - 1) * 0.05)); const [x, z] = M0.at(u, v); addCollider(x, z, 1.1, 0.4, M0.ry) }
  for (const u of [-3.5, 4.2]) { k.put(coral, M(u, Y + 0.22, 3.4, 0.7, 0.45, 1.5)); const [x, z] = M0.at(u, 3.4); addCollider(x, z, 0.7, 1.5, M0.ry) }
  for (const [u, v] of [[-3.3, 0.2], [4.4, 0.3], [5.6, 1.6]] as P2[]) { const [x, z] = M0.at(u, v); PALM_SPOTS.push({ x, z, h: 8.5 + Math.abs(u) * 0.2 }); addCollider(x, z, 0.5, 0.5) }
  // 青い道しるべ
  const sign = simpleMat(0x1746a8, 0.5)
  k.put(sign, M(-2.7, Y + 1.4, 3.2, 0.045, 2.8, 0.045), rod)
  for (const [t, y, a] of [['離島ターミナル', 2.65, 0.5], ['登野城漁港', 2.35, -0.4], ['市役所', 2.05, 0.15]] as const) for (const e of [0, Math.PI]) board(g, textMat(textTexture(t, 384, 72, '#1746a8', '#f0f0ee', 46)), M(-2.7 + Math.cos(a) * 0.5, Y + y, 3.2 - Math.sin(a) * 0.5, 0.95, 0.18, 1, a + e))
  { const [x, z] = M0.at(0, 3); glow.add(x, Y + 0.35, z, 0xffe2b0, 2.5, 0.5) }

  // ---- 横断歩道と停止線 ----
  const zebra = (a: P2, b: P2) => {
    const dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz), ry = Math.atan2(-dz, dx)
    for (let s = 0.45; s < L; s += 0.9) { const x = a[0] + (dx * s) / L, z = a[1] + (dz * s) / L; if (roadGap(x, z) < -0.35) k.put(paint, frame(x, z, ry).M(0, Y + 0.005, 0, 0.45, 0.03, 3.2)) }
  }
  zebra([-62.8, 105], [-49.6, 94.1]); zebra([-50.4, 73], [-48.6, 89.5]); zebra([-85.2, 82], [-81.6, 96.5]); zebra([-73.6, 65.9], [-84.4, 75.1]); zebra([-48.2, 91.9], [-38.8, 93.9]); zebra([-93.6, 77], [-83.2, 78.2])
  for (const { p } of STOPS) {
    const [dx, dz] = inbound(p), F = frame(p[0] - dx * 1.2, p[1] - dz * 1.2, Math.atan2(dx, dz))
    // 左側通行: 進行方向（+v）に向かって左は +u
    for (let u = 0.3; u < 6; u += 0.4) { const [x, z] = F.at(u, 0); if (roadGap(x, z) < -0.4) k.put(paint, F.M(u, Y + 0.005, 0, 0.42, 0.03, 0.45)) }
  }

  // ---- 信号機: 進入路ごとに、交差点の向こう側の左手前へ 1 基 ----
  const lampMats = [0, 1].map(() => [0x20ffb0, 0xffb020, 0xff2418].map(c => patch(new THREE.MeshBasicMaterial({ color: c }), { key: 'glow' })))
  const base = [0x20ffb0, 0xffb020, 0xff2418].map(c => new THREE.Color(c)), plateT = textMat(textTexture('730記念碑', 512, 112, '#e6ebee', '#1d62b8', 88))
  for (const { p, axis } of STOPS) {
    const [dx, dz] = inbound(p)
    // 停止線から見て左奥の歩道を探す
    let x = 0, z = 0, off = 0
    for (let f = 22; f < 46 && !off; f += 1) for (let u = 3; u < 13; u += 0.5) { const px = p[0] + dx * f + dz * u, pz = p[1] + dz * f - dx * u; if (roadGap(px, pz) > 0.7) { x = px; z = pz; off = u; break } }
    if (!off) continue
    // 灯器は進入してくる車へ向ける（+v = 来る側）。腕は車道側（来る車から見て右）へ
    const F = frame(x, z, Math.atan2(-dx, -dz)), arm = Math.min(4.5, off)
    k.put(steel, F.M(0, Y + 3.1, 0, 0.11, 6.2, 0.11), rod); k.put(steel, F.M(arm / 2, Y + 5.7, 0, 0.05, arm, 0.05, 0, 0, Math.PI / 2), rod)
    addCollider(x, z, 0.3, 0.3)
    k.put(dark, F.M(arm, Y + 5.7, 0.05, 1.25, 0.42, 0.18))
    for (let q = 0; q < 3; q++) { k.put(lampMats[axis]![q]!, F.M(arm - 0.39 + q * 0.39, Y + 5.7, 0.15, 0.145, 0.145, 0.03), ball); k.put(dark, F.M(arm - 0.39 + q * 0.39, Y + 5.88, 0.24, 0.34, 0.03, 0.24)) }
    board(g, plateT, F.M(arm - 1.75, Y + 5.75, 0.1, 1.5, 0.33, 1))
  }

  // ---- 交通島の植え込みと椰子 ----
  const hedge = simpleMat(0x24401a, 0.95), bloom = simpleMat(0xb8452c, 0.8)
  for (const [x0, z0, x1, z1] of [[-92, 72, -80, 90], [-52, 84, -44, 98]] as const) {
    let n = 0
    for (let x = x0; x < x1; x += 0.7) for (let z = z0; z < z1; z += 0.7) {
      // 横断歩道の動線は空ける
      if (roadGap(x, z) < 0.8 || [[-84, 78], [-84.8, 83], [-48.8, 91.8], [-48.8, 88.6], [-50.8, 95.1]].some(q => Math.hypot(q[0]! - x, q[1]! - z) < 1.9)) continue
      const h = 0.34 + 0.12 * vnoise(x * 3, z * 3)
      k.put(hedge, frame(x, z, x * 7).M(0, Y + h * 0.6, 0, 0.5, h, 0.5), ball)
      if (n % 3 === 0) k.put(bloom, frame(x, z, 0).M(0.2, Y + h * 1.5, 0.1, 0.09, 0.07, 0.09), ball)
      if (n++ % 14 === 6) { PALM_SPOTS.push({ x, z, h: 6.5 + vnoise(x, z) * 2 }); addCollider(x, z, 0.5, 0.5) }
    }
  }

  hotel(g, k, glow)
  brickHouse(g, k, glow)
  // 背後の建物のタイル壁
  k.put(proc('tile730', 0.6, '', `{ vec2 q=vec2(dot(vWP.xz,vec2(-.532,.847)),vWP.y)/vec2(.24,.075); vec2 w=fwidth(q); q.x+=.5*step(.5,fract(q.y*.5)); float r=h21(floor(q)), far=smoothstep(.35,.9,max(w.x,w.y)); vec2 f=abs(fract(q)-.5);
    vec3 c=r<.45?vec3(.58,.47,.34):r<.82?vec3(.50,.25,.13):vec3(.32,.09,.05); c=mix(c,vec3(.50,.33,.22),far); diffuseColor.rgb=mix(c,vec3(.48,.44,.38),max(smoothstep(.45,.48,f.x),smoothstep(.40,.46,f.y))*(1.-far)*.8); }`), M(0.75, Y + 3.35, -4.2, 3.1, 6.7, 0.24))
  const built = k.build()
  for (const m of built) if (m.material === paint) m.castShadow = false // 薄い板の影で縞が出るため
  g.add(...built)
  return {
    group: g,
    update: t => ([0, 1] as const).forEach((a) => { const s = signal(t, a); lampMats[a]!.forEach((m, i) => m.color.copy(base[i]!).multiplyScalar(i === s ? 3 : 0.035)) }),
  }
}

/** 交差点の東に立つ 10 階建てのホテル（敷地の輪郭は実データ） */
function hotel(g: THREE.Group, k: Kit, glow: GlowField) {
  const F = frame(-120.05, 74.45, Math.atan2(0.856, -0.517)), { M, at } = F, W = 39, D = 20, T = 15, H0 = 8, FL = 3.05, N = 8, top = H0 + FL * N + 1.2
  const wall = simpleMat(0xbdb9b0, 0.85), line = simpleMat(0x8e8a83, 0.9), base = simpleMat(0x24211f, 0.7), frameM = simpleMat(0xd8d5cc, 0.7), tile = simpleMat(0xa8553c, 0.85), glass: Part[] = []
  addCollider(-120.05, 74.45, W, D, F.ry)
  k.put(base, M(0, Y + H0 / 2, 0, W, H0, D)); k.put(wall, M(0, Y + (H0 + top) / 2, 1.5, W - 1, top - H0, T)); k.put(line, M(0, Y + top - 0.4, 1.5, W - 0.6, 1.3, T + 0.4)); k.put(wall, M(-6, Y + top + 1.4, 0, 9, 2.6, 6))
  for (const u of [-12, 11]) k.put(line, M(u, Y + top + 4, 1.5, 0.1, 8, 0.1))
  const win = (u: number, y: number, v: number, a: number, s: number, w = 2, h = 1.5) => {
    glass.push({ m: M(u + Math.sin(a) * 0.05, Y + y, v + Math.cos(a) * 0.05, w, h, 1, a), s: [s % 1, 0.3, 0, 0] })
    k.put(frameM, M(u, Y + y - 0.09, v, w + 0.3, 0.18, 0.4, a)); k.put(frameM, M(u, Y + y + h + 0.06, v, w + 0.3, 0.12, 0.3, a))
  }
  for (let f = 0; f < N; f++) {
    const y = H0 + 0.95 + f * FL
    for (let c = 0; c < 10; c++) { const u = -16.6 + c * 3.69; win(u, y, 1.5 + T / 2, 0, 0.13 + f * 0.317 + c * 0.571); win(u, y, 1.5 - T / 2, Math.PI, 0.41 + f * 0.233 + c * 0.377) }
    win(-W / 2 + 0.5, y, 6.5, -Math.PI / 2, 0.2 + f * 0.37, 1.6); win(W / 2 - 0.5, y, 6.5, Math.PI / 2, 0.6 + f * 0.29, 1.6)
    for (const e of [-1, 1]) k.put(line, M(e * (W / 2 - 0.5), Y + H0 + f * FL, 1.5, 0.04, 0.05, T))
    k.put(line, M(0, Y + H0 + f * FL, 1.5 + T / 2, W - 1, 0.05, 0.04))
  }
  // 2 階の大きな窓、1 階の入口と赤い瓦の庇
  for (let c = 0; c < 5; c++) glass.push({ m: M(-15.2 + c * 7.6, Y + 4.7, D / 2 + 0.04, 6.4, 2.6, 1), s: [0.2 + c * 0.17, 0.3, 0, 0] })
  for (let c = 0; c < 4; c++) glass.push({ m: M(-14 + c * 6, Y, D / 2 + 0.04, 5.2, 3.3, 1), s: [0.35 + c * 0.11, 0.7, 1, 0] })
  k.put(tile, M(-8, Y + 4.05, D / 2 + 1.6, 17, 0.16, 3.6, 0, 0.2)); k.put(frameM, M(-8, Y + 3.6, D / 2 + 3.1, 17, 0.2, 0.2))
  for (const u of [-16, 0]) { k.put(frameM, M(u, Y + 1.8, D / 2 + 3.1, 0.2, 3.6, 0.2)); const [x, z] = at(u, D / 2 + 3.1); addCollider(x, z, 0.3, 0.3) }
  for (const u of [-13, -8, -3]) { const [x, z] = at(u, D / 2 + 1.6); glow.add(x, Y + 3.5, z, 0xffdfae, 5, 1) }
  g.add(parts(new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0), facadeMaterial(), glass))
}

/** 北東の角の、正面が丸いれんが壁の建物（輪郭は実データ、3 階建ては見立て） */
function brickHouse(g: THREE.Group, k: Kit, glow: GlowField) {
  const arc = new THREE.CatmullRomCurve3([[-99.5, 106.7], [-91.5, 101.5], [-85.5, 100.5], [-76.9, 101]].map(p => new THREE.Vector3(p[0], 0, p[1]))).getPoints(18).map((p): P2 => [p.x, p.z])
  let ring: P2[] = [...arc, [-92.3, 114.6]]
  const area = ring.reduce((s, p, i) => { const q = ring[(i + 1) % ring.length]!; return s + p[0] * q[1] - q[0] * p[1] }, 0)
  if (area < 0) ring = ring.reverse()
  const shell: Part[] = [], brick = brickMat(), dark = simpleMat(0x241d19, 0.7), glass: Part[] = [], H = 11.2
  walls(ring, Y, H, [0, 0, 0, 0], shell)
  for (const p of shell) k.put(brick, p.m.clone().multiply(frame(0, 0, 0).M(0, 0.5, -0.1, 1, 1, 0.2)))
  const roof = simpleMat(0x8d887f, 0.95)
  roof.side = THREE.DoubleSide
  g.add(new THREE.Mesh(lid(ring, Y + H - 0.4), roof))
  shell.forEach(({ m }, i) => {
    const w = new THREE.Vector3().setFromMatrixColumn(m, 0).length()
    if (w > 3) { // 平らな裏面
      for (let q = 0; q < Math.floor(w / 4); q++) for (const y of [4.6, 8]) glass.push({ m: m.clone().multiply(frame(0, 0, 0).M((q + 0.5) / Math.floor(w / 4) - 0.5, y / H, 0.05, 1.8 / w, 1.5 / H, 1)), s: [(q * 0.31 + y * 0.1) % 1, 0.3, 0, 0] })
    } else {
      if (i % 3 !== 2) glass.push({ m: m.clone().multiply(frame(0, 0, 0).M(0, 0, 0.05, 0.98, 3.1 / H, 1)), s: [0.4, 0.7, 1, 0] })
      if (i % 3 === 1) glass.push({ m: m.clone().multiply(frame(0, 0, 0).M(0, 4.4 / H, 0.05, 0.8, 2.1 / H, 1)), s: [(i * 0.23) % 1, 0.3, 0, 0] })
      k.put(dark, m.clone().multiply(frame(0, 0, 0).M(0, 3.6 / H, 0.5, 1.04, 0.25 / H, 1)))
    }
  })
  glow.add(-86, Y + 3.2, 99.3, 0xffd9a0, 5, 0.9)
  g.add(parts(new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0), facadeMaterial(), glass))
}
