import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { patch } from './atmosphere'
import { rng, vnoise } from './world'

// ---- 植物: 葉の絵を貼った小さな板を、枝ぶりに沿って何百枚も重ねる ----
type V3 = [number, number, number]
/** 葉の図柄（2×2 の区画） */
type Leaf = 'broad' | 'small' | 'needle' | 'flower'
const CELL: Record<Leaf, [number, number]> = { broad: [0, 0], small: [1, 0], needle: [0, 1], flower: [1, 1] }

let atlas: THREE.Texture | undefined
function leafTexture() {
  if (atlas) return atlas
  const S = 512, c = document.createElement('canvas'), r = rng(77)
  c.width = c.height = S * 2
  const g = c.getContext('2d')!
  const leaf = (x: number, y: number, a: number, L: number, w: number, col: string, vein: string) => {
    g.save(); g.translate(x, y); g.rotate(a)
    g.fillStyle = col; g.beginPath(); g.moveTo(0, 0); g.quadraticCurveTo(L * 0.45, -w, L, 0); g.quadraticCurveTo(L * 0.45, w, 0, 0); g.fill()
    g.fillStyle = 'rgba(0,0,0,.16)'; g.beginPath(); g.moveTo(0, 0); g.quadraticCurveTo(L * 0.45, w, L, 0); g.closePath(); g.fill()
    g.strokeStyle = vein; g.lineWidth = Math.max(1, w * 0.09); g.beginPath(); g.moveTo(0, 0); g.lineTo(L * 0.93, 0); g.stroke(); g.restore()
  }
  const cell = (k: Leaf, f: () => void) => { const [i, j] = CELL[k]; g.save(); g.beginPath(); g.rect(i * S, j * S, S, S); g.clip(); g.translate((i + 0.5) * S, (j + 0.5) * S); f(); g.restore() }
  const green = (l: number) => `hsl(${78 + r() * 28} ${34 + r() * 20}% ${l + r() * 17}%)`
  // 葉は奥ほど暗く、手前ほど明るく重ねる
  const spray = (n: number, L: number, w: number, R: number) => {
    for (let i = 0; i < n; i++) { const a = r() * 6.28, q = Math.sqrt(r()) * R, b = a + (r() - 0.5) * 1.7; leaf(Math.cos(a) * q, Math.sin(a) * q, b, L * (0.7 + r() * 0.5), w * (0.8 + r() * 0.4), green(22 + (i / n) * 24), 'rgba(205,220,150,.4)') }
  }
  g.lineCap = 'round'
  const twigs = (n: number, R: number) => { g.strokeStyle = '#4b3f2c'; for (let i = 0; i < n; i++) { const a = (i / n) * 6.28 + r(); g.lineWidth = 5; g.beginPath(); g.moveTo(0, 0); g.quadraticCurveTo(Math.cos(a + 0.4) * R * 0.5, Math.sin(a + 0.4) * R * 0.5, Math.cos(a) * R, Math.sin(a) * R); g.stroke() } }
  cell('broad', () => { twigs(7, 180); spray(105, 78, 25, 172) })
  cell('small', () => { twigs(9, 185); spray(330, 42, 13, 205) })
  cell('needle', () => { for (let i = 0; i < 26; i++) { const a = r() * 6.28, q = Math.sqrt(r()) * 150, x = Math.cos(a) * q, y = Math.sin(a) * q; for (let k = 0; k < 42; k++) { const b = r() * 6.28, L = 55 + r() * 40; g.strokeStyle = `hsl(${88 + r() * 25} 24% ${12 + (i / 26) * 16 + r() * 8}%)`; g.lineWidth = 2.6; g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(b) * L, y + Math.sin(b) * L); g.stroke() } } })
  cell('flower', () => {
    spray(240, 46, 15, 200)
    for (let i = 0; i < 15; i++) { const a = r() * 6.28, q = Math.sqrt(r()) * 180, x = Math.cos(a) * q, y = Math.sin(a) * q, R = 17 + r() * 9; for (let k = 0; k < 5; k++) { const b = k * 1.257 + i; g.fillStyle = `hsl(${4 + r() * 10} 78% ${42 + r() * 12}%)`; g.beginPath(); g.ellipse(x + Math.cos(b) * R * 0.6, y + Math.sin(b) * R * 0.6, R * 0.62, R * 0.45, b, 0, 7); g.fill() } g.fillStyle = '#e8c04a'; g.beginPath(); g.arc(x, y, R * 0.2, 0, 7); g.fill() }
  })
  // 透明部分の色を葉の色で埋め、遠目の縁が黒ずまないようにする
  const d = g.getImageData(0, 0, S * 2, S * 2)
  for (let i = 0; i < d.data.length; i += 4) if (d.data[i + 3]! < 8) { d.data[i] = 62; d.data[i + 1] = 84; d.data[i + 2] = 38 }
  const t = new THREE.DataTexture(new Uint8Array(d.data), S * 2, S * 2, THREE.RGBAFormat)
  t.colorSpace = THREE.SRGBColorSpace; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.anisotropy = 4; t.needsUpdate = true
  return (atlas = t)
}

