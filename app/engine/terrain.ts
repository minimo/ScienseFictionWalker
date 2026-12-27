import * as THREE from 'three'
import { U, patch, NOISE_GLSL, ATMOS_GLSL, REFL_GLSL } from './atmosphere'
import { ROAD_GLSL } from './roads'
import { BLVD, KSDF, lineNear, LIGHTHOUSE, PG, TKG, portDeep, portHarbor, portSdf, tkBeach, tkDistrict, SDF, SHORE_GLSL, TOWN, coast, height, kbeachData, kisletData, ksdfData, rng, sdfData, shore, smooth } from './world'

/** R = 海岸線までの距離（CPU 側の coast() と同じ格子）、G = 宅地の度合い */
export function makeCoastTexture(houses: Float32Array) {
  const a = new Uint16Array(sdfData.length * 2)
  sdfData.forEach((v, i) => { a[i * 2] = THREE.DataUtils.toHalfFloat(v); a[i * 2 + 1] = THREE.DataUtils.toHalfFloat(Math.min(1, houses[i]!)) })
  const t = new THREE.DataTexture(a, SDF.w, SDF.h, THREE.RGFormat, THREE.HalfFloatType)
  t.minFilter = t.magFilter = THREE.LinearFilter
  t.needsUpdate = true
  return t
}

/** 川平湾の細かい海岸線（r = 距離、g = 浜、b = 小島からの距離） */
export function makeKabiraTexture() {
  const a = new Uint16Array(ksdfData.length * 4), h = THREE.DataUtils.toHalfFloat
  ksdfData.forEach((v, i) => { a[i * 4] = h(v); a[i * 4 + 1] = h(kbeachData[i]!); a[i * 4 + 2] = h(Math.min(500, Math.abs(kisletData[i]!))); a[i * 4 + 3] = h(1) })
  const t = new THREE.DataTexture(a, KSDF.w, KSDF.h, THREE.RGBAFormat, THREE.HalfFloatType)
  t.minFilter = t.magFilter = THREE.LinearFilter
  t.needsUpdate = true
  return t
}

/** 竹富島の集落と浜（r = 集落、g = 浜） */
export function makeTaketomiTexture() {
  const a = new Uint8Array(tkDistrict.length * 4)
  tkDistrict.forEach((v, i) => { a[i * 4] = v * 255; a[i * 4 + 1] = tkBeach[i]! * 255; a[i * 4 + 3] = 255 })
  const t = new THREE.DataTexture(a, TKG.w, TKG.h, THREE.RGBAFormat)
  t.minFilter = t.magFilter = THREE.LinearFilter
  t.needsUpdate = true
  return t
}

/** 竹富港の細かい海岸線（r = 距離、g = 岸壁の前の掘り下げた所、b = 防波堤の内側） */
export function makePortTexture() {
  const a = new Uint16Array(portSdf.length * 4), h = THREE.DataUtils.toHalfFloat
  portSdf.forEach((v, i) => { a[i * 4] = h(v); a[i * 4 + 1] = h(portDeep[i]!); a[i * 4 + 2] = h(portHarbor[i]!); a[i * 4 + 3] = h(1) })
  const t = new THREE.DataTexture(a, PG.w, PG.h, THREE.RGBAFormat, THREE.HalfFloatType)
  t.minFilter = t.magFilter = THREE.LinearFilter
  t.needsUpdate = true
  return t
}

