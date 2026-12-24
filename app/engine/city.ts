import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { ISO_6S, patch, type GlowField } from './atmosphere'
import { cullers } from './lod'
import { barkMaterial, coconuts, farLeafMaterial, leafMaterial, palmCrown, treeModels } from './plants'
import { onStrip, roadGap, type Lamp } from './roads'
import { addCollider, airfield, inLineBand, LIGHTHOUSE, blocked, coast, DOCK, DOCKS, height, inBusYard, LAMP, NO_TREES, PALM_SPOTS, PIER, QUAY, quaySouth, rng, shore, shoreSlope, STREET_Y, TOWN, vnoise } from './world'

export const simpleMat = (color: number, rough = 0.8, metal = 0, key = 'simple') =>
  patch(new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal }), { key, lamps: true })
export const glowMat = (color: THREE.ColorRepresentation, power: number) =>
  patch(new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(power) }), { key: 'glow' })

export function instanced(geo: THREE.BufferGeometry, mat: THREE.Material, ms: THREE.Matrix4[], shadow = false) {
  const im = new THREE.InstancedMesh(geo, mat, Math.max(1, ms.length))
  ms.forEach((m, i) => im.setMatrixAt(i, m))
  im.count = ms.length
  im.castShadow = im.receiveShadow = shadow
  im.computeBoundingSphere()
  return im
}
export const M4 = (x: number, y: number, z: number, sx = 1, sy = 1, sz = 1, ry = 0, rx = 0, rz = 0) =>
  new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(sx, sy, sz))

function signTexture() {
  const c = document.createElement('canvas')
  c.width = 1024; c.height = 1024
  const g = c.getContext('2d')!
  g.fillStyle = '#000'; g.fillRect(0, 0, 1024, 1024)
  const words = ['星間連絡船', 'FERRY 057', '珈琲 八重山', 'ORBITAL', '離島航路', '八重山そば', 'LUNA LINE', '旅券交換']
  const cols = ['#ffb066', '#8fd0ff', '#ff8d6b', '#ffe2b0', '#9fe8e0', '#ff7a5c', '#b9c8ff', '#ffc98a']
  words.forEach((w, i) => {
    const x = (i % 2) * 512, y = Math.floor(i / 2) * 128
    g.strokeStyle = cols[i]!; g.lineWidth = 5; g.strokeRect(x + 12, y + 12, 488, 104)
    g.fillStyle = cols[i]!; g.textAlign = 'center'; g.textBaseline = 'middle'
    g.font = '600 68px "Hiragino Sans","Noto Sans JP",sans-serif'
    g.fillText(w, x + 256, y + 66, 450)
  })
  // 縦書きの袖看板
  ;['宇宙港', '酒場銀河', '喫茶ルナ', '診療所', '鍼灸彗星', '質屋軌道', '民宿石垣', '写真現像'].forEach((w, i) => {
    const x = i * 128
    g.fillStyle = i % 3 === 1 ? cols[i]! : '#0d0f14'; g.fillRect(x + 6, 518, 116, 500)
    g.strokeStyle = cols[i]!; g.lineWidth = 5; g.strokeRect(x + 10, 522, 108, 492)
    g.fillStyle = i % 3 === 1 ? '#15100c' : cols[i]!
    g.font = '700 84px "Hiragino Sans","Noto Sans JP",sans-serif'
    ;[...w].forEach((ch, k, a) => g.fillText(ch, x + 64, 518 + (500 / a.length) * (k + 0.5)))
  })
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 8
  return t
}

/** 看板。k < 8 は横長、8 以上は縦書きの袖看板 */
export interface Sign { m: THREE.Matrix4; k: number }
export function makeSigns(signs: Sign[], glow: GlowField) {
  const g = new THREE.Group(), tex = signTexture()
  const sg = signs.map(({ m, k }) => {
    const p = new THREE.PlaneGeometry(1, 1)
    const uv = p.attributes.uv!
    for (let i = 0; i < 4; i++) k < 8 ? uv.setXY(i, ((k % 2) + uv.getX(i)) / 2, 1 - (Math.floor(k / 2) + 1 - uv.getY(i)) / 8) : uv.setXY(i, (k - 8 + uv.getX(i)) / 8, uv.getY(i) / 2)
    const e = new THREE.Vector3().setFromMatrixPosition(m)
    glow.add(e.x, e.y, e.z, 0xffa070, 13, 0.14)
    if (k < 8) return p.applyMatrix4(m)
    const back = p.clone().rotateY(Math.PI).translate(0, 0, -0.12)
    return mergeGeometries([p.translate(0, 0, 0.12), back]).applyMatrix4(m)
  })
  const frames = signs.filter(s => s.k >= 8).map(s => s.m.clone().multiply(M4(0, 0, 0, 1.06, 1.02, 0.22)))
  g.add(instanced(new THREE.BoxGeometry(1, 1, 1), simpleMat(0x1a1c20, 0.6, 0.4), frames, true))
  if (sg.length) g.add(new THREE.Mesh(mergeGeometries(sg), patch(new THREE.MeshBasicMaterial({ map: tex, color: new THREE.Color(1.7, 1.7, 1.7) }), { key: 'sign' })))
  return g
}

