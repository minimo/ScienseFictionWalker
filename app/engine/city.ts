import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { patch, type GlowField } from './atmosphere'
import { cullers } from './lod'
import { onStrip, roadGap, type Lamp } from './roads'
import { addCollider, blocked, coast, DOCK, DOCKS, height, inBusYard, LAMP, NO_TREES, PALM_SPOTS, PIER, QUAY, quaySouth, rng, shore, shoreSlope, STREET_Y, TOWN, vnoise } from './world'

// ---- ビルのファサード: 窓の奥に部屋を描くインテリアマッピング ----
export function facadeMaterial() {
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
        if(roof){ diffuseColor.rgb=mix(vec3(.17,.165,.155),vec3(.30,.29,.27),h11(sd*37.))*(.6+.8*vn(vL.xz*.6)); fR=.95; fM=0.; }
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
  const r = rng(91), g = new THREE.Group(), ms: THREE.Matrix4[] = []
  const blob = (x: number, y: number, z: number, k: number) => {
    const b = new THREE.IcosahedronGeometry(k, 2), p = b.attributes.position!
    for (let i = 0; i < p.count; i++) { const f = 0.8 + 0.4 * vnoise(p.getX(i) * 2.3 + x * 5 + 40, p.getY(i) * 2.3 + p.getZ(i) * 1.7 + 40); p.setXYZ(i, p.getX(i) * f, p.getY(i) * f * 0.72, p.getZ(i) * f) }
    b.computeVertexNormals()
    return b.translate(x, y, z)
  }
  const crown = mergeGeometries([blob(0, 4.6, 0, 2.5), blob(1.7, 3.8, 0.7, 1.8), blob(-1.4, 3.9, 1.1, 1.8), blob(0.1, 3.7, -1.8, 1.9)])
  for (const s of spots) for (let i = 0; i < s.n; i++) {
    const a = r() * 6.283, q = Math.sqrt(r()) * s.r, x = s.x + Math.cos(a) * q, z = s.z + Math.sin(a) * q
    // 視点のまわりと、眺めの正面は空けておく
    if (coast(x, z) < 22 || q < 42 || vnoise(x * 0.009, z * 0.009) < 0.42 || blocked(x, z, 2.5)) continue
    if (onStrip(x, z) || inBusYard(x, z) || NO_TREES.some(q => Math.hypot(q.x - x, q.z - z) < q.r) || roadGap(x, z) < 1.8) continue
    const y = height(x, z)
    const k = 0.6 + r() * 0.8
    ms.push(M4(x, y - 0.4, z, k, k * (0.75 + r() * 0.5), k, r() * 6.28))
    if (q < 160) addCollider(x, z, 0.7, 0.7)
  }
  const leaf = patch(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 }), {
    key: 'canopy',
    vertPars: 'varying float vK;', vertPre: 'vK=fract(instanceMatrix[3].x*.137+instanceMatrix[3].z*.071); transformed.x+=sin(uTime*1.1+instanceMatrix[3].x+position.y)*.03*position.y;',
    fragPars: 'varying float vK;',
    color: 'diffuseColor.rgb=mix(vec3(.020,.042,.014),vec3(.060,.088,.026),vK)*(.45+1.1*vn(vWP.xz*3.1+vWP.y*2.7))*(.6+.8*vn(vWP.xz*.9+vWP.y));',
  })
  const c = instanced(crown, leaf, ms, true), t = instanced(new THREE.CylinderGeometry(0.16, 0.3, 4, 7).translate(0, 2, 0), simpleMat(0x43372a, 0.95), ms, true)
  cullers.add(c, 1300); cullers.add(t, 300)
  g.add(c, t)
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
    glow.add(x + ox, y + 8.5, z + oz, 0xffa55c, 7, 1.5)
  }
  for (let k = Math.ceil(TOWN.sx0 / LAMP); k * LAMP < TOWN.sx1; k++) {
    const x = k * LAMP
    lamp(x, 4, shore(x) + 12.7, -Math.atan(shoreSlope(x)))
  }
  for (const l of lamps) lamp(l.x, l.y, l.z, l.ry)
  const poleMesh = instanced(pole, metal, poles, true)
  cullers.add(poleMesh, 800)
  const bulbs = instanced(bulb, glowMat(0xffb070, 7), poles)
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
  for (let k = Math.ceil(TOWN.sx0 / 32); k * 32 + 16 < TOWN.sx1; k++) {
    const x = k * 32 + 16, h = 7.5 + r() * 4.5
    for (const dz of [11.8]) {
      const z = shore(x) + dz
      trunks.push(M4(x, 4, z, 1, h / 8, 1, r() * 6))
      palms.push(M4(x, 4 + h, z, 1, 1, 1, r() * 6))
    }
  }
  for (const { x, z, h } of PALM_SPOTS) { trunks.push(M4(x, 4, z, 1, h / 8, 1, r() * 6)); palms.push(M4(x, 4 + h, z, 1, 1, 1, r() * 6)) }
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
