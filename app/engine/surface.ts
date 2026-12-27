import * as THREE from 'three'
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js'

/**
 * 物理ベースの表面の細部。法線と粗さのタイル 4 種（鉱物・金属と塗装・布・木と樹脂）を起動時に GPU で描き、
 * 標準マテリアル全部に、物に固定した座標の 3 方向投影で重ねる（UV のない形や、動く物でも模様が滑らない）
 */
export enum Surface { Mineral, Metal, Fabric, Organic }
const SIZE = 512

/** RG = 法線の傾き、B = 粗さの増減、A = くぼみ（地の色に掛ける） */
export function makeSurfaceMaps(r: THREE.WebGLRenderer) {
  const rt = new THREE.WebGLArrayRenderTarget(SIZE, SIZE, 4, {
    depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter,
    wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, anisotropy: 4, colorSpace: THREE.NoColorSpace,
  })
  const mat = new THREE.ShaderMaterial({
    depthTest: false, depthWrite: false, uniforms: { uL: { value: 0 } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.,1.); }',
    fragmentShader: /* glsl */ `
      varying vec2 vUv; uniform int uL;
      float h(vec2 p,float s){ vec3 q=fract(vec3(p.xyx)*.1031+s*.137); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
      // 周期 n で継ぎ目なくつながるノイズ
      float vn(vec2 u,vec2 n,float s){ vec2 p=u*n,i=floor(p),f=fract(p); f=f*f*f*(f*(f*6.-15.)+10.);
        return mix(mix(h(mod(i,n),s),h(mod(i+vec2(1,0),n),s),f.x),mix(h(mod(i+vec2(0,1),n),s),h(mod(i+vec2(1,1),n),s),f.x),f.y); }
      float fbm(vec2 u,float n,float s){ float a=.5,v=0.; for(int i=0;i<6;i++){ v+=a*vn(u,vec2(n),s+float(i)); n*=2.; a*=.5; } return v; }
      // 周期 n のセル（最も近い点までの距離と乱数）
      vec2 cell(vec2 u,float n,float s){ vec2 p=u*n,i=floor(p),f=fract(p); vec2 b=vec2(9.);
        for(int y=-1;y<2;y++) for(int x=-1;x<2;x++){ vec2 g=vec2(x,y),c=mod(i+g,n); float d=length(g+vec2(h(c,s),h(c,s+3.))-f); if(d<b.x) b=vec2(d,h(c,s+7.)); }
        return b; }
      float H(vec2 u){
        if(uL==0){ // 鉱物: ざらついた砂目と、まばらな気泡の穴
          vec2 c=cell(u,42.,1.),g=cell(u,110.,5.); return fbm(u,9.,2.)*.55+.12*vn(u,vec2(190.),9.)+.10*g.x-.16*smoothstep(.2,.05,c.x)*step(.82,c.y); }
        if(uL==1){ // 金属と塗装: ゆるいうねり（ゆず肌）と細い擦り傷
          float s=0.; for(int k=0;k<3;k++){ vec2 v=k==0?u:k==1?vec2(u.x+u.y,u.y-u.x):vec2(u.y,u.x+2.*u.y); float n=vn(v,vec2(3.,160.),20.+float(k)); s+=smoothstep(.93,.99,n)*smoothstep(.45,.7,vn(v,vec2(6.),30.+float(k))); }
          return vn(u,vec2(46.),3.)*.10+vn(u,vec2(23.),4.)*.12-.10*s; }
        if(uL==2){ // 布: 平織りの糸
          vec2 p=u*96.; float a=abs(sin(p.x*3.14159)),b=abs(sin(p.y*3.14159)); float w=mod(floor(p.x)+floor(p.y),2.); return mix(a*.75+b*.25,b*.75+a*.25,w)*.22+fbm(u,12.,6.)*.3; }
        // 木と樹脂: 皮目のような細かい粒と、ゆるい筋
        vec2 c=cell(u,70.,11.); return c.x*.16+vn(u,vec2(8.,60.),12.)*.18+fbm(u,10.,13.)*.25;
      }
      void main(){
        float e=1./${SIZE}.; vec2 u=vUv; float a=H(u); vec2 g=vec2(H(u+vec2(e,0.))-H(u-vec2(e,0.)),H(u+vec2(0.,e))-H(u-vec2(0.,e)));
        float big=fbm(u,4.,40.),fine=fbm(u,24.,50.), rough,cav;
        if(uL==1){ rough=smoothstep(.35,.7,big)*.6+smoothstep(.5,.75,fine)*.4; cav=.5+(big-.5)*.5; } // 手あかと曇りのむら
        else { rough=big*.55+fine*.45; cav=.5+(a-.42)*.8+(big-.5)*.35; }
        gl_FragColor=vec4(clamp(.5+g*3.,0.,1.),clamp(rough,0.,1.),clamp(cav,0.,1.));
      }`,
  })
  const q = new FullScreenQuad(mat)
  for (let i = 0; i < 4; i++) { mat.uniforms.uL!.value = i; r.setRenderTarget(rt, i); q.render(r) }
  r.setRenderTarget(null)
  mat.dispose()
  return rt.texture
}

