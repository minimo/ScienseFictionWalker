import * as THREE from 'three'
import { RG } from './roads'
import { SCREEN, SCREEN_GLSL, SSR_GLSL } from './screen'
import { SURFACE_VERT, SURFACE_VERT_PARS, Surface, surfaceFragPars } from './surface'
import { LAMP, SHORE_GLSL } from './world'

// ---- 時間帯・天候プリセット ----
export interface Preset {
  name: string
  sun: [number, number, number]
  sunCol: number; sunI: number
  zenith: number; mid: number; horizon: number; sunside: number
  fog: number; mist: number
  cloud: number; cloudLit: number; cloudDark: number
  night: number; env: number; exposure: number
  sea: number
}
export const PRESETS: Record<string, Preset> = {
  blue: {
    name: 'ブルーアワー', sun: [0.86, 0.1, 0.5], sunCol: 0xffb48c, sunI: 0.75,
    zenith: 0x364a70, mid: 0x62739a, horizon: 0x7f86a0, sunside: 0xc2948c,
    fog: 0.00015, mist: 0.001, cloud: 0.25, cloudLit: 0xa08fa6, cloudDark: 0x4e5f88,
    night: 1, env: 0.5, exposure: 0.82, sea: 0x0c1a2a,
  },
  dusk: {
    name: '薄暮', sun: [0.72, 0.17, 0.66], sunCol: 0xffab78, sunI: 2.9,
    zenith: 0x6f7789, mid: 0x9d948f, horizon: 0x8087a0, sunside: 0xd9a685,
    fog: 0.00019, mist: 0.0012, cloud: 0.28, cloudLit: 0xc7aa9c, cloudDark: 0x81808c,
    night: 0.85, env: 0.85, exposure: 0.86, sea: 0x1a2a3c,
  },
  fog: {
    name: '海霧', sun: [0.55, 0.3, -0.75], sunCol: 0xe6efee, sunI: 0.8,
    zenith: 0x58798f, mid: 0x7d9fb0, horizon: 0x7296a9, sunside: 0xc2d2d2,
    fog: 0.00032, mist: 0.0018, cloud: 0.8, cloudLit: 0xc6d6d8, cloudDark: 0x56788d,
    night: 0.8, env: 0.65, exposure: 0.9, sea: 0x2b4648,
  },
  golden: {
    name: '黄金時', sun: [0.68, 0.24, 0.68], sunCol: 0xffc48c, sunI: 4.2,
    zenith: 0x7788a2, mid: 0xb3a598, horizon: 0xb49c8a, sunside: 0xf0bd8a,
    fog: 0.00018, mist: 0.0009, cloud: 0.38, cloudLit: 0xf2cfae, cloudDark: 0x9a8f90,
    night: 0.55, env: 0.75, exposure: 0.84, sea: 0x28363c,
  },
  noon: {
    name: '真昼', sun: [0.35, 0.82, -0.45], sunCol: 0xfff2dc, sunI: 4.6,
    zenith: 0x2f6fb4, mid: 0x7fb0d6, horizon: 0xa9c9dc, sunside: 0xd2e0e4,
    fog: 0.00007, mist: 0.0002, cloud: 0.3, cloudLit: 0xffffff, cloudDark: 0x9fb4c6,
    night: 0.05, env: 0.85, exposure: 0.72, sea: 0x0c3a58,
  },
  sunset: {
    name: '落日', sun: [0.815, 0.085, -0.58], sunCol: 0xff9a58, sunI: 3.2,
    zenith: 0x7fa0b4, mid: 0xb9c3bc, horizon: 0xd8ab84, sunside: 0xffb565,
    fog: 0.00013, mist: 0.0005, cloud: 0.3, cloudLit: 0xffd9ae, cloudDark: 0x93a0a8,
    night: 0.75, env: 0.6, exposure: 0.84, sea: 0x24404c,
  },
}

