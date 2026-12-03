import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { patch, type GlowField } from './atmosphere'
import { cullers } from './lod'
import { LAMP, PIER, PX, PZ, ROW0, ST, STREET_Y, TUNNEL_X, colliders, height, rng, shore, shoreSlope, smooth, vnoise } from './world'

// ---- ビルのファサード: 窓の奥に部屋を描くインテリアマッピング ----
function facadeMaterial() {
  return patch(new THREE.MeshStandardMaterial({ color: 0xffffff }), {
    key: 'facade', lamps: true,
    vertPars: `attribute vec4 aSeed; varying vec3 vL; varying vec3 vNL; varying vec3 vVL; varying vec4 vS; varying vec3 vDim;`,
    vert: /* glsl */ `{
      vec3 sc=vec3(length(instanceMatrix[0].xyz),length(instanceMatrix[1].xyz),length(instanceMatrix[2].xyz));
      mat3 R=mat3(instanceMatrix[0].xyz/sc.x,instanceMatrix[1].xyz/sc.y,instanceMatrix[2].xyz/sc.z);
      vL=position*sc; vNL=normal; vS=aSeed; vDim=sc; vVL=(vWP-cameraPosition)*R; }`,
    fragPars: /* glsl */ `
      varying vec3 vL; varying vec3 vNL; varying vec3 vVL; varying vec4 vS; varying vec3 vDim; float fR,fM; vec3 fE; vec2 fT;
      float band(float f,float a,float b,float w){ return smoothstep(a-w,a+w,f)*(1.-smoothstep(b-w,b+w,f)); }
      float winMask(vec2 uv,vec2 cs,vec4 r,vec2 w){ vec2 f=fract(uv/cs); return band(f.x,r.x,r.y,w.x)*band(f.y,r.z,r.w,w.y); }`,
    color: /* glsl */ `
      {
        vec3 an=abs(vNL); float sd=vS.x; float st=floor(vS.y*5.); bool roof=an.y>.6;
        bool sx=an.x>an.z; vec2 uv=sx?vec2(vL.z*sign(vNL.x),vL.y):vec2(-vL.x*sign(vNL.z),vL.y);
        vec3 vd=sx?vec3(vVL.z*sign(vNL.x),vVL.y,-vVL.x*sign(vNL.x)):vec3(-vVL.x*sign(vNL.z),vVL.y,-vVL.z*sign(vNL.z)); vd=normalize(vd); // z=奥行き方向(+が室内)
        float faceId=sx?(vNL.x>0.?1.:2.):(vNL.z>0.?3.:4.);
        fE=vec3(0.); fT=vec2(0.);
        if(roof){ diffuseColor.rgb=vec3(.07)*(.6+.8*vn(vL.xz*.6)); fR=.95; fM=0.; }
        else{
          vec2 cs=vec2(3.2,3.5); vec4 r=vec4(.2,.8,.28,.84); vec3 wall=mix(vec3(.33,.30,.27),vec3(.16,.17,.19),h11(sd*91.)); float wR=.85,wM=0.;
          if(st<1.){ cs=vec2(2.8,3.3); r=vec4(.22,.78,.22,.82); }
          else if(st<2.){ cs=vec2(1.8,3.9); r=vec4(.035,.965,.10,.97); wall=vec3(.06,.065,.075); wR=.35; wM=.8; }
          else if(st<3.){ cs=vec2(6.,3.8); r=vec4(.0,1.,.32,.80); wall=mix(vec3(.42,.41,.40),vec3(.24,.21,.19),h11(sd*7.)); r.x=-.2; r.y=1.2; }
          else if(st<4.){ cs=vec2(2.4,4.2); r=vec4(.16,.84,.04,.985); wall=vec3(.11,.105,.10); wR=.4; wM=.6; }
          else { cs=vec2(4.,3.6); r=vec4(.08,.92,.18,.88); wall=mix(vec3(.5,.49,.47),vec3(.3,.31,.33),h11(sd*3.)); }
          vec2 wdt=sx?vDim.zy:vDim.xy; cs.x=wdt.x/max(1.,floor(wdt.x/cs.x+.5)); uv.x+=wdt.x*.5;
          bool shop=vL.y<5.&&vS.z>.5; if(shop){ cs=vec2(wdt.x/max(1.,floor(wdt.x/6.+.5)),5.); r=vec4(.05,.95,.06,.76); }
          vec2 w=max(fwidth(uv)/cs*.75,vec2(.004)); float fine=smoothstep(.55,.2,max(w.x,w.y));
          vec2 id=floor(uv/cs); float rec=shop?.5:.28;
          float w0=winMask(uv,cs,r,w); vec2 uv2=uv+vd.xy/max(vd.z,.08)*rec; float w1=winMask(uv2,cs,r,w);
          float glass=w0*mix(1.,w1,fine); float reveal=w0*(1.-w1)*fine;
          // 汚れと目地
          float dirt=vn(vec2(uv.x*.7,uv.y*.06)+sd*31.)*.5+vn(uv*.23+sd*9.)*.5;
          float joint=1.-.35*fine*(1.-smoothstep(0.,.03+w.y,abs(fract(uv.y/cs.y)-.02)));
          wall*=(.62+.6*dirt)*joint;
          vec3 base=mix(wall,wall*.45,reveal);
          // 室内
          float occ=h21(id+vec2(faceId*17.+sd*113.,sd*57.)); float grp=h21(floor(id/vec2(5.,1.))+sd*71.+faceId);
          float prob=(st<2.&&st>=1.)||st>=3.&&st<4.?.30+.35*grp:.26+.2*grp; float lit=step(occ,prob*uNight);
          if(shop) lit=step(.22,occ); bool shut=shop&&lit<.5; if(shut&&w0>.5){ base=vec3(.20,.21,.22)*(.6+.5*smoothstep(.1,.5,abs(fract(uv.y*7.)-.5)))*(.7+.4*dirt); glass=0.; }
          float tint=h21(id*1.7+sd*5.); vec3 lc=tint<.62?vec3(1.,.63,.32):tint<.88?vec3(1.,.83,.62):vec3(.62,.82,1.);
          if(shop) lc=mix(lc,vec3(1.,.8,.6),.4);
          vec3 room=lc*.38; 
          if(fine>.02){
            vec2 f=fract(uv2/cs)*cs; float dep=shop?7.:4.5; vec3 ro=vec3(f,0.),rd=vd+vec3(1e-4);
            vec3 t3=(step(0.,rd)*vec3(cs,dep)-ro)/rd; float t=min(t3.x,min(t3.y,t3.z)); vec3 h=ro+rd*t;
            vec3 wc=mix(vec3(.8,.74,.66),vec3(.5,.55,.6),h11(occ*99.)); float up=h.y/cs.y;
            float sh;
            float shf=step(.25,fract(h.y*1.6)), it=h21(floor(vec2((h.x+h.z)*3.2,h.y*1.6))+id*3.); vec3 itc=mix(vec3(.75,.62,.48)*(.3+it),vec3(it,h11(it*17.),h11(it*41.)),.28);
            if(t==t3.y) sh=rd.y>0.?(.55+3.*smoothstep(.35,.1,abs(fract(h.x/cs.x*2.)-.5))*smoothstep(.4,.2,abs(fract(h.z/2.2)-.5))):.22;
            else if(t==t3.z){ vec2 c=h.xy/cs; sh=.5+.5*up; sh*=mix(1.,.35,band(c.x,.1+.3*tint,.45+.4*tint,.01)*band(c.y,0.,.25+.35*occ/max(prob,.1),.01));
              if(shop&&h.y<3.){ wc*=mix(vec3(.25),itc,shf*step(.2,it)); sh*=1.1; } }
            else { sh=(.25+.5*up)*(1.-.4*h.z/dep); if(shop&&h.y<2.8&&occ>.5){ wc*=mix(vec3(.3),itc,shf*step(.2,it)); } else if(!shop) sh*=1.-.45*band(h.z/dep,.3,.6,.02)*band(up,.35,.65,.02); }
            // 家具のシルエットとカーテン
            float zt=1.8; vec3 hp=ro+rd*(zt/max(rd.z,.05)); if(zt<h.z&&hp.y<cs.y*(.2+.2*h21(floor(hp.xx*1.2)+id))) sh*=.3;
            for(int k=0;k<3;k++){ float zk=.9+float(k)*1.5; vec3 fp=ro+rd*(zk/max(rd.z,.05)); if(zk<h.z&&fp.x>0.&&fp.x<cs.x){ float fi=floor(fp.x*1.1); float hh=h21(vec2(fi+float(k)*7.,id.x*3.+id.y+sd*9.));
              float px2=abs(fract(fp.x*1.1)-.5); if(hh>(shop?.8:.5)&&px2<.18+.28*h11(hh*9.)&&fp.y<.6+hh*(shop?1.2:.7)){ sh=.16+.12*float(k)+.1*hh; wc=mix(vec3(.7,.6,.5),itc,.3); break; } } }
            float cur=step(.72,h21(id+3.3+sd))*(1.-float(shop)); vec2 cf=fract(uv2/cs); cur*=step(abs(cf.x-.5),.5)*step(.0+.0*tint,abs(cf.x-.5)-.18*tint);
            vec3 rm=lc*wc*sh*.75; rm=mix(rm,lc*.28*(.8+.2*sin(uv2.x*38.)),cur);
            room=mix(room,rm,fine);
          }
          vec3 off=vec3(.012,.015,.02);
          fE=glass*mix(off*.4,room*(shop?1.5:1.15),lit)*mix(.75,1.,uNight);
          if(fine<.5) fE*=1.15;
          base=mix(base,vec3(.018,.022,.028),glass);
          fR=mix(wR,.07+.05*tint,glass); fM=mix(wM,0.,glass);
          fT=glass*(vec2(h21(id+1.),h21(id+2.))-.5)*.022*fine; // ガラス面のわずかな傾き
          // 縦の光条（参照映像の金色に輝く塔）
          if(vS.w>.5){ float q=abs(fract((uv.x)/(wdt.x*.5)+.25)-.5)*wdt.x*.5; float l=smoothstep(.5+fwidth(uv.x),.2,q)*step(6.,uv.y); fE+=l*(vS.w>.75?vec3(1.7,.95,.45):vec3(.5,.9,1.7))*(.35+uNight)*(.55+.45*smoothstep(0.,1.,uv.y/wdt.y)); }
          diffuseColor.rgb=base*(.6+.4*smoothstep(0.,14.,vL.y)); 
        }
      }`,
    rough: 'roughnessFactor=fR; metalnessFactor=fM;',
    normal: 'normal=normalize(normal+mat3(viewMatrix)*vec3(fT.x,fT.y,fT.x));',
    emis: 'totalEmissiveRadiance+=fE;',
  })
}

