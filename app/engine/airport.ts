import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { AIRPORT_DATA as D } from './airport-data'
import { GlowField, patch } from './atmosphere'
import { M4, instanced, simpleMat } from './city'
import { cullers } from './lod'
import { AIRPORT as A, PARKED, addCollider, coast, fromField, height, rng, toField } from './world'

// 石垣空港（2013 年開港の新空港）。滑走路・誘導路・エプロン・ターミナルの位置と形は OpenStreetMap の実データ、
// 建物の高さ・外装・標識の細部・駐機中の旅客機（架空の 3 社）は見立て。
// 空港の造成面の上では x = v（横、ターミナル側が正）、z = u（滑走路方向、南西が正）の座標で組み立てる。

type V2 = [number, number]
const TH = Math.atan2(A.dx, A.dz)
/** 滑走路の半長と幅、過走帯の長さ */
const HALF = 997, RW = 45, STOP = 62
/** ワールド座標の列を空港の座標 [x = v, z = u] へ */
const local = (a: readonly number[]): V2[] => {
  const o: V2[] = []
  for (let i = 0; i < a.length; i += 2) { const { u, v } = toField(a[i]!, a[i + 1]!); o.push([v, u]) }
  return o
}
/** 空港の座標 → ワールド座標 */
const wp = (x: number, y: number, z: number) => { const p = fromField(z, x); return new THREE.Vector3(p.x, A.y + y, p.z) }
const collide = (x: number, z: number, w: number, d: number, ry = 0) => { const p = fromField(z, x); addCollider(p.x, p.z, w, d, ry + TH) }
function inside(p: V2[], x: number, z: number) {
  let o = false
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const [ax, az] = p[i]!, [bx, bz] = p[j]!
    if ((az > z) !== (bz > z) && x < ((bx - ax) * (z - az)) / (bz - az) + ax) o = !o
  }
  return o
}
const segDist = (x: number, z: number, a: V2, b: V2) => {
  const ux = b[0] - a[0], uz = b[1] - a[1], t = Math.min(1, Math.max(0, ((x - a[0]) * ux + (z - a[1]) * uz) / (ux * ux + uz * uz || 1)))
  return Math.hypot(x - a[0] - ux * t, z - a[1] - uz * t)
}
const lineDist = (x: number, z: number, p: V2[]) => { let d = 1e9; for (let i = 1; i < p.length; i++) d = Math.min(d, segDist(x, z, p[i - 1]!, p[i]!)); return d }

const TERMINALS = D.terminals.map(t => local(t))
const APRONS = D.aprons.map(t => local(t))
const TAXIWAYS = D.taxiways.map(t => local(t))
const TOWER = local(D.tower)[0]!
/** 搭乗橋: ターミナル側の根元、折れ点、機体側の先端 */
const BRIDGES = D.bridges.map(b => { const p = local(b); return p[0]![0] > p[p.length - 1]![0] ? p : p.reverse() })
/** 駐機位置: 機首の位置 [v, u]（搭乗橋の先端に左舷前方の扉が来る） */
const STANDS = BRIDGES.map(b => { const [x, z] = b[b.length - 1]!; return [x + 4.6, z + 2.5] as V2 })

const TERM_H = [14, 11]
/** 大屋根の範囲 [v0, v1, u0, u1]: エプロン側に 6 m、車寄せ側に国内線 15 m・国際線 6 m、妻側に 5・3 m 張り出す */
const ROOFS = TERMINALS.map((p, i) => [Math.min(...p.map(q => q[0])) - 6, Math.max(...p.map(q => q[0])) + (i ? 6 : 15), Math.min(...p.map(q => q[1])) - (i ? 3 : 5), Math.max(...p.map(q => q[1])) + (i ? 3 : 5)] as const)
/** ターミナルと管制塔の敷地か（島の建物データの同じ建物を作らないために使う） */
export function onTerminal(x: number, z: number) {
  const { u, v } = toField(x, z)
  if (Math.abs(u - 450) > 300 || Math.abs(v - 420) > 120) return false
  // 車寄せ側は屋根の先の建物（屋根と重なる）も除く
  return ROOFS.some(([x0, x1, z0, z1]) => v > x0 && v < x1 + 8 && u > z0 && u < z1) || Math.hypot(v - TOWER[0], u - TOWER[1]) < 14
}

// ---- 平面の組み立て ----
/** 上向きの面になるよう三角形の向きをそろえる */
function upward(pos: number[], idx: number[]) {
  for (let i = 0; i < idx.length; i += 3) {
    const a = idx[i]! * 3, b = idx[i + 1]! * 3, c = idx[i + 2]! * 3
    const cy = (pos[c + 0]! - pos[a + 0]!) * (pos[b + 2]! - pos[a + 2]!) - (pos[b + 0]! - pos[a + 0]!) * (pos[c + 2]! - pos[a + 2]!)
    if (cy < 0) { const t = idx[i + 1]!; idx[i + 1] = idx[i + 2]!; idx[i + 2] = t }
  }
}
function flatGeo(pos: number[], idx: number[], extra?: { name: string; data: number[]; size: number }) {
  upward(pos, idx)
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('normal', new THREE.Float32BufferAttribute(pos.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3))
  if (extra) g.setAttribute(extra.name, new THREE.Float32BufferAttribute(extra.data, extra.size))
  g.setIndex(idx)
  return g
}
function polyGeo(polys: V2[][], y: number) {
  const pos: number[] = [], idx: number[] = []
  for (const p of polys) {
    const b = pos.length / 3
    for (const [x, z] of p) pos.push(x, y, z)
    for (const f of THREE.ShapeUtils.triangulateShape(p.map(q => new THREE.Vector2(...q)), [])) idx.push(b + f[0]!, b + f[1]!, b + f[2]!)
  }
  return flatGeo(pos, idx)
}
/** 折れ線に沿った帯。aST = (始点からの距離, 中心線からの横のずれ) */
function ribbon(p: V2[], hw: number, y: number, pos: number[], st: number[], idx: number[]) {
  let s = 0
  const b = pos.length / 3
  for (let i = 0; i < p.length; i++) {
    let tx = 0, tz = 0, k = 1
    const seg = (j: number) => { const dx = p[j + 1]![0] - p[j]![0], dz = p[j + 1]![1] - p[j]![1], l = Math.hypot(dx, dz) || 1; return [dx / l, dz / l, l] as const }
    if (i > 0) { const [x, z, l] = seg(i - 1); tx += x; tz += z; s += l }
    if (i < p.length - 1) { const [x, z] = seg(i); tx += x; tz += z }
    const l = Math.hypot(tx, tz) || 1
    tx /= l; tz /= l
    if (i > 0) { const [x, z] = seg(i - 1); k = 1 / Math.max(0.6, tx * x + tz * z) }
    const [x, z] = p[i]!
    pos.push(x - tz * hw * k, y, z + tx * hw * k, x + tz * hw * k, y, z - tx * hw * k)
    st.push(s, hw, s, -hw)
    if (i > 0) { const a = b + i * 2 - 2; idx.push(a, a + 1, a + 2, a + 2, a + 1, a + 3) }
  }
}

// ---- 舗装のシェーダー ----
const PAVE_PARS = /* glsl */ `
varying vec3 vL; uniform sampler2D uNoise; float gR;
float bnd(float x,float a,float b){ float w=max(fwidth(x),1e-4)*.7; return clamp(min(x-a,b-x)/w+.5,0.,1.); }
vec3 asph(vec2 p){ vec4 n=texture2D(uNoise,p*.13),m=texture2D(uNoise,p*.011); return vec3(.082,.08,.077)*(.8+.4*n.b)*(.82+.36*m.g); }`
const paveMat = (key: string, color: string, uniforms: Record<string, THREE.IUniform> = {}, pars = '', emis = '') =>
  patch(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 }), {
    key, uniforms, lamps: true,
    vertPars: 'varying vec3 vL;' + (key === 'twy' ? 'attribute vec2 aST; varying vec2 vST;' : ''),
    vertPre: 'vL=position;' + (key === 'twy' ? 'vST=aST;' : ''),
    fragPars: PAVE_PARS + (key === 'twy' ? 'varying vec2 vST;' : '') + pars,
    color, rough: 'roughnessFactor=gR;', emis,
  })