/** 寄棟屋根（底面 1×1、高さ 1） */
export function hipGeometry() {
  const q = new THREE.ConeGeometry(Math.SQRT1_2, 1, 4, 1).rotateY(Math.PI / 4).translate(0, 0.5, 0).toNonIndexed()
  q.computeVertexNormals()
  return q
}

/** 寄棟屋根をまとめて 1 つのメッシュにする。ms は底面 1×1・高さ 1 の箱を置く行列（hipGeometry と同じ）。
 *  長い方の向きに棟を通し、四方の勾配をそろえる。軒の厚みと軒裏、ridge なら棟と隅棟の漆喰も付ける */
export function hipRoofs(ms: THREE.Matrix4[], mat: THREE.Material, ridge: boolean) {
  const pos: number[] = [], kind: number[] = [], V = THREE.Vector3, p = new V(), q = new THREE.Quaternion(), s = new V()
  const tri = (k: number, ...v: THREE.Vector3[]) => { for (const o of v) { pos.push(o.x, o.y, o.z); kind.push(k) } }
  const quad = (k: number, a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3) => { tri(k, a, b, c); tri(k, a, c, d) }
  const up = new V(0, 1, 0)
  /** 断面が台形の棒（棟の漆喰） */
  const bar = (a: THREE.Vector3, b: THREE.Vector3, w: number, h: number) => {
    const n = new V().crossVectors(b.clone().sub(a), up).normalize(), L = (o: THREE.Vector3, k: number, y: number) => o.clone().addScaledVector(n, k).setY(o.y + y)
    const [a0, a1, a2, a3] = [L(a, -w, -0.06), L(a, -w * 0.55, h), L(a, w * 0.55, h), L(a, w, -0.06)], [b0, b1, b2, b3] = [L(b, -w, -0.06), L(b, -w * 0.55, h), L(b, w * 0.55, h), L(b, w, -0.06)]
    quad(1, a0!, a1!, b1!, b0!); quad(1, a1!, a2!, b2!, b1!); quad(1, a2!, a3!, b3!, b2!); quad(1, a3!, a2!, a1!, a0!)
  }
  for (const m of ms) {
    m.decompose(p, q, s)
    const at = (x: number, y: number, z: number) => new V(x, y, z).applyQuaternion(q).add(p), W = s.x / 2, D = s.z / 2, H = s.y, r = Math.max(W, D) - Math.min(W, D), wide = W >= D, T = 0.13
    const c = [at(-W, 0, D), at(W, 0, D), at(W, 0, -D), at(-W, 0, -D)] as const, e = [at(-W, -T, D), at(W, -T, D), at(W, -T, -D), at(-W, -T, -D)] as const
    const A = wide ? at(-r, H, 0) : at(0, H, r), B = wide ? at(r, H, 0) : at(0, H, -r) // 棟の両端
    if (wide) { quad(0, c[0], c[1], B, A); quad(0, c[2], c[3], A, B); tri(0, c[1], c[2], B); tri(0, c[3], c[0], A) }
    else { quad(0, c[1], c[2], B, A); quad(0, c[3], c[0], A, B); tri(0, c[0], c[1], A); tri(0, c[2], c[3], B) }
    for (let i = 0; i < 4; i++) quad(1, e[i]!, e[(i + 1) % 4]!, c[(i + 1) % 4]!, c[i]!)
    quad(1, e[3], e[2], e[1], e[0])
    if (!ridge) continue
    if (r > 0.1) bar(A, B, 0.17, 0.16)
    for (const [i, t] of (wide ? [[0, A], [1, B], [2, B], [3, A]] : [[0, A], [1, A], [2, B], [3, B]]) as [number, THREE.Vector3][]) bar(c[i]!, t, 0.12, 0.09)
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('aK', new THREE.Float32BufferAttribute(kind, 1))
  g.computeVertexNormals()
  const o = new THREE.Mesh(g, mat)
  o.castShadow = o.receiveShadow = true
  return o
}

/** 赤瓦と漆喰の屋根。丸い男瓦の列と平らな女瓦、瓦の継ぎ目に塗った漆喰、黒ずみ。aK = 1 は漆喰と軒の面 */
export const tileMaterial = () => patch(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85 }), {
  key: 'tile', lamps: true,
  vertPars: 'attribute float aK; varying float vK;', vert: 'vK=aK;',
  fragPars: 'varying float vK; vec3 tN;',
  color: `{ vec3 n=normalize(cross(dFdx(vWP),dFdy(vWP))); if(dot(n,cameraPosition-vWP)<0.) n=-n; tN=vec3(0.);
    float mold=smoothstep(.45,.85,vn(vWP.xz*.45)*.5+vn(vWP.xz*2.3+vWP.y)*.35+vn(vWP.xz*9.)*.15);
    if(vK>.5||n.y<.25) diffuseColor.rgb=vec3(.60,.58,.53)*(.86+.2*vn(vWP.xz*3.+vWP.y*5.))*mix(vec3(1.),vec3(.42,.41,.37),mold*.8);
    else {
      vec2 t=normalize(vec2(-n.z,n.x)+1e-4); float u=dot(vWP.xz,t)/.27, v=vWP.y/max(length(n.xz),.05)/.25, fw=max(fwidth(u),fwidth(v)), nr=smoothstep(.75,.2,fw);
      float a=(fract(u)-.5)*2., cov=1.-smoothstep(.50,.50+fw+.04,abs(a)); vec2 id=vec2(floor(u),floor(v+(cov>.5?0.:.5))); float h=h21(id+31.);
      vec3 red=mix(vec3(.27,.085,.045),vec3(.43,.175,.10),h)*mix(.62,1.,cov); red*=1.-.45*smoothstep(.42,.56,abs(a))*(1.-smoothstep(.56,.75,abs(a))); // 女瓦は男瓦の陰
      float fv=fract(v), mor=cov*smoothstep(.78,.84,fv); red=mix(red,vec3(.58,.55,.49)*(.8+.3*h),mor*.8); // 継ぎ目の漆喰
      vec3 c=mix(vec3(.315,.14,.092),red,nr); c*=mix(vec3(1.),vec3(.40,.38,.35),mold*.75); diffuseColor.rgb=c*(.9+.2*vn(vWP.xz*.6));
      tN=(vec3(t.x,0.,t.y)*clamp(a/.52,-1.,1.)*cov*.85+vec3(0.,1.,0.)*(mor-.3)*.12)*nr; } }`,
  normal: 'normal=normalize(normal+mat3(viewMatrix)*tN);',
})