// ---- 全マテリアル共通の uniform ----
const c = () => new THREE.Color()
export const U = {
  uTime: { value: 0 }, uSunDir: { value: new THREE.Vector3(0, 1, 0) }, uSunCol: { value: c() },
  uZenith: { value: c() }, uMid: { value: c() }, uHorizon: { value: c() }, uSunside: { value: c() },
  uFog: { value: 0 }, uMist: { value: 0 }, uNight: { value: 1 },
  uCloud: { value: 0 }, uCloudLit: { value: c() }, uCloudDark: { value: c() }, uSea: { value: c() },
  uNoise: { value: null as THREE.Texture | null },
  /** 海岸線までの符号付き距離 */
  uCoast: { value: null as THREE.Texture | null },
  uCoastK: { value: null as THREE.Texture | null },
  uTake: { value: null as THREE.Texture | null },
  uPort: { value: null as THREE.Texture | null },
  /** 道路の格子・線分（roads.ts）と、街灯の位置 */
  uRoadG: { value: null as THREE.Texture | null }, uRoadL: { value: null as THREE.Texture | null }, uLamp: { value: null as THREE.Texture | null },
  uRefl: { value: null as THREE.Texture | null },
  uReflMat: { value: new THREE.Matrix4() }, uReflY: { value: 4 },
  uPxH: { value: 800 },
  /** 周回中に眼下の地表が進んだ距離（ワールド XZ） */
  uOrb: { value: new THREE.Vector2() },
  /** 陸の形（scripts/build-earth.py）。海岸線までの符号付き距離を正距円筒図法で持つ */
  uLand: { value: null as THREE.Texture | null },
  /** 原点の真上を +Y とする向きを、地球の中心から見た向き（X = 経度 0、Z = 北極）に移す。周回で回った分も含む */
  uGeo: { value: new THREE.Matrix3() },
  /** 逆転深度バッファ使用時 1 */
  uRevZ: { value: 0 },
  /** 法線と粗さのタイル（surface.ts） */
  uDet: { value: null as THREE.Texture | null },
  /** 環境光用の HDR 環境を描いている間 1（太陽の円盤は直達光で入れるので描かない） */
  uEnvPass: { value: 0 },
  /** 地面や海が下から照り返す光（環境の下半分の色） */
  uGround: { value: c() },
  ...SCREEN,
}

export const NOISE_GLSL = /* glsl */ `
float h11(float p){ p=fract(p*.1031); p*=p+33.33; p*=p+p; return fract(p); }
float h21(vec2 p){ vec3 q=fract(vec3(p.xyx)*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
vec2 h22(vec2 p){ vec3 q=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973)); q+=dot(q,q.yzx+33.33); return fract((q.xx+q.yz)*q.zy); }
float vn(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x),f.y); }
float fbm2(vec2 p){ float s=0.,a=.5; for(int i=0;i<5;i++){ s+=a*vn(p); p=mat2(1.6,1.2,-1.2,1.6)*p+7.1; a*=.5; } return s; }
`