function groundMaterial() {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1 })
  return patch(m, {
    key: 'ground', lamps: true, refl: true,
    fragPars: /* glsl */ `
      uniform sampler2D uNoise; ${ROAD_GLSL} float gWet; float gRough; vec2 gN;
      float aaBox(float d){ return clamp(.5-d/max(fwidth(d),1e-4),0.,1.); }
      float lineAt(float v,float c,float w){ return aaBox(abs(v-c)-w); }
      float roadOff(vec2 p){ float a,b; return road(p,a,b).x; }
      float dash(float v,float per,float on){ return aaBox(abs(fract(v/per)-.5)*per-on*.5); }`,
    color: /* glsl */ `
      {
        vec3 p=vWP; float ds=p.z-shoreZ(p.x), d=coastD(p.xz);
        vec3 Nw=normalize(cross(dFdx(p),dFdy(p))); if(Nw.y<0.)Nw=-Nw;
        float dist=length(cameraPosition-p);
        vec4 n1=texture2D(uNoise,p.xz*.31), n2=texture2D(uNoise,p.xz*.037), n3=texture2D(uNoise,p.xz*.0041);
        gN=(n1.rg-.5)*exp(-dist*.02)+(n2.rg-.5)*.6;
        gWet=0.; gRough=.95; vec3 col;
        float flat_=smoothstep(.3,.02,abs(p.y-4.))*step(0.,d)*inTown(p.x)*smoothstep(60.,56.,ds); float port=inTown(p.x)*step(abs(d-ds),.5);
        // 自然地形: 草・岩
        float rock=smoothstep(.86,.7,Nw.y+(n2.b-.4)*.25);
        vec3 grass=mix(vec3(.026,.046,.015),vec3(.088,.102,.034),smoothstep(.25,.75,n3.a*.6+n2.a*.5));
        grass*=.55+.9*n1.b;
        vec3 rk=mix(vec3(.045,.038,.034),vec3(.15,.125,.105),n2.b)*(.5+n1.b);
        rk*=.7+.5*smoothstep(.3,.6,texture2D(uNoise,vec2(p.y*.06,(p.x+p.z)*.008)).a);
        col=mix(grass,rk,rock);
        // 竹富島: 畑はなく、牧草地と低木。集落の庭は白い砂
        float tw=taketomiW(p.xz); vec2 tc=tw>0.?takeC(p.xz):vec2(0.); float vil=tc.r*tw;
        // 山は濃い亜熱帯の森、平地はサトウキビ畑と牧草地のモザイク
        vec3 wood=mix(vec3(.012,.026,.010),vec3(.040,.066,.022),smoothstep(.2,.7,n2.b*.7+n1.b*.4))*(.7+.6*n3.a);
        col=mix(col,wood,smoothstep(34.,85.,p.y+(n3.a-.5)*50.+(n2.a-.5)*24.)*(1.-rock*.75));
        { vec2 q=mat2(.94,.34,-.34,.94)*p.xz/vec2(150.,92.); vec2 c=floor(q), f=abs(fract(q)-.5); float k=h21(c);
          vec3 field=k<.45?vec3(.070,.105,.030):k<.7?vec3(.105,.120,.045):k<.86?vec3(.135,.066,.036):vec3(.045,.075,.026);
          field*=.75+.5*n1.b; field*=.8+.2*sin((k>.5?q.x*150.:q.y*92.)*2.4)*exp(-dist*.012);
          field=mix(field,vec3(.030,.045,.018),smoothstep(.462,.486,max(f.x,f.y)));
          col=mix(col,field,smoothstep(220.,420.,d+(n3.a-.5)*200.)*smoothstep(52.,30.,p.y+(n3.a-.5)*40.)*step(.3,h21(floor(c/3.)+5.))*(1.-rock)*(1.-tw)); }
        // 宅地: 砂利と庭の草
        float dens=texture2D(uCoast,((p.xz-vec2(${SDF.x0}.,${SDF.z0}.))/${SDF.s}.+.5)/vec2(${SDF.w}.,${SDF.h}.)).g; float yard=smoothstep(.12,.6,dens+(n2.a-.5)*.3)*smoothstep(80.,140.,length(p.xz-vec2(1420.,13650.))); // 川平公園は芝生
        col=mix(col,mix(grass,mix(vec3(.17,.155,.135),vec3(.36,.345,.31),vil)*(.7+.5*n1.b),smoothstep(.38,.6,n2.a*.6+n3.a*.45+(dens-1.)*.16+vil*.12)),yard*(1.-tw*(1.-vil)*.7));
        // 川平湾: 浜は白いサンゴ砂、小島は灰色の石灰岩
        float kw=kabiraW(p.xz); vec3 kc=kw>0.?kabiraC(p.xz):vec3(0.,0.,500.);
        float isle=kw*smoothstep(30.,6.,kc.b+(n2.a-.5)*10.);
        vec3 coralSand=mix(vec3(.80,.78,.72),vec3(.92,.90,.84),n2.a)*(.82+.22*n1.b);
        vec3 lime=mix(vec3(.20,.19,.17),vec3(.42,.40,.36),n2.b)*(.55+.6*n1.b)*(.75+.35*smoothstep(.3,.7,texture2D(uNoise,vec2(p.y*.4,(p.x+p.z)*.05)).a));
        if(tw>0.&&d>0.) col=mix(col,coralSand,smoothstep(.3,.7,tc.g+(n2.a-.5)*.3)*tw);
        if(kw>0.&&d>0.){
          col=mix(col,coralSand,smoothstep(.35,.75,kc.g+(n2.a-.5)*.3)*kw*(1.-isle));
          col=mix(col,lime,isle*max(rock,smoothstep(6.,1.,d)));
        }
        // 砂浜
        if(d<0.){
          float edge=mix(mix(-48.,-13.,kw),-2.,isle)+3.*sin((p.x+p.z)*.02+n3.r*9.)*(1.-isle);
          float swash=sin(uTime*.42+(p.x+p.z)*.013+n3.b*3.)*2.6;
          gWet=smoothstep(edge+13.,edge+3.+swash,d);
          vec3 sand=mix(vec3(.50,.45,.37),vec3(.62,.57,.48),n2.a)*(.8+.3*n1.b); gN*=.3;
          sand=mix(sand,coralSand,max(kw,tw));
          col=mix(sand,sand*.36,gWet);
          col=mix(col,vec3(.17,.17,.17)*(.7+.5*n1.a)*(1.-.25*lineAt(fract(p.x/3.)*3.,0.05,.04)),smoothstep(-5.4,-4.9,d)*port);
          col=mix(col,grass,smoothstep(-16.,-3.,d+(n2.a-.5)*16.)*(1.-port)*(1.-kw));
          // 小島の根元は波に削られて、黒ずんだ岩がえぐれている
          col=mix(col,mix(lime,lime*.35,smoothstep(-6.,-11.,d)),isle);
          gWet*=.9; gRough=mix(.95,.5,gWet);
        }
        // 実際の道路網
        if(d>0.&&(inTown(p.x)<.5||ds>=42.)){
          float hw,ty; vec4 rd=road(p.xz,hw,ty); float fw=max(fwidth(rd.x),1e-3), on=clamp(.5-rd.x/min(fw,2.),0.,1.);
          if(rd.x<2.9){
            float sandR=tw*max(step(2.5,ty),vil); // 竹富島の道は白いサンゴ砂（集落の外の環状線だけ舗装）
            float big=step(ty,2.5)*step(.5,dens+step(ty,1.5)*.2)*(1.-sandR), walk=big*(1.-on)*clamp(.5-(rd.x-2.)/fw,0.,1.);
            vec3 as=vec3(.052,.053,.056)*(.7+.6*n1.b)*(.8+.4*n2.a)*(ty>2.5?1.35:1.); float m=0.;
            float clear=step(.6,rd.y); // 交差点の中では線を引かない
            if(ty<2.5) m=lineAt(rd.z,0.,.08)*(ty<.5?1.:dash(rd.w,10.,5.))*clear;
            if(ty<2.5) m=max(m,lineAt(rd.x,-.45,.07)*clear);
            if(ty<.5&&hw>8.){ // 海岸通り: 市街と同じ線を、市街での海岸線からの距離に直して引く
              float dd=${BLVD.d.toFixed(2)}+rdLat*${BLVD.hw.toFixed(2)}/hw;
              m=max(lineAt(dd,14.8,.09),max(lineAt(dd,26.6,.07),max(lineAt(dd,27.1,.07),lineAt(dd,39.6,.09))));
              m=max(m,max(lineAt(dd,18.8,.07),max(lineAt(dd,22.7,.07),max(lineAt(dd,31.2,.07),lineAt(dd,35.3,.07))))*dash(rd.w,12.,5.))*clear;
            }
            if(ty<3.5&&ty>2.5) m=lineAt(rd.x,-.3,.06)*clear*step(.8,dens);
            as=mix(as,vec3(.5,.5,.47)*(.6+.5*n1.b),m*.75*smoothstep(.15,.45,n1.a+n2.a*.4)*exp(-dist*.004));
            if(ty>4.5) as=ty>5.5?vec3(.20,.185,.16)*(.75+.5*n1.b):mix(vec3(.17,.105,.065)*(.7+.6*n1.b),grass,smoothstep(.35,.1,rd.z)*.7); // 農道は轍の間に草
            if(sandR>0.){ // 轍と足跡でところどころ黄ばむ。端は草に溶ける
              vec3 sd=mix(vec3(.66,.64,.58),vec3(.80,.78,.72),n2.a)*(.82+.25*n1.b)*(1.-.12*smoothstep(.3,.0,abs(abs(rd.z)-hw*.45))*step(ty,4.5));
              as=mix(as,sd,sandR); on*=1.-.6*smoothstep(-.8,.3,rd.x)*sandR;
            }
            vec2 q=p.xz/vec2(.6); vec2 f=abs(fract(q)-.5); float jo=smoothstep(.46,.5,max(f.x,f.y))*exp(-dist*.06);
            vec3 pv=vec3(.17,.163,.155)*(.75+.5*n1.b)*(1.-.4*jo); pv=mix(vec3(.30),pv,min(1.,smoothstep(.0,.16,rd.x)+step(40.,dist))); // 縁石
            col=mix(col,pv,walk); col=mix(col,as,on);
            float wet=on*step(ty,4.5)*smoothstep(.9,.2,abs(p.y-4.))*(1.-sandR); gWet=max(gWet,wet*(.2+.5*smoothstep(.5,.66,n2.a*.55+n3.a*.5)));
            gRough=mix(gRough,.8,on); gN*=1.-.6*max(on,walk);
          }
        }
        if(flat_>.01&&d>0.&&(d<42.||roadOff(p.xz)>0.)){ d=ds;
          float isRoad=0.; vec3 a=vec3(.046,.047,.050)*(.65+.7*n1.b)*(.8+.4*n2.a); float mk=0.;
          float curb=0.;
          if(d>13.5&&d<42.){ // 海岸道路
            isRoad=1.;
            mk=max(lineAt(d,14.8,.09),max(lineAt(d,26.6,.07),lineAt(d,27.1,.07)));
            mk=max(mk,lineAt(d,39.6,.09));
            mk=max(mk,max(lineAt(d,18.8,.07),max(lineAt(d,22.7,.07),max(lineAt(d,31.2,.07),lineAt(d,35.3,.07))))*dash(p.x,12.,5.));
          }
          vec3 pave; { // 歩道の石張り
            vec2 q=p.xz/vec2(1.2,.6); vec2 qw=fwidth(q); q.x+=.5*step(.5,fract(q.y*.5)); vec2 f=abs(fract(q)-.5);
            float g=smoothstep(.5-qw.x-.012,.5,f.x)+smoothstep(.5-qw.y-.02,.5,f.y);
            pave=vec3(.15,.145,.14)*(.75+.5*h21(floor(q)))*(.75+.5*n1.b)*(1.-.5*min(g,1.)*exp(-dist*.03));
          }
          a=mix(a,vec3(.5,.5,.47)*(.6+.5*n1.b),mk*.75*smoothstep(.15,.45,n1.a+n2.a*.4));
          col=mix(col,mix(pave,a,isRoad),flat_);
          float pud=smoothstep(.5,.66,n2.a*.55+n3.a*.5+n1.a*.06);
          gWet=mix(.10+.22*pud,.30+.7*pud,isRoad)*flat_;
          col*=mix(1.,.55,gWet);
          gRough=mix(.85,.6,gWet); gN*=.45;
        }
        diffuseColor.rgb=col;
      }`,
    rough: 'roughnessFactor=gRough;',
    normal: `normal=normalize(normal+mat3(viewMatrix)*vec3(gN.x,0.,gN.y)*(1.-gWet*.8)*.9);`,
    emis: /* glsl */ `
      if(gWet>.02){
        vec3 V=normalize(cameraPosition-vWP); float nv=max(V.y,.02);
        float fr=(.02+.98*pow(1.-nv,5.))*gWet;
        totalEmissiveRadiance+=planar(vWP,gN*.05*(1.2-gWet),.05+.12*(1.-gWet))*fr*.92;
      }`,
  })
}