function digitTexture() {
  const c = document.createElement('canvas')
  c.width = 512; c.height = 256
  const g = c.getContext('2d')!
  g.fillStyle = '#000'; g.fillRect(0, 0, 512, 256)
  g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle'
  g.font = '700 250px "Helvetica Neue",Arial,sans-serif'
  g.fillText('04', 128, 136, 236); g.fillText('22', 384, 136, 236)
  const t = new THREE.CanvasTexture(c)
  t.anisotropy = 8
  return t
}

function runwayMaterial() {
  return paveMat('rwy', /* glsl */ `{
    float u=vL.z, v=vL.x, au=abs(u), av=abs(v), s=${HALF}.-au;
    vec3 c=asph(vL.xz);
    float sh=step(${(RW / 2).toFixed(1)},av);
    c=mix(c,vec3(.15,.145,.13)*(.75+.5*texture2D(uNoise,vL.xz*.07).g),sh);
    // 接地帯のタイヤのゴム
    float rub=bnd(s,100.,850.)*smoothstep(11.,2.,av)*(.35+.65*vn(vec2(v*1.9,u*.02)))*smoothstep(.15,.8,vn(vec2(v*.5,u*.11)));
    c*=1.-.6*rub;
    float p=bnd(av,21.6,22.5)*step(0.,s);
    p+=bnd(s,6.,36.)*bnd(av,1.6,21.)*bnd(mod(av-1.6,3.6),0.,1.8);
    if(s>48.&&s<57.&&av<6.){ vec2 q=vec2(sign(u)*v/12.+.5,(s-48.)/9.); q.x=q.x*.5+(u>0.?0.:.5); p+=texture2D(uDigits,q).r; }
    p+=bnd(av,-1.,.45)*step(68.,s)*bnd(mod(s-68.,50.),0.,30.);
    p+=bnd(s,300.,345.)*bnd(av,9.,15.);
    float a1=bnd(av,9.,10.8),a2=bnd(av,12.3,14.1),a3=bnd(av,15.6,17.4);
    p+=bnd(s,150.,172.5)*(a1+a2+a3)+(bnd(s,450.,472.5)+bnd(s,600.,622.5))*(a1+a2)+(bnd(s,750.,772.5)+bnd(s,900.,922.5))*a1;
    p=clamp(p,0.,1.)*(.9-.55*rub)*(.85+.3*texture2D(uNoise,vL.xz*.4).r);
    // 過走帯の山形
    float py=bnd(mod(-s+av*.6,15.),0.,1.8)*step(s,-1.)*step(av,${(RW / 2).toFixed(1)});
    c=mix(c,vec3(.6,.6,.58),p); c=mix(c,vec3(.55,.42,.08),py*.9);
    diffuseColor.rgb=c; gR=mix(.88,.62,max(p,py));
  }`, { uDigits: { value: digitTexture() } }, 'uniform sampler2D uDigits;')
}

function taxiMaterial() {
  return paveMat('twy', /* glsl */ `{
    float at=abs(vST.y), hv=abs(vL.x);
    vec3 c=asph(vL.xz)*1.06;
    c=mix(c,vec3(.15,.145,.13)*(.75+.5*texture2D(uNoise,vL.xz*.07).g),step(11.5,at));
    float py=bnd(at,-1.,.15)+bnd(at,10.95,11.1)+bnd(at,11.25,11.4);
    // 滑走路手前の停止位置標識（実線 2 本と破線 2 本）
    py+=(bnd(hv,75.,75.3)+bnd(hv,75.6,75.9)+(bnd(hv,76.5,76.8)+bnd(hv,77.1,77.4))*bnd(mod(vST.y+20.,1.8),0.,.9))*step(at,11.);
    py=clamp(py,0.,1.)*(.8+.3*texture2D(uNoise,vL.xz*.4).r);
    diffuseColor.rgb=mix(c,vec3(.6,.44,.06),py); gR=mix(.88,.65,py);
  }`)
}

const MASTS: [number, number][] = [[205, 300], [205, 430], [205, 560], [205, 690], [318, 770], [352, 420], [352, 540]]
function apronMaterial() {
  const st = STANDS.map(([x, z]) => new THREE.Vector2(x, z)), mast = MASTS.map(([x, z]) => new THREE.Vector3(x, 24, z))
  return paveMat('apron', /* glsl */ `{
    vec2 q=vL.xz/7.5; vec4 n=texture2D(uNoise,vL.xz*.05);
    vec3 c=vec3(.25,.248,.24)*(.88+.24*h21(floor(q)))*(.85+.3*n.b);
    float j=max(1.-bnd(mod(vL.x,7.5),.06,7.44),1.-bnd(mod(vL.z,7.5),.06,7.44));
    c*=1.-.35*j*smoothstep(.04,.01,max(fwidth(q.x),fwidth(q.y)));
    float py=0.,pr=0.;
    for(int i=0;i<${STANDS.length};i++){
      vec2 s=uStand[i]; float dz=vL.z-s.y, dx=vL.x-s.x;
      py+=bnd(dz,-.12,.12)*bnd(dx,-150.,1.);
      py+=bnd(dx,-.3,.3)*bnd(dz,-2.,2.);
      pr+=bnd(abs(dz),19.4,19.6)*bnd(dx,-44.,-2.)*bnd(mod(dx,2.),0.,1.2);
      // 機体の下の油じみ
      c*=1.-.3*smoothstep(.55,.85,texture2D(uNoise,vL.xz*.09).a)*smoothstep(26.,4.,length(vec2(dz*1.6,dx+18.)));
    }
    py+=bnd(vL.x,203.,203.2)*bnd(vL.z,270.,722.);
    pr+=bnd(vL.x,357.,357.2)*bnd(vL.z,320.,600.);
    py=clamp(py,0.,1.); pr=clamp(pr,0.,1.)*(1.-py);
    c=mix(c,vec3(.6,.44,.06),py); c=mix(c,vec3(.5,.07,.05),pr);
    diffuseColor.rgb=c; gR=mix(.82,.6,max(py,pr));
  }`, { uStand: { value: st }, uMast: { value: mast } }, `uniform vec2 uStand[${STANDS.length}]; uniform vec3 uMast[${MASTS.length}];
    vec3 mastLight(){ vec3 s=vec3(0.); for(int i=0;i<${MASTS.length};i++){ vec3 d=uMast[i]-vL; float r2=dot(d,d); s+=vec3(1.,.86,.66)*d.y*inversesqrt(r2)*1100./r2; } return s; }`,
  'totalEmissiveRadiance+=diffuseColor.rgb*mastLight()*uNight;')
}

function parkMaterial() {
  return paveMat('park', /* glsl */ `{
    vec3 c=asph(vL.xz)*1.15; float r=mod(vL.x,16.);
    float p=(bnd(mod(vL.z,2.5),-.06,.06)+bnd(mod(vL.z,2.5),2.44,2.56))*(bnd(r,0.,5.)+bnd(r,11.,16.))+bnd(r,-.06,.06)+bnd(r,15.94,16.06);
    p=clamp(p,0.,1.)*(.8+.3*texture2D(uNoise,vL.xz*.4).r);
    diffuseColor.rgb=mix(c,vec3(.58),p); gR=mix(.9,.7,p);
  }`)
}