export const ATMOS_GLSL = /* glsl */ `
uniform float uTime,uFog,uMist,uNight; uniform vec2 uOrb; uniform sampler2D uLand; uniform mat3 uGeo; uniform vec3 uSunDir,uSunCol,uZenith,uMid,uHorizon,uSunside;
vec3 skyBase(vec3 d){
  float h=max(d.y,0.);
  float az=dot(normalize(d.xz+1e-5),normalize(uSunDir.xz))*.5+.5;
  float low=exp(-h*5.5);
  vec3 col=mix(uMid,uZenith,1.-exp(-h*1.7));
  col=mix(col,mix(uHorizon,uSunside,az*az*az),low);
  float m=max(dot(d,uSunDir),0.);
  col+=uSunCol*(pow(m,6.)*.07+pow(m,48.)*.16)*exp(-h*1.2);
  return col;
}
// planet() が最後に見た点の陸らしさと、霞と雲を掛ける前の陸の色
float gLand; vec3 gLandCol;
// 高空から見た地球（半径 6371km の球）。当たらなければ a=0。陸と海の形は実際の地球に合わせる
vec4 planet(vec3 d){
  gLand=0.;
  float h=max(cameraPosition.y,1.), b=-(6371000.+h)*d.y, c=h*(12742000.+h), q=b*b-c;
  if(b<=0.||q<=0.) return vec4(0.);
  float s=sqrt(q), t=c/(b+s), mu=s/6371000.; // mu: 地表での視線の立ち具合
  vec2 p=cameraPosition.xz+d.xz*t+uOrb;
  float px=t/max(mu,.03)*.0012; // 1 画素の大きさ。細かい模様は遠くで均す
  float w=vn(p*.0000042+7.)*.5+vn(p*.000013)*.3+vn(p*.00005+3.)*.2;
  float cl=fbm2(p*.0000085+vec2(fbm2(p*.0000031),fbm2(p*.0000047+9.))*2.4);
  float fine=mix(vn(p*.00022)*.6+vn(p*.0007)*.4,.5,smoothstep(800.,6000.,px));
  float cloud=smoothstep(.50,.82,cl+.22*(fine-.5));
  // 見えている点の緯度・経度。球の中心から見た向きを、カメラの真下から原点の真下へ戻してから地球の向きに移す
  vec3 n=normalize(vec3(d.x*t,6371000.+h+d.y*t,d.z*t));
  float sl=length(cameraPosition.xz);
  if(sl>1.){ vec3 ax=vec3(cameraPosition.z,0.,-cameraPosition.x)/sl; float th=sl/6371000.; n=n*cos(th)+cross(ax,n)*sin(th)+ax*dot(ax,n)*(1.-cos(th)); }
  vec3 e=uGeo*n;
  float lat=asin(clamp(e.z,-1.,1.));
  // 経度の継ぎ目で微分が跳ばないよう、詳細度は画素の大きさから決める（1 画素 = 南北 4.9 km）
  float sd=(textureLod(uLand,vec2(atan(e.y,e.x)/6.2831853+.5,.5+lat/3.1415927),log2(max(px/4890.,1.))).r*255.-128.)*500.;
  sd+=(fine-.5)*3000.+(w-.5)*5000.;
  float land=smoothstep(-px-400.,px+400.,sd);
  float ice=smoothstep(64.,76.,abs(lat)*57.29578)*land; // 南極と北極圏の氷
  vec3 amb=mix(uMid,uHorizon,.5)+uSunCol*.18*max(uSunDir.y+.25,0.);
  gLand=land; gLandCol=amb*mix(mix(vec3(.16,.21,.11),vec3(.38,.31,.21),fine),vec3(.8,.84,.88)*(.9+.15*fine),ice*.9);
  vec3 col=mix(amb*vec3(.05,.13,.24),gLandCol,land);
  col=mix(col,amb*(.95+.25*fine),cloud*.88);
  // 縁の霞: 低い高度では地上から見る地平線の色、高くなるほど大気の青
  vec3 hz=mix(skyBase(normalize(vec3(d.x,.02,d.z)))/1.15,mix(uZenith,vec3(.35,.6,1.)*dot(uMid,vec3(.4)),.5),smoothstep(15000.,60000.,h));
  col=mix(hz*1.15,col,exp(-.16/max(mu,.02)));
  return vec4(col,1.);
}
// 両端の密度の差で積分する（exp(+大) を作らないので、高高度から見下ろしても発散しない）
float fogOD(vec3 c,vec3 d,float L,float a,float b){
  float k=b*d.y, e0=exp(-b*max(c.y,0.)), e1=exp(-b*max(c.y+d.y*L,0.));
  return a*(abs(k*L)<1e-2 ? e0*L : max((e0-e1)/k,0.));
}
// 高度減衰フォグ + 海面の靄。遠景は空の色に溶ける
vec3 fogExt(vec3 wp,out vec3 ins){
  vec3 v=wp-cameraPosition; float L=length(v); vec3 d=v/max(L,1e-3);
  float n=.45+1.1*vn(wp.xz*.0022+uTime*.006)*(.6+.8*vn(wp.xz*.009+wp.y*.01-uTime*.01));
  // 数 km 先の巨船が消えないよう、距離に対する減衰は徐々に飽和させる
  float od=fogOD(cameraPosition,d,L,uFog,1./900.)/(1.+L/8000.)+fogOD(cameraPosition,d,L,uMist,1./34.)*n*smoothstep(60.,900.,L)/(1.+L/2200.);
  if(max(wp.y,cameraPosition.y)>620.&&L>300.){ // 低い雲の層。巨船の上部が霞む
    float a=clamp(wp.y,620.,1500.)-clamp(cameraPosition.y,620.,1500.); // 層の中を通る長さ。真横の視線では層の内側にいる限り全長が雲の中
    float s=abs(d.y)>.001 ? a/d.y : (cameraPosition.y>620.&&cameraPosition.y<1500. ? L : 0.); vec2 m=wp.xz-d.xz*s*.5;
    float k=vn(m*.0005+uTime*.003)*.75+vn(m*.0017-uTime*.004)*.25;
    od+=.0008*s/(1.+s/1600.)*smoothstep(.38,.8,k)*smoothstep(300.,1200.,L)
      *(1.-smoothstep(1050.,1500.,min(wp.y,cameraPosition.y)))*smoothstep(620.,900.,max(wp.y,cameraPosition.y))*mix(1.,.12,smoothstep(2500.,6000.,cameraPosition.y)); // 高空からは島が見えるよう薄くし、 層の上下端をぼかす
  }
  ins=skyBase(normalize(vec3(d.x,max(d.y,0.)*.6+.015,d.z)));
  // 地上から見た、遠ざかる船は空に溶ける。高空からは、遠い地形を地球の色に溶かす
  if(L>60000.) od+=8.*smoothstep(60000.,170000.,L)*(1.-smoothstep(18000.,30000.,cameraPosition.y));
  if(L>130000.&&cameraPosition.y>18000.){ vec4 pl=planet(d); float k=smoothstep(130000.,260000.,L)*pl.a; ins=mix(ins,pl.rgb,k); od+=9.*k; }
  return exp(-od*vec3(.86,1.,1.14));
}
`