/** 亜熱帯の林。spots のまわりに木立を散らす */
export function makeTrees(spots: { x: number; z: number; r: number; n: number }[]) {
  const r = rng(91), g = new THREE.Group()
  const forms = treeModels(), sets = forms.map(() => [] as THREE.Matrix4[])
  for (const s of spots) for (let i = 0; i < s.n; i++) {
    const a = r() * 6.283, q = Math.sqrt(r()) * s.r, x = s.x + Math.cos(a) * q, z = s.z + Math.sin(a) * q
    // 視点のまわりと、眺めの正面は空けておく
    if (coast(x, z) < 22 || q < 42 || vnoise(x * 0.009, z * 0.009) < 0.42 || blocked(x, z, 2.5)) continue
    if (onStrip(x, z) || inBusYard(x, z) || airfield(x, z) > 0.3 || inLineBand(x, z, 4) || NO_TREES.some(q => Math.hypot(q.x - x, q.z - z) < q.r) || roadGap(x, z) < 1.8) continue
    const y = height(x, z)
    const k = 0.6 + r() * 0.8
    const m = M4(x, y - 0.1, z, k, k * (0.8 + r() * 0.4), k, r() * 6.28)
    sets[Math.floor(vnoise(x * 0.02 + 9, z * 0.02 + 9) * 2.2 + r() * 0.9) % 3]!.push(m) // 同じ種類が寄り集まる
    if (q < 160) addCollider(x, z, 0.7, 0.7)
  }
  // 近景・中景・遠景の境は、前後の距離で画素を混ぜて少しずつ入れ替える。中景の板は 400 m あたりまで使い、影を落とすのは 240 m まで
  const leaf = leafMaterial('foliage', '', 0.62, { out: [40, 70] }), leafMid = leafMaterial('foliage', '', 0.62, { in: [40, 70] }), leafMid2 = leafMaterial('foliage', '', 0.62, { out: [340, 400] }), bark = barkMaterial(), far = farLeafMaterial('canopy2', '', { in: [340, 400] })
  forms.forEach((f, i) => {
    const ms = sets[i]!
    if (!ms.length) return
    const add = (geo: THREE.BufferGeometry, mat: THREE.Material, r0: number, r1: number, cast: boolean) => { const o = instanced(geo, mat, ms, cast); o.receiveShadow = true; cullers.add(o, r1, false, r0); g.add(o) }
    add(f.near, leaf, 0, 70, true); add(f.wood, bark, 0, 75, true)
    add(f.mid, leafMid, 40, 240, true); add(f.mid, leafMid2, 240, 400, false); add(f.woodFar, bark, 75, 300, false)
    add(f.far, far, 340, 1300, false)
  })
  return g
}