// ---- ターミナル ----
function terminalMaterial() {
  return patch(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5, metalness: 0.15 }), {
    key: 'term',
    vertPars: 'attribute vec3 aS; varying vec3 vS; varying vec3 vN;',
    vertPre: 'vS=aS; vN=normalize(mat3(modelMatrix)*objectNormal);',
    fragPars: /* glsl */ `varying vec3 vS; varying vec3 vN; uniform sampler2D uNoise; float gG,gR; vec3 gIn;
      float bnd(float x,float a,float b){ float w=max(fwidth(x),1e-4)*.7; return clamp(min(x-a,b-x)/w+.5,0.,1.); }`,
    color: /* glsl */ `{
      float s=vS.x, y=vS.y, top=vS.z-1.2;
      float glass=(bnd(y,.45,5.4)+bnd(y,6.6,top))*bnd(mod(s,1.8),.08,1.72)*(1.-bnd(y,2.85,2.95))*(1.-bnd(y,10.,10.1));
      vec3 R=normalize(vWP-cameraPosition), N=normalize(vN);
      float ci=max(dot(R,-N),.05), ly=vWP.y-${A.y}.;
      bool lo=ly<6.;
      float f0=lo?.3:6.7, f1=lo?5.1:top-.6;
      float tB=18./ci, tF=R.y<-1e-3?(f0-ly)/R.y:1e4, tC=R.y>1e-3?(f1-ly)/R.y:1e4, t=min(tB,min(tF,tC));
      vec3 P=vWP+R*t, c;
      if(t==tF){ vec2 g=mod(P.xz,1.2); c=vec3(.42,.4,.37)*(1.-.3*step(1.14,max(g.x,g.y))); }
      else if(t==tC){ c=vec3(.55)+vec3(2.2,2.,1.7)*step(mod(P.x+P.z,4.5),.35); }
      else { float k=floor((P.x-P.z)/7.); c=mix(vec3(.5,.45,.38),vec3(.25,.3,.36),h11(k))+vec3(1.6,1.3,.9)*step(.55,h11(k+.5))*step(abs(fract(P.y*.25)-.6),.1); }
      gIn=c*exp(-t*.012);
      gG=glass;
      vec3 o=vec3(.78,.78,.76)*(.9+.1*texture2D(uNoise,vWP.xz*.3+vWP.y*.1).b);
      o=mix(o,vec3(.16,.17,.18),(1.-bnd(mod(s,1.8),.08,1.72))*step(.45,y)*step(y,top));
      diffuseColor.rgb=mix(o,vec3(.015,.02,.022),glass); gR=mix(.55,.06,glass);
    }`,
    rough: 'roughnessFactor=gR;',
    emis: `{ vec3 R=normalize(vWP-cameraPosition); float ci=max(dot(R,-normalize(vN)),.05);
      totalEmissiveRadiance+=gIn*gG*(1.-pow(1.-ci,5.))*mix(.22,.85,uNight); }`,
  })
}
/** 輪郭の各辺に壁を立てる（aS = 周に沿った距離, 高さ） */
function wallGeo(p: V2[], H: number) {
  let area = 0
  p.forEach(([ax, az], i) => { const [bx, bz] = p[(i + 1) % p.length]!; area += ax * bz - bx * az })
  const pos: number[] = [], nor: number[] = [], as: number[] = [], idx: number[] = []
  let s = 0
  p.forEach(([ax, az], i) => {
    const [bx, bz] = p[(i + 1) % p.length]!, L = Math.hypot(bx - ax, bz - az)
    if (L < 0.05) return
    let nx = (bz - az) / L, nz = -(bx - ax) / L
    if (area < 0) { nx = -nx; nz = -nz }
    const b = pos.length / 3
    pos.push(ax, 0, az, bx, 0, bz, bx, H, bz, ax, H, az)
    for (let k = 0; k < 4; k++) nor.push(nx, 0, nz)
    as.push(s, 0, H, s + L, 0, H, s + L, H, H, s, H, H)
    const cx = -(bz - az), cz = bx - ax // 三角形 (a0, b0, b1) の法線の向き
    if (cx * nx + cz * nz > 0) idx.push(b, b + 1, b + 2, b, b + 2, b + 3)
    else idx.push(b, b + 2, b + 1, b, b + 3, b + 2)
    s += L
    const mx = (ax + bx) / 2 - nx * 0.6, mz = (az + bz) / 2 - nz * 0.6
    collide(mx, mz, 1.2, L, Math.atan2(bx - ax, bz - az))
  })
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3))
  g.setAttribute('aS', new THREE.Float32BufferAttribute(as, 3))
  g.setIndex(idx)
  return g
}
/** 外周を張り出した、横断面が緩い弧の大屋根（v 方向に弧、u 方向へ押し出し） */
function roofGeo([x0, x1, z0, z1]: readonly [number, number, number, number], H: number) {
  const sh = new THREE.Shape(), N = 18, rise = 2.6
  for (let i = 0; i <= N; i++) { const t = i / N, x = x0 + (x1 - x0) * t; sh[i ? 'lineTo' : 'moveTo'](x, H + 0.9 + rise * 4 * t * (1 - t)) }
  for (let i = N; i >= 0; i--) { const t = i / N, x = x0 + (x1 - x0) * t; sh.lineTo(x, H + 0.1 + rise * 0.6 * 4 * t * (1 - t)) }
  const g = new THREE.ExtrudeGeometry(sh, { depth: z1 - z0, bevelEnabled: false, steps: 1, curveSegments: 1 })
  g.translate(0, 0, z0)
  g.deleteAttribute('uv')
  return { g, x1, z0, z1 }
}
function signTexture() {
  const c = document.createElement('canvas')
  c.width = 2048; c.height = 256
  const g = c.getContext('2d')!
  g.fillStyle = '#fff'; g.textBaseline = 'middle'; g.textAlign = 'center'
  g.font = '600 150px "Hiragino Sans","Noto Sans JP",sans-serif'
  g.fillText('石垣空港', 640, 132, 1100)
  g.font = '500 92px "Helvetica Neue",Arial,sans-serif'
  g.fillText('ISHIGAKI AIRPORT', 1560, 136, 860)
  const t = new THREE.CanvasTexture(c)
  t.anisotropy = 8
  return t
}