/** 葉の材質。法線は樹冠の外向きに揃え、ふっくらした陰影にする */
/** 遠近の形の切り替えを、境の前後の距離で画素を混ぜてなめらかにする（ディザ）。
 *  out = [a, b]: a から b にかけて消える。in = [a, b]: a から b にかけて現れる（同じ区間の out と画素が重ならない）。
 *  距離は木の根元までで、望遠のときは LOD の間引き（Culler）と同じく画角で縮める */
export interface Fade { in?: [number, number]; out?: [number, number] }
export const fadeKey = (f?: Fade) => (f ? `~${f.in?.join('-') ?? ''}~${f.out?.join('-') ?? ''}` : '')
/** 切り替えの距離を (距離 × x + y) に置き換える（ふだんは (1, 0)。見た目を比べる試験で、どの距離でも同じ段の形を描かせる） */
const G = globalThis as unknown as { __lodBias?: { value: THREE.Vector2 } }
// 開発中は、モジュールが読み直されても同じものを使う（試験の操作が効くように）
export const LOD_BIAS = (import.meta.dev && G.__lodBias) || { value: new THREE.Vector2(1, 0) }
if (import.meta.dev) G.__lodBias = LOD_BIAS
export const FADE_V = 'varying float vFd; uniform vec2 uLodBias;'
export const FADE_PRE = 'vFd=length((modelMatrix*vec4(instanceMatrix[3].xyz,1.)).xyz-cameraPosition)*atan(1./projectionMatrix[1][1])*2.08349*uLodBias.x+uLodBias.y;' // ×(画角[度] / 55)
export const fadeFrag = (f?: Fade) => !f ? '' : `{ float ig=fract(52.9829189*fract(dot(gl_FragCoord.xy+uDith*5.588238,vec2(.06711056,.00583715))));${f.out ? `if(ig>1.-smoothstep(${f.out[0].toFixed(1)},${f.out[1].toFixed(1)},vFd)) discard;` : ''}${f.in ? `if(ig<=1.-smoothstep(${f.in[0].toFixed(1)},${f.in[1].toFixed(1)},vFd)) discard;` : ''} }`