interface B { x: number; y: number; z: number; w: number; h: number; d: number; ry: number; seed: number; style: number; shop: number; glow: number; kind: 0 | 1 | 2 }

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
  const words = ['星間連絡船', 'FERRY 057', '珈琲 湾岸', 'ORBITAL', '第三埠頭', '麺処 彗星', 'LUNA LINE', '旅券交換']
  const cols = ['#ffb066', '#8fd0ff', '#ff8d6b', '#ffe2b0', '#9fe8e0', '#ff7a5c', '#b9c8ff', '#ffc98a']
  words.forEach((w, i) => {
    const x = (i % 2) * 512, y = Math.floor(i / 2) * 128
    g.strokeStyle = cols[i]!; g.lineWidth = 5; g.strokeRect(x + 12, y + 12, 488, 104)
    g.fillStyle = cols[i]!; g.textAlign = 'center'; g.textBaseline = 'middle'
    g.font = '600 68px "Hiragino Sans","Noto Sans JP",sans-serif'
    g.fillText(w, x + 256, y + 66, 450)
  })
  // 縦書きの袖看板
  ;['宇宙港', '酒場銀河', '喫茶ルナ', '診療所', '鍼灸彗星', '質屋軌道', '旅館湾岸', '写真現像'].forEach((w, i) => {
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

export function makeCity(glow: GlowField) {
  const g = new THREE.Group()
  const r = rng(2026)
  const list: B[] = []
  const slabs: THREE.Matrix4[] = [], ledge: THREE.Matrix4[] = [], equip: THREE.Matrix4[] = [], mast: THREE.Matrix4[] = []
  const signs: { m: THREE.Matrix4; k: number }[] = [], awn: THREE.Matrix4[] = []
  const clusters = [[230, 330, 260, 1], [1750, 520, 420, 1.1], [3300, 700, 600, 1.2], [-250, 900, 300, 0.6]] as const

  for (let i = -18; i < 56; i++) for (let j = 0; j < 34; j++) {
    const bx = i * PX + PX / 2, bd = ROW0 + j * PZ + PZ / 2
    const bz = shore(bx) + bd
    if (height(bx, bz) > STREET_Y + 0.5 || height(bx - 45, bz - 35) > STREET_Y + 0.5 || height(bx - 45, bz + 35) > STREET_Y + 0.5) continue
    const walk = bx > -560 && bx < 620 && j < 6
    const ry = -Math.atan(shoreSlope(bx))
    if (bd < 900) slabs.push(M4(bx, STREET_Y - 0.1, bz, PX - 2 * ST, 0.5, PZ - 2 * ST, ry))
    let dens = 0
    for (const [cx, cd, cr, k] of clusters) dens = Math.max(dens, k * Math.exp(-(((bx - cx) ** 2 + (bd - cd) ** 2) / (cr * cr))))
    // 公園・広場
    if (walk && (i === 1 && j === 0)) continue
    const nx = dens > 0.45 ? 2 : 3, nz = 2
    const cw = (PX - 2 * ST - 9) / nx, cd = (PZ - 2 * ST - 9) / nz
    for (let a = 0; a < nx; a++) for (let b = 0; b < nz; b++) {
      if (!walk && r() < 0.12 + bd * 0.00012) continue
      const lx = (a - (nx - 1) / 2) * cw, lz = (b - (nz - 1) / 2) * cd
      const x = bx + lx * Math.cos(ry) + lz * Math.sin(ry), z = bz - lx * Math.sin(ry) + lz * Math.cos(ry)
      const w = cw - 1.2 - r() * 3, d = cd - 1.2 - r() * 3
      const v = r()
      const front = j === 0 ? 0.55 : 1
      let h = (9 + v * 20 + 24 * vnoise(bx * 0.004, bd * 0.004) * r()) * front + dens * (30 + 150 * r() * r() * front + (r() < 0.16 ? 130 * front : 0))
      if (bd > 1100) h *= 0.75
      const tall = h > 70
      const style = tall ? [0.3, 0.7, 0.5, 0.3, 0.9][Math.floor(r() * 5)]! : [0.1, 0.5, 0.9, 0.1, 0.7][Math.floor(r() * 5)]!
      const seed = r(), y0 = STREET_Y
      const gl = tall && r() < 0.3 ? (r() < 0.75 ? 0.9 : 0.6) : 0
      const push = (o: Partial<B>) => list.push({ x, y: y0, z, w, h, d, ry, seed, style, shop: 0, glow: 0, kind: 0, ...o })
      if (tall) {
        const ph = 12 + r() * 10
        push({ h: ph, shop: 1 })
        const k = r()
        const tw = w * (0.62 + r() * 0.2), td = d * (0.65 + r() * 0.2)
        if (k < 0.2) push({ y: y0 + ph - 1, h: h - ph, w: Math.min(tw, td), d: Math.min(tw, td), kind: 2, glow: 0 })
        else if (k < 0.5) push({ y: y0 + ph - 1, h: h - ph, w: tw, d: td, kind: 1, glow: gl })
        else {
          const h1 = (h - ph) * (0.6 + r() * 0.25)
          push({ y: y0 + ph - 1, h: h1, w: tw, d: td, glow: gl })
          push({ y: y0 + ph - 2 + h1, h: h - ph - h1 + 2, w: tw * 0.72, d: td * 0.8, glow: gl, seed: seed * 0.7 })
          if (r() < 0.5) mast.push(M4(x, y0 + h + 8, z, 0.5, 26 + r() * 20, 0.5))
        }
        glow.add(x, y0 + h + (k < 0.5 && k >= 0.2 ? 1 : 4), z, 0xff3018, 11, 2.4, 1.6 + r())
      } else {
        push({ shop: 1 })
        if (r() < 0.45 && h > 14) push({ y: y0 + h - 1, h: 3 + r() * 7, w: w * 0.6, d: d * 0.55, seed: seed * 0.4 })
      }
      if (walk) {
        if (Math.abs(ry) < 0.2) colliders.push({ x0: x - w / 2, x1: x + w / 2, z0: z - d / 2, z1: z + d / 2 })
        const top = tall ? STREET_Y + 12 : y0 + h
        // 軒・庇・パラペット
        if (!tall) ledge.push(M4(x, top + 0.2, z, w + 0.7, 0.55, d + 0.7, ry))
        ledge.push(M4(x, y0 + 4.85, z, w + 0.5, 0.35, d + 0.5, ry))
        const sz = b === 0 ? -1 : 1
        for (let q = 0; q < 3; q++) if (r() < 0.55) awn.push(M4(x + (q - 1) * w * 0.31, y0 + 3.75, z + sz * (d / 2 + 0.7), w * 0.26, 0.12, 1.5, 0, sz * 0.16))
        if (!tall && style < 0.2) for (let f = 2; f * 3.3 + 2 < h; f++) for (let q = -1; q <= 1; q++) ledge.push(M4(x + q * w * 0.3, y0 + f * 3.3, z + sz * (d / 2 + 0.55), w * 0.22, 0.18, 1.2, ry), M4(x + q * w * 0.3, y0 + f * 3.3 + 0.55, z + sz * (d / 2 + 1.1), w * 0.22, 0.95, 0.06, ry))
        // 街路へ突き出す袖看板（x 側・d 側とも）
        const ex = a === 0 ? -1 : a === nx - 1 ? 1 : 0
        for (let q = 0; q < 3; q++) {
          if (r() < 0.45) continue
          const by = y0 + 7.6 + r() * 5, k = 8 + Math.floor(r() * 8)
          if (by + 2.6 > top) continue
          const bx2 = x + (q - 1) * w * 0.36, bz2 = z + (q - 1) * d * 0.36
          const m = ex && r() < 0.65 ? M4(x + ex * (w / 2 + 0.85), by, bz2, 1.25, 4.6, 1, 0) : M4(bx2, by, z + sz * (d / 2 + 0.85), 1.25, 4.6, 1, Math.PI / 2)
          signs.push({ m, k })
        }
        if (r() < 0.6) {
          const s = r() < 0.5 ? -1 : 1
          const sy = y0 + 7.5 + r() * 6
          if (sy + 2 < top) signs.push({ m: M4(x + s * w * 0.36, sy, z + sz * (d / 2 + 0.35), 7, 1.75, 1, sz > 0 ? 0 : Math.PI), k: Math.floor(r() * 8) })
        }
      }
      if (bd < 1000 && !tall) for (let q = 0; q < 3; q++) equip.push(M4(x + (r() - 0.5) * w * 0.7, y0 + h + 0.8, z + (r() - 0.5) * d * 0.7, 1.5 + r() * 3, 1.4 + r() * 2, 1.5 + r() * 3, ry))
    }
  }
  // 丘の東斜面に張り付く家々
  for (let i = 0; i < 420; i++) {
    const x = -690 + r() * 190, z = 95 + r() * 300
    const y = height(x, z)
    if (y < 6 || y > 75 || z < 165) continue // 手前は丘への登り道として空ける
    const s = 6 + r() * 6
    list.push({ x, y: y - 4, z, w: s, d: s * (0.8 + r() * 0.5), h: 8 + r() * 7, ry: r() * 0.6, seed: r(), style: r() < 0.6 ? 0.1 : 0.9, shop: 0, glow: 0, kind: 0 })
    colliders.push({ x0: x - s * 0.6, x1: x + s * 0.6, z0: z - s * 0.6, z1: z + s * 0.6 })
  }

  const box = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0)
  const slant = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0)
  const sp = slant.attributes.position!
  for (let i = 0; i < sp.count; i++) if (sp.getY(i) > 0.5) sp.setY(i, 0.86 + sp.getX(i) * 0.28)
  const cyl = new THREE.CylinderGeometry(0.5, 0.5, 1, 40).translate(0, 0.5, 0)
  const fm = facadeMaterial()
  ;[box, slant, cyl].forEach((geo, kind) => {
    const l = list.filter(b => b.kind === kind)
    geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(new Float32Array(l.flatMap(b => [b.seed, b.style, b.shop, b.glow])), 4))
    const im = instanced(geo, fm, l.map(b => M4(b.x, b.y, b.z, b.w, b.h, b.d, b.ry)), true)
    g.add(im)
  })
  const unit = new THREE.BoxGeometry(1, 1, 1)
  const conc = simpleMat(0x57534e, 0.9)
  const sl = instanced(unit, paveMaterial(), slabs)
  sl.receiveShadow = true
  g.add(sl, instanced(unit, conc, ledge, true), instanced(unit, simpleMat(0x3a3c40, 0.6, 0.4), equip), instanced(unit, simpleMat(0x22252a, 0.5, 0.6), mast))
  g.add(instanced(unit, simpleMat(0x4a2a20, 0.9), awn, true))
  // 看板
  const tex = signTexture()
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
  g.add(instanced(unit, simpleMat(0x1a1c20, 0.6, 0.4), frames, true))
  if (sg.length) g.add(new THREE.Mesh(mergeGeometries(sg), patch(new THREE.MeshBasicMaterial({ map: tex, color: new THREE.Color(1.7, 1.7, 1.7) }), { key: 'sign' })))
  // 遠い街の灯り
  for (let i = 0; i < 5200; i++) {
    const x = -1700 + Math.pow(r(), 0.8) * 7600, d = 70 + Math.pow(r(), 1.4) * 3600
    const z = shore(x) + d, y = height(x, z)
    if (x > -600 && x < 700 && d < 620 || y > 260) continue
    if (vnoise(x * 0.004, z * 0.004) < 0.3) continue
    const k = r()
    glow.add(x, y + 5 + r() * 9, z, k < 0.66 ? 0xffa050 : k < 0.9 ? 0xffe0b8 : 0xa8d0ff, 3 + r() * 5, 0.5 + r() * 1.3)
  }
  return g
}