/** 石張りの歩道（水たまりは平面反射） */
export const paveMaterial = () => patch(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85 }), {
    key: 'pave', lamps: true, refl: true,
    fragPars: 'uniform sampler2D uNoise; float pW;',
    color: `{ vec2 q=vWP.xz/vec2(1.4,.7); vec2 w=fwidth(q); q.x+=.5*step(.5,fract(q.y*.5)); vec2 f=abs(fract(q)-.5);
      float gr=clamp(smoothstep(.49-w.x,.5,f.x)+smoothstep(.48-w.y,.5,f.y),0.,1.)*smoothstep(.5,.1,max(w.x,w.y));
      vec4 n=texture2D(uNoise,vWP.xz*.21),m=texture2D(uNoise,vWP.xz*.019); pW=smoothstep(.46,.62,m.a+(n.a-.4)*.15)*step(.5,normalize(cross(dFdx(vWP),dFdy(vWP))).y);
      diffuseColor.rgb=vec3(.19,.18,.17)*(.72+.45*h21(floor(q)))*(.7+.6*n.b)*(1.-.55*gr)*(1.-.45*pW); }`,
    rough: 'roughnessFactor=mix(.85,.6,pW);',
    emis: `{ float nv=max(normalize(cameraPosition-vWP).y,.02); vec2 o=(texture2D(uNoise,vWP.xz*.21).rg-.5)*.03;
      totalEmissiveRadiance+=planar(vWP,o,.08)*(.02+.98*pow(1.-nv,5.))*(.12+.8*pW); }`,
  })