export const leafMaterial = (key = 'foliage', tint = '', roughness = 0.62, fade?: Fade) => patch(new THREE.MeshStandardMaterial({ map: leafTexture(), roughness, vertexColors: true, side: THREE.DoubleSide, alphaTest: 0.38, alphaToCoverage: true }), {
  key: key + fadeKey(fade), lamps: true, shadowEdge: true, uniforms: fade ? { uLodBias: LOD_BIAS } : undefined,
  vertPars: 'varying float vK;' + (fade ? FADE_V : ''),
  vertPre: (fade ? FADE_PRE : '') + 'vK=fract(instanceMatrix[3].x*.137+instanceMatrix[3].z*.071); { float ph=uTime*1.3+instanceMatrix[3].x*.4+instanceMatrix[3].z*.3; transformed.xz+=vec2(sin(ph+position.y),cos(ph*.8+position.x))*.011*position.y; transformed+=sin(uTime*3.1+position.x*5.+position.z*4.+ph)*.012*normal; }',
  fragPars: 'varying float vK;' + (fade ? FADE_V : ''),
  color: fadeFrag(fade) + 'diffuseColor.rgb*=mix(vec3(.58,.62,.52),vec3(.94,.84,.66),vK)*(.8+.45*vn(vWP.xz*.8+vWP.y*.7));' + tint,
  normal: 'normal=normalize(vNormal);',
  emis: '{ float tr=pow(max(dot(normalize(vWP-cameraPosition),uSunDir),0.),3.); totalEmissiveRadiance+=diffuseColor.rgb*vec3(.9,1.,.45)*uSunCol*tr*vColor.r*.35; }', // 逆光で透ける葉
})
/** 遠景の葉の材質（一つの球などに塗る）。近景の葉（leafMaterial）の見た目の平均に合わせる:
 *  葉の絵の平均色（線形、不透明部分）× 板の陰（平均 0.62）× 株ごとの色味（vK）× 大きなまだら。tint は leafMaterial に足した色味と同じものを渡す */
export const farLeafMaterial = (key: string, tint = '', fade?: Fade, gain = 'vec3(1.10,1.06,1.12)') => patch(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.62, vertexColors: true }), {
  key: key + fadeKey(fade), lamps: true, shadowEdge: true, uniforms: fade ? { uLodBias: LOD_BIAS } : undefined,
  vertPars: 'varying float vK;' + (fade ? FADE_V : ''), vertPre: (fade ? FADE_PRE : '') + 'vK=fract(instanceMatrix[3].x*.137+instanceMatrix[3].z*.071);', fragPars: 'varying float vK;' + (fade ? FADE_V : ''),
  color: fadeFrag(fade) + `diffuseColor.rgb=vec3(.094,.193,.037)*${gain}*vColor.rgb*mix(vec3(.58,.62,.52),vec3(.94,.84,.66),vK)*(.8+.45*vn(vWP.xz*.8+vWP.y*.7))*(.7+.6*vn(vWP.xz*2.6+vWP.y*2.1));` + tint,
  // 近景の葉と同じく、逆光で透ける（板の陰の平均 0.62 を掛ける）
  emis: '{ float tr=pow(max(dot(normalize(vWP-cameraPosition),uSunDir),0.),3.); totalEmissiveRadiance+=diffuseColor.rgb*vec3(.9,1.,.45)*uSunCol*tr*.62*.35; }',
})
export const barkMaterial = (tone = 0xffffff) => patch(new THREE.MeshStandardMaterial({ color: tone, roughness: 0.95 }), {
  key: 'bark', lamps: true,
  color: `{ float a=vn(vec2(vWP.x+vWP.z,vWP.x-vWP.z)*9.+vWP.y*.8), b=vn(vec2((vWP.x+vWP.z)*34.,vWP.y*5.)), c=vn(vWP.xz*3.+vWP.y*1.7);
    diffuseColor.rgb*=mix(vec3(.13,.105,.08),vec3(.34,.30,.25),b*.6+a*.4)*(.65+.6*c); diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.36,.38,.33)*diffuse,smoothstep(.62,.8,c)*.6); }`,
})

