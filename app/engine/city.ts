import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { patch, type GlowField } from './atmosphere'
import { cullers } from './lod'
import { barkMaterial, coconuts, leafMaterial, palmCrown, treeModels } from './plants'
import { onStrip, roadGap, type Lamp } from './roads'
import { addCollider, berthGap, blocked, coast, DOCK, DOCKS, height, inBusYard, LAMP, NO_TREES, PALM_SPOTS, PIER, QUAY, quaySouth, rng, shore, shoreSlope, STREET_Y, TOWN, vnoise } from './world'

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

/** 赤瓦と漆喰の屋根 */
export const tileMaterial = () => patch(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85 }), {
  key: 'tile',
  color: `{ vec3 n=normalize(cross(dFdx(vWP),dFdy(vWP))); vec2 t=normalize(vec2(-n.z,n.x)+1e-4); float u=dot(vWP.xz,t)/.28, fw=fwidth(u), v=vWP.y/.14;
    float rib=smoothstep(.0,.35,abs(fract(u)-.5)); rib=mix(rib,.6,smoothstep(.3,.8,fw));
    diffuseColor.rgb=mix(vec3(.46,.40,.35),vec3(.30,.085,.045)*(.75+.5*h21(floor(vec2(u,v)))*smoothstep(.8,.3,fw)+.1),.35+.65*rib)*(.8+.3*vn(vWP.xz*.6)); }`,
})

/** 亜熱帯の林。spots のまわりに木立を散らす */
export function makeTrees(spots: { x: number; z: number; r: number; n: number }[]) {
  const r = rng(91), g = new THREE.Group()
  const forms = treeModels(), sets = forms.map(() => [] as THREE.Matrix4[])
  for (const s of spots) for (let i = 0; i < s.n; i++) {
    const a = r() * 6.283, q = Math.sqrt(r()) * s.r, x = s.x + Math.cos(a) * q, z = s.z + Math.sin(a) * q
    // 視点のまわりと、眺めの正面は空けておく
    if (coast(x, z) < 22 || q < 42 || vnoise(x * 0.009, z * 0.009) < 0.42 || blocked(x, z, 2.5)) continue
    if (onStrip(x, z) || inBusYard(x, z) || NO_TREES.some(q => Math.hypot(q.x - x, q.z - z) < q.r) || roadGap(x, z) < 1.8) continue
    const y = height(x, z)
    const k = 0.6 + r() * 0.8
    const m = M4(x, y - 0.1, z, k, k * (0.8 + r() * 0.4), k, r() * 6.28)
    sets[Math.floor(vnoise(x * 0.02 + 9, z * 0.02 + 9) * 2.2 + r() * 0.9) % 3]!.push(m) // 同じ種類が寄り集まる
    if (q < 160) addCollider(x, z, 0.7, 0.7)
  }
  const leaf = leafMaterial(), bark = barkMaterial(), far = patch(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 }), {
    key: 'canopy2',
    vertPars: 'varying float vK;', vertPre: 'vK=fract(instanceMatrix[3].x*.137+instanceMatrix[3].z*.071);',
    fragPars: 'varying float vK;',
    color: 'diffuseColor.rgb=mix(vec3(.034,.058,.018),vec3(.072,.092,.032),vK)*(.35+1.3*vn(vWP.xz*3.1+vWP.y*2.7))*(.6+.8*vn(vWP.xz*.9+vWP.y));',
  })
  forms.forEach((f, i) => {
    const ms = sets[i]!
    if (!ms.length) return
    const add = (geo: THREE.BufferGeometry, mat: THREE.Material, r0: number, r1: number, cast: boolean) => { const o = instanced(geo, mat, ms, cast); o.receiveShadow = true; cullers.add(o, r1, false, r0); g.add(o) }
    add(f.near, leaf, 0, 55, true); add(f.wood, bark, 0, 75, true)
    add(f.mid, leaf, 55, 210, true); add(f.woodFar, bark, 75, 300, false)
    add(f.far, far, 210, 1300, false)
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
  cullers.add(fronds, 70); cullers.add(frondsFar, 900, false, 70); cullers.add(stems, 900); cullers.add(nuts, 120)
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
    if (Math.cos(a) > 0.985 || berthGap(PIER.x, PIER.padZ, a, 57)) continue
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

  // 平久保埼灯台
  {
    const x = -16040, z = 30148, y = height(x, z), white = simpleMat(0xe8e6e0, 0.7)
    const t = new THREE.Mesh(new THREE.CylinderGeometry(1.7, 2.5, 13, 24).translate(0, 5.5, 0), white), k = new THREE.Mesh(new THREE.CylinderGeometry(1.3, 1.3, 2, 16), glowMat(0xffe6b0, 3)), c = new THREE.Mesh(new THREE.SphereGeometry(1.5, 16, 8, 0, 6.3, 0, 1.6), white)
    t.position.set(x, y, z); k.position.set(x, y + 13, z); c.position.set(x, y + 14, z)
    t.castShadow = true
    g.add(t, k, c)
    glow.add(x, y + 13, z, 0xffe6b0, 26, 2, 0.9)
    addCollider(x, z, 5, 5)
  }
  // 沖の小舟の灯
  for (let i = 0; i < 420; i++) {
    const x = -9000 + r() * 18000, z = 2500 - r() * 11000
    if (coast(x, z) > -250 || Math.hypot(x - PIER.x, z - PIER.padZ) < 600) continue
    glow.add(x, 5, z, r() < 0.7 ? 0xffb468 : 0xffffff, 8, 1.6)
  }
  return g
}