// ---- 海岸の設備: 街灯・手すり・椰子・トンネル・桟橋 ----
export function makeStreetProps(glow: GlowField, lamps: Lamp[]) {
  const g = new THREE.Group()
  const r = rng(5)
  const metal = simpleMat(0x24272b, 0.5, 0.7)
  const unit = new THREE.BoxGeometry(1, 1, 1)
  const curve = new THREE.CatmullRomCurve3([[0, 0, 0], [0, 4.5, 0], [0, 7.6, 0.1], [0, 8.6, 0.9], [0, 8.8, 2.6], [0, 8.7, 3.5]].map(v => new THREE.Vector3(...v as [number, number, number])))
  const pole = mergeGeometries([
    new THREE.TubeGeometry(curve, 14, 0.09, 6), new THREE.CylinderGeometry(0.16, 0.2, 1.3, 8).translate(0, 0.65, 0),
    new THREE.BoxGeometry(0.42, 0.13, 1.2).translate(0, 8.72, 3.8)])
  const bulb = new THREE.BoxGeometry(0.3, 0.05, 0.95).translate(0, 8.63, 3.8)
  const poles: THREE.Matrix4[] = []
  const lamp = (x: number, y: number, z: number, ry: number) => {
    poles.push(M4(x, y, z, 1, 1, 1, ry))
    const ox = Math.sin(ry) * 3.8, oz = Math.cos(ry) * 3.8
    glow.add(x + ox, y + 8.5, z + oz, 0xffa55c, 7, 1.5, -1)
  }
  for (let k = Math.ceil(TOWN.sx0 / LAMP); k * LAMP < TOWN.sx1; k++) {
    const x = k * LAMP
    lamp(x, 4, shore(x) + 12.7, -Math.atan(shoreSlope(x)))
  }
  for (const l of lamps) lamp(l.x, l.y, l.z, l.ry)
  const poleMesh = instanced(pole, metal, poles, true)
  cullers.add(poleMesh, 800)
  const bulbs = instanced(bulb, patch(new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffb070).multiplyScalar(7) }), { key: 'bulb', color: 'diffuseColor.rgb*=mix(.09,1.,smoothstep(.02,.25,uNight));' }), poles)
  cullers.add(bulbs, 1500)
  g.add(poleMesh, bulbs)

  // 遊歩道: 床・手すり・ベンチ
  const rail: THREE.Matrix4[] = [], walk: THREE.Matrix4[] = [], bench: THREE.Matrix4[] = []
  for (let x = Math.ceil(TOWN.sx0 / 8) * 8; x < TOWN.sx1 - 8; x += 8) {
    const a = -Math.atan(shoreSlope(x + 4)), z = shore(x + 4), L = 8.02 / Math.cos(a)
    walk.push(M4(x + 4, 3.95, z + 6.9, L, 0.4, 13.2, a))
    if (x + 4 > QUAY[0][0] && x + 4 < QUAY[3][0]) continue
    for (const y of [0.5, 0.8, 1.15]) rail.push(M4(x + 4, 4.1 + y, z + 0.6, L, y > 1 ? 0.07 : 0.03, y > 1 ? 0.09 : 0.03, a))
    for (let q = 0; q < 4; q++) rail.push(M4(x + q * 2, 4.7, shore(x + q * 2) + 0.6, 0.05, 1.1, 0.05))
    if (x % 48 === 0) {
      bench.push(M4(x, 4.6, z + 9, 2.2, 0.08, 0.5, a), M4(x - 0.9, 4.35, z + 9, 0.08, 0.5, 0.45, a), M4(x + 0.9, 4.35, z + 9, 0.08, 0.5, 0.45, a), M4(x, 4.95, z + 9.27, 2.2, 0.45, 0.06, a))
    }
  }
  const paveMat = paveMaterial()
  const wk = instanced(unit, paveMat, walk)
  wk.receiveShadow = true
  g.add(wk, instanced(unit, metal, rail, true), instanced(unit, simpleMat(0x5a3a24, 0.7), bench, true))

  // 椰子の木
  const palms: THREE.Matrix4[] = [], trunks: THREE.Matrix4[] = []
  for (let k = Math.ceil(TOWN.sx0 / 32); k * 32 + 16 < TOWN.sx1; k++) {
    const x = k * 32 + 16, h = 7.5 + r() * 4.5
    for (const dz of [11.8]) {
      const z = shore(x) + dz
      trunks.push(M4(x, 4, z, 1, h / 8, 1, r() * 6))
      palms.push(M4(x, 4 + h, z, 1, 1, 1, r() * 6))
    }
  }
  for (const { x, z, h } of PALM_SPOTS) { trunks.push(M4(x, 4, z, 1, h / 8, 1, r() * 6)); palms.push(M4(x, 4 + h, z, 1, 1, 1, r() * 6)) }
  const trunk = new THREE.CylinderGeometry(0.12, 0.2, 8, 12, 48).translate(0, 4, 0)
  const tp = trunk.attributes.position!
  for (let i = 0; i < tp.count; i++) { const y = tp.getY(i) / 8; const k = (1 + 0.07 * ((y * 24) % 1)) * (1 + 0.8 * Math.exp(-y * 22)); tp.setX(i, tp.getX(i) * k + Math.sin(y * Math.PI) * 0.22); tp.setZ(i, tp.getZ(i) * k) } // 葉の落ちた跡の輪と、根元のふくらみ
  trunk.computeVertexNormals()
  const leaf = patch(new THREE.MeshStandardMaterial({ color: 0x4a5c24, roughness: 0.5, side: THREE.DoubleSide }), {
    key: 'leaf2', lamps: true, normal: 'normal=normalize(vNormal);', color: 'diffuseColor.rgb*=.6+.8*vn(vWP.xz*2.+vWP.y);',
    vertPre: 'transformed.y+=sin(uTime*1.3+instanceMatrix[3].x+position.x*.7)*.05*length(position.xz); transformed.x+=sin(uTime*2.1+position.z+instanceMatrix[3].x)*.03*length(position.xz);',
  })
  const fronds = instanced(palmCrown(true), leaf, palms, true), frondsFar = instanced(palmCrown(false), leaf, palms, true), stems = instanced(trunk, barkMaterial(0xcfc6b8), trunks, true), nuts = instanced(coconuts(), simpleMat(0x6b6a2c, 0.7), palms, true)
  // 40 m より先は小葉が 1 画素を切ってまだらに崩れるので、面の葉に替える
  cullers.add(fronds, 40); cullers.add(frondsFar, 900, false, 40); cullers.add(stems, 900); cullers.add(nuts, 120)
  g.add(fronds, frondsFar, stems, nuts)

  // 桟橋と発着場
  const L = PIER.z0 - PIER.z1
  const QZ = quaySouth(PIER.x)
  const deck = new THREE.Mesh(new THREE.BoxGeometry(PIER.w * 2, 0.8, L), paveMat)
  deck.position.set(PIER.x, 3.6, (PIER.z0 + PIER.z1) / 2)
  const pad = new THREE.Mesh(new THREE.CylinderGeometry(PIER.padR, PIER.padR - 3, 1.6, 96), paveMat)
  pad.position.set(PIER.x, 3.2, PIER.padZ)
  deck.receiveShadow = pad.receiveShadow = true
  const pil: THREE.Matrix4[] = [], pr: THREE.Matrix4[] = [], bol: THREE.Matrix4[] = []
  for (let z = PIER.z0 - 12; z > PIER.z1; z -= 24) for (const s of [-1, 1]) pil.push(M4(PIER.x + s * 5, -4, z, 1.5, 15, 1.5))
  for (const s of [-1, 1]) {
    for (const y of [0.6, 1.1]) pr.push(M4(PIER.x + s * 6.7, 4 + y, (QZ + PIER.z1 + 18) / 2, 0.06, 0.06, QZ - PIER.z1 - 18))
    for (let z = QZ; z > PIER.z1 + 16; z -= 4) pr.push(M4(PIER.x + s * 6.7, 4.55, z, 0.06, 1.1, 0.06))
    for (let z = QZ - 4; z > PIER.z1 + 16; z -= 16) { bol.push(M4(PIER.x + s * 6.3, 4.45, z, 0.16, 0.9, 0.16)); glow.add(PIER.x + s * 6.3, 4.8, z, 0xa8d4ff, 2.6, 0.9) }
  }
  // 岸壁の手すり（桟橋の口は空ける）と足元灯
  for (let k = 0; k < 3; k++) {
    const [ax, az] = QUAY[k]!, [bx, bz] = QUAY[k + 1]!, L = Math.hypot(bx - ax, bz - az), n = Math.floor(L / 4), a = -Math.atan2(bz - az, bx - ax)
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n, x = ax + (bx - ax) * t, z = az + (bz - az) * t
      if (k === 1 && (Math.abs(x - PIER.x) < PIER.w + 2 || DOCKS.some(d => Math.abs(x - d.x) < DOCK.gw / 2 + 2))) continue
      pr.push(M4(x, 4.6, z, L / n, 0.06, 0.06, a), M4(x, 5.1, z, L / n, 0.06, 0.06, a), M4(x, 4.55, z, 0.06, 1.1, 0.06))
      if (i % 4 === 0) { bol.push(M4(x, 4.45, z + 0.8, 0.16, 0.9, 0.16)); glow.add(x, 4.8, z + 0.8, 0xa8d4ff, 2.6, 0.9) }
    }
  }
  for (let i = 0; i < 72; i++) {
    const a = (i / 72) * 6.2832
    if (Math.cos(a) > 0.985) continue
    const x = PIER.x + Math.sin(a) * 57, z = PIER.padZ + Math.cos(a) * 57
    pr.push(M4(x, 4.55, z, 0.07, 1.1, 0.07), M4(x, 5.1, z, 5.05, 0.06, 0.06, a), M4(x, 4.6, z, 5.05, 0.06, 0.06, a))
    if (i % 4 === 0) { bol.push(M4(x * 0.998 + PIER.x * 0.002, 4.5, z, 0.18, 1, 0.18)); glow.add(x, 5, z, 0xa8d4ff, 4, 1) }
  }
  for (let i = 0; i < 18; i++) { const a = i / 18 * 6.2832; pil.push(M4(PIER.x + Math.sin(a) * 44, -5, PIER.padZ + Math.cos(a) * 44, 3, 15, 3)) }
  g.add(deck, pad, instanced(unit, simpleMat(0x35322e, 0.9), pil), instanced(unit, metal, pr, true), instanced(unit, glowMat(0xa8d4ff, 3), bol))
  const ring = (a: number, b: number, c: number, p: number) => {
    const m = new THREE.Mesh(new THREE.RingGeometry(a, b, 96).rotateX(-Math.PI / 2), glowMat(c, p))
    m.position.set(PIER.x, 4.025, PIER.padZ)
    g.add(m)
  }
  ring(50, 50.4, 0x8cc8ff, 2.2); ring(20, 20.5, 0xffb268, 2.4); ring(12, 12.12, 0xffb268, 1.6)

  g.add(makeLighthouse(glow))
  // 沖の小舟の灯
  for (let i = 0; i < 420; i++) {
    const x = -9000 + r() * 18000, z = 2500 - r() * 11000
    if (coast(x, z) > -250 || Math.hypot(x - PIER.x, z - PIER.padZ) < 600) continue
    glow.add(x, 5, z, r() < 0.7 ? 0xffb468 : 0xffffff, 8, 1.6)
  }
  return g
}