/** 描いている地形の面の高さ。格子の間は三角形で張るので、斜面では height() と数十 cm から数 m ずれる。
 *  makeTerrain のあと、建物の足元を合わせる間だけ使う（releaseSurface のあとは height() と同じ） */
let surf: ((x: number, z: number) => number) | null = null
export const surfaceY = (x: number, z: number) => (surf ? surf(x, z) : height(x, z))
export const releaseSurface = () => { surf = null }

/** 島全体。海岸と focus（視点）のまわりだけ細かい四分木の格子にし、市街は海岸線に沿った格子を重ねる */
export function makeTerrain(focus: { x: number; z: number }[]) {
  const g = new THREE.Group()
  const mat = groundMaterial()
  const U0 = 6.25, U1 = 12.5, ROOT = 256, T = 2 // 最小の辺長（平久保崎・川平湾・竹富島）、ふだんの最小の辺長、根の大きさ（最小格子の個数）、描画単位（根の個数）
  const X0 = SDF.x0, Z0 = SDF.z0, nx = Math.floor((SDF.w * SDF.s) / (ROOT * U0)), nz = Math.floor((SDF.h * SDF.s) / (ROOT * U0)), W = nx * ROOT + 1
  const leaves: number[][][] = [], verts = new Map<number, number>(), pos: number[] = []
  const vert = (i: number, j: number) => {
    const k = j * W + i
    let v = verts.get(k)
    if (v === undefined) {
      const x = X0 + i * U0, z = Z0 + j * U0, ds = z - shore(x)
      // 市街の格子の下に沈める。格子の縁の近くは、縁の外で地形が落ち込んで見えないよう少しだけ沈める
      // （同じ高さで重ねると、どちらが手前か決まらず、見回すたびに床全体の明るさが入れ替わる）
      const deep = x > TOWN.x0 + 110 && x < TOWN.x1 - 110 && ds > -190 && ds < TOWN.depth - 40
      const under = x > TOWN.x0 - U0 && x < TOWN.x1 + U0 && ds > -270 && ds < TOWN.depth + U0
      v = pos.length / 3
      verts.set(k, v)
      pos.push(x, height(x, z) - (deep ? 7 : under ? 0.12 : 0), z)
    }
    return v
  }
  const split = (i: number, j: number, n: number, out: number[][]) => {
    const c = n * U0, x = X0 + (i + n / 2) * U0, z = Z0 + (j + n / 2) * U0, d = coast(x, z), r = c * 0.75
    if (d < -320 - r) return
    let f = 1e9
    for (const v of focus) f = Math.min(f, Math.hypot(v.x - x, v.z - z) - r)
    let want = d > 250 + r && height(x, z) < 12 ? 100 : 50
    if (Math.abs(d + 25) < 45 + r) want = f < 3500 ? U1 : 25
    if (x > -3200 && x < 2300 && z < 2800 && d > -60) want = Math.min(want, 25)
    // 空港へ延びる高架と海岸通りの帯（均した地面の縁が崩れないよう細かく）
    if (d > -60 - r && lineNear(x, z, r + 60)) want = Math.min(want, U1)
    if (f < 800) want = U1
    else if (f < 2200) want = Math.min(want, 25)
    // 平久保埼灯台の小丘と崖は細かく
    if (d > -40 - r && Math.hypot(x - LIGHTHOUSE.x, z - LIGHTHOUSE.z) < 450 + r) want = U0
    // 川平湾の岸と小島も
    if (d > -60 - r && d < 120 + r && x > KSDF.x0 + 100 - r && x < KSDF.x0 + (KSDF.w - 1) * KSDF.s - 100 + r && z > KSDF.z0 + 100 - r && z < KSDF.z0 + (KSDF.h - 1) * KSDF.s - 100 + r) want = U0
    // 竹富島の集落（細かい標高格子の内側）も
    if (d > -20 - r && x > 6790 - r && x < 7650 + r && z > -1610 - r && z < -440 + r) want = U0
    // 竹富港の岸壁も
    if (d > -60 - r && x > 6190 - r && x < 6700 + r && z > -480 - r && z < 110 + r) want = U0
    // 南東（星のや竹富島・アイヤル浜）も
    if (d > -30 - r && x > 5620 - r && x < 6400 + r && z > -2240 - r && z < -1460 + r) want = U0
    if (c > want) {
      const h = n / 2
      split(i, j, h, out); split(i + h, j, h, out); split(i, j + h, h, out); split(i + h, j + h, h, out)
      return
    }
    vert(i, j); vert(i + n, j); vert(i, j + n); vert(i + n, j + n)
    out.push([i, j, n])
  }
  for (let b = 0; b < nz; b += T) for (let a = 0; a < nx; a += T) {
    const out: number[][] = []
    for (let q = 0; q < T * T; q++) {
      const i = a + (q % T), j = b + Math.floor(q / T)
      if (i < nx && j < nz) split(i * ROOT, j * ROOT, ROOT, out)
    }
    if (out.length) leaves.push(out)
  }
  // 隣が細かい辺には、その頂点を挟んで扇形に張る（隙間を作らない）
  const tiles = leaves.map((l) => {
    const idx: number[] = []
    for (const [i, j, n] of l as [number, number, number][]) {
      const ring: number[] = []
      const edge = (a: number, b: number, di: number, dj: number) => { for (let k = 0; k < n; k++) { const v = verts.get((b + dj * k) * W + a + di * k); if (v !== undefined) ring.push(v) } }
      edge(i, j, 0, 1); edge(i, j + n, 1, 0); edge(i + n, j + n, 0, -1); edge(i + n, j, -1, 0)
      if (ring.length === 4) idx.push(ring[0]!, ring[1]!, ring[3]!, ring[3]!, ring[1]!, ring[2]!)
      else { const c = vert(i + n / 2, j + n / 2); ring.forEach((v, k) => idx.push(c, v, ring[(k + 1) % ring.length]!)) }
    }
    return idx
  })
  const leafAt = new Set<number>()
  for (const l of leaves) for (const [i, j, n] of l as [number, number, number][]) leafAt.add((j * W + i) * 16 + Math.log2(n))
  surf = (x, z) => {
    const ds = z - shore(x), y = height(x, z)
    if (x > TOWN.x0 && x < TOWN.x1 && ds > -260 && ds < TOWN.depth) return y // 市街の格子が上に載る所
    for (let k = 0; k <= Math.log2(ROOT); k++) {
      const n = 1 << k, i = Math.floor((x - X0) / U0 / n) * n, j = Math.floor((z - Z0) / U0 / n) * n
      if (!leafAt.has((j * W + i) * 16 + k)) continue
      // 描画と同じ張り方で、点を含む三角形を探す
      const ring: number[] = []
      const edge = (a: number, b: number, di: number, dj: number) => { for (let q = 0; q < n; q++) { const v = verts.get((b + dj * q) * W + a + di * q); if (v !== undefined) ring.push(v) } }
      edge(i, j, 0, 1); edge(i, j + n, 1, 0); edge(i + n, j + n, 0, -1); edge(i + n, j, -1, 0)
      const tri = (a: number, b: number, c: number) => {
        const ax = pos[a * 3]!, az = pos[a * 3 + 2]!, bx = pos[b * 3]!, bz = pos[b * 3 + 2]!, cx = pos[c * 3]!, cz = pos[c * 3 + 2]!
        const D = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz), u = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / D, v = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / D, w = 1 - u - v
        return u < -1e-5 || v < -1e-5 || w < -1e-5 ? undefined : u * pos[a * 3 + 1]! + v * pos[b * 3 + 1]! + w * pos[c * 3 + 1]!
      }
      if (ring.length === 4) return tri(ring[0]!, ring[1]!, ring[3]!) ?? tri(ring[3]!, ring[1]!, ring[2]!) ?? y
      const c = verts.get((j + n / 2) * W + i + n / 2)!
      for (let q = 0; q < ring.length; q++) { const h = tri(c, ring[q]!, ring[(q + 1) % ring.length]!); if (h !== undefined) return h }
      return y
    }
    return y
  }
  const all = new THREE.BufferGeometry()
  all.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  all.setIndex(tiles.flat())
  all.computeVertexNormals()
  for (const idx of tiles) {
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', all.attributes.position!)
    geo.setAttribute('normal', all.attributes.normal!)
    geo.setIndex(idx)
    const box = new THREE.Box3(), v = new THREE.Vector3()
    for (const i of idx) box.expandByPoint(v.fromArray(pos, i * 3))
    geo.boundingBox = box
    geo.boundingSphere = box.getBoundingSphere(new THREE.Sphere())
    const m = new THREE.Mesh(geo, mat)
    m.receiveShadow = true
    g.add(m)
  }

  // 市街: 海岸線に沿った格子
  const ds = [-260, -180, -130, -100, -80, -65, -55, -48, -40, -30, -20, -12, -7, -5, -4, -3, -2, -1, 0, 4, 10, 25, 45, 60, TOWN.depth]
  const tp: number[] = [], ti: number[] = [], N = Math.ceil((TOWN.x1 - TOWN.x0) / 14) + 1
  for (const d of ds) for (let i = 0; i < N; i++) { const x = TOWN.x0 + ((TOWN.x1 - TOWN.x0) * i) / (N - 1), z = d + shore(x); tp.push(x, height(x, z), z) }
  for (let j = 0; j < ds.length - 1; j++) for (let i = 0; i < N - 1; i++) { const a = j * N + i; ti.push(a, a + N, a + 1, a + 1, a + N, a + N + 1) }
  const tg = new THREE.BufferGeometry()
  tg.setAttribute('position', new THREE.Float32BufferAttribute(tp, 3))
  tg.setIndex(ti)
  tg.computeVertexNormals()
  const town = new THREE.Mesh(tg, mat)
  town.receiveShadow = true
  g.add(town)
  return g
}