/** [タイルの大きさ m, 法線の強さ, 粗さの増減, 地の色の増減] */
const LOOK: Record<Surface, [number, number, number, number]> = {
  [Surface.Mineral]: [1.1, 0.24, 0.14, 0.2],
  [Surface.Metal]: [0.9, 0.12, 0.2, 0.08],
  [Surface.Fabric]: [0.16, 0.42, 0.12, 0.16],
  [Surface.Organic]: [0.7, 0.2, 0.18, 0.16],
}

export const SURFACE_VERT_PARS = 'varying vec3 vDP;'
/** 拡大縮小だけを含めた、物に固定した座標（m） */
export const SURFACE_VERT = `{ vec3 ds=vec3(length(modelMatrix[0].xyz),length(modelMatrix[1].xyz),length(modelMatrix[2].xyz));
  #ifdef USE_INSTANCING
    ds*=vec3(length(instanceMatrix[0].xyz),length(instanceMatrix[1].xyz),length(instanceMatrix[2].xyz));
  #endif
  vDP=position*ds; }`

export const surfaceFragPars = (s: Surface) => {
  const [t, n, ro, al] = LOOK[s], f = (v: number) => v.toFixed(4)
  return /* glsl */ `
varying vec3 vDP; uniform highp sampler2DArray uDet;
// 物の座標での高さの勾配 g と、粗さ・くぼみ o を、面の向きの投影から求める。継ぎ目のない斜めの面だけ複数回読む
void detLayer(vec3 p,vec3 dx,vec3 dy,vec3 w,inout vec3 g,inout vec2 o,float k){
  if(w.x>.02){ vec4 t=textureGrad(uDet,vec3(p.zy,${s}.),dx.zy,dy.zy); g+=vec3(0.,t.g-.5,t.r-.5)*w.x*k; o+=(t.ba-.5)*w.x; }
  if(w.y>.02){ vec4 t=textureGrad(uDet,vec3(p.xz,${s}.),dx.xz,dy.xz); g+=vec3(t.r-.5,0.,t.g-.5)*w.y*k; o+=(t.ba-.5)*w.y; }
  if(w.z>.02){ vec4 t=textureGrad(uDet,vec3(p.xy,${s}.),dx.xy,dy.xy); g+=vec3(t.r-.5,t.g-.5,0.)*w.z*k; o+=(t.ba-.5)*w.z; }
}
void surfaceDetail(inout vec3 n,inout float rough,inout vec3 alb,float face){
  float D=length(vViewPosition); if(D>150.||uAoS.z<.5) return; // 反射や環境を描くときは省く
  vec3 dx=dFdx(vDP),dy=dFdy(vDP),w=abs(cross(dx,dy)); w=pow(w/max(max(w.x,max(w.y,w.z)),1e-12),vec3(8.)); w/=w.x+w.y+w.z;
  vec3 g=vec3(0.),g2=vec3(0.); vec2 o=vec2(0.),o2=vec2(0.);
  float near=1.-smoothstep(14.,46.,D);
  if(near>0.) detLayer(vDP*${f(1 / t)},dx*${f(1 / t)},dy*${f(1 / t)},w,g,o,near);
  // 大きなむら: 同じ絵を 7 倍に伸ばして重ね、タイルの繰り返しを隠す
  detLayer(vDP*${f(1 / (t * 7.3))}+.37,dx*${f(1 / (t * 7.3))},dy*${f(1 / (t * 7.3))},w,g2,o2,1.);
  float far=1.-smoothstep(60.,150.,D); g=(g+g2*.45)*${f(n * 2)}; o=o*near*.75+o2*.7*far;
  // 高さの勾配を画面の微分に直して、面の法線を傾ける（Mikkelsen の表面勾配）
  vec3 sx=dFdx(-vViewPosition),sy=dFdy(-vViewPosition),r1=cross(sy,n),r2=cross(n,sx); float det=dot(sx,r1)*face;
  if(abs(det)>1e-14) n=normalize(abs(det)*n-sign(det)*(dot(g,dx)*r1+dot(g,dy)*r2));
  rough=clamp(rough+o.x*${f(ro * 2)}+(1.-near)*${f(n * 0.05)},.04,1.);
  alb*=max(0.,1.+o.y*${f(al * 2)});
}`
}
