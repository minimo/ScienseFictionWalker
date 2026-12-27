import * as THREE from 'three'

/**
 * 直前のコマの画面から得た遮蔽・接触影・反射を、マテリアルの中で使うための uniform と GLSL。
 * ポスト処理で上から掛けるのではなく、環境光には遮蔽、直達光には接触影、鏡面の環境光には画面内反射、と
 * それぞれ正しい光の成分にだけ効かせる（霞や発光は暗くならない）。中身は post.ts が毎コマ書く
 */
export const SCREEN = {
  /** 半解像度: R = 環境遮蔽、G = 太陽の接触影、B = 視点からの奥行き(m) */
  uAoT: { value: null as THREE.Texture | null },
  /** 直前のコマの絵（HDR、縮小画像つき） */
  uPrevC: { value: null as THREE.Texture | null },
  /** いまの視点座標 → 直前のコマの視点座標。uToPrevC は乗り物と一緒に動く物の版 */
  uToPrev: { value: new THREE.Matrix4() }, uToPrevC: { value: new THREE.Matrix4() },
  /** 直前のコマの投影（e0, e5, e8, e9） */
  uPP: { value: new THREE.Vector4(1, 1, 0, 0) },
  /** uAoT の幅・高さ、使えるか、乗り物に乗っているか */
  uAoS: { value: new THREE.Vector4(1, 1, 0, 0) },
  /** ディザの模様をコマごとにずらす量（TAA が均す） */
  uDith: { value: 0 },
}

export const SCREEN_GLSL = /* glsl */ `
uniform sampler2D uAoT; uniform mat4 uToPrev,uToPrevC; uniform vec4 uPP,uAoS; uniform float uDith;
vec2 scrUV(vec3 q){ return (uPP.xy*q.xy/max(-q.z,1e-4)-uPP.zw)*.5+.5; }
// 奥行きの合う画素だけで 2×2 を補間する。返り値は当てはまりの良さ
float occAt(vec3 q,inout vec2 r){
  if(q.z>-.05) return 0.;
  vec2 uv=scrUV(q); if(min(uv.x,uv.y)<0.||max(uv.x,uv.y)>1.) return 0.;
  vec2 t=uv*uAoS.xy-.5,b=floor(t),f=t-b; ivec2 m=ivec2(uAoS.xy)-1; vec3 s=vec3(0.);
  for(int i=0;i<4;i++){ ivec2 o=ivec2(i&1,i>>1); vec4 a=texelFetch(uAoT,clamp(ivec2(b)+o,ivec2(0),m),0); vec2 w=mix(1.-f,f,vec2(o)); s+=vec3(a.xy,1.)*(w.x*w.y+.01)*smoothstep(.09,.02,abs(a.z/-q.z-1.)); }
  if(s.z<.02) return 0.;
  r=s.xy/s.z; return min(1.,s.z*5.);
}
// x = 環境光の遮蔽、y = 直達光の接触影
vec2 screenOcc(vec3 p){
  vec2 r=vec2(1.); if(uAoS.z<.5||p.z<-4000.) return r; float k=0.;
  if(uAoS.w>.5) k=occAt((uToPrevC*vec4(p,1.)).xyz,r); // 乗り物の中は、乗り物と一緒に動いた分を先に試す
  if(k<=0.) k=occAt((uToPrev*vec4(p,1.)).xyz,r);
  return mix(vec2(1.),r,k);
}
// 多重反射の近似（明るい地の色ほど遮蔽が弱まる。Jimenez ほか 2016）
vec3 aoBounce(float v,vec3 a){ vec3 x=2.0404*a-.3324,y=-4.7951*a+.6417,z=2.7552*a+.6903; return max(vec3(v),((v*x+y)*v+z)*v); }
`

export const SSR_GLSL = /* glsl */ `
uniform sampler2D uPrevC;
// 画面内反射。p, r は視点座標。a = 当たりの確かさ（当たらなければ環境の反射のまま）
vec4 ssr(vec3 p,vec3 r,float rough){
  if(uAoS.z<.5||rough>.42) return vec4(0.);
  mat4 M=uAoS.w>.5?uToPrevC:uToPrev; vec3 o=(M*vec4(p,1.)).xyz,d=mat3(M)*r; float D=-o.z; if(D<.05||D>320.) return vec4(0.);
  float len=min(D*2.+8.,500.); if(d.z>0.) len=min(len,(D*.92)/d.z);
  vec3 e=o+d*len; vec2 a=scrUV(o),u=scrUV(e)-a; if(min(a.x,a.y)<0.||max(a.x,a.y)>1.) return vec4(0.);
  vec2 lim=(step(0.,u)-a)/(abs(u)+1e-6)*sign(u+1e-9); float tm=min(1.,min(lim.x,lim.y));
  float k0=1./D,k1=1./-e.z,j=fract(52.9829189*fract(dot(gl_FragCoord.xy+uDith*5.588238,vec2(.06711056,.00583715))));
  const int N=12; float t0=0.,z0=D,t=0.,hit=-1.;
  for(int i=0;i<N;i++){ float q=(float(i)+j+.15)/float(N); t=tm*q*(.35+.65*q); float z=1./mix(k0,k1,t),s=texelFetch(uAoT,ivec2((a+u*t)*uAoS.xy),0).z,dz=z-s;
    if(dz>.012+z*.0035&&dz<abs(z-z0)*1.4+.12+z*.012){ hit=t; break; } t0=t; z0=z; }
  if(hit<0.) return vec4(0.);
  for(int i=0;i<3;i++){ float m=(t0+hit)*.5,z=1./mix(k0,k1,m),s=texelFetch(uAoT,ivec2((a+u*m)*uAoS.xy),0).z; if(z>s) hit=m; else t0=m; }
  vec2 h=a+u*hit,b=min(h,1.-h); float px=length(u*hit*uAoS.xy);
  vec3 c=textureLod(uPrevC,h,log2(1.+px*rough*rough*1.6)).rgb;
  float w=smoothstep(0.,.07,min(b.x,b.y))*smoothstep(.42,.24,rough)*(1.-smoothstep(.75,1.,hit))*smoothstep(320.,200.,D);
  return vec4(min(c,vec3(12.)),w);
}`