/** 展望台の草むら（風に揺れるインスタンス草） */
export function makeGrass(cx: number, cz: number, count = 90000, R = 95) {
  const blade = new THREE.BufferGeometry()
  const v: number[] = [], n: number[] = []
  for (let k = 0; k < 4; k++) {
    const a = k * 1.9, ox = Math.cos(a * 2.3) * 0.1, oz = Math.sin(a * 2.3) * 0.1
    const c = Math.cos(a) * 0.018, s = Math.sin(a) * 0.018, l = 0.7 + 0.3 * Math.sin(k * 7)
    const bx = Math.sin(a) * 0.16, bz = Math.cos(a) * 0.16
    const p = [[ox - c, 0, oz - s], [ox + c, 0, oz + s], [ox - c * 0.7 + bx * 0.3, l * 0.55, oz - s * 0.7 + bz * 0.3], [ox + c * 0.7 + bx * 0.3, l * 0.55, oz + s * 0.7 + bz * 0.3], [ox + bx, l, oz + bz]]
    for (const i of [0, 1, 2, 2, 1, 3, 2, 3, 4]) { v.push(...p[i]!); n.push(0, 1, 0) }
  }
  blade.setAttribute('position', new THREE.Float32BufferAttribute(v, 3))
  blade.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3))
  const mat = patch(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8, side: THREE.DoubleSide }), {
    key: 'grass',
    vertPars: 'varying float vH; varying float vR;',
    vertPre: `vH=position.y; vec3 ip=instanceMatrix[3].xyz; vR=fract(sin(dot(ip.xz,vec2(12.9,78.2)))*437.5);
      float g0=sin(uTime*1.7+ip.x*.11+ip.z*.07)+.5*sin(uTime*3.9+ip.x*.6+vR*6.);
      transformed.xz+=vec2(.10,.04)*g0*position.y*position.y;`,
    fragPars: 'varying float vH; varying float vR;',
    color: 'diffuseColor.rgb=mix(vec3(.075,.08,.028),vec3(.34,.25,.10),clamp(vR*.7+vH*.45,0.,1.))*(.25+.95*vH);',
    normal: 'normal=normalize((viewMatrix*vec4(0.,1.,0.,0.)).xyz);',
  })
  const r = rng(77), m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0)
  const T = 19, tiles = new Map<string, THREE.Matrix4[]>()
  let k = 0
  for (let i = 0; i < count * 2 && k < count; i++) {
    const a = r() * 6.283, rad = Math.pow(r(), 0.75) * R
    const x = cx + Math.cos(a) * rad, z = cz + Math.sin(a) * rad, y = height(x, z)
    if (Math.abs(height(x + 1, z) - y) + Math.abs(height(x, z + 1) - y) > 1.15) continue
    const s = (0.14 + r() * 0.3) * (1 - smooth(R * 0.6, R, rad) * 0.5)
    q.setFromAxisAngle(up, r() * 6.283)
    m.compose(new THREE.Vector3(x, y - 0.02, z), q, new THREE.Vector3(1 + r(), s, 1 + r()))
    const key = `${Math.floor(x / T)},${Math.floor(z / T)}`
    if (!tiles.has(key)) tiles.set(key, [])
    tiles.get(key)!.push(m.clone())
    k++
  }
  const g = new THREE.Group()
  for (const l of tiles.values()) {
    const im = new THREE.InstancedMesh(blade, mat, l.length)
    l.forEach((v, i) => im.setMatrixAt(i, v))
    im.receiveShadow = true
    im.computeBoundingSphere()
    im.userData.n = l.length
    g.add(im)
  }
  return g
}