/** 葉の板を並べた形。lobes は [x, y, z, 横半径, 縦半径] のかたまり */
function cards(lobes: [number, number, number, number, number][], n: number, size: number, kind: Leaf, seed: number, squash = 1) {
  const r = rng(seed), pos: number[] = [], nor: number[] = [], uv: number[] = [], col: number[] = [], idx: number[] = []
  const area = lobes.map(l => l[3] * (l[3] + l[4])), sum = area.reduce((a, b) => a + b, 0), [ci, cj] = CELL[kind]
  let cx = 0, cy = 0, cz = 0
  lobes.forEach((l, i) => { cx += (l[0] * area[i]!) / sum; cy += (l[1] * area[i]!) / sum; cz += (l[2] * area[i]!) / sum })
  const lowY = Math.min(...lobes.map(l => l[1] - l[4])), highY = Math.max(...lobes.map(l => l[1] + l[4]))
  const d = new THREE.Vector3(), t = new THREE.Vector3(), b = new THREE.Vector3(), m = new THREE.Vector3(), P = new THREE.Vector3()
  lobes.forEach((l, i) => {
    const q = Math.max(1, Math.round((n * area[i]!) / sum))
    for (let k = 0; k < q; k++) {
      // 球面に均等に散らし、少し内側にも入れる
      const y = 1 - (2 * (k + 0.5)) / q, a = k * 2.39996 + seed, s = Math.sqrt(1 - y * y), f = 0.62 + 0.38 * Math.sqrt(r())
      d.set(Math.cos(a) * s, y, Math.sin(a) * s)
      P.set(l[0] + d.x * l[3] * f, l[1] + d.y * l[4] * f, l[2] + d.z * l[3] * f)
      m.copy(d).add(new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).multiplyScalar(1.5)).normalize()
      t.set(r() - 0.5, r() - 0.5, r() - 0.5).cross(m).normalize(); b.crossVectors(m, t)
      const h = (size * (0.75 + r() * 0.5)) / 2, v0 = pos.length / 3
      const ao = (0.42 + 0.58 * Math.pow((f - 0.62) / 0.38, 1.2)) * (0.5 + 0.5 * Math.min(1, ((P.y - lowY) / (highY - lowY)) * 1.35))
      const N = P.clone().sub(m.set(cx, cy - 0.3 * l[4], cz)).normalize().lerp(d, 0.5).normalize()
      for (const [su, sv] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
        pos.push(P.x + (t.x * su + b.x * sv) * h, P.y + (t.y * su + b.y * sv) * h * squash, P.z + (t.z * su + b.z * sv) * h)
        nor.push(N.x, N.y, N.z); col.push(ao, ao, ao); uv.push((ci + 0.5 + su * 0.49) / 2, (cj + 0.5 + sv * 0.49) / 2)
      }
      idx.push(v0, v0 + 1, v0 + 2, v0, v0 + 2, v0 + 3)
    }
  })
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx)
  return g
}
/** 太さの変わる枝 */
function limb(pts: V3[], r0: number, r1: number, seg: number, n = 6) {
  const c = new THREE.CatmullRomCurve3(pts.map(p => new THREE.Vector3(...p))), g = new THREE.TubeGeometry(c, seg, 1, n), p = g.attributes.position!, o = new THREE.Vector3()
  for (let i = 0; i < p.count; i++) {
    const k = Math.floor(i / (n + 1)) / seg, w = r0 + (r1 - r0) * Math.pow(k, 0.7)
    c.getPointAt(k, o); p.setXYZ(i, o.x + (p.getX(i) - o.x) * w, o.y + (p.getY(i) - o.y) * w, o.z + (p.getZ(i) - o.z) * w)
  }
  return g
}