// 海岸通りの街灯は規則配置なので解析的に、街なかの街灯は格子テクスチャから、最寄りだけ評価する
const LAMP_GLSL = /* glsl */ `
${SHORE_GLSL}
vec3 lampAt(vec3 p,vec3 n,vec3 l){ vec3 v=l-p; float d2=dot(v,v); v/=sqrt(d2);
  return vec3(1.,.66,.36)*(max(dot(n,v),0.)*.8+.2)*smoothstep(-.1,.75,v.y)*230./(d2+18.)*smoothstep(900.,300.,d2); }
uniform sampler2D uLamp;
vec3 lampLight(vec3 p,vec3 n){
  vec3 s=vec3(0.);
  if(inTown(p.x)>.5&&p.y<15.){
    float d=p.z-shoreZ(p.x); if(d<-40.) return s;
    if(d<46.){ float k=floor(p.x/${LAMP}.)*${LAMP}.; vec3 q=vec3(p.x,p.y,d); s+=lampAt(q,n,vec3(k,12.6,16.5)); s+=lampAt(q,n,vec3(k+${LAMP}.,12.6,16.5)); }
  }
  ivec2 b=ivec2(floor((p.xz-vec2(${RG.x0}.,${RG.z0}.))/${RG.s}.-.5));
  if(b.x<0||b.y<0||b.x>=${RG.w - 1}||b.y>=${RG.h - 1}) return s*uNight;
  for(int i=0;i<4;i++){
    ivec2 c=b+ivec2(i%2,i/2); vec4 l=texelFetch(uLamp,c,0); if(l.a<.5) continue;
    vec3 w=vec3(vec2(c).x*${RG.s}.+${RG.x0}.+l.x,l.y,vec2(c).y*${RG.s}.+${RG.z0}.+l.z); vec2 h=w.xz-p.xz;
    s+=lampAt(p,n,w)*smoothstep(260.,90.,dot(h,h)); // 参照する 2×2 格子の外へ光がはみ出さない範囲に絞る
  }
  return s*uNight;
}`

export const REFL_GLSL = /* glsl */ `
uniform sampler2D uRefl; uniform mat4 uReflMat; uniform float uReflY;
// 単一の平面反射を海面と濡れた路面で共用する（視線と基準面の交点へ投影し直す）
vec3 planar(vec3 wp,vec2 off,float stretch){
  vec3 C=cameraPosition; vec3 p=C+(wp-C)*((C.y-uReflY)/max(C.y-wp.y,.01));
  vec4 q=uReflMat*vec4(p,1.); vec2 uv=q.xy/q.w+off;
  // ぼかしの取り方のずらしは地面の位置で決める（画面の画素や時刻で決めると、見回すたびに模様が床の上を這ってちらつく）
  vec3 s=vec3(0.); float j=fract(52.98*fract(dot(floor(wp.xz*48.),vec2(.06711,.005837))));
  for(int i=0;i<8;i++){ float f=(float(i)+j)/8.-.5; s+=min(texture2D(uRefl,clamp(uv+vec2(f*stretch*.12,f*stretch),.002,.998)).rgb,vec3(9.)); }
  return s/8.;
}`

export interface PatchOpt {
  key: string
  uniforms?: Record<string, THREE.IUniform>
  vertPars?: string; vertPre?: string; vert?: string
  fragPars?: string; color?: string; rough?: string; normal?: string; emis?: string
  /** 直達光に掛ける GLSL 式 */
  direct?: string
  /** 影の範囲（影の地図）の縁に近づくほど、本物の影を平均の当たり具合 SHADOW_EDGE.x へ寄せる（植物用）。
   *  範囲の外の木だけが日なたになって白っぽく浮くのを防ぐ */
  shadowEdge?: boolean
  lamps?: boolean; refl?: boolean; additive?: boolean
  /** 表面の細部を重ねない所を 1 にする GLSL 式（壁の材質の中のガラスなど） */
  plain?: string
  /** 表面の細部（法線と粗さのタイル）の種類。省くと材質から決め、false なら重ねない */
  surface?: Surface | false
}