/** 草は区画ごとに視界判定し、遠い区画ほど本数を間引く（並びは乱数順なので均等に減る） */
export function updateGrass(g: THREE.Group, cam: THREE.Vector3, fov: number) {
  for (const o of g.children as THREE.InstancedMesh[]) {
    const s = o.boundingSphere!, d = (s.center.distanceTo(cam) - s.radius) * (fov / 45)
    o.visible = d < 420
    o.count = Math.ceil(o.userData.n * (d < 30 ? 1 : d < 75 ? 0.6 : d < 160 ? 0.35 : 0.2))
  }
}

export function makeWater() {
  const mat = new THREE.ShaderMaterial({
    uniforms: U as Record<string, THREE.IUniform>,
    vertexShader: 'varying vec3 vWP; void main(){ vWP=(modelMatrix*vec4(position,1.)).xyz; gl_Position=projectionMatrix*viewMatrix*vec4(vWP,1.); }',
    fragmentShader: /* glsl */ `
      varying vec3 vWP; uniform sampler2D uNoise; uniform vec3 uSea;
      ${NOISE_GLSL}${ATMOS_GLSL}${REFL_GLSL}${SHORE_GLSL}
      vec2 wv(vec2 p,float s,vec2 v){ return texture2D(uNoise,p*s+v*uTime).rg-.5; }
      void main(){
        vec3 V=cameraPosition-vWP; float L=length(V); V/=L; vec2 p=vWP.xz; float d=coastD(vWP.xz);
        // 複数スケールのさざ波。遠方ほど細かい波は均す
        vec2 n=wv(p,.055,vec2(.012,.02))*.75*exp(-L*.004)+wv(p.yx,.019,vec2(-.006,.009))*.9*exp(-L*.0011)
              +wv(p*vec2(.6,1.),.0052,vec2(.0016,.003))*.8+wv(p*vec2(.4,1.),.0011,vec2(.0006,.0005))*.5;
        float calm=smoothstep(.35,.7,texture2D(uNoise,p*vec2(.00022,.0007)).a);
        n*=mix(.5,1.,calm);
        n*=1.-.55*kabiraBay(p);
        // 岸へ寄せる波
        float off=texture2D(uNoise,p*.0035).a*26.+texture2D(uNoise,p*.03).b*4.;
        // 川平湾の内側は波が穏やか
        float kw=kabiraW(p), kb=kabiraBay(p);
        // 竹富港の岸壁の前は防波堤の内で深く、寄せる波も波打ち際もない
        float pw_=portW(p); vec3 pc=pw_>0.?portC(p):vec3(0.); float pq=pw_*pc.g, hb=pw_*pc.b;
        n*=1.-.45*max(pq,hb); // 防波堤の内は凪いでいる
        float ph=(d+off)*.115-uTime*.42; float near_=smoothstep(-230.,-60.,d)*smoothstep(-20.,-45.,d)*(1.-kb)*(1.-max(pq,hb));
        float w=sin(ph); float crest=smoothstep(.55,1.,w);
        if(near_>0.) n-=normalize(vec2(coastD(p+vec2(4.,0.))-coastD(p-vec2(4.,0.)),coastD(p+vec2(0.,4.))-coastD(p-vec2(0.,4.)))+1e-4)*cos(ph)*near_*.42;
        vec3 N=normalize(vec3(-n.x*.42,1.,-n.y*.42));
        float nv=max(dot(N,V),.0); float fr=.02+.98*pow(1.-nv,5.);
        fr=mix(fr,min(fr,.72),smoothstep(100.,1500.,L));
        vec3 ref=planar(vWP,vec2(n.x*.045,-abs(n.y)*.085),.05+.05*calm);
        vec3 sk=skyBase(reflect(-V,N)*vec3(1.,sign(reflect(-V,N).y+1e-4),1.)+vec3(0.,.05,0.));
        ref=mix(ref,max(ref,sk*.85),.22);
        vec3 amb=mix(uMid,uHorizon,.5);
        float sh=smoothstep(-260.,-48.,d);
        vec3 deep=uSea*amb*1.3+amb*vec3(.05,.10,.095)*sh+uSunCol*vec3(.015,.03,.03)*(.3+n.y);
        // 礁池: 浅い砂地は明るい青緑、サンゴの群落は暗く、礁縁の先で急に深くなる
        float rn=texture2D(uNoise,p*.00042).a, reef=-520.-620.*rn, lag=smoothstep(reef-160.,reef+120.,d);
        float coral=smoothstep(.5,.68,texture2D(uNoise,p*.0045).a*.6+texture2D(uNoise,p*.021).b*.45)*smoothstep(-70.,-190.,d);
        deep+=amb*mix(vec3(.02,.27,.29),vec3(.015,.11,.12),coral)*lag+uSunCol*vec3(.004,.030,.028)*lag*(1.-.6*coral);
        // 川平湾: 白い砂地の浅瀬はエメラルド、潮の通る筋は青く、サンゴと海草の所は暗い
        if(kw>0.){
          float bar=texture2D(uNoise,p*.0021).a*.65+texture2D(uNoise,p*.0085).b*.35;
          float dep=smoothstep(-6.,-95.,d+(bar-.5)*110.);
          float isleN=smoothstep(40.,8.,kabiraC(p).b);
          vec3 sh=amb*vec3(.30,.78,.66)+uSunCol*vec3(.06,.13,.11);
          vec3 md=amb*vec3(.05,.48,.50)+uSunCol*vec3(.012,.06,.06);
          vec3 ch=uSea*amb*1.3+amb*vec3(.02,.16,.24);
          vec3 kc=mix(sh,md,smoothstep(0.,.55,dep)); kc=mix(kc,ch,smoothstep(.55,1.,dep));
          float patchy=smoothstep(.55,.72,texture2D(uNoise,p*.006).a*.6+texture2D(uNoise,p*.027).b*.45)*smoothstep(.1,.5,dep);
          kc=mix(kc,kc*vec3(.45,.55,.5),max(patchy,isleN*.5));
          deep=mix(deep,kc,kw*smoothstep(-260.,-120.,d));
        }
        // 港の中: 掘り下げた所は深い青緑
        deep=mix(deep,uSea*amb*1.2+amb*vec3(.02,.17,.17)+uSunCol*vec3(.004,.018,.018),pq*.8);
        vec3 col=mix(deep,ref,fr);
        // 太陽のきらめき
        // 微小面の鏡面反射（GGX）。遠くほど 1 画素に入る波が増えるので粗くする
        vec3 H=normalize(V+uSunDir); float ro=mix(.05,.16,smoothstep(20.,1800.,L)),a2=ro*ro,nh=max(dot(N,H),0.),nl=max(dot(N,uSunDir),0.),nvs=max(nv,.03),dn=nh*nh*(a2-1.)+1.;
        float sp=a2/(3.14159*dn*dn)*(.02+.98*pow(1.-max(dot(V,H),0.),5.))*.5/(nl*sqrt(nvs*nvs*(1.-a2)+a2)+nvs*sqrt(nl*nl*(1.-a2)+a2)+1e-4)*nl;
        col+=uSunCol*min(sp*3.,14.);
        // 泡
        float fn=texture2D(uNoise,p*.09+vec2(0.,uTime*.01)).b, fn2=texture2D(uNoise,p*.021).b;
        float foam=crest*near_*smoothstep(.42,.72,fn+fn2*.45)*smoothstep(.3,.6,texture2D(uNoise,p*vec2(.004,.001)).a+.12);
        float isleW=kw>0.?kw*smoothstep(30.,6.,kabiraC(p).b):0.;
        float edge=mix(mix(-48.,-13.,kw),-3.,isleW)+3.*sin((p.x+p.y)*.02)*(1.-isleW); float sw=sin(uTime*.42+(p.x+p.y)*.013)*2.6*(1.-.7*kb);
        foam+=smoothstep(5.,0.,abs(d-(edge+sw-2.)))*smoothstep(.36,.62,fn+fn2*.3)*.9*(1.-.6*kb)*(1.-max(pq,hb));
        foam+=smoothstep(.0,.5,w*.5)*near_*smoothstep(.62,.85,fn+fn2*.3)*.35;
        // 礁縁で砕ける波
        foam+=smoothstep(70.,0.,abs(d-reef+30.*sin(uTime*.2+p.x*.004)))*smoothstep(.5,.78,fn2+fn*.3)*.8;
        // 沖の白波
        foam+=smoothstep(.80,.95,texture2D(uNoise,p*vec2(.004,.012)+uTime*vec2(.0008,.003)).b+.12*fn)*.3*smoothstep(-150.,-600.,d)*(1.-kb);
        col=mix(col,amb*.85+uSunCol*.16,clamp(foam,0.,.9));
        vec3 ins; vec3 ex=fogExt(vWP,ins); col=col*ex+ins*(1.-ex);
        // 高空では平らな海を、球として描く地球につなぐ（島の礁池の周りだけは残す）。西表島などの周りの島は地球の陸として海面に描く
        float hc=cameraPosition.y;
        if(hc>7000.){
          vec4 pl=planet(-V); float a=smoothstep(7000.,12000.,hc)*pl.a;
          col=mix(col,gLandCol*ex+ins*(1.-ex),gLand*a); // 近くの島には、海面と同じ大気を掛ける
          col=mix(col,pl.rgb,max(smoothstep(20000.,60000.,hc)*smoothstep(-1500.,-9000.,d),smoothstep(55000.,95000.,max(abs(p.x),abs(p.y))))*a);
        }
        gl_FragColor=vec4(col,1.);
      }`,
  })
  const m = new THREE.Mesh(new THREE.PlaneGeometry(200000, 200000, 1, 1).rotateX(-Math.PI / 2), mat)
  m.frustumCulled = false
  return m
}