// ---- 旅客機（架空の双発機。全長 39.5 m・全幅 35 m 級） ----
const FC = 3.25, FR = 1.9
type Sec = { x: number; y: number; z: number; c: number; t: number }
function grid(rows: number, cols: number, wrap: boolean, base = 0) {
  const idx: number[] = []
  for (let i = 0; i < rows - 1; i++) for (let j = 0; j < (wrap ? cols : cols - 1); j++) {
    const a = base + i * cols + j, b = base + i * cols + ((j + 1) % cols), c = a + cols, d = b + cols
    idx.push(a, c, b, b, c, d)
  }
  return idx
}
/** 外向きになるよう向きをそろえて法線を計算する（基準点から離れる向きを外とする） */
function finish(pos: number[], idx: number[], part: number, center: (i: number) => THREE.Vector3) {
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setIndex(idx)
  g.computeVertexNormals()
  const n = g.attributes.normal!, p = g.attributes.position!, v = new THREE.Vector3(), w = new THREE.Vector3()
  let score = 0
  for (let i = 0; i < p.count; i += 3) score += Math.sign(w.fromBufferAttribute(n, i).dot(v.fromBufferAttribute(p, i).sub(center(i))))
  if (score < 0) { for (let i = 0; i < idx.length; i += 3) { const t = idx[i + 1]!; idx[i + 1] = idx[i + 2]!; idx[i + 2] = t } g.setIndex(idx); g.computeVertexNormals() }
  return tag(g, part)
}
const tag = (g: THREE.BufferGeometry, part: number) => {
  if (g.index === null) g.setIndex([...Array(g.attributes.position!.count).keys()])
  for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k)
  g.setAttribute('aP', new THREE.Float32BufferAttribute(new Array(g.attributes.position!.count).fill(part), 1))
  return g
}
function fuselage(seg: number, fine: boolean) {
  const zs: number[] = []
  const add = (a: number, b: number, n: number, pw = 1) => { for (let i = 0; i < n; i++) zs.push(a + (b - a) * (i / n) ** pw) }
  add(-19.8, -8, fine ? 12 : 5, 0.8); add(-8, 13.5, fine ? 6 : 2); add(13.5, 19.6, fine ? 14 : 6, 0.6); zs.push(19.6)
  const pos: number[] = []
  for (const z of zs) {
    let cy = FC, rx = FR, ry = FR
    if (z > 13.5) { const t = (z - 13.5) / 6.1, k = Math.sqrt(Math.max(0, 1 - t ** 2.3)); rx = ry = FR * Math.max(k, 0.02); cy = FC - 0.55 * t ** 1.6 }
    else if (z < -8) { const t = (-8 - z) / 11.8, lo = FC - FR + 2.6 * t ** 1.3, hi = FC + FR - 0.55 * t * t; cy = (lo + hi) / 2; ry = (hi - lo) / 2; rx = FR * (1 - 0.88 * t ** 1.5) }
    for (let j = 0; j < seg; j++) { const a = (j / seg) * Math.PI * 2; pos.push(rx * Math.sin(a), cy + ry * Math.cos(a), z) }
  }
  const idx = grid(zs.length, seg, true)
  // 両端のふた
  const tail = pos.length / 3
  pos.push(0, FC + 1.02, -19.85)
  for (let j = 0; j < seg; j++) idx.push(tail, (j + 1) % seg, j)
  return finish(pos, idx, 0, i => new THREE.Vector3(0, FC, Math.max(-12, Math.min(14, pos[i * 3 + 2]!))))
}
/** 翼型の断面を並べた面。thick: 厚みの方向（主翼は上、垂直尾翼は横） */
function surface(secs: Sec[], thick: THREE.Vector3, K: number, part: number) {
  const pos: number[] = [], ring: [number, number][] = []
  const yt = (s: number) => 5 * (0.2969 * Math.sqrt(s) - 0.126 * s - 0.3516 * s * s + 0.2843 * s ** 3 - 0.1015 * s ** 4)
  for (let k = K; k >= 0; k--) ring.push([(1 - Math.cos((Math.PI * k) / K)) / 2, 1])
  for (let k = 1; k < K; k++) ring.push([(1 - Math.cos((Math.PI * k) / K)) / 2, -1])
  for (const q of secs) for (const [s, side] of ring) {
    const h = side * yt(s) * q.t * q.c
    pos.push(q.x + thick.x * h, q.y + thick.y * h, q.z - s * q.c + thick.z * h)
  }
  const n = ring.length, idx = grid(secs.length, n, true), tip = pos.length / 3, l = secs[secs.length - 1]!
  pos.push(l.x, l.y, l.z - l.c * 0.4)
  for (let j = 0; j < n; j++) idx.push(tip, (secs.length - 1) * n + j, (secs.length - 1) * n + ((j + 1) % n))
  // 断面の中心線から離れる向きを外とする
  return finish(pos, idx, part, (i) => {
    const r = Math.min(secs.length - 1, Math.floor(i / n)), q = secs[r]!
    return new THREE.Vector3(q.x, q.y, q.z - q.c * 0.4)
  })
}
const mirror = (g: THREE.BufferGeometry) => {
  const m = g.clone().scale(-1, 1, 1), i = m.index!.array as Uint32Array | Uint16Array
  for (let k = 0; k < i.length; k += 3) { const t = i[k + 1]!; i[k + 1] = i[k + 2]!; i[k + 2] = t }
  m.computeVertexNormals()
  return m
}
function lathe(pts: [number, number][], seg: number, part: number, x: number, y: number, z: number) {
  const g = new THREE.LatheGeometry(pts.map(([r, h]) => new THREE.Vector2(r, h)), seg).rotateX(Math.PI / 2).translate(x, y, z)
  return tag(g, part)
}
function planeGeometry(fine: boolean, gear = fine) {
  const seg = fine ? 28 : 10, K = fine ? 8 : 3, parts: THREE.BufferGeometry[] = [fuselage(seg, fine)]
  const up = new THREE.Vector3(0, 1, 0), side = new THREE.Vector3(1, 0, 0)
  const wing = surface([{ x: 1.2, y: 2.0, z: 4.0, c: 8.2, t: 0.13 }, { x: 5.2, y: 2.4, z: 1.96, c: 6.0, t: 0.12 }, { x: 17.0, y: 3.6, z: -4.05, c: 1.5, t: 0.1 }], up, K, 1)
  const winglet = surface([{ x: 16.9, y: 3.55, z: -4.0, c: 1.55, t: 0.09 }, { x: 17.15, y: 4.1, z: -4.4, c: 1.2, t: 0.09 }, { x: 17.55, y: 5.9, z: -5.85, c: 0.6, t: 0.09 }], side, K, 7)
  const stab = surface([{ x: 0.3, y: FC + 0.55, z: -14.3, c: 4.0, t: 0.1 }, { x: 6.6, y: FC + 0.95, z: -18.1, c: 1.4, t: 0.09 }], up, K, 1)
  const fin = surface([{ x: 0, y: FC + 1.2, z: -11.6, c: 7.4, t: 0.11 }, { x: 0, y: FC + 7.6, z: -16.3, c: 2.7, t: 0.1 }], side, K, 3)
  parts.push(wing, mirror(wing), winglet, mirror(winglet), stab, mirror(stab), fin)
  for (const s of [1, -1]) {
    const ex = 5.6 * s
    parts.push(lathe([[0.7, -0.05], [0.73, 0.2], [0.93, 1.1], [1.05, 2.4], [1.08, 3.55], [1.02, 4.12], [0.9, 4.32], [0.78, 4.12]], seg, 2, ex, 1.62, 0.3))
    parts.push(lathe([[0.0, -1.2], [0.2, -1.05], [0.5, -0.5], [0.66, 0.2]], Math.max(8, seg / 2), 4, ex, 1.62, 0.3))
    parts.push(tag(new THREE.CircleGeometry(0.8, Math.max(8, seg / 2)).translate(ex, 1.62, 4.15), 5))
    parts.push(tag(new THREE.BoxGeometry(0.32, 1.0, 3.6).translate(ex, 2.55, 2.1), 1))
  }
  if (gear) {
    const strut = (x: number, z: number, y0: number, y1: number, r: number) => tag(new THREE.CylinderGeometry(r, r, y1 - y0, 8).translate(x, (y0 + y1) / 2, z), 4)
    const wheel = (x: number, y: number, z: number, r: number, w: number) => tag(new THREE.CylinderGeometry(r, r, w, 16).rotateZ(Math.PI / 2).translate(x, y, z), 6)
    parts.push(strut(0, 15.2, 0.38, 1.6, 0.09), wheel(0.2, 0.38, 15.2, 0.38, 0.24), wheel(-0.2, 0.38, 15.2, 0.38, 0.24))
    for (const s of [1, -1]) parts.push(strut(2.85 * s, -1.0, 0.58, 2.2, 0.14), wheel((2.85 + 0.42) * s, 0.58, -1.0, 0.58, 0.36), wheel((2.85 - 0.42) * s, 0.58, -1.0, 0.58, 0.36))
  }
  return mergeGeometries(parts, false)!
}
/** 架空の 3 社の塗装（instanceColor の r で選ぶ） */
function planeMaterial() {
  return patch(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.35, metalness: 0.1 }), {
    key: 'plane',
    vertPars: 'attribute float aP; varying float vP; varying vec3 vLP;',
    vertPre: 'vP=aP; vLP=position;',
    fragPars: /* glsl */ `varying float vP; varying vec3 vLP; float gR,gM,gW;
      float bnd(float x,float a,float b){ float w=max(fwidth(x),1e-4)*.7; return clamp(min(x-a,b-x)/w+.5,0.,1.); }`,
    color: /* glsl */ `{
      int P=int(vP+.5); float L=floor(vColor.r*2.+.5);
      vec3 c1=L<.5?vec3(.78,.16,.1):L<1.5?vec3(.03,.12,.38):vec3(.0,.42,.45);
      vec3 c2=L<.5?vec3(.98,.62,.16):L<1.5?vec3(.25,.66,.9):vec3(.98,.78,.12);
      vec3 p=vLP, c=vec3(.9); float yy=p.y-${FC}; gR=.32; gM=.05; gW=0.;
      if(P==0){
        c=yy<-.95?vec3(.72,.74,.76):vec3(.92);
        c=mix(c,c1,bnd(yy,-.62,-.3)*step(p.z,15.6)*step(-17.,p.z));
        c=mix(c,c2,bnd(yy,-.82,-.68)*step(p.z,15.)*step(-15.,p.z));
        c=mix(c,c1,step(p.z,-13.)*step(-.2,yy-(-13.-p.z)*.12));
        // 客室の窓
        float wz=mod(p.z+13.,.53), win=bnd(yy,.2,.52)*bnd(wz,.13,.4)*bnd(p.z,-12.6,12.9)*(1.-bnd(p.z,-2.6,-.6)*0.)*(1.-bnd(p.z,13.6,15.8));
        // 扉の輪郭
        float d1=max(abs(p.z-14.6)-.45,abs(yy-.05)-.95), d2=max(abs(p.z+13.6)-.42,abs(yy-.05)-.92), d3=max(abs(p.z+1.7)-.3,abs(yy-.25)-.5);
        float door=1.-bnd(min(abs(d1),min(abs(d2),abs(d3))),.025,9.);
        // 操縦席の窓
        float ck=bnd(p.z,16.55,18.1)*bnd(yy-(p.z-16.5)*-.28,.28,.82)*step(abs(p.x),1.4);
        c=mix(c,vec3(.03,.035,.04),max(win,ck)); c*=1.-.6*door;
        gW=win; gR=mix(gR,.05,max(win,ck));
      } else if(P==1){ c=vec3(.6,.62,.64); gR=.42; gM=.35; }
      else if(P==2){ c=mix(c1,vec3(.75,.76,.78),bnd(p.z,4.,9.)); gM=.2; }
      else if(P==3){
        c=c1; vec2 q=vec2(p.z+16.6,p.y-${FC}-4.8); // 胴体より上に出た尾翼の、高さと翼弦の中央
        float r=length(q); c=mix(c,c2,bnd(r,-1.,1.25)); c=mix(c,vec3(.95),bnd(r,-1.,1.25)*bnd(q.y-.45*sin(q.x*2.2),-.25,.2));
      } else if(P==4){ c=vec3(.5,.5,.52); gR=.3; gM=.7; }
      else if(P==5){ c=vec3(.03); gR=.3; gM=.5; c+=vec3(.2)*step(length(p.xy-vec2(sign(p.x)*5.6,1.62)),.18); }
      else if(P==6){ c=vec3(.025); gR=.85; }
      else { c=c1; }
      diffuseColor.rgb=c;
    }`,
    rough: 'roughnessFactor=gR; metalnessFactor=gM;',
    emis: 'totalEmissiveRadiance+=gW*vec3(1.,.82,.58)*uNight*.9;',
  })
}