/** 表面の細部を重ねない材質: 透けるもの、葉の板、草、人（人は服と肌の法線マップを自前で持つ） */
const PLAIN = /^(grass|people|human|tkadanl|tkbloom|canopy|leaf2)/
/** 木と樹皮 */
const WOOD = /^(bark|tkhouse|hpdeck|room)/
function surfaceOf(m: THREE.Material, o: PatchOpt): Surface | false {
  const s = m as THREE.MeshStandardMaterial
  if (!s.isMeshStandardMaterial) return false
  if (o.surface !== undefined) return o.surface
  if (m.transparent || o.shadowEdge || PLAIN.test(o.key) || (m.alphaTest > 0 && o.key !== 'car2') || o.key === 'hpwater') return false
  if (WOOD.test(o.key)) return Surface.Organic
  // 色が一様な材質は塗装・樹脂・金属とみなして滑らかに、模様を描いている粗い面（壁・舗装・地面・石）は砂目にする
  return s.metalness > 0.15 || s.roughness <= 0.5 || !o.color ? Surface.Metal : Surface.Mineral
}
/** 画面内反射を使うか。平面反射を持つ面と植物・人は使わない（粗い面では計算の前に抜ける） */
const glossy = (m: THREE.Material, o: PatchOpt) => {
  const s = m as THREE.MeshStandardMaterial
  return !!s.isMeshStandardMaterial && !o.refl && !o.shadowEdge && !PLAIN.test(o.key) && (!!o.rough || s.roughness < 0.46)
}

/** 影の範囲の外での植物の平均の当たり具合（x）と、縁から寄せ始める幅（y、影の地図の 0〜1 座標） */
const G = globalThis as unknown as { __shadowEdge?: { value: THREE.Vector2 } }
export const SHADOW_EDGE = (import.meta.dev && G.__shadowEdge) || { value: new THREE.Vector2(0.85, 0.2) }
if (import.meta.dev) G.__shadowEdge = SHADOW_EDGE