/** far は樹冠のかたまりごとの球（細かい）、lo / lo0 は同じ形の粗いもの（多く並べる林の遠景用） */
export interface Tree { wood: THREE.BufferGeometry; woodFar: THREE.BufferGeometry; near: THREE.BufferGeometry; mid: THREE.BufferGeometry; far: THREE.BufferGeometry; lo: THREE.BufferGeometry; lo0: THREE.BufferGeometry }
type Lobe = [number, number, number, number, number]
/** 遠景用: かたまりを凸凹の球にする */
const blob = ([x, y, z, w, h]: Lobe, detail = 2) => {
  const b = new THREE.IcosahedronGeometry(1, detail), p = b.attributes.position!, n = b.attributes.normal!
  for (let i = 0; i < p.count; i++) {
    const ux = p.getX(i), uy = p.getY(i), uz = p.getZ(i), k = 0.86 + 0.34 * vnoise(ux * 2.6 + x * 5 + 40, uy * 2.6 + uz * 1.9 + 40)
    p.setXYZ(i, x + ux * w * k, y + uy * h * k, z + uz * w * k)
    // 法線は楕円体のなめらかな向き（面ごとの法線だと角張って見える）
    const L = Math.hypot(ux / w, uy / h, uz / w)
    n.setXYZ(i, ux / w / L, uy / h / L, uz / w / L)
  }
  return b
}
/** 遠景の形: かたまりごとの球を寄せ、近景の葉の板と同じく下ほど暗くする（頂点色。平均が 1 になるようにそろえる） */
const farShape = (lobes: Lobe[], detail = 2) => {
  const g = mergeGeometries(lobes.map(l => blob(l, detail)))!, p = g.attributes.position!
  const lowY = Math.min(...lobes.map(l => l[1] - l[4])), highY = Math.max(...lobes.map(l => l[1] + l[4]))
  const ao = Array.from({ length: p.count }, (_, i) => 0.5 + 0.5 * Math.min(1, ((p.getY(i) - lowY) / (highY - lowY)) * 1.35))
  const mean = ao.reduce((a, b) => a + b, 0) / ao.length
  g.setAttribute('color', new THREE.Float32BufferAttribute(ao.flatMap(a => [a / mean, a / mean, a / mean]), 3))
  return g
}
/** 樹形 3 種: 横に広がる木（気根つき）、縦長に茂る木、丸い木 */
export function treeModels(): Tree[] {
  const FORM: { lobes: Lobe[]; leaf: Leaf; size: number; fork: number; r: number; roots?: boolean }[] = [
    { leaf: 'small', size: 1.25, fork: 1.5, r: 0.34, roots: true, lobes: [[0, 4.9, 0, 2, 1.3], [2.5, 4.2, 0.5, 1.7, 1.05], [-2.2, 4.3, 1.1, 1.8, 1.1], [0.4, 4.1, -2.4, 1.75, 1.05], [0.9, 4, 2.4, 1.5, 0.95], [-1.9, 3.9, -1.6, 1.4, 0.9]] },
    { leaf: 'broad', size: 1.15, fork: 1.2, r: 0.22, lobes: [[0, 2.6, 0, 1.45, 1.3], [0.2, 4.1, 0.1, 1.4, 1.3], [-0.1, 5.5, 0, 1.05, 1.2], [0.5, 3.2, -0.6, 1.1, 1.1]] },
    { leaf: 'broad', size: 1.3, fork: 2, r: 0.25, lobes: [[0, 5.1, 0, 1.8, 1.4], [1.5, 4.1, 0.6, 1.45, 1.15], [-1.3, 4.2, 0.9, 1.5, 1.2], [0.1, 3.9, -1.5, 1.5, 1.15]] },
  ]
  return FORM.map((f, q) => {
    const r = rng(300 + q), wood: THREE.BufferGeometry[] = [limb([[0, -0.3, 0], [0.06, f.fork * 0.5, 0.05], [0, f.fork + 0.4, 0]], f.r * 1.25, f.r * 0.8, 6, 9)]
    for (let k = 0; k < 5; k++) { const a = k * 1.257 + q; wood.push(limb([[Math.cos(a) * f.r * 2.3, -0.12, Math.sin(a) * f.r * 2.3], [Math.cos(a) * f.r * 1.2, 0.12, Math.sin(a) * f.r * 1.2], [0, 0.75, 0]], f.r * 0.3, f.r * 0.6, 4, 5)) } // 根張り
    for (const [x, y, z, w, h] of f.lobes) {
      const m: V3 = [x * 0.45 + (r() - 0.5) * 0.4, f.fork + (y - f.fork) * 0.42, z * 0.45 + (r() - 0.5) * 0.4]
      wood.push(limb([[0, f.fork * 0.85, 0], m, [x, y, z]], f.r * 0.55, 0.05, 6, 6))
      for (let k = 0; k < 4; k++) { const a = k * 1.57 + r() * 1.2; wood.push(limb([m, [x * 0.8 + Math.cos(a) * w * 0.4, y - h * 0.2, z * 0.8 + Math.sin(a) * w * 0.4], [x + Math.cos(a) * w * 0.8, y + (r() - 0.35) * h * 0.7, z + Math.sin(a) * w * 0.8]], f.r * 0.22, 0.016, 4, 4)) }
      if (f.roots) for (let k = 0; k < 3; k++) { const a = r() * 6.28, u = 0.35 + r() * 0.5; wood.push(limb([[m[0] * 1.2 + Math.cos(a) * u, y - h * 0.3, m[2] * 1.2 + Math.sin(a) * u], [m[0] * 1.15 + Math.cos(a) * u * 0.9, 1.6, m[2] * 1.15 + Math.sin(a) * u * 0.9], [m[0] * 0.9 + Math.cos(a) * u * 0.6, r() < 0.5 ? -0.1 : 1.1, m[2] * 0.9 + Math.sin(a) * u * 0.6]], 0.022, 0.012, 4, 4)) }
    }
    return {
      wood: mergeGeometries(wood)!, woodFar: limb([[0, -0.3, 0], [0.06, 1.5, 0.05], [0, 4, 0]], f.r * 1.3, f.r * 0.5, 3, 5),
      near: cards(f.lobes, 620, f.size * 0.82, f.leaf, 11 + q), mid: cards(f.lobes, 190, f.size * 1.5, f.leaf, 21 + q), far: farShape(f.lobes), lo: farShape(f.lobes, 1), lo0: farShape(f.lobes, 0),
    }
  })
}
/** 近景（葉の板）・中景（大きめの板）・遠景（球）と、幹や枝 */
export interface Plant { near: THREE.BufferGeometry; mid: THREE.BufferGeometry; far: THREE.BufferGeometry; wood: THREE.BufferGeometry }
const merged = (l: THREE.BufferGeometry[]) => mergeGeometries(l.map(g => { const t = g.index ? g.toNonIndexed() : g; t.deleteAttribute('uv'); return t }))!