/** 平面反射（海と濡れた路面で共用） */
export class PlanarReflection {
  rt = new THREE.WebGLRenderTarget(1024, 576, { type: THREE.HalfFloatType, samples: 0, depthTexture: new THREE.DepthTexture(1024, 576, THREE.FloatType) })
  cam = new THREE.PerspectiveCamera()
  hidden: THREE.Object3D[] = []
  resize(w: number, h: number) { this.rt.setSize(Math.max(2, w | 0), Math.max(2, h | 0)) }
  render(r: THREE.WebGLRenderer, scene: THREE.Scene, main: THREE.PerspectiveCamera, planeY: number) {
    const c = this.cam
    main.updateMatrixWorld()
    const p = new THREE.Vector3().setFromMatrixPosition(main.matrixWorld)
    const e = main.matrixWorld.elements
    const f = new THREE.Vector3(-e[8]!, e[9]!, -e[10]!) // 反射後の前方
    const up = new THREE.Vector3(e[4]!, -e[5]!, e[6]!).negate()
    c.position.set(p.x, 2 * planeY - p.y, p.z)
    c.up.copy(up)
    c.lookAt(c.position.clone().add(f))
    c.updateMatrixWorld()
    const rev = r.capabilities.reversedDepthBuffer
    ;(c as unknown as { _reversedDepth: boolean })._reversedDepth = rev
    c.projectionMatrix.copy(main.projectionMatrix)
    c.projectionMatrixInverse.copy(main.projectionMatrixInverse)
    U.uReflMat.value.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1)
      .multiply(c.projectionMatrix).multiply(c.matrixWorldInverse)
    U.uReflY.value = planeY
    // 斜めニアクリップ
    const pl = new THREE.Plane(new THREE.Vector3(0, 1, 0), -planeY - 0.03).applyMatrix4(c.matrixWorldInverse)
    const v4 = new THREE.Vector4(pl.normal.x, pl.normal.y, pl.normal.z, pl.constant)
    const m = c.projectionMatrix.elements
    if (rev) {
      // 逆転深度（近 = 1, 遠 = 0）用の斜めニアクリップ
      const q = new THREE.Vector4((Math.sign(v4.x) + m[8]!) / m[0]!, (Math.sign(v4.y) + m[9]!) / m[5]!, -1, 1 / main.far)
      v4.multiplyScalar(1 / v4.dot(q))
      m[2] = -v4.x; m[6] = -v4.y; m[10] = -1 - v4.z; m[14] = -v4.w
    } else {
    const q = new THREE.Vector4((Math.sign(v4.x) + m[8]!) / m[0]!, (Math.sign(v4.y) + m[9]!) / m[5]!, -1, (1 + m[10]!) / m[14]!)
    v4.multiplyScalar(2 / v4.dot(q))
    m[2] = v4.x; m[6] = v4.y; m[10] = v4.z + 1; m[14] = v4.w
    }
    const vis = this.hidden.map(o => o.visible)
    this.hidden.forEach(o => (o.visible = false))
    const px = U.uPxH.value
    U.uPxH.value = this.rt.height
    U.uRefl.value = null
    r.setRenderTarget(this.rt)
    r.clear()
    r.render(scene, c)
    r.setRenderTarget(null)
    U.uPxH.value = px
    U.uRefl.value = this.rt.texture
    this.hidden.forEach((o, i) => (o.visible = vis[i]!))
  }
}