/** 平久保埼灯台: 白色の円塔（コンクリート造、地上から塔頂まで 13 m）、回廊、灯室、気象観測の柱。
 *  灯質は等明暗白光（明 3 秒・暗 3 秒、全方位）で、夜だけ点く */
function makeLighthouse(glow: GlowField) {
  const { x, z, y: y0 } = LIGHTHOUSE, g = new THREE.Group(), t = new THREE.Group()
  g.position.set(x, y0, z)
  /** 下の寸法は塔頂（通風球の上）が 16.1 になる大きさで描き、13 m に縮める */
  const S = 13 / 16.1
  t.scale.setScalar(S)
  g.add(t)
  const parts = new Map<THREE.Material, THREE.BufferGeometry[]>()
  const put = (mat: THREE.Material, geo: THREE.BufferGeometry) => { const l = parts.get(mat) ?? []; l.push(geo); parts.set(mat, l) }
  // 外壁: 根元の土汚れと、回廊の下から垂れる雨だれ
  const white = patch(new THREE.MeshStandardMaterial({ color: 0xeceae4, roughness: 0.75 }), {
    key: 'lhwall',
    color: `{ float h=(vWP.y-(${y0.toFixed(2)}))/${S.toFixed(4)}, a=atan(vWP.z-(${z.toFixed(1)}),vWP.x-(${x.toFixed(1)}));
      float streak=vn(vec2(a*14.,h*.08))*smoothstep(11.6,9.,h)*smoothstep(4.,9.,h);
      diffuseColor.rgb*=(1.-.2*smoothstep(1.6,.3,h)*(.6+.4*vn(vec2(a*6.,h*3.))))*(1.-.1*streak)*(.96+.06*vn(vec2(a*30.,h*2.))); }`,
  })
  const concrete = simpleMat(0x8e8a82, 0.95, 0, 'lhcon')
  const frame = simpleMat(0xc9cdcf, 0.45, 0.6, 'lhframe')
  const dark = simpleMat(0x2a3034, 0.5, 0.5, 'lhdark')
  const door = simpleMat(0x3e5a52, 0.55, 0.3, 'lhdoor')
  const glass = patch(new THREE.MeshStandardMaterial({ color: 0x1a2a30, roughness: 0.04, metalness: 0.5, transparent: true, opacity: 0.38, depthWrite: false }), {
    key: 'lhglass', emis: 'totalEmissiveRadiance+=vec3(1.,.96,.9)*smoothstep(.1,.5,uNight)*smoothstep(-.15,.15,sin(uTime*1.0472))*.35;',
  })
  // LED 灯器: 昼は消えて乳白色、夜は 3 秒ごとに点いて消える
  const lens = patch(new THREE.MeshBasicMaterial({ color: 0xffffff }), {
    key: 'lhled', color: 'diffuseColor.rgb=mix(vec3(.62,.64,.62),vec3(4.,3.9,3.6)*smoothstep(-.15,.15,sin(uTime*1.0472)),smoothstep(.1,.4,uNight));',
  })
  const C = (rt: number, rb: number, h: number, y: number, n = 32, open = false) => new THREE.CylinderGeometry(rt, rb, h, n, 1, open).translate(0, y + h / 2, 0)
  const B = (sx: number, sy: number, sz: number, px: number, py: number, pz: number, ry = 0) => new THREE.BoxGeometry(sx, sy, sz).rotateY(ry).translate(px, py, pz)

  // 台座（斜面に埋める）と塔
  put(concrete, C(3.3, 3.6, 1.6, -1.2, 40))
  put(concrete, C(3.1, 3.3, 0.12, 0.4, 40))
  const H0 = 0.5, H1 = 11.4, R0 = 2.35, R1 = 1.78, rAt = (h: number) => R0 + (R1 - R0) * (h - H0) / (H1 - H0)
  put(white, C(R1, R0, H1 - H0, H0, 40))
  // 回廊を支える張り出しと床、手すり
  put(white, C(2.62, R1, 0.75, H1 - 0.35, 40))
  put(white, C(2.68, 2.68, 0.2, H1 + 0.4, 40))
  const GY = H1 + 0.6, RR = 2.56
  for (let i = 0; i < 28; i++) { const a = (i / 28) * Math.PI * 2; put(frame, B(0.05, 1.05, 0.05, Math.cos(a) * RR, GY + 0.52, Math.sin(a) * RR)) }
  for (const h of [0.5, 1.05]) put(frame, new THREE.TorusGeometry(RR, h > 1 ? 0.045 : 0.03, 6, 64).rotateX(Math.PI / 2).translate(0, GY + h, 0))
  // 灯室: 腰壁、ガラス、縦桟、屋根、通風球、避雷針
  put(white, C(1.36, 1.42, 0.9, GY, 32))
  const LG = GY + 0.9, LH = 1.75, LR = 1.22
  put(glass, C(LR, LR, LH, LG, 12, true))
  for (let i = 0; i < 12; i++) { const a = ((i + 0.5) / 12) * Math.PI * 2; put(frame, B(0.07, LH, 0.07, Math.cos(a) * LR * 0.97, LG + LH / 2, Math.sin(a) * LR * 0.97, -a)) }
  for (const h of [0, LH * 0.5, LH]) put(frame, C(LR + 0.04, LR + 0.04, 0.07, LG + h - 0.035, 12, true))
  put(frame, C(1.45, 1.45, 0.08, LG + LH, 32))
  put(frame, C(0.3, 1.42, 0.7, LG + LH + 0.08, 32))
  put(frame, C(0.22, 0.3, 0.18, LG + LH + 0.78, 16))
  put(frame, new THREE.SphereGeometry(0.26, 16, 10).translate(0, LG + LH + 1.18, 0))
  put(dark, C(0.022, 0.03, 1.3, LG + LH + 1.4, 6))
  // 灯器: 台と、LED を縦に並べた円筒
  put(dark, C(0.28, 0.36, 0.55, LG, 12))
  put(lens, C(0.3, 0.3, 0.7, LG + 0.6, 16))
  put(dark, C(0.34, 0.34, 0.06, LG + 1.3, 16))
  // 気象観測の柱（風向・風速計）: 回廊の北東の手すりに立てる
  {
    const a = Math.PI * 0.3, mx = Math.cos(a) * (RR - 0.12), mz = Math.sin(a) * (RR - 0.12)
    put(frame, C(0.04, 0.05, 3.4, GY, 8).translate(mx, 0, mz))
    put(frame, B(0.12, 0.12, 0.62, mx, GY + 3.45, mz))
    put(frame, B(0.02, 0.32, 0.22, mx, GY + 3.5, mz - 0.33))
    put(dark, new THREE.CylinderGeometry(0.2, 0.2, 0.015, 12).rotateX(Math.PI / 2).translate(mx, GY + 3.45, mz + 0.33))
    put(frame, C(0.03, 0.03, 0.6, GY + 2.6, 6).rotateZ(Math.PI / 2).translate(mx, GY + 2.9, mz))
    put(dark, new THREE.SphereGeometry(0.05, 8, 6).translate(mx + 0.3, GY + 2.9, mz))
  }
  // 入口（見物の来る南側）: 張り出しの玄関、扉、庇
  const PZ = -R0 - 0.55
  put(white, B(2.0, 2.7, 1.5, 0, H0 + 1.35, PZ + 0.35))
  put(white, B(2.5, 0.14, 1.9, 0, H0 + 2.77, PZ + 0.15))
  put(door, B(0.95, 2.0, 0.06, 0, H0 + 1.0, PZ - 0.42))
  put(dark, B(0.06, 0.06, 0.06, 0.3, H0 + 1.0, PZ - 0.47))
  put(concrete, B(1.6, 0.18, 0.7, 0, H0 - 0.09, PZ - 0.75))
  // 階段の明かり取り（らせん状にずらす）
  ;[[3.4, -1.9], [5.9, -0.6], [8.4, 0.7], [6.4, 2.5]].forEach(([h, a]) => {
    const r = rAt(h!) - 0.02, ry = -a! - Math.PI / 2
    put(dark, B(0.32, 0.72, 0.08, Math.cos(a!) * r, h!, Math.sin(a!) * r, ry))
    put(white, B(0.46, 0.08, 0.16, Math.cos(a!) * (r + 0.04), h! - 0.4, Math.sin(a!) * (r + 0.04), ry))
  })
  for (const [mat, geos] of parts) {
    const m = new THREE.Mesh(mergeGeometries(geos.map(q => q.index ? q.toNonIndexed() : q)), mat)
    m.castShadow = mat !== glass && mat !== lens; m.receiveShadow = true
    if (mat === glass) m.renderOrder = 2
    t.add(m)
  }
  // 敷地を囲む低い塀（入口は空ける）
  const wall: THREE.Matrix4[] = []
  for (let i = 0; i < 64; i++) {
    const a = ((i + 0.5) / 64) * Math.PI * 2
    if (Math.abs(Math.sin(a) + 1) < 0.02) continue
    const wx = Math.cos(a) * 8, wz = Math.sin(a) * 8
    wall.push(M4(wx, height(x + wx, z + wz) - y0 + 0.1, wz, 0.22, 1.2, 8 * Math.PI * 2 / 64 + 0.05, -a))
  }
  g.add(instanced(new THREE.BoxGeometry(1, 1, 1), white, wall, true))

  // 灯火標高: 平均海面から 74 m（ここの地形ではもう少し高くなる）
  const ly = y0 + (LG + 0.95) * S
  glow.add(x, ly, z, 0xfff6ea, 4, 2.4, ISO_6S)
  glow.add(x, ly, z, 0xfff6ea, 34, 1.6, ISO_6S)
  addCollider(x, z, 4.4, 4.4)
  addCollider(x, z + PZ * S - 0.2, 2.2, 1.8)
  return g
}