/** 庭木の低木（高さ 1.3 m・半径 1.1 m ほど、根元が原点）。いくつかの小さなかたまりが寄り合い、根元から細い枝が見える */
export function shrubModel(kind: 'small' | 'flower', seed = 0): Plant {
  const r = rng(600 + seed)
  const lobes = ([[0, 0.66, 0, 0.74, 0.52], [0.52, 0.5, 0.3, 0.52, 0.42], [-0.5, 0.54, -0.18, 0.56, 0.44], [0.1, 1.0, -0.3, 0.48, 0.36], [-0.22, 0.44, 0.55, 0.46, 0.38]] as Lobe[])
    .map(([x, y, z, w, h]): Lobe => [x + (r() - 0.5) * 0.15, y + (r() - 0.5) * 0.12, z + (r() - 0.5) * 0.15, w * (0.9 + r() * 0.2), h * (0.9 + r() * 0.2)])
  const wood: THREE.BufferGeometry[] = []
  for (const [x, y, z] of lobes) for (let k = 0; k < 2; k++) {
    const a = r() * 6.28
    wood.push(limb([[Math.cos(a) * 0.08, -0.15, Math.sin(a) * 0.08], [x * 0.35 + Math.cos(a) * 0.1, y * 0.4, z * 0.35 + Math.sin(a) * 0.1], [x * 0.85, y * 0.95, z * 0.85]], 0.03, 0.01, 4, 4))
  }
  return { near: cards(lobes, 230, 0.62, kind, 31 + seed), mid: cards(lobes, 70, 1.0, kind, 41 + seed), far: farShape(lobes.slice(0, 3), 0), wood: merged(wood) }
}