// ---- 吹き流し ----
function windsock(glow: GlowField) {
  const g = new THREE.Group(), pole = simpleMat(0xc8c8c4, 0.5, 0.4)
  const cone = new THREE.CylinderGeometry(0.16, 0.45, 3.6, 16, 10, true).rotateX(Math.PI / 2).translate(0, 0, 1.8)
  const mat = patch(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8, side: THREE.DoubleSide }), {
    key: 'sock', vertPars: 'varying float vZ;',
    vertPre: 'vZ=position.z; float k=position.z/3.6; transformed.y-=k*k*.8*(.6+.4*sin(uTime*.7)); transformed.x+=sin(uTime*2.3+k*4.)*.18*k;',
    fragPars: 'varying float vZ;',
    color: 'diffuseColor.rgb=mod(floor(vZ/.72),2.)<.5?vec3(.85,.22,.04):vec3(.86);',
  })
  for (const [wx, wz] of D.windsocks) {
    const y = height(wx, wz), ry = 2.2 // 東北東の風
    const p = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.09, 6.4, 8).translate(0, 3.2, 0), pole)
    p.position.set(wx, y, wz)
    const c = new THREE.Mesh(cone, mat)
    c.position.set(wx, y + 6.2, wz); c.rotation.y = ry
    g.add(p, c)
    glow.add(wx, y + 6.8, wz, 0xfff0d8, 1.6, 0.8, -1)
  }
  return g
}

// ---- 誘導路の交差部の隅切り ----
/** 誘導路の端が別の誘導路か滑走路に取り付く点ごとに、隣り合う枝の舗装の縁のあいだを円弧で埋める */
function fillets(pos: number[], st: number[], idx: number[]) {
  const nodes: { p: V2; d: { x: number; z: number; hw: number }[] }[] = []
  const unit = (x: number, z: number) => { const l = Math.hypot(x, z) || 1; return { x: x / l, z: z / l } }
  TAXIWAYS.forEach((t, i) => {
    for (const end of [0, 1]) {
      const p = end ? t[t.length - 1]! : t[0]!, q = end ? t[t.length - 2]! : t[1]!
      const d = [{ ...unit(q[0] - p[0], q[1] - p[1]), hw: 11.5 }]
      if (Math.abs(p[0]) < 3) d.push({ x: 0, z: 1, hw: 22.5 }, { x: 0, z: -1, hw: 22.5 })
      TAXIWAYS.forEach((o, j) => {
        if (j === i || lineDist(p[0], p[1], o) > 4) return
        const a = o[0]!, b = o[o.length - 1]!
        if (Math.hypot(p[0] - a[0], p[1] - a[1]) < 3) d.push({ ...unit(o[1]![0] - a[0], o[1]![1] - a[1]), hw: 11.5 })
        else if (Math.hypot(p[0] - b[0], p[1] - b[1]) < 3) { const c = o[o.length - 2]!; d.push({ ...unit(c[0] - b[0], c[1] - b[1]), hw: 11.5 }) }
        else {
          let k = 1
          for (let m = 2; m < o.length; m++) if (segDist(p[0], p[1], o[m - 1]!, o[m]!) < segDist(p[0], p[1], o[k - 1]!, o[k]!)) k = m
          const u = unit(o[k]![0] - o[k - 1]![0], o[k]![1] - o[k - 1]![1])
          d.push({ ...u, hw: 11.5 }, { x: -u.x, z: -u.z, hw: 11.5 })
        }
      })
      if (d.length > 1 && !APRONS.some(a => inside(a, p[0], p[1]))) nodes.push({ p, d })
    }
  })
  for (const { p, d } of nodes) {
    d.sort((a, b) => Math.atan2(a.z, a.x) - Math.atan2(b.z, b.x))
    d.forEach((a, n) => {
      const b = d[(n + 1) % d.length]!
      let th = Math.atan2(b.z, b.x) - Math.atan2(a.z, a.x)
      if (th <= 0) th += Math.PI * 2
      if (th < 0.35 || th > 2.6) return
      // 枝 a の b 側の縁と、枝 b の a 側の縁の交点 C
      const Ax = -a.z * a.hw, Az = a.x * a.hw, Bx = b.z * b.hw, Bz = -b.x * b.hw
      const det = -a.x * b.z + b.x * a.z, rx = Bx - Ax, rz = Bz - Az, s = (-rx * b.z + b.x * rz) / det
      const cx = p[0] + Ax + a.x * s, cz = p[1] + Az + a.z * s
      const r = a.hw > 20 || b.hw > 20 ? 30 : 22, k = Math.min(40, r / Math.tan(th / 2))
      // 円弧の中心は二等分線の上、C から r / sin(θ/2) の距離
      const bx = a.x + b.x, bz = a.z + b.z, bl = Math.hypot(bx, bz), R0 = (k * Math.tan(th / 2)) || r
      const ox = cx + (bx / bl) * Math.hypot(k, R0), oz = cz + (bz / bl) * Math.hypot(k, R0)
      const a1 = Math.atan2(cz + a.z * k - oz, cx + a.x * k - ox)
      let a2 = Math.atan2(cz + b.z * k - oz, cx + b.x * k - ox)
      if (a2 - a1 > Math.PI) a2 -= Math.PI * 2
      if (a1 - a2 > Math.PI) a2 += Math.PI * 2
      const base = pos.length / 3, N = 8
      pos.push(cx, 0.1, cz); st.push(0, 5)
      for (let m = 0; m <= N; m++) { const g = a1 + ((a2 - a1) * m) / N; pos.push(ox + Math.cos(g) * R0, 0.1, oz + Math.sin(g) * R0); st.push(0, 5) }
      for (let m = 0; m < N; m++) idx.push(base, base + 1 + m, base + 2 + m)
    })
  }
}