/** 標準マテリアルに大気・街灯・任意の GLSL を注入する */
export function patch<T extends THREE.Material>(mat: T, o: PatchOpt): T {
  const std = (mat as unknown as THREE.MeshStandardMaterial).isMeshStandardMaterial === true
  mat.onBeforeCompile = (s) => {
    const surf = surfaceOf(mat, o), shiny = glossy(mat, o)
    Object.assign(s.uniforms, U, o.uniforms || {}, o.shadowEdge ? { uShadowEdge: SHADOW_EDGE } : {})
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vWP; uniform float uTime; ${surf !== false ? SURFACE_VERT_PARS : ''}${o.vertPars || ''}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${surf !== false ? SURFACE_VERT : ''}${o.vertPre || ''}`)
      .replace('#include <project_vertex>', `#include <project_vertex>
        { vec4 w4=vec4(transformed,1.);
        #ifdef USE_INSTANCING
          w4=instanceMatrix*w4;
        #endif
        vWP=(modelMatrix*w4).xyz; }
        ${o.vert || ''}`)
    let f = s.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vWP; ${NOISE_GLSL}${ATMOS_GLSL}${std ? SCREEN_GLSL : ''}${shiny ? SSR_GLSL : ''}${o.lamps ? LAMP_GLSL : ''}${o.refl ? REFL_GLSL : ''}${o.fragPars || ''}`)
      .replace('#include <normal_pars_fragment>', `#include <normal_pars_fragment>\n${surf !== false ? surfaceFragPars(surf) : ''}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${o.color || ''}`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>\n${o.rough || ''}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${o.normal || ''}\n${surf === false ? '' : o.plain
        ? `{ vec3 n0=normal,c0=diffuseColor.rgb; float r0=roughnessFactor,k0=${o.plain}; surfaceDetail(normal,roughnessFactor,diffuseColor.rgb,faceDirection); normal=normalize(mix(normal,n0,k0)); roughnessFactor=mix(roughnessFactor,r0,k0); diffuseColor.rgb=mix(diffuseColor.rgb,c0,k0); }`
        : 'surfaceDetail(normal,roughnessFactor,diffuseColor.rgb,faceDirection);'}\n${std ? 'vec2 gOcc=screenOcc(-vViewPosition);' : ''}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        ${o.lamps ? `totalEmissiveRadiance+=diffuseColor.rgb*lampLight(vWP,inverseTransformDirection(normal,viewMatrix))${std ? '*mix(1.,gOcc.x,.75)' : ''};` : ''}
        ${o.emis || ''}`)
      .replace('#include <fog_fragment>', o.additive
        ? '{ vec3 ins; gl_FragColor.rgb*=fogExt(vWP,ins); }'
        : '{ vec3 ins; vec3 ex=fogExt(vWP,ins); gl_FragColor.rgb=gl_FragColor.rgb*ex+ins*(1.-ex); }')
    if (std) {
      // 直達光: 材質ごとの陰（船の自己影など）と、画面から求めた接触影を掛ける
      const info = 'getDirectionalLightInfo( directionalLight, directLight );'
      let c = THREE.ShaderChunk.lights_fragment_begin.replace(info, `${info} directLight.color*=gOcc.y;${o.direct ? ` directLight.color*=${o.direct};` : ''}`)
      if (o.shadowEdge) {
        const line = 'directLight.color *= ( directLight.visible && receiveShadow ) ? getShadow( directionalShadowMap[ i ], directionalLightShadow.shadowMapSize, directionalLightShadow.shadowIntensity, directionalLightShadow.shadowBias, directionalLightShadow.shadowRadius, vDirectionalShadowCoord[ i ] ) : 1.0;'
        if (!c.includes(line)) console.warn('shadowEdge: three の影の式が見つからない')
        c = c.replace(line, `{ float sh=( directLight.visible && receiveShadow ) ? getShadow( directionalShadowMap[ i ], directionalLightShadow.shadowMapSize, directionalLightShadow.shadowIntensity, directionalLightShadow.shadowBias, directionalLightShadow.shadowRadius, vDirectionalShadowCoord[ i ] ) : 1.0;
          vec2 q=vDirectionalShadowCoord[ i ].xy/vDirectionalShadowCoord[ i ].w; float e=min(min(q.x,1.-q.x),min(q.y,1.-q.y));
          directLight.color*=mix(uShadowEdge.x,sh,smoothstep(0.,uShadowEdge.y,e)); }`)
        f = f.replace('#include <common>', '#include <common>\nuniform vec2 uShadowEdge;')
      }
      f = f.replace('#include <lights_fragment_begin>', c)
      // 鏡面の環境光: 画面内で当たればその色、当たらなければ環境（HDR）の反射
      if (shiny) {
        const ibl = 'radiance += getIBLRadiance( geometryViewDir, geometryNormal, material.roughness );'
        const maps = THREE.ShaderChunk.lights_fragment_maps
        if (!maps.includes(ibl)) console.warn('ssr: three の環境反射の式が見つからない')
        f = f.replace('#include <lights_fragment_maps>', maps.replace(ibl, `${ibl} { vec4 sr=ssr(-vViewPosition,reflect(-geometryViewDir,geometryNormal),material.roughness); radiance=mix(radiance,sr.rgb,sr.a); }`))
      }
      f = f.replace('#include <aomap_fragment>', `#include <aomap_fragment>
        reflectedLight.indirectDiffuse*=aoBounce(gOcc.x,material.diffuseColor);
        reflectedLight.indirectSpecular*=computeSpecularOcclusion(saturate(dot(geometryNormal,geometryViewDir)),gOcc.x,material.roughness);`)
    }
    s.fragmentShader = f
  }
  mat.customProgramCacheKey = () => `${o.key}|${surfaceOf(mat, o)}${glossy(mat, o) ? 's' : ''}`
  return mat
}

/** 継ぎ目のないノイズ: RG=法線, B=高さ, A=別オクターブ */
export function makeNoiseTexture(size = 512) {
  const hash = (x: number, y: number, s: number) => {
    let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(s, 1442695041)
    n = Math.imul(n ^ (n >>> 13), 1274126177)
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296
  }
  const tile = (x: number, y: number, per: number, s: number) => {
    const X = (x / size) * per, Y = (y / size) * per
    const ix = Math.floor(X), iy = Math.floor(Y)
    let fx = X - ix, fy = Y - iy
    fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy)
    const a = hash(ix % per, iy % per, s), b = hash((ix + 1) % per, iy % per, s)
    const e = hash(ix % per, (iy + 1) % per, s), d = hash((ix + 1) % per, (iy + 1) % per, s)
    return a + (b - a) * fx + (e - a) * fy + (a - b - e + d) * fx * fy
  }
  const H = new Float32Array(size * size), G = new Float32Array(size * size)
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let v = 0, w = 0, a = 0.5
    for (let o = 0, p = 6; o < 6; o++, p *= 2) {
      v += a * (1 - Math.abs(2 * tile(x, y, p, o) - 1)) * (o < 2 ? 0.8 : 1)
      w += a * tile(x, y, p, o + 20)
      a *= 0.52
    }
    H[y * size + x] = v; G[y * size + x] = w
  }
  const data = new Uint8Array(size * size * 4)
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = y * size + x
    const dx = H[y * size + ((x + 1) % size)]! - H[y * size + ((x + size - 1) % size)]!
    const dy = H[((y + 1) % size) * size + x]! - H[((y + size - 1) % size) * size + x]!
    data[i * 4] = THREE.MathUtils.clamp(128 + dx * 1100, 0, 255)
    data[i * 4 + 1] = THREE.MathUtils.clamp(128 + dy * 1100, 0, 255)
    data[i * 4 + 2] = THREE.MathUtils.clamp(H[i]! * 255, 0, 255)
    data[i * 4 + 3] = THREE.MathUtils.clamp(G[i]! * 255, 0, 255)
  }
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat)
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  t.generateMipmaps = true
  t.minFilter = THREE.LinearMipmapLinearFilter
  t.magFilter = THREE.LinearFilter
  t.anisotropy = 8
  t.needsUpdate = true
  return t
}

export function makeSky() {
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false,
    uniforms: U as Record<string, THREE.IUniform>,
    vertexShader: 'varying vec3 vD; uniform float uRevZ; void main(){ vD=position; vec4 p=projectionMatrix*mat4(mat3(viewMatrix))*vec4(position,1.); gl_Position=vec4(p.xy,uRevZ>.5?0.:p.w,p.w); }',
    fragmentShader: /* glsl */ `
      varying vec3 vD; uniform float uCloud,uEnvPass; uniform vec3 uCloudLit,uCloudDark,uGround;
      ${NOISE_GLSL}${ATMOS_GLSL}
      void main(){
        vec3 d=normalize(vD); vec3 col=skyBase(d);
        if(d.y>0.){
          float m=max(dot(d,uSunDir),0.);
          // 層雲: 横に引き伸ばした fbm を 2 層
          vec2 p=d.xz/(d.y+.16);
          vec2 q=p*vec2(.55,1.5)+uTime*.0025;
          float w=fbm2(q+fbm2(q*1.7+3.)*1.3);
          float cov=smoothstep(.74-uCloud*.5,1.02-uCloud*.35,w);
          float lit=clamp((w-fbm2(q+normalize(uSunDir.xz)*.14+fbm2(q*1.7+3.)*1.3))*3.+.45,0.,1.);
          vec3 cc=mix(uCloudDark,uCloudLit,lit)+uSunCol*pow(m,10.)*.25;
          col=mix(col,cc,cov*.8*smoothstep(.0,.22,d.y));
          float cir=smoothstep(.5,.9,fbm2(p*vec2(.28,2.6)*1.6+9.))*.22*uCloud;
          col=mix(col,uCloudLit,cir*smoothstep(.04,.3,d.y));
          col+=uSunCol*smoothstep(.99985,.99994,m)*14.*(1.-cov)*step(uCloud,.6)*(1.-uEnvPass);
          // 薄明の星
          vec2 sp=floor(d.xz/(d.y+.4)*420.); float st=step(.9988,h21(sp));
          col+=st*h21(sp+7.)*.28*smoothstep(.8,1.,uNight)*smoothstep(.25,.7,d.y)*(1.-cov);
        } else col=mix(col,mix(col*.28,uGround,uEnvPass),smoothstep(0.,-.25,d.y));
        // 高度とともに空は黒くなり、地球の縁が見えてくる
        float hc=cameraPosition.y;
        if(hc>7000.){
          float sp=smoothstep(18000.,75000.,hc), dip=sqrt(hc*(12742000.+hc))/(6371000.+hc);
          vec3 up=vec3(0.); float e=d.y+dip;
          vec3 bl=mix(uMid,vec3(.25,.5,1.)*dot(uMid,vec3(.5)),.7);
          up+=bl*(exp(-max(e,0.)*95.)*1.1+exp(-max(e,0.)*22.)*.28);
          float m=max(dot(d,uSunDir),0.);
          up+=uSunCol*(smoothstep(.99985,.99994,m)*30.+pow(m,900.)*2.5+pow(m,60.)*.12);
          // 星: 立方体の面に割り付けて全天に散らす
          vec3 ad=abs(d); vec2 f=ad.x>ad.y&&ad.x>ad.z?d.yz/ad.x:ad.y>ad.z?d.xz/ad.y+5.:d.xy/ad.z+11.;
          vec2 g=f*150.,gi=floor(g); float r=h21(gi); vec2 o=.5+.3*(h22(gi+3.)-.5)-fract(g);
          float mw=exp(-pow(dot(d,normalize(vec3(.5,.45,-.74)))*3.2,2.));
          up+=step(.955-.05*mw,r)*smoothstep(.2,.0,length(o))*pow(h21(gi+9.),5.)*3.2*mix(vec3(1.,.85,.7),vec3(.75,.86,1.),h21(gi+5.))*smoothstep(0.,.08,e);
          up+=mw*vec3(.045,.05,.07)*fbm2(f*4.)*smoothstep(0.,.1,e);
          vec4 pl=planet(d);
          col=mix(col,up,sp);
          col=mix(col,pl.rgb,pl.a*smoothstep(7000.,12000.,hc));
        }
        gl_FragColor=vec4(col,1.);
      }`,
  })
  const m = new THREE.Mesh(new THREE.SphereGeometry(10, 48, 32), mat)
  m.frustumCulled = false
  m.renderOrder = -100
  return m
}

export function setPreset(p: Preset) {
  U.uSunDir.value.set(...p.sun).normalize()
  U.uSunCol.value.set(p.sunCol)
  U.uZenith.value.set(p.zenith); U.uMid.value.set(p.mid)
  U.uHorizon.value.set(p.horizon); U.uSunside.value.set(p.sunside)
  U.uFog.value = p.fog; U.uMist.value = p.mist; U.uNight.value = p.night
  U.uCloud.value = p.cloud; U.uCloudLit.value.set(p.cloudLit); U.uCloudDark.value.set(p.cloudDark)
  U.uSea.value.set(p.sea)
}

// ---- 光のにじみ（全ての灯りを 1 つの Points にまとめる） ----
/** GlowField.add の blink に渡すと、6 秒周期で 3 秒点いて 3 秒消え、昼は消える（等明暗光） */
export const ISO_6S = 100 + Math.PI / 3
export class GlowField {
  pos: number[] = []; col: number[] = []; dat: number[] = []
  points!: THREE.Points
  /** 全体の明るさ */
  gain = { value: 1 }
  /** pull: 深度だけをカメラ側へ寄せる距離（m）。天井や壁のすぐそばの灯りが面に切られないように */
  add(x: number, y: number, z: number, color: THREE.ColorRepresentation, size: number, power = 1, blink = 0, pull = 0) {
    const k = new THREE.Color(color)
    this.pos.push(x, y, z); this.col.push(k.r * power, k.g * power, k.b * power); this.dat.push(size, blink, pull)
    return this.pos.length / 3 - 1
  }
  build(dynamic = false) {
    const g = new THREE.BufferGeometry()
    const p = new THREE.Float32BufferAttribute(this.pos, 3)
    if (dynamic) p.setUsage(THREE.DynamicDrawUsage)
    g.setAttribute('position', p)
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3))
    g.setAttribute('dat', new THREE.Float32BufferAttribute(this.dat, 3))
    const m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { ...U, uGain: this.gain } as Record<string, THREE.IUniform>,
      vertexShader: /* glsl */ `
        attribute vec3 color; attribute vec3 dat; varying vec3 vC; uniform float uPxH,uGain;
        ${NOISE_GLSL}${ATMOS_GLSL}
        void main(){
          vec4 mv=modelViewMatrix*vec4(position,1.); vec3 wp=(modelMatrix*vec4(position,1.)).xyz;
          gl_Position=projectionMatrix*vec4(mv.xyz*(1.-min(dat.z/max(length(mv.xyz),.1),.9)),1.);
          float s=dat.x*projectionMatrix[1][1]*uPxH*.5/max(-mv.z,.1);
          float k=min(s/2.2,1.); gl_PointSize=clamp(s,2.2,480.);
          vec3 ins; vC=color*uGain*fogExt(wp,ins)*k*mix(.45,1.,uNight);
          if(dat.y<0.) vC*=smoothstep(.02,.25,uNight); // 街灯は昼に消える
          if(dat.y>=100.) vC*=smoothstep(-.15,.15,sin(uTime*(dat.y-100.)))*smoothstep(.1,.4,uNight);
          else if(dat.y>0.) vC*=.06+pow(max(sin(uTime*dat.y+position.x*.37),0.),14.);
        }`,
      fragmentShader: `varying vec3 vC; void main(){ float r=length(gl_PointCoord-.5)*2.; if(r>1.)discard;
        float f=1.-r; gl_FragColor=vec4(vC*(f*f*f*.32+exp(-r*r*70.)*1.1),1.); }`,
    })
    this.points = new THREE.Points(g, m)
    this.points.frustumCulled = false
    this.points.renderOrder = 10
    return this.points
  }
}