/** フクギ（高さ 6 m ほど）: まっすぐな幹に、厚くつやのある葉が卵形の縦長の樹冠をつくる。屋敷を囲む防風林の木 */
export function fukugiModel(): Plant {
  const r = rng(650)
  const lobes: Lobe[] = [[0, 1.75, 0, 1.1, 0.8], [0.15, 2.85, 0.1, 1.3, 0.95], [-0.1, 4.0, -0.05, 1.2, 0.95], [0.05, 5.05, 0.1, 0.9, 0.75], [0.0, 5.85, -0.05, 0.5, 0.45], [0.7, 2.4, -0.45, 0.75, 0.65], [-0.7, 3.4, 0.5, 0.75, 0.7], [0.45, 4.3, 0.55, 0.65, 0.6]]
  const wood: THREE.BufferGeometry[] = [limb([[0, -0.3, 0], [0.06, 2.2, 0.03], [0, 5.6, 0.02]], 0.17, 0.04, 8, 7)]
  for (let k = 0; k < 14; k++) {
    const y = 1.1 + k * 0.33, a = k * 2.4 + r() * 0.5, L = 0.65 + r() * 0.5 - k * 0.025
    wood.push(limb([[0, y, 0], [Math.cos(a) * L * 0.5, y + 0.15, Math.sin(a) * L * 0.5], [Math.cos(a) * L, y + 0.45, Math.sin(a) * L]], 0.05 - k * 0.002, 0.012, 4, 4))
  }
  return { near: cards(lobes, 760, 0.95, 'broad', 51), mid: cards(lobes, 230, 1.6, 'broad', 52), far: farShape(lobes.slice(0, 5), 0), wood: merged(wood) }
}

/** 低木（半径 1 のかたまり）。生け垣に並べて使う */
export const bushGeometry = (kind: 'small' | 'flower') => cards([[0, 0, 0, 0.95, 0.95]], 64, 0.95, kind, 5)
/** 松の枝葉のかたまり（半径 1、平たく使う） */
export const pineGeometry = () => cards([[0, 0, 0, 0.8, 0.75]], 80, 0.95, 'needle', 8)