// ---- 発着する便: 南西から 04 に着陸し、空いている搭乗口に入って折り返し、04 から北東へ離陸する ----
interface Leg { p: V2[]; v0: number; v1: number; hold?: number; back?: boolean; alt?: (d: number, L: number) => number; pitch?: (d: number, L: number) => number; gear?: boolean; lit?: (d: number, L: number) => boolean; L: number; T: number; cum: number[] }
/** 折れ点を半径 r の円弧（2 次ベジェ）で丸める */
function rounded(p: V2[], r: number): V2[] {
  const o: V2[] = [p[0]!]
  for (let i = 1; i < p.length - 1; i++) {
    const [px, pz] = p[i]!, [ax, az] = p[i - 1]!, [bx, bz] = p[i + 1]!
    const l1 = Math.hypot(px - ax, pz - az), l2 = Math.hypot(bx - px, bz - pz)
    const ux = (px - ax) / l1, uz = (pz - az) / l1, vx = (bx - px) / l2, vz = (bz - pz) / l2
    const phi = Math.acos(Math.max(-1, Math.min(1, ux * vx + uz * vz))), k = Math.min(r * Math.tan(phi / 2), l1 * 0.45, l2 * 0.45)
    const s: V2 = [px - ux * k, pz - uz * k], e: V2 = [px + vx * k, pz + vz * k]
    for (let m = 0; m <= 8; m++) { const t = m / 8, a = (1 - t) ** 2, b = 2 * t * (1 - t), c = t * t; o.push([a * s[0] + b * px + c * e[0], a * s[1] + b * pz + c * e[1]]) }
  }
  o.push(p[p.length - 1]!)
  return o
}
/** 同じ経路を N 機が周期の 1/N ずつずらして回る。着陸と離陸が交互に、約 2 分半おきに起こる */
class Traffic {
  private legs: Leg[] = []
  private cycle = 0
  private readonly N = 3
  private gearOn: THREE.InstancedMesh; private gearOff: THREE.InstancedMesh
  readonly glow = new GlowField()
  private m = new THREE.Matrix4(); private q = new THREE.Matrix4(); private v = new THREE.Vector3()
  /** 灯火: 左翼端(赤)・右翼端(緑)・尾部(白)・衝突防止灯(赤の点滅)・閃光灯(白)×2・着陸灯×2 */
  private lights: [number, number, number][] = [[17.6, 3.75, -4.4], [-17.6, 3.75, -4.4], [0, FC + 1.0, -19.9], [0, FC + FR + 0.15, -2], [17.5, 3.8, -4.6], [-17.5, 3.8, -4.6], [3.6, 2.2, 3.6], [-3.6, 2.2, 3.6]]
  constructor(root: THREE.Group, mat: THREE.Material) {
    const F = (u: number, v: number): V2 => [v, u]
    const TD = HALF - 300, [nv, nu] = STANDS[1]!, park = F(nu, nv - 19.6)
    const leg = (p: V2[], v0: number, v1: number, o: Partial<Leg> = {}, r = 30) => {
      const q = rounded(p, r), cum = [0]
      for (let i = 1; i < q.length; i++) cum.push(cum[i - 1]! + Math.hypot(q[i]![0] - q[i - 1]![0], q[i]![1] - q[i - 1]![1]))
      const L = cum[cum.length - 1]!
      this.legs.push({ gear: true, ...o, p: q, v0, v1, L, cum, T: o.hold ?? (2 * L) / (v0 + v1) })
    }
    const glide = (d: number, L: number) => { const x = L - d; return x < 230 ? 12 * (x / 230) ** 1.6 : x * 0.0524 }
    leg([F(TD + 6500, 0), F(TD, 0)], 74, 68, { alt: glide, pitch: (d, L) => (L - d < 230 ? 0.045 + 0.035 * (1 - (L - d) / 230) : 0.045), lit: () => true })
    leg([F(TD, 0), F(-440, 0)], 68, 12, { pitch: d => Math.max(0, 0.08 * (1 - d / 140)), lit: d => d < 600 })
    leg([F(-440, 0), F(-497, 40), F(-496, 141), F(-480, 184), F(nu, 184), F(nu, 232)], 12, 7)
    leg([F(nu, 232), park], 7, 0.2)
    leg([park, park], 0, 0, { hold: 45 })
    leg([park, F(nu, 232), F(nu, 206), F(nu - 40, 206)], 2.2, 1.2, { back: true }, 22)
    leg([F(nu - 40, 206), F(740, 206), F(800, 178), F(969, 168), F(969, 70)], 3, 12)
    leg([F(969, 70), F(969, 20), F(935, 0), F(905, 0)], 12, 0.5, {}, 26)
    leg([F(905, 0), F(905, 0)], 0, 0, { hold: 12, lit: () => true })
    leg([F(905, 0), F(-170, 0)], 0.5, 76, { pitch: (d, L) => 0.13 * Math.max(0, Math.min(1, (d - (L - 160)) / 120)), lit: () => true })
    leg([F(-170, 0), F(-9000, 0)], 76, 105, { alt: d => 0.13 * (d - 150 * (1 - Math.exp(-d / 150))), pitch: () => 0.13, gear: false, lit: d => d < 2000 })
    this.legs[this.legs.length - 1]!.gear = undefined
    // 接地（1 区間目の終わり）から離陸（滑走の終わり）までを周期の半分にすると、
    // 3 機ずらしたとき 着陸 → 離陸 → 着陸 … がちょうど等間隔になる（のりばや誘導路でも重ならない）
    const at = (n: number) => this.legs.slice(0, n).reduce((a, l) => a + l.T, 0)
    this.cycle = Math.max(2 * (at(this.legs.length - 1) - at(1)), at(this.legs.length) + 40)
    const mk = (g: THREE.BufferGeometry) => {
      const im = instanced(g, mat, Array.from({ length: this.N }, () => new THREE.Matrix4()), true)
      for (let n = 0; n < this.N; n++) im.setColorAt(n, new THREE.Color(n / 2, 0, 0))
      im.frustumCulled = false
      im.receiveShadow = true
      root.add(im)
      return im
    }
    this.gearOn = mk(planeGeometry(true)); this.gearOff = mk(planeGeometry(true, false))
    const add = (c: number, s: number, p: number, b: number) => this.glow.add(0, -9000, 0, c, s, p, b)
    for (let n = 0; n < this.N; n++) {
      add(0xff2010, 1.4, 1.1, -1); add(0x20ff60, 1.4, 1.1, -1); add(0xffffff, 1.2, 0.9, -1); add(0xff2010, 2, 1.8, 2.4)
      add(0xffffff, 3.5, 3, 4); add(0xffffff, 3.5, 3, 4); add(0xfff6e8, 6, 3, 0); add(0xfff6e8, 6, 3, 0)
    }
    root.add(this.glow.build(true))
  }
  /** 発着する機体（脚を出した形・畳んだ形） */
  bodies() { return [this.gearOn, this.gearOff] }
  private zero = new THREE.Matrix4().makeScale(0, 0, 0)
  update(time: number) {
    const gp = this.glow.points.geometry.attributes.position as THREE.BufferAttribute
    for (let n = 0; n < this.N; n++) this.place(n, time + (n * this.cycle) / this.N, gp)
    this.gearOn.instanceMatrix.needsUpdate = this.gearOff.instanceMatrix.needsUpdate = true
    gp.needsUpdate = true
  }
  private place(n: number, time: number, gp: THREE.BufferAttribute) {
    let t = ((time % this.cycle) + this.cycle) % this.cycle, i = 0
    while (i < this.legs.length && t > this.legs[i]!.T) { t -= this.legs[i]!.T; i++ }
    const L0 = n * this.lights.length
    this.gearOn.setMatrixAt(n, this.zero); this.gearOff.setMatrixAt(n, this.zero)
    if (i >= this.legs.length) { for (let k = 0; k < this.lights.length; k++) gp.setXYZ(L0 + k, 0, -9000, 0); return }
    const g = this.legs[i]!, a = g.hold !== undefined ? 0 : (g.v1 - g.v0) / g.T, d = g.hold !== undefined ? 0 : Math.min(g.L, g.v0 * t + 0.5 * a * t * t)
    let k = 1
    while (k < g.cum.length - 1 && g.cum[k]! < d) k++
    const [ax, az] = g.p[k - 1]!, [bx, bz] = g.p[k]!, f = (d - g.cum[k - 1]!) / Math.max(1e-6, g.cum[k]! - g.cum[k - 1]!)
    const x = ax + (bx - ax) * f, z = az + (bz - az) * f
    let yaw = Math.atan2(bx - ax, bz - az)
    if (g.back) yaw += Math.PI
    if (g.hold !== undefined) { const pl = this.legs[i - 1]!, n = pl.p.length; yaw = Math.atan2(pl.p[n - 1]![0] - pl.p[n - 2]![0], pl.p[n - 1]![1] - pl.p[n - 2]![1]) + (pl.back ? Math.PI : 0) }
    const y = g.alt?.(d, g.L) ?? 0, pitch = g.pitch?.(d, g.L) ?? 0
    const w = wp(x, y, z)
    this.m.makeRotationY(yaw + TH).multiply(this.q.makeRotationX(-pitch)).setPosition(w)
    const gear = g.gear ?? (d < 450)
    ;(gear ? this.gearOn : this.gearOff).setMatrixAt(n, this.m)
    const lit = g.lit?.(d, g.L) ?? false
    this.lights.forEach(([lx, ly, lz], k) => {
      if (k >= 6 && !lit) { gp.setXYZ(L0 + k, 0, -9000, 0); return }
      this.v.set(lx, ly, lz).applyMatrix4(this.m)
      gp.setXYZ(L0 + k, this.v.x, this.v.y, this.v.z)
    })
  }
}