/** 石張りの歩道（水たまりは平面反射） */
const paveMaterial = () => patch(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85 }), {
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
export function makeStreetProps(glow: GlowField) {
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
    glow.add(x + ox, y + 8.5, z + oz, 0xffa55c, 7, 1.5)
  }
  for (let k = -17; k < 90; k++) {
    const x = k * LAMP
    lamp(x, 4, shore(x) + 12.7, -Math.atan(shoreSlope(x)))
  }
  for (let i = -5; i < 12; i++) for (let j = 0; j < 8; j++) {
    for (let k = 0; k < 3; k++) {
      const x = i * PX + 16 + k * LAMP, dr = ROW0 + j * PZ
      if (x < -380 && j > 1) continue
      for (const s of j ? [-1, 1] : [1]) if (Math.abs(((x % PX) + PX) % PX - 0) > 9) lamp(x, 2.5, shore(x) + dr + s * 10.6, s > 0 ? Math.PI : 0)
    }
    if (j) for (let d = 60 + Math.ceil((ROW0 + (j - 1) * PZ + 10 - 60) / 28) * 28; d < ROW0 + j * PZ - 9; d += 28)
      for (const s of [-1, 1]) lamp(i * PX + s * 10.6, 2.5, shore(i * PX) + d, s > 0 ? -Math.PI / 2 : Math.PI / 2)
  }
  const poleMesh = instanced(pole, metal, poles, true)
  cullers.add(poleMesh, 800)
  g.add(poleMesh, instanced(bulb, glowMat(0xffb070, 7), poles))

  // 遊歩道: 床・手すり・ベンチ
  const rail: THREE.Matrix4[] = [], walk: THREE.Matrix4[] = [], bench: THREE.Matrix4[] = []
  for (let x = -560; x < 1500; x += 8) {
    const a = -Math.atan(shoreSlope(x + 4)), z = shore(x + 4), L = 8.02 / Math.cos(a)
    walk.push(M4(x + 4, 3.95, z + 6.9, L, 0.4, 13.2, a))
    if (Math.abs(x + 4 - PIER.x) < 9) continue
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
  const frond: THREE.BufferGeometry[] = []
  for (let f = 0; f < 17; f++) {
    const a = f * 2.4, lift = 0.75 - (f / 17) * 1.15, len = 3.1 + (f % 3) * 0.35
    const v: number[] = []
    const at = (t: number) => new THREE.Vector3(t * len * Math.cos(lift * (1 - t)), Math.sin(lift) * t * len - t * t * len * 0.52, 0)
    for (let s = 1; s < 20; s++) {
      const t = s / 20, p = at(t), p2 = at(t + 0.035), l = 0.95 * Math.sin(Math.PI * Math.min(1, t * 0.82 + 0.16))
      for (const sd of [-1, 1]) v.push(p.x, p.y, 0, p2.x, p2.y, 0, p.x + l * 0.55, p.y - l * 0.42, sd * l * 0.75)
      if (s < 19) v.push(p.x, p.y, -0.025, p2.x, p2.y, 0.025, p.x, p.y, 0.025)
    }
    const q = new THREE.BufferGeometry()
    q.setAttribute('position', new THREE.Float32BufferAttribute(v, 3))
    q.computeVertexNormals()
    frond.push(q.rotateY(a))
  }
  const palms: THREE.Matrix4[] = [], trunks: THREE.Matrix4[] = []
  for (let k = -17; k < 40; k++) {
    const x = k * 32 + 16, h = 7.5 + r() * 4.5
    for (const dz of [11.8]) {
      const z = shore(x) + dz
      trunks.push(M4(x, 4, z, 1, h / 8, 1, r() * 6))
      palms.push(M4(x, 4 + h, z, 1, 1, 1, r() * 6))
    }
  }
  for (let i = 0; i < 16; i++) {
    const x = 1 * PX + 14 + r() * 66, z = ROW0 + 14 + r() * 54, h = 7 + r() * 6
    trunks.push(M4(x, 4, z, 1, h / 8, 1, r() * 6)); palms.push(M4(x, 4 + h, z, 1.1, 1.1, 1.1, r() * 6))
  }
  const trunk = new THREE.CylinderGeometry(0.13, 0.24, 8, 9, 10).translate(0, 4, 0)
  const tp = trunk.attributes.position!
  for (let i = 0; i < tp.count; i++) { const y = tp.getY(i) / 8; tp.setX(i, tp.getX(i) * (1 + 0.12 * ((y * 10) % 2)) + Math.sin(y * Math.PI) * 0.22) }
  const leaf = patch(new THREE.MeshStandardMaterial({ color: 0x1f2a14, roughness: 0.6, side: THREE.DoubleSide }), {
    key: 'leaf', lamps: true,
    vertPre: 'transformed.y+=sin(uTime*1.3+instanceMatrix[3].x+position.x*.7)*.05*length(position.xz); transformed.x+=sin(uTime*2.1+position.z+instanceMatrix[3].x)*.03*length(position.xz);',
  })
  const fronds = instanced(mergeGeometries(frond), leaf, palms, true), stems = instanced(trunk, simpleMat(0x4a3b2c, 0.95), trunks, true)
  cullers.add(fronds, 900); cullers.add(stems, 900)
  g.add(fronds, stems)

  // トンネル坑口
  const sh = new THREE.Shape([[-34, 0], [34, 0], [34, 27], [-34, 27]].map(p => new THREE.Vector2(p[0], p[1])))
  for (const [cx, w, y0, h] of [[-3, 28, 0, 9], [21, 8, 7, 8]] as const) {
    const p = new THREE.Path()
    p.moveTo(cx - w / 2, y0); p.lineTo(cx - w / 2, y0 + h * 0.55); p.quadraticCurveTo(cx - w / 2, y0 + h, cx, y0 + h)
    p.quadraticCurveTo(cx + w / 2, y0 + h, cx + w / 2, y0 + h * 0.55); p.lineTo(cx + w / 2, y0)
    sh.holes.push(p)
  }
  const zc = shore(TUNNEL_X) + 31
  const portal = new THREE.Mesh(new THREE.ExtrudeGeometry(sh, { depth: 5, bevelEnabled: false }).rotateY(-Math.PI / 2).translate(0, 0, 0), conc2())
  portal.rotation.y = Math.PI
  portal.position.set(TUNNEL_X - 5, 4, zc)
  portal.castShadow = true
  const back = new THREE.Mesh(new THREE.PlaneGeometry(68, 27).rotateY(Math.PI / 2), simpleMat(0x030303, 1))
  back.position.set(TUNNEL_X - 4.5, 17.5, zc)
  g.add(portal, back)
  colliders.push({ x0: TUNNEL_X - 8, x1: TUNNEL_X + 1, z0: zc - 34, z1: zc + 34 })

  // 桟橋と発着場
  const L = PIER.z0 - PIER.z1
  const deck = new THREE.Mesh(new THREE.BoxGeometry(PIER.w * 2, 0.8, L), paveMat)
  deck.position.set(PIER.x, 3.6, (PIER.z0 + PIER.z1) / 2)
  const pad = new THREE.Mesh(new THREE.CylinderGeometry(PIER.padR, PIER.padR - 3, 1.6, 96), paveMat)
  pad.position.set(PIER.x, 3.2, PIER.padZ)
  deck.receiveShadow = pad.receiveShadow = true
  const pil: THREE.Matrix4[] = [], pr: THREE.Matrix4[] = [], bol: THREE.Matrix4[] = []
  for (let z = PIER.z0 - 12; z > PIER.z1; z -= 24) for (const s of [-1, 1]) pil.push(M4(PIER.x + s * 5, -4, z, 1.5, 15, 1.5))
  for (const s of [-1, 1]) {
    for (const y of [0.6, 1.1]) pr.push(M4(PIER.x + s * 6.7, 4 + y, (PIER.z0 + PIER.z1) / 2 + 6, 0.06, 0.06, L - 14))
    for (let z = PIER.z0 - 2; z > PIER.z1 + 4; z -= 4) pr.push(M4(PIER.x + s * 6.7, 4.55, z, 0.06, 1.1, 0.06))
    for (let z = PIER.z0 - 6; z > PIER.z1; z -= 16) { bol.push(M4(PIER.x + s * 6.3, 4.45, z, 0.16, 0.9, 0.16)); glow.add(PIER.x + s * 6.3, 4.8, z, 0xa8d4ff, 2.6, 0.9) }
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

  // 風車と沖の小舟の灯
  for (let i = 0; i < 420; i++) {
    const x = -8000 + r() * 12000, z = -300 - r() * 8500
    if (z > shore(x) - 250 || Math.hypot(x - 160, z + 1000) < 120) continue
    glow.add(x, 5, z, r() < 0.7 ? 0xffb468 : 0xffffff, 8, 1.6)
  }
  return g
}
const conc2 = () => simpleMat(0x4b4843, 0.95)