/** 椰子の葉。羽状の小葉を 1 枚ずつ作る */
export function palmCrown(fine: boolean) {
  const r = rng(55), l: THREE.BufferGeometry[] = [], F = fine ? 19 : 15, N = fine ? 30 : 18
  for (let f = 0; f < F; f++) {
    const a = f * 2.39996, up = 1.15 - (f / F) * 1.5 + (r() - 0.5) * 0.12, L = 3.1 + r() * 0.7, pos: number[] = [], nor: number[] = [], pts: THREE.Vector3[] = []
    for (let i = 0, x = 0, y = 0; i <= N; i++) { const t = i / N, e = up - t * t * 1.7; pts.push(new THREE.Vector3(x, y, 0)); x += (Math.cos(e) * L) / N; y += (Math.sin(e) * L) / N }
    const tri = (p: THREE.Vector3, q: THREE.Vector3, s: THREE.Vector3) => { const n = q.clone().sub(p).cross(s.clone().sub(p)).normalize(); if (n.y < 0) n.negate(); pos.push(...p.toArray(), ...q.toArray(), ...s.toArray()); for (let i = 0; i < 3; i++) nor.push(n.x, n.y + 0.25, n.z) }
    if (!fine) {
      // 遠景: 小葉を 1 枚ずつ作ると数画素のくさびがちらつくので、葉軸から垂れる小葉の列を左右 1 枚ずつのなめらかな面にする
      const row = (i: number, s: number) => {
        const p = pts[i]!, d = pts[Math.min(i + 1, N)]!.clone().sub(pts[Math.max(i - 1, 0)]!).normalize(), t = i / N
        const w = (0.28 + 0.62 * Math.sin(Math.PI * Math.min(1, t * 0.88 + 0.1))) * Math.min(1, t * 6) * (1 - 0.85 * Math.max(0, t - 0.85) / 0.15)
        const k = i % 2 ? 0.78 : 1 // 外縁を互い違いに引っ込め、小葉の先が並ぶ羽状の縁にする
        const tip = p.clone().addScaledVector(d, w * 0.42 * k).add(new THREE.Vector3(0, -w * 0.38 * k, s * w * 0.93 * k))
        return [p, p.clone().lerp(tip, 0.5).add(new THREE.Vector3(0, w * 0.1, 0)), tip] as const
      }
      for (const s of [-1, 1]) for (let i = 0; i < N; i++) {
        const a = row(i, s), b = row(i + 1, s)
        for (let j = 0; j < 2; j++) { tri(a[j]!, b[j]!, a[j + 1]!); tri(b[j]!, b[j + 1]!, a[j + 1]!) }
      }
      const g = new THREE.BufferGeometry()
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3))
      l.push(g.rotateY(a))
      continue
    }
    for (let i = 1; i < N; i++) {
      const p = pts[i]!, d = pts[i + 1]!.clone().sub(pts[i - 1]!).normalize(), t = i / N, up2 = new THREE.Vector3(-d.y, d.x, 0)
      const w = (0.28 + 0.62 * Math.sin(Math.PI * Math.min(1, t * 0.88 + 0.1))) * (t < 0.12 ? t * 6 : 1), th = fine ? 0.034 : 0.1
      for (const s of [-1, 1]) {
        const tip = p.clone().addScaledVector(d, w * 0.42).add(new THREE.Vector3(0, -w * (0.28 + r() * 0.22), s * w * (0.86 + r() * 0.14))).addScaledVector(up2, 0.05)
        const mid = p.clone().lerp(tip, 0.5).add(new THREE.Vector3(0, w * 0.1, 0))
        const A = p.clone().addScaledVector(d, -th), B = p.clone().addScaledVector(d, th), C = mid.clone().addScaledVector(d, -th * 0.85), D = mid.clone().addScaledVector(d, th * 0.85)
        tri(A, B, C); tri(B, D, C); tri(C, D, tip)
      }
      const q = pts[i + 1]!, e = 0.035 * (1 - t) + 0.006
      for (const s of [-1, 1]) tri(new THREE.Vector3(p.x, p.y - 0.01, s * e), new THREE.Vector3(q.x, q.y - 0.01, s * e), new THREE.Vector3(p.x, p.y + e, 0)) // 葉軸
    }
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3))
    l.push(g.rotateY(a))
  }
  return mergeGeometries(l)!
}
export const coconuts = () => mergeGeometries([0, 1, 2, 3, 4, 5, 6].map(k => new THREE.IcosahedronGeometry(0.13, 2).scale(1, 1.2, 1).translate(Math.cos(k * 0.9) * 0.24, -0.16 - (k % 3) * 0.08, Math.sin(k * 0.9) * 0.24)))!

/** 茂みの塊（半径 1 前後の凸凹の球を寄せる）。lobes = 1 は遠景用 */
export function blobBushGeometry(lobes: number, detail: number) {
  const r = rng(77), parts: THREE.BufferGeometry[] = []
  for (let k = 0; k < lobes; k++) {
    const a = k * 1.3, q = k ? 0.75 : 0, s = k ? 0.6 + r() * 0.3 : 1
    const g = new THREE.IcosahedronGeometry(lobes > 1 ? s : 1.15, detail)
    const p = g.attributes.position!
    for (let i = 0; i < p.count; i++) {
      const v = new THREE.Vector3().fromBufferAttribute(p, i), n = 1 + (vnoise(v.x * 3 + k * 7, v.z * 3 + v.y * 2) - 0.5) * 0.35
      p.setXYZ(i, v.x * n, v.y * n * 0.8, v.z * n)
    }
    parts.push(g.translate(Math.cos(a) * q, (k ? 0.15 : 0.35) + r() * (lobes > 1 ? 0.2 : 0), Math.sin(a) * q))
  }
  const m = mergeGeometries(parts.map(g => g.toNonIndexed()))
  m.computeVertexNormals()
  return m
}