export function makeAirport(glow: GlowField) {
  const root = new THREE.Group(), field = new THREE.Group(), r = rng(2013)
  let planeMat!: THREE.Material
  field.position.set(A.x, A.y, A.z)
  field.rotation.y = TH
  root.add(field)
  const add = (g: THREE.BufferGeometry, m: THREE.Material, shadow = false, cast = false) => {
    const o = new THREE.Mesh(g, m)
    o.receiveShadow = shadow; o.castShadow = cast
    field.add(o)
    return o
  }

  // 舗装（下から エプロン・誘導路・滑走路 の順にわずかに持ち上げる）
  const L = HALF + STOP
  add(new THREE.PlaneGeometry(RW + 15, L * 2, 1, 40).rotateX(-Math.PI / 2).translate(0, 0.11, 0), runwayMaterial(), true)
  {
    const pos: number[] = [], st: number[] = [], idx: number[] = []
    TAXIWAYS.forEach((t, i) => ribbon(t, 16, 0.06 + i * 0.0015, pos, st, idx))
    fillets(pos, st, idx)
    add(flatGeo(pos, idx, { name: 'aST', data: st, size: 2 }), taxiMaterial(), true)
  }
  add(polyGeo(APRONS, 0.035), apronMaterial(), true)
  const lots = D.parking.map(p => local(p)).filter(p => p.every(([x, z]) => { const w = fromField(z, x); return Math.abs(height(w.x, w.z) - A.y) < 0.01 }))
  add(polyGeo(lots, 0.04), parkMaterial(), true)
  // 駐車場の車（白線の区画に合わせる）
  for (const p of lots) {
    const xs = p.map(q => q[0]), zs = p.map(q => q[1])
    for (let x = Math.ceil(Math.min(...xs) / 16) * 16; x < Math.max(...xs); x += 16) for (const o of [2.5, 13.5]) for (let z = Math.ceil(Math.min(...zs) / 2.5) * 2.5 + 1.25; z < Math.max(...zs); z += 2.5) {
      if (!inside(p, x + o, z) || !inside(p, x + o + 2.4, z) || !inside(p, x + o - 2.4, z) || r() < 0.35) continue
      const w = fromField(z, x + o)
      PARKED.push({ x: w.x, z: w.z, a: TH + (o < 8 ? -Math.PI / 2 : Math.PI / 2) })
    }
  }

  // ターミナル（国内線・国際線）と大屋根、柱、案内の文字
  const tm = terminalMaterial(), roofMat = patch(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.45, metalness: 0.3 }), {
    key: 'troof', vertPars: 'varying vec3 vL;', vertPre: 'vL=position;', fragPars: 'varying vec3 vL;',
    color: 'diffuseColor.rgb=vec3(.82,.83,.8)*(1.-.22*smoothstep(.06,.0,abs(fract(vL.z/.9)-.5)*.9))*(.92+.08*vn(vL.xz*.05));',
  })
  const posts: THREE.Matrix4[] = []
  TERMINALS.forEach((p, i) => {
    const H = TERM_H[i]!
    add(wallGeo(p, H), tm, true, true)
    add(polyGeo([p], H - 0.02), simpleMat(0x8e8c88, 0.9), false, false)
    const { g, x1, z0, z1 } = roofGeo(ROOFS[i]!, H)
    add(g, roofMat, true, true)
    // 張り出した屋根の先端の柱
    for (let z = z0 + 6; z < z1 - 3; z += 12) { const m = wp(x1 - 2.5, 0, z); posts.push(M4(m.x, m.y, m.z, 1, H + 1.2, 1)); collide(x1 - 2.5, z, 0.8, 0.8) }
  })
  root.add(instanced(new THREE.CylinderGeometry(0.4, 0.45, 1, 12).translate(0, 0.5, 0), simpleMat(0xd8d8d4, 0.45, 0.4), posts, true))
  {
    const land = Math.max(...TERMINALS[0]!.map(q => q[0])), sign = new THREE.Mesh(new THREE.PlaneGeometry(44, 5.5).rotateY(Math.PI / 2), patch(new THREE.MeshStandardMaterial({ color: 0x14305a, roughness: 0.6, transparent: true, alphaTest: 0.4, alphaMap: signTexture() }), {
      key: 'asign', emis: 'totalEmissiveRadiance+=vec3(1.,.96,.88)*smoothstep(.1,.4,uNight)*1.4;',
    }))
    sign.position.set(land + 0.35, 9.6, 478)
    field.add(sign)
  }

  // 管制塔
  {
    const [tx, tz] = TOWER, white = simpleMat(0xe2e1dc, 0.6), dark = simpleMat(0x30353a, 0.4, 0.6)
    const cab = patch(new THREE.MeshStandardMaterial({ color: 0x0a1416, roughness: 0.05, metalness: 0.4 }), { key: 'tcab', emis: 'totalEmissiveRadiance+=vec3(.25,.4,.35)*(.15+.85*uNight)*.6;' })
    const g = (geo: THREE.BufferGeometry, m: THREE.Material) => { const o = add(geo.translate(tx, 0, tz), m, true, true); return o }
    g(new THREE.CylinderGeometry(2.6, 3.1, 30, 20).translate(0, 15, 0), white)
    g(new THREE.CylinderGeometry(5.4, 3.4, 2.2, 8).translate(0, 29.4, 0), white)
    g(new THREE.CylinderGeometry(5.6, 4.8, 3.6, 8).translate(0, 32.3, 0), cab)
    g(new THREE.CylinderGeometry(6.2, 5.8, 0.9, 8).translate(0, 34.5, 0), white)
    g(new THREE.CylinderGeometry(0.06, 0.08, 5, 6).translate(0, 37.4, 0), dark)
    collide(tx, tz, 6, 6)
    const top = wp(tx, 39.9, tz)
    glow.add(top.x, top.y, top.z, 0xff2010, 1.8, 1.3, -1)
    // 飛行場灯台（白と緑を交互に）
    const b1 = wp(tx + 5.24, 35.2, tz), b2 = wp(tx - 5.24, 35.2, tz) // 位相が半周期ずれる間隔
    glow.add(b1.x, b1.y, b1.z, 0xffffff, 4, 2.4, 2.6); glow.add(b2.x, b2.y, b2.z, 0x30ff80, 4, 2.4, 2.6)
  }

  // 搭乗橋
  {
    const tube: THREE.BufferGeometry[] = [], leg: THREE.BufferGeometry[] = [], win: THREE.BufferGeometry[] = []
    const box = (to: THREE.BufferGeometry[], x: number, y: number, z: number, sx: number, sy: number, sz: number, ry = 0, rx = 0) =>
      to.push(new THREE.BoxGeometry(sx, sy, sz).applyMatrix4(new THREE.Matrix4().makeRotationY(ry).multiply(new THREE.Matrix4().makeRotationX(rx)).setPosition(x, y, z)))
    for (const b of BRIDGES) {
      const e = b[b.length - 1]!
      leg.push(new THREE.CylinderGeometry(2.3, 2.3, 7.4, 16).translate(b[1]![0], 3.7, b[1]![1]))
      collide(b[1]![0], b[1]![1], 4.2, 4.2)
      for (let k = 0; k < b.length - 1; k++) {
        const [ax, az] = b[k]!, [bx, bz] = b[k + 1]!, l = Math.hypot(bx - ax, bz - az), ry = Math.atan2(bx - ax, bz - az)
        const y0 = k ? 5.6 : 6.0, y1 = k ? 3.6 + (k === b.length - 2 ? 0 : 1) : 5.6, rx = -Math.atan2(y1 - y0, l)
        const mx = (ax + bx) / 2, mz = (az + bz) / 2, my = (y0 + y1) / 2 + 1.4
        box(tube, mx, my, mz, k ? 2.9 : 3.3, 2.8, l, ry, rx)
        box(win, mx, my + 0.25, mz, k ? 2.98 : 3.38, 0.9, l * 0.92, ry, rx)
        if (k === b.length - 2) {
          const lx = ax + (bx - ax) * 0.62, lz = az + (bz - az) * 0.62
          for (const s of [1, -1]) { const ox = Math.cos(ry) * 1.2 * s, oz = -Math.sin(ry) * 1.2 * s; box(leg, lx + ox, 2.1, lz + oz, 0.35, 4.2, 0.35); collide(lx + ox, lz + oz, 0.5, 0.5) }
          box(leg, lx, 0.45, lz, 3.4, 0.9, 1.6, ry)
          box(tube, e[0] + Math.sin(ry) * 0.8, 3.6 + 1.5, e[1] + Math.cos(ry) * 0.8, 4.0, 3.2, 3.2, ry + 0.25)
        }
      }
    }
    add(mergeGeometries(tube)!, simpleMat(0xb9bdc0, 0.5, 0.35), true, true)
    add(mergeGeometries(leg)!, simpleMat(0x6a6e72, 0.6, 0.5), true, true)
    add(mergeGeometries(win)!, patch(new THREE.MeshStandardMaterial({ color: 0x0c1418, roughness: 0.08, metalness: 0.3 }), { key: 'bwin', emis: 'totalEmissiveRadiance+=vec3(1.,.85,.6)*uNight*.5;' }))
  }

  // 旅客機: 3 番目以外の搭乗橋と、離れた駐機場に 1 機
  const planes: { x: number; z: number; ry: number; liv: number }[] = []
  STANDS.forEach(([x, z], i) => { if (i !== 1) planes.push({ x: x - 19.6, z, ry: Math.PI / 2, liv: [0, 1, 2, 1][i]! }) })
  planes.push({ x: 292, z: 655, ry: Math.PI / 2, liv: 1 })
  {
    const ms = planes.map(p => { const w = wp(p.x, 0, p.z); return M4(w.x, w.y, w.z, 1, 1, 1, p.ry + TH) })
    const mat = (planeMat = planeMaterial())
    for (const [geo, r0, r1, cast] of [[planeGeometry(true), 0, 700, true], [planeGeometry(false), 700, 6000, false]] as const) {
      const im = instanced(geo, mat, ms, cast)
      planes.forEach((p, i) => im.setColorAt(i, new THREE.Color(p.liv / 2, 0, 0)))
      im.receiveShadow = true
      cullers.add(im, r1, false, r0)
      root.add(im)
    }
    planes.forEach((p, i) => {
      const m = ms[i]!, at = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z).applyMatrix4(m)
      const red = at(17.6, 3.75, -4.4), green = at(-17.6, 3.75, -4.4), tail = at(0, FC + 1.0, -19.9)
      glow.add(red.x, red.y, red.z, 0xff2010, 1.2, 1, -1); glow.add(green.x, green.y, green.z, 0x20ff60, 1.2, 1, -1); glow.add(tail.x, tail.y, tail.z, 0xffffff, 1, 0.8, -1)
      if (i === 0) { const b = at(0, FC + FR + 0.15, -2); glow.add(b.x, b.y, b.z, 0xff2010, 1.6, 1.6, 2.2) }
      // 胴体・主翼の付け根・エンジンの当たり判定
      const c = at(0, 0, 0), e1 = at(5.6, 0, 2.2), e2 = at(-5.6, 0, 2.2)
      addCollider(c.x, c.z, 4, 39, p.ry + TH); addCollider(e1.x, e1.z, 2.2, 4.4, p.ry + TH); addCollider(e2.x, e2.z, 2.2, 4.4, p.ry + TH)
    })
  }

  // ---- 灯火 ----
  const fix: THREE.Matrix4[] = [], poles: THREE.Matrix4[] = []
  const lamp = (x: number, y: number, z: number, color: number, size: number, power: number, blink = -1, post = true) => {
    const w = wp(x, y, z)
    glow.add(w.x, w.y, w.z, color, size, power, blink)
    if (post) fix.push(M4(w.x, w.y - 0.35, w.z, 1, 1, 1))
  }
  // 滑走路灯（縁・中心線）、末端灯と終端灯
  for (let z = -HALF; z <= HALF + 0.1; z += 60) for (const s of [1, -1]) lamp(s * 24, 0.45, z, 0xfff4e0, 5, 1.6)
  for (let z = -HALF + 15; z < HALF; z += 30) lamp(0, 0.14, z, 0xfff4e0, 2.6, 0.9, -1, false)
  for (const e of [1, -1]) for (let x = -21; x <= 21; x += 3) { lamp(x, 0.3, e * HALF, 0x30ff70, 4, 1.5); lamp(x, 0.3, e * L, 0xff2a10, 3.6, 1.3) }
  // 進入角指示灯（着陸する側から見て左）
  for (const e of [1, -1]) for (let k = 0; k < 4; k++) lamp(-e * (37 + k * 9), 0.9, e * (HALF - 300), k < 2 ? 0xffffff : 0xff2010, 6, 2)
  // 進入灯: 中心線のバーと 300 m の横バー、閃光灯（滑走路へ向かって流れる）
  for (const e of [1, -1]) {
    const gap = e > 0 ? 30 : 27.85
    for (let d = 60; d <= 900; d += gap) {
      const z = e * (HALF + d), w = wp(0, 0, z)
      if (coast(w.x, w.z) < -2) continue
      const gy = height(w.x, w.z) - A.y, y = Math.max(0.6, gy + 0.6)
      const bar = d > 280 && d < 320 ? 15 : 2
      for (let x = -bar; x <= bar; x += bar > 2 ? 1.5 : 1) lamp(x, y, z, 0xfff0d0, 3.4, 1.2, -1, false)
      const pw = wp(0, gy, z)
      poles.push(M4(pw.x, pw.y, pw.z, 0.16, y - gy, 0.16), M4(pw.x, A.y + y - 0.12, pw.z, bar * 2 + 0.4, 0.12, 0.14, TH))
      if (d > 320) { const f = wp(0, y + 0.25, z); glow.add(f.x, f.y, f.z, 0xffffff, 7, 3, 12) }
    }
  }
  // 誘導路灯（青）。滑走路・エプロン・ほかの誘導路の舗装の中には置かない
  TAXIWAYS.forEach((t, i) => {
    let carry = 15
    for (let k = 1; k < t.length; k++) {
      const [ax, az] = t[k - 1]!, [bx, bz] = t[k]!, l = Math.hypot(bx - ax, bz - az), ux = (bx - ax) / l, uz = (bz - az) / l
      for (let d = carry; d < l; d += 30) for (const s of [1, -1]) {
        const x = ax + ux * d - uz * 12.5 * s, z = az + uz * d + ux * 12.5 * s
        if (Math.abs(x) < 36 || APRONS.some(p => inside(p, x, z)) || TAXIWAYS.some((o, j) => j !== i && lineDist(x, z, o) < 12)) continue
        lamp(x, 0.35, z, 0x2050ff, 3.4, 1.8)
      }
      carry = 30 - ((l - carry) % 30)
    }
  })
  const fx = instanced(new THREE.CylinderGeometry(0.07, 0.09, 0.4, 6).translate(0, 0.2, 0), simpleMat(0xd8c060, 0.6), fix, false)
  cullers.add(fx, 260)
  root.add(fx, instanced(new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), simpleMat(0x8a8c88, 0.7, 0.3), poles, false))
  // 照明塔
  const masts: THREE.Matrix4[] = [], heads: THREE.Matrix4[] = []
  for (const [x, z] of MASTS) {
    const w = wp(x, 0, z)
    masts.push(M4(w.x, w.y, w.z, 0.5, 24, 0.5))
    const h = wp(x, 23.2, z)
    heads.push(M4(h.x, h.y, h.z, 1, 1, 1, TH))
    collide(x, z, 0.8, 0.8)
    for (const o of [-1.2, 0, 1.2]) { const g = wp(x, 23.6, z + o); glow.add(g.x, g.y, g.z, 0xffe0b0, 6, 1.8, -1) }
  }
  root.add(instanced(new THREE.CylinderGeometry(0.5, 0.7, 1, 10).translate(0, 0.5, 0), simpleMat(0x9a9c98, 0.6, 0.4), masts, true),
    instanced(new THREE.BoxGeometry(1.2, 1.5, 4.2).translate(0, 0.75, 0), simpleMat(0x6c6e70, 0.5, 0.5), heads, true))
  root.add(windsock(glow))
  // 屋上の障害灯
  for (const [x, z] of [[389, 372], [446, 372], [389, 584], [446, 584]] as const) lamp(x, TERM_H[0]! + 3.6, z, 0xff2010, 1.2, 1, -1, false)
  const traffic = new Traffic(root, planeMat)
  return Object.assign(root, { traffic, update: (time: number) => traffic.update(time) })
}

const VIEW_AT = fromField(596, 292), VIEW_DIR = (() => { const a = fromField(530, 335), b = VIEW_AT; return Math.atan2(-(a.x - b.x), -(a.z - b.z)) })()
/** 早見のための視点（エプロンから駐機中の機体とターミナル） */
export const AIRPORT_VIEW = { x: VIEW_AT.x, z: VIEW_AT.z, yaw: VIEW_DIR }
