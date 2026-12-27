import * as THREE from 'three'
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js'
import { U } from './atmosphere'
import type { Movers } from './motion'

/**
 * 描画の後段。順に:
 *   場面（HDR、画素の中で位置をずらしながら） → 遮蔽と接触影（次のコマの材質が使う） → 速度 → 時間的アンチエイリアス（拡大を兼ねる）
 *   → 縮小の連鎖（画面内反射の元絵・ブルーム・露出） → 光芒 → モーションブラー →（シネマ枠のときだけ）被写界深度 → トーンマップ
 * 場面の解像度は負荷に応じて変わるが、出力の解像度と履歴は変えないので、切り替えても画面はちらつかない
 */

/** 縮小の段数と、ぼけた段を 1 つ上へ重ねる割合。BLOOM_N は重ねた合計を 1 に戻す係数 */
const LEVELS = 6, BLOOM_R = 0.82, BLOOM_N = (1 - BLOOM_R) / (1 - BLOOM_R ** (LEVELS - 1))

const VERT = 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.,1.); }'
/** 奥行き → 視点座標。uP = 投影の e0, e5, e8, e9、uZ = e10, e14, 逆転深度か */
const DEPTH = /* glsl */ `
uniform highp sampler2D tDepth; uniform vec4 uP; uniform vec3 uZ;
float dist(float d){ return uZ.y/((uZ.z>.5?d:d*2.-1.)+uZ.x); }
bool isSky(float d){ return uZ.z>.5?d<=0.:d>=1.; }
vec3 viewAt(vec2 uv,float D){ return vec3((uv*2.-1.+uP.zw)*D/uP.xy,-D); }
`
const NOISE = 'float ign(vec2 p){ return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715)))); }'
const SAFE = 'vec3 safe(vec3 c){ return any(not(lessThan(abs(c),vec3(6e4))))?vec3(0.):max(c,0.); }' // NaN・無限大を黒に。1 画素でも残ると画面中へ広がる

const OCC = /* glsl */ `
${DEPTH}${NOISE}
uniform vec2 uSize; uniform vec3 uL; uniform float uF; varying vec2 vUv;
vec3 at(vec2 uv){ return viewAt(uv,dist(textureLod(tDepth,uv,0.).r)); }
vec3 px(ivec2 p){ p=clamp(p,ivec2(0),ivec2(uSize)-1); return viewAt((vec2(p)+.5)/uSize,dist(texelFetch(tDepth,p,0).r)); }
void main(){
  ivec2 c=min(ivec2(gl_FragCoord.xy)*2,ivec2(uSize)-1); float d=texelFetch(tDepth,c,0).r;
  if(isSky(d)){ gl_FragColor=vec4(1.,1.,6e4,1.); return; }
  vec2 uv=(vec2(c)+.5)/uSize; vec3 P=viewAt(uv,dist(d)); float D=-P.z;
  // 法線は奥行きの変化が小さい側の隣から求める（物の縁でつぶれない）
  vec3 l=P-px(c-ivec2(1,0)),r=px(c+ivec2(1,0))-P,b=P-px(c-ivec2(0,1)),t=px(c+ivec2(0,1))-P;
  vec3 N=normalize(cross(abs(l.z)<abs(r.z)?l:r,abs(b.z)<abs(t.z)?b:t)),V=normalize(-P);
  float n1=ign(gl_FragCoord.xy+uF*5.588238),n2=fract(n1*7.31+uF*.618034),ao=1.;
  // 地平線に基づく遮蔽（GTAO）。半径は遠くほど広げ、巨船の部品の重なりにも陰を付ける
  float R=min(.9+D*.016,60.),k=min(R*uP.y*.5*uSize.y/D,uSize.y*.16);
  if(k>2.){
    ao=0.;
    for(int s=0;s<2;s++){
      float ph=(float(s)+n1)*1.5707963; vec2 o=vec2(cos(ph),sin(ph)); vec3 dir=vec3(o,0.),ort=dir-dot(dir,V)*V,ax=normalize(cross(dir,V)),pn=N-ax*dot(N,ax);
      float L=max(length(pn),1e-4),cn=clamp(dot(pn,V)/L,-1.,1.),n=sign(dot(ort,pn))*acos(cn); vec2 h;
      for(int e=0;e<2;e++){
        float sg=e==0?1.:-1.,lo=cos(n+sg*1.5707963),m=lo;
        for(int i=0;i<4;i++){ float q=(float(i)+n2)*.25; vec3 S=at(uv+o*sg*max(q*q*k,1.5+float(i))/uSize)-P; float l2=dot(S,S); m=max(m,mix(lo,dot(S,V)*inversesqrt(l2+1e-8),clamp(1.3-l2/(R*R)*1.3,0.,1.))); }
        h[e]=sg*acos(clamp(m,-1.,1.));
      }
      h.x=n+min(h.x-n,1.5707963); h.y=n+max(h.y-n,-1.5707963);
      ao+=L*.25*(cn*2.+2.*(h.x+h.y)*sin(n)-cos(2.*h.x-n)-cos(2.*h.y-n));
    }
    ao=clamp(ao*.5,0.,1.); ao=mix(1.,ao,smoothstep(2.,5.,k));
  }
  // 太陽へ向かって画面の中を短くたどる接触影。影の地図の届かない遠くでは長めにたどる
  float cs=1.;
  if(dot(N,uL)>.02){
    float len=min(.22+D*.02,45.),bias=.004+D*.0016; vec3 o=P+N*bias; float hit=0.;
    for(int i=0;i<12;i++){ float q=(float(i)+.3+n2*.7)/12.; vec3 S=o+uL*len*q; if(S.z>-.05) break;
      vec2 u=((uP.xy*S.xy/-S.z)-uP.zw)*.5+.5; if(min(u.x,u.y)<0.||max(u.x,u.y)>1.) break;
      float e=-S.z-dist(textureLod(tDepth,u,0.).r); if(e>bias*.6&&e<.06+len*.45){ hit=1.-smoothstep(.7,1.,q); break; } }
    cs=1.-hit;
  }
  gl_FragColor=vec4(ao,cs,min(D,6e4),1.);
}`

/** ノイズの周期（4×4）と同じ大きさで、奥行きの近い画素だけを平均する */
const OCC_BLUR = /* glsl */ `
uniform sampler2D tO; uniform vec2 uSize;
void main(){
  ivec2 c=ivec2(gl_FragCoord.xy),m=ivec2(uSize)-1; vec4 o=texelFetch(tO,c,0); vec3 s=vec3(0.);
  float gx=texelFetch(tO,min(c+ivec2(1,0),m),0).z-o.z,gy=texelFetch(tO,min(c+ivec2(0,1),m),0).z-o.z,lim=o.z*.02; gx=abs(gx)<lim?gx:0.; gy=abs(gy)<lim?gy:0.;
  for(int y=-2;y<2;y++) for(int x=-2;x<2;x++){ vec4 a=texelFetch(tO,clamp(c+ivec2(x,y),ivec2(0),m),0); float w=exp(-abs(a.z-o.z-gx*float(x)-gy*float(y))/(.02+o.z*.006)); s+=vec3(a.xy,1.)*w; }
  gl_FragColor=vec4(s.z>0.?s.xy/s.z:o.xy,o.z,1.);
}`

const VEL = /* glsl */ `
${DEPTH}
uniform mat4 uToPrev; uniform vec4 uQ; // いまと直前の投影（ずらす前）
void main(){ ivec2 c=ivec2(gl_FragCoord.xy); float d=texelFetch(tDepth,c,0).r; vec2 uv=gl_FragCoord.xy/vec2(textureSize(tDepth,0));
  vec3 p=viewAt(uv,dist(d)),q=isSky(d)?mat3(uToPrev)*p:(uToPrev*vec4(p,1.)).xyz;
  gl_FragColor=vec4(.5*(uQ.xy*p.xy/-p.z-uQ.zw*q.xy/max(-q.z,1e-3)),0.,1.); }`
const VEL_BOX_V = /* glsl */ `
attribute mat4 aView,aBox,aPrev; flat varying mat4 vBox,vPrev; uniform mat4 uProj;
void main(){ vBox=aBox; vPrev=aPrev; gl_Position=uProj*aView*vec4(position,1.); }`
const VEL_BOX = /* glsl */ `
${DEPTH}
flat varying mat4 vBox,vPrev; uniform vec4 uQ;
void main(){ float d=texelFetch(tDepth,ivec2(gl_FragCoord.xy),0).r; if(isSky(d)) discard; vec3 p=viewAt(gl_FragCoord.xy/vec2(textureSize(tDepth,0)),dist(d));
  vec3 b=abs((vBox*vec4(p,1.)).xyz); if(max(b.x,max(b.y,b.z))>.5) discard;
  vec3 q=(vPrev*vec4(p,1.)).xyz; gl_FragColor=vec4(.5*(uQ.xy*p.xy/-p.z-uQ.zw*q.xy/max(-q.z,1e-3)),0.,1.); }`

const TAA = /* glsl */ `
${SAFE}
uniform sampler2D tC,tV,tH; uniform highp sampler2D tDepth; uniform vec2 uIn,uOut,uJit; uniform float uRev,uKeep; varying vec2 vUv;
vec3 enc(vec3 c){ c=safe(c); float y=dot(c,vec3(.25,.5,.25)); return vec3(y,dot(c,vec3(.5,0.,-.5)),dot(c,vec3(-.25,.5,-.25)))/(1.+y); }
vec3 dec(vec3 c){ c/=max(1.-c.x,2e-4); return max(vec3(c.x+c.y-c.z,c.x+c.z,c.x-c.y-c.z),0.); }
vec4 hist(vec2 uv){ // Catmull-Rom 5 回読み（履歴を繰り返し読んでもぼけない）
  vec2 p=uv*uOut,c=floor(p-.5)+.5,f=p-c,w0=f*(-.5+f*(1.-.5*f)),w1=1.+f*f*(-2.5+1.5*f),w2=f*(.5+f*(2.-1.5*f)),w3=f*f*(-.5+.5*f),w=w1+w2,t0=(c-1.)/uOut,t3=(c+2.)/uOut,t=(c+w2/w)/uOut;
  vec4 s=textureLod(tH,vec2(t.x,t0.y),0.)*w.x*w0.y+textureLod(tH,vec2(t0.x,t.y),0.)*w0.x*w.y+textureLod(tH,t,0.)*w.x*w.y+textureLod(tH,vec2(t3.x,t.y),0.)*w3.x*w.y+textureLod(tH,vec2(t.x,t3.y),0.)*w.x*w3.y;
  return s/(w.x*w0.y+w0.x*w.y+w.x*w.y+w3.x*w.y+w.x*w3.y); }
void main(){
  vec2 p=vUv*uIn+uJit; ivec2 c=ivec2(floor(p)),m=ivec2(uIn)-1,near=c; float dn=uRev>.5?-1.:2.,wa=0.,wm=0.; vec3 m1=vec3(0.),m2=vec3(0.),acc=vec3(0.); vec2 k=uOut/uIn;
  for(int y=-1;y<2;y++) for(int x=-1;x<2;x++){
    ivec2 q=clamp(c+ivec2(x,y),ivec2(0),m); vec3 s=enc(texelFetch(tC,q,0).rgb); vec2 d=(vec2(c+ivec2(x,y))+.5-p)*k; float w=exp(-2.2*dot(d,d));
    acc+=s*w; wa+=w; wm=max(wm,w); m1+=s; m2+=s*s;
    float z=texelFetch(tDepth,q,0).r; if(uRev>.5?z>dn:z<dn){ dn=z; near=q; } // 手前の物の速度を使う（輪郭が残像にならない）
  }
  vec3 cur=acc/max(wa,1e-4); vec2 v=texelFetch(tV,near,0).rg,h=vUv-v;
  m1/=9.; m2=sqrt(max(m2/9.-m1*m1,0.)); float sp=length(v*uOut);
  if(uKeep<.5||min(h.x,h.y)<0.||max(h.x,h.y)>1.){ gl_FragColor=vec4(dec(cur),1.); return; }
  vec4 o=hist(h); vec3 e=enc(o.rgb); float g=mix(1.6,1.,min(1.,sp*.25));
  // 近傍の色のばらつきの範囲に履歴を収める
  vec3 ext=m2*g+1e-4,off=e-m1; vec3 a=abs(off/ext); float mx=max(a.x,max(a.y,a.z)); if(mx>1.) e=m1+off/mx;
  float n=clamp(o.a,1.,24.)*(mx>2.5?.6:1.), t=max(1./(n+1.),.045+.05*min(1.,sp*.1))*mix(1.,wm,step(1.01,k.x));
  gl_FragColor=vec4(dec(mix(e,cur,clamp(t,.012,1.))),min(n+1.,24.));
}`

/** 13 点の縮小（明るい点がちらつかない。Jimenez 2014） */
const DOWN = /* glsl */ `
${SAFE}
uniform sampler2D tC; uniform vec2 uT; varying vec2 vUv;
vec3 s(float x,float y){ return safe(textureLod(tC,vUv+vec2(x,y)*uT,0.).rgb); }
void main(){ vec3 c=s(0.,0.)*.125+(s(-2.,2.)+s(2.,2.)+s(-2.,-2.)+s(2.,-2.))*.03125+(s(0.,2.)+s(-2.,0.)+s(2.,0.)+s(0.,-2.))*.0625+(s(-1.,1.)+s(1.,1.)+s(-1.,-1.)+s(1.,-1.))*.125; gl_FragColor=vec4(min(c,vec3(60.)),1.); }`
const TENT = /* glsl */ `
vec3 tent(sampler2D t,vec2 uv,vec2 e){ return (textureLod(t,uv,0.).rgb*4.+(textureLod(t,uv+vec2(e.x,0.),0.).rgb+textureLod(t,uv-vec2(e.x,0.),0.).rgb+textureLod(t,uv+vec2(0.,e.y),0.).rgb+textureLod(t,uv-vec2(0.,e.y),0.).rgb)*2.
  +textureLod(t,uv+e,0.).rgb+textureLod(t,uv-e,0.).rgb+textureLod(t,uv+vec2(e.x,-e.y),0.).rgb+textureLod(t,uv+vec2(-e.x,e.y),0.).rgb)/16.; }`
const UP = `${TENT} uniform sampler2D tC; uniform vec2 uT; uniform float uK; varying vec2 vUv; void main(){ gl_FragColor=vec4(tent(tC,vUv,uT)*uK,1.); }`

/** 光芒: 空の明るい所を、太陽の位置から放射状に引き伸ばす（手前の物に遮られた筋が残る） */
const SHAFT = /* glsl */ `
${DEPTH}${NOISE}
uniform sampler2D tC; uniform vec2 uSun; uniform float uPass,uAsp,uF; varying vec2 vUv;
vec3 src(vec2 uv){ if(uPass>.5) return textureLod(tC,uv,0.).rgb; if(min(uv.x,uv.y)<0.||max(uv.x,uv.y)>1.||!isSky(textureLod(tDepth,uv,0.).r)) return vec3(0.);
  vec2 d=(uv-uSun)*vec2(uAsp,1.); return min(textureLod(tC,uv,1.).rgb,vec3(6.))*exp(-dot(d,d)*7.); }
void main(){ vec2 s=(uSun-vUv)*(uPass>.5?.055:.62); float j=ign(gl_FragCoord.xy+uF*5.588238); vec3 c=vec3(0.);
  for(int i=0;i<12;i++){ float q=(float(i)+j)/12.; c+=src(vUv+s*q)*(1.-q*.5); }
  // 空気の厚みに応じて重ねる（すぐ手前の物は霞ませない）
  float d=textureLod(tDepth,vUv,0.).r; gl_FragColor=vec4(c/9.*(uPass<.5||isSky(d)?1.:.08+.92*(1.-exp(-dist(d)/320.))),1.); }`

const TILE = /* glsl */ `
uniform sampler2D tV; uniform vec2 uOut; uniform float uShut,uMax; varying vec2 vUv;
void main(){ vec2 n=1./vec2(textureSize(tV,0)),t=20./uOut,b=vec2(0.); float l=0.;
  for(int y=0;y<7;y++) for(int x=0;x<7;x++){ vec2 v=textureLod(tV,vUv+(vec2(x,y)/6.-.5)*t,0.).rg*uOut; float q=dot(v,v); if(q>l){ l=q; b=v; } }
  b*=uShut; l=length(b); gl_FragColor=vec4(b*min(1.,uMax/max(l,1e-4)),0.,1.); }`
const TILE_MAX = /* glsl */ `
uniform sampler2D tT; void main(){ ivec2 c=ivec2(gl_FragCoord.xy),m=textureSize(tT,0)-1; vec2 b=vec2(0.); float l=-1.;
  for(int y=-1;y<2;y++) for(int x=-1;x<2;x++){ vec2 v=texelFetch(tT,clamp(c+ivec2(x,y),ivec2(0),m),0).rg; float q=dot(v,v); if(q>l){ l=q; b=v; } } gl_FragColor=vec4(b,0.,1.); }`
/** 速度に沿った復元（McGuire ほか 2012）。手前と奥を分けて重ねる */
const BLUR = /* glsl */ `
${DEPTH}${NOISE}
uniform sampler2D tC,tV,tT; uniform vec2 uOut; uniform float uShut,uMax,uF; varying vec2 vUv;
float cone(float d,float v){ return clamp(1.-d/max(v,1e-3),0.,1.); }
float cyl(float d,float v){ return 1.-smoothstep(.95*v,1.05*v+1e-3,d); }
float zAt(vec2 u){ return dist(textureLod(tDepth,u,0.).r); }
void main(){
  vec3 c=textureLod(tC,vUv,0.).rgb; float j=ign(gl_FragCoord.xy+uF*5.588238); vec2 vn=textureLod(tT,vUv+(vec2(j,fract(j*9.7))-.5)*10./uOut,0.).rg; float ln=length(vn);
  if(ln<.75){ gl_FragColor=vec4(c,1.); return; }
  float z=zAt(vUv),l0=min(length(textureLod(tV,vUv,0.).rg*uOut)*uShut,uMax),w=1./max(l0,.6); vec3 s=c*w;
  for(int i=0;i<11;i++){ float t=mix(-1.,1.,(float(i)+j)/11.); vec2 u=clamp(vUv+vn*t/uOut,vec2(0.),vec2(1.)); float d=abs(t)*ln,zs=zAt(u),lv=min(length(textureLod(tV,u,0.).rg*uOut)*uShut,uMax),e=.02*min(z,zs)+.05;
    float f=clamp(1.-(zs-z)/e,0.,1.),b=clamp(1.-(z-zs)/e,0.,1.),a=f*cone(d,lv)+b*cone(d,l0)+cyl(d,lv)*cyl(d,l0)*2.; s+=textureLod(tC,u,0.).rgb*a; w+=a; }
  gl_FragColor=vec4(s/w,1.);
}`

/** 1 画素: R = 順応した明るさ（log2）、G = 焦点の距離 */
const METER = /* glsl */ `
${DEPTH}
uniform sampler2D tC,tE; uniform float uK,uKeep;
void main(){ float s=0.,w=0.,f=1e9; for(int y=0;y<8;y++) for(int x=0;x<12;x++){ vec2 u=(vec2(x,y)+.5)/vec2(12.,8.),d=u-.5; float g=exp(-dot(d,d)*5.); s+=g*log2(dot(textureLod(tC,u,4.).rgb,vec3(.2126,.7152,.0722))+2e-3); w+=g; }
  for(int i=0;i<5;i++){ vec2 u=vec2(.5)+vec2(float(i==1)-float(i==2),float(i==3)-float(i==4))*.02; f=min(f,dist(textureLod(tDepth,u,0.).r)); }
  vec2 n=vec2(s/w,log2(clamp(f,.3,4000.))),o=texelFetch(tE,ivec2(0),0).rg; gl_FragColor=vec4(uKeep>.5?mix(o,n,vec2(uK,min(1.,uK*3.))):n,0.,1.); }`

const DOF = /* glsl */ `
${DEPTH}${NOISE}
uniform sampler2D tC,tE; uniform vec2 uOut; uniform float uF; varying vec2 vUv;
float coc(float z,float f){ return clamp((1./f-1./z)*uOut.y*.011*min(f,14.),-uOut.y*.0075,uOut.y*.009); }
void main(){
  float f=exp2(texelFetch(tE,ivec2(0),0).g),z=dist(textureLod(tDepth,vUv,0.).r),c0=coc(z,f),mx=uOut.y*.009; vec3 s=textureLod(tC,vUv,0.).rgb; float w=1.,j=ign(gl_FragCoord.xy+uF*5.588238)*6.2831853;
  for(int i=0;i<28;i++){ float r=sqrt((float(i)+.5)/28.)*mx,a=float(i)*2.3999632+j; vec2 u=vUv+vec2(cos(a),sin(a))*r/uOut; float zs=dist(textureLod(tDepth,u,0.).r),cs=abs(coc(zs,f)); if(zs>z) cs=min(cs,abs(c0)*2.);
    float k=smoothstep(r-1.,r+1.,cs); s+=textureLod(tC,u,0.).rgb*k; w+=k; }
  gl_FragColor=vec4(s/w,1.);
}`

const FINAL = /* glsl */ `
${TENT}
varying vec2 vUv; uniform sampler2D tC,tB,tS,tE; uniform vec2 uOut,uBT; uniform float uExp,uT,uAsp,uCine,uFade,uBloom,uShaft,uSharp,uKey; uniform vec3 uShaftC;
float h(vec2 p){ vec3 q=fract(vec3(p.xyx)*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
vec3 tc(vec2 o){ return textureLod(tC,vUv+o/uOut,0.).rgb; }
// AgX（Troy Sobotka）: 明るい色を飽和させずに白へ抜くフィルム調の階調。多項式は Benjamin Wrensch の近似
vec3 agx(vec3 v){
  v=mat3(.842479062253094,.0423282422610123,.0423756549057051,.0784335999999992,.878468636469772,.0784336,.0792237451477643,.0791661274605434,.879142973793104)*v;
  v=clamp((log2(max(v,1e-10))+12.47393)/16.5,0.,1.); vec3 a=v*v,b=a*a;
  return 15.5*b*a-40.14*b*v+31.96*b-6.868*a*v+.4298*a+.1191*v-.00232; }
vec3 agxOut(vec3 v){ return mat3(1.19687900512017,-.0528968517574562,-.0529716355144438,-.0980208811401368,1.15190312990417,-.0980434501171241,-.0990297440797205,-.0989611768448433,1.15107367264116)*v; }
void main(){
  vec2 d=vUv-.5; float r2=dot(d*vec2(1.,1./uAsp*1.2),d*vec2(1.,1./uAsp*1.2));
  // 鮮鋭化（TAA のぼけ戻し）。周りの明暗の幅を超えないので縁取りが出ない
  vec3 c=tc(vec2(0.)),n=tc(vec2(0.,1.)),s=tc(vec2(0.,-1.)),e=tc(vec2(1.,0.)),w=tc(vec2(-1.,0.)); const vec3 Y=vec3(.25,.5,.25);
  float yc=dot(c,Y),yn=dot(n,Y),ys=dot(s,Y),ye=dot(e,Y),yw=dot(w,Y),lo=min(yc,min(min(yn,ys),min(ye,yw))),hi=max(yc,max(max(yn,ys),max(ye,yw)));
  float amp=sqrt(clamp(min(lo,1.2-min(hi,1.2))/max(hi,1e-4),0.,1.)),y2=clamp(yc+(yc-(yn+ys+ye+yw)*.25)*uSharp*(.35+amp),lo,hi); c*=y2/max(yc,1e-5);
  vec2 ca=d*r2*.0035; c.r+=textureLod(tC,vUv-ca,0.).r-textureLod(tC,vUv,0.).r; c.b+=textureLod(tC,vUv+ca,0.).b-textureLod(tC,vUv,0.).b; c=max(c,0.);
  c=mix(c,tent(tB,vUv,uBT)*${BLOOM_N.toFixed(5)},uBloom);
  c+=textureLod(tS,vUv,0.).rgb*uShaftC*uShaft;
  float ev=clamp((uKey-texelFetch(tE,ivec2(0),0).r)*.35,-.6,.75); // 目の順応は控えめに
  c*=uExp*1.62*exp2(ev)*(1.-r2*.62);
  vec3 g=agx(c); float l=dot(g,vec3(.2126,.7152,.0722));
  g=pow(max(g,0.),vec3(1.56)); l=dot(g,vec3(.2126,.7152,.0722)); g=mix(vec3(l),g,1.34); // コントラストと彩度
  g=mix(g,g*vec3(.95,1.,1.07),(1.-smoothstep(0.,.5,l))*.6); g=mix(g,g*vec3(1.035,1.,.955),smoothstep(.45,1.,l)*.6); // 影を青へ、明部を暖色へ
  g=clamp(agxOut(g),0.,1.);
  g+=(h(gl_FragCoord.xy+fract(uT)*917.)+h(gl_FragCoord.yx+fract(uT)*311.)-1.)*.011*(1.-l*.6); // フィルムの粒子（階調の縞も消す）
  g*=1.-uFade; float bar=uCine*(.5-.5*uAsp/2.39); if(abs(d.y)>.5-max(bar,0.)) g=vec3(0.);
  gl_FragColor=vec4(g,1.);
}`

type Uni = Record<string, THREE.IUniform>
const pass = (fragmentShader: string, uniforms: Uni, o: THREE.ShaderMaterialParameters = {}) => new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader, uniforms, depthTest: false, depthWrite: false, blending: THREE.NoBlending, ...o })
const target = (o: THREE.RenderTargetOptions = {}) => new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, ...o })
const halton = (i: number, b: number) => { let f = 1, r = 0; while (i > 0) { f /= b; r += f * (i % b); i = Math.floor(i / b) } return r }

export class Post {
  /** 入/切（見比べと、動きのぶれが苦手な人のため） */
  on = { occ: true, taa: true, blur: true, bloom: true, shaft: true }
  scene = target({ depthBuffer: true, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthTexture: new THREE.DepthTexture(4, 4, THREE.FloatType) })
  private occ = [target({ minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter }), target({ minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter })] as const
  private vel = target({ format: THREE.RGFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter })
  private hist = [target(), target()]
  private down = Array.from({ length: LEVELS }, (_, i) => target(i ? {} : { generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter }))
  private shafts = [target(), target()] as const
  private tiles = [target({ format: THREE.RGFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter }), target({ format: THREE.RGFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter })] as const
  private work = [target(), target()] as const
  private meter = [target({ minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter }), target({ minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter })]
  private quad = new FullScreenQuad()
  private boxes: THREE.Mesh
  private boxScene = new THREE.Scene()
  // 共有する uniform
  private d = { tDepth: { value: this.scene.depthTexture as THREE.Texture }, uP: { value: new THREE.Vector4() }, uZ: { value: new THREE.Vector3() } }
  private f = { value: 0 }; private out = { value: new THREE.Vector2() }; private inn = { value: new THREE.Vector2() }; private q = { value: new THREE.Vector4() }
  private shut = { value: 0 }; private max = { value: 24 }
  private m = {
    occ: pass(OCC, { ...this.d, uSize: this.inn, uL: { value: new THREE.Vector3() }, uF: this.f }),
    occBlur: pass(OCC_BLUR, { tO: { value: this.occ[0].texture }, uSize: { value: new THREE.Vector2() } }),
    vel: pass(VEL, { ...this.d, uToPrev: U.uToPrev, uQ: this.q }),
    taa: pass(TAA, { tC: { value: this.scene.texture }, tV: { value: this.vel.texture }, tH: { value: null }, tDepth: this.d.tDepth, uIn: this.inn, uOut: this.out, uJit: { value: new THREE.Vector2() }, uRev: U.uRevZ, uKeep: { value: 0 } }),
    down: pass(DOWN, { tC: { value: null }, uT: { value: new THREE.Vector2() } }),
    up: pass(UP, { tC: { value: null }, uT: { value: new THREE.Vector2() }, uK: { value: BLOOM_R } }, { blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendEquation: THREE.AddEquation, transparent: true }),
    shaft: pass(SHAFT, { ...this.d, tC: { value: null }, uSun: { value: new THREE.Vector2() }, uPass: { value: 0 }, uAsp: { value: 1 }, uF: this.f }),
    tile: pass(TILE, { tV: { value: this.vel.texture }, uOut: this.out, uShut: this.shut, uMax: this.max }),
    tileMax: pass(TILE_MAX, { tT: { value: this.tiles[0].texture } }),
    blur: pass(BLUR, { ...this.d, tC: { value: null }, tV: { value: this.vel.texture }, tT: { value: this.tiles[1].texture }, uOut: this.out, uShut: this.shut, uMax: this.max, uF: this.f }),
    meter: pass(METER, { ...this.d, tC: { value: this.down[0]!.texture }, tE: { value: null }, uK: { value: 0 }, uKeep: { value: 0 } }),
    dof: pass(DOF, { ...this.d, tC: { value: null }, tE: { value: null }, uOut: this.out, uF: this.f }),
    final: pass(FINAL, {
      tC: { value: null }, tB: { value: this.down[1]!.texture }, tS: { value: this.shafts[1].texture }, tE: { value: null }, uOut: this.out, uBT: { value: new THREE.Vector2() },
      uExp: { value: 1 }, uT: { value: 0 }, uAsp: { value: 1.7 }, uCine: { value: 0 }, uFade: { value: 0 }, uBloom: { value: 0 }, uShaft: { value: 0 }, uSharp: { value: 0.55 }, uKey: { value: -2 }, uShaftC: { value: new THREE.Color() },
    }),
  }
  /** 画面全体に掛かる設定（露出・シネマ枠・暗転など） */
  get look() { return this.m.final.uniforms as Record<'uExp' | 'uT' | 'uCine' | 'uFade' | 'uKey' | 'uSharp', { value: number }> }
  private view = new THREE.Matrix4(); private prevView = new THREE.Matrix4(); private prevEye = new THREE.Vector3(1e9, 0, 0)
  private prevP = new THREE.Vector4(1, 1, 0, 0)
  private n = 0; private keep = false; private still = false
  constructor(private r: THREE.WebGLRenderer, private movers: Movers) {
    const mat = new THREE.ShaderMaterial({ vertexShader: VEL_BOX_V, fragmentShader: VEL_BOX, uniforms: { ...this.d, uQ: this.q, uProj: { value: new THREE.Matrix4() } }, depthTest: false, depthWrite: false, side: THREE.BackSide, blending: THREE.NoBlending })
    this.boxes = new THREE.Mesh(movers.geo, mat)
    this.boxes.frustumCulled = false
    this.boxScene.add(this.boxes)
    for (const t of this.meter) t.setSize(1, 1)
  }
  /** 出力の画素数。変わったときだけ履歴を捨てる */
  setOutput(w: number, h: number) {
    if (this.out.value.x === w && this.out.value.y === h) return
    this.out.value.set(w, h)
    const at = (t: THREE.WebGLRenderTarget, k: number) => t.setSize(Math.max(1, Math.ceil(w / k)), Math.max(1, Math.ceil(h / k)))
    for (const t of [...this.hist, ...this.work]) at(t, 1)
    this.down.forEach((t, i) => at(t, 2 << i))
    for (const t of this.shafts) at(t, 4)
    for (const t of this.tiles) at(t, 20)
    this.max.value = h * 0.013
    this.keep = false
  }
  /** 場面を描く画素数（負荷に応じて変わる） */
  setInput(w: number, h: number) {
    if (this.inn.value.x === w && this.inn.value.y === h) return
    this.inn.value.set(w, h)
    this.scene.setSize(w, h); this.vel.setSize(w, h)
    for (const t of this.occ) t.setSize(Math.ceil(w / 2), Math.ceil(h / 2))
    this.m.occBlur.uniforms.uSize!.value.set(this.occ[0].width, this.occ[0].height)
    U.uAoS.value.z = 0 // 大きさが変わった直後の 1 コマは遮蔽を使わない
  }
  /** 視点が飛んだとき。履歴を使わずに始める */
  cut() { this.keep = false }
  private run(m: THREE.ShaderMaterial, to: THREE.WebGLRenderTarget | null) { this.quad.material = m; this.r.setRenderTarget(to); this.quad.render(this.r) }

  /** 場面を描いてから画面に出すまで。carrier は視点を乗せて動いている物 */
  render(scene: THREE.Scene, cam: THREE.PerspectiveCamera, dt: number, sun: THREE.Vector3, carrier: THREE.Object3D | null, haze: number) {
    const r = this.r, m = this.m, P = cam.projectionMatrix, e = P.elements, W = this.inn.value.x, H = this.inn.value.y
    if (cam.position.distanceTo(this.prevEye) > 150 && !carrier) this.cut()
    this.view.copy(cam.matrixWorldInverse)
    if (!this.keep) { this.prevView.copy(this.view); U.uAoS.value.z = 0 }
    // ---- 前のコマとの対応 ----
    U.uToPrev.value.multiplyMatrices(this.prevView, cam.matrixWorld)
    U.uAoS.value.w = carrier && this.movers.carry(carrier, cam.matrixWorld, this.prevView, U.uToPrevC.value) ? 1 : 0
    this.movers.update(cam.position, this.view, cam.matrixWorld, this.prevView)
    this.f.value = this.n % 64; U.uDith.value = this.on.taa ? this.n % 64 : 0
    U.uAoS.value.x = this.occ[0].width; U.uAoS.value.y = this.occ[0].height
    // ---- 場面 ----
    const phases = Math.min(32, Math.ceil(8 * (this.out.value.x / W) ** 2)), i = (this.n % phases) + 1, on = this.on.taa
    const jx = on ? halton(i, 2) - 0.5 : 0, jy = on ? halton(i, 3) - 0.5 : 0, e8 = e[8]!, e9 = e[9]!
    e[8] = e8 - (2 * jx) / W; e[9] = e9 - (2 * jy) / H
    cam.projectionMatrixInverse.copy(P).invert()
    r.setRenderTarget(this.scene)
    r.render(scene, cam)
    // 描画の中で逆転深度の行列に作り直されることがあるので、使った値を読み直す（最初の 1 コマだけ、ずらしが消える）
    this.d.uP.value.set(e[0]!, e[5]!, e[8]!, e[9]!)
    this.d.uZ.value.set(e[10]!, e[14]!, U.uRevZ.value)
    ;(this.boxes.material as THREE.ShaderMaterial).uniforms.uProj!.value.copy(P)
    const jit = m.taa.uniforms.uJit!.value as THREE.Vector2
    jit.set(((e8 - e[8]!) * W) / 2, ((e9 - e[9]!) * H) / 2)
    this.q.value.set(e[0]!, e[5]!, this.keep ? this.prevP.x : e[0]!, this.keep ? this.prevP.y : e[5]!)
    // ---- 遮蔽と接触影（次のコマで使う） ----
    if (this.on.occ) {
      ;(m.occ.uniforms.uL!.value as THREE.Vector3).copy(sun).transformDirection(this.view)
      this.run(m.occ, this.occ[0])
      this.run(m.occBlur, this.occ[1])
      U.uAoT.value = this.occ[1].texture
    }
    // ---- 速度 ----
    this.run(m.vel, this.vel)
    if (this.movers.count) { r.autoClear = false; r.render(this.boxScene, cam); r.autoClear = true }
    // ---- 時間的アンチエイリアス ----
    const [now, old] = [this.hist[this.n & 1]!, this.hist[(this.n + 1) & 1]!]
    m.taa.uniforms.tH!.value = old.texture
    m.taa.uniforms.uKeep!.value = this.keep && on ? 1 : 0
    this.run(m.taa, now)
    // ---- 縮小（0 段目は次のコマの反射の元絵を兼ねる） ----
    const down = (from: THREE.WebGLRenderTarget, to: THREE.WebGLRenderTarget) => { m.down.uniforms.tC!.value = from.texture; m.down.uniforms.uT!.value.set(1 / from.width, 1 / from.height); this.run(m.down, to) }
    down(now, this.down[0]!)
    U.uPrevC.value = this.down[0]!.texture
    const [mt, mo] = [this.meter[this.n & 1]!, this.meter[(this.n + 1) & 1]!]
    m.meter.uniforms.tE!.value = mo.texture
    m.meter.uniforms.uK!.value = 1 - Math.exp(-dt * 1.4)
    m.meter.uniforms.uKeep!.value = this.keep ? 1 : 0
    this.run(m.meter, mt)
    if (this.on.bloom) {
      for (let k = 1; k < LEVELS; k++) down(this.down[k - 1]!, this.down[k]!)
      r.autoClear = false
      for (let k = LEVELS - 1; k > 1; k--) { const t = this.down[k]!; m.up.uniforms.tC!.value = t.texture; m.up.uniforms.uT!.value.set(1 / t.width, 1 / t.height); this.run(m.up, this.down[k - 1]!) }
      r.autoClear = true
    }
    // ---- 光芒 ----
    const s = (m.occ.uniforms.uL!.value as THREE.Vector3).copy(sun).transformDirection(this.view)
    let ray = 0
    if (this.on.shaft && s.z < -0.12 && haze > 0) {
      const x = (e[0]! * s.x) / -s.z, y = (e[5]! * s.y) / -s.z, far = Math.max(Math.abs(x), Math.abs(y))
      ray = haze * (1 - THREE.MathUtils.smoothstep(far, 1, 1.9))
      if (ray > 0.005) {
        m.shaft.uniforms.uSun!.value.set(x * 0.5 + 0.5, y * 0.5 + 0.5); m.shaft.uniforms.uAsp!.value = cam.aspect
        m.shaft.uniforms.tC!.value = this.down[0]!.texture; m.shaft.uniforms.uPass!.value = 0; this.run(m.shaft, this.shafts[0])
        m.shaft.uniforms.tC!.value = this.shafts[0].texture; m.shaft.uniforms.uPass!.value = 1; this.run(m.shaft, this.shafts[1])
      }
    }
    // ---- モーションブラー: 1/160 秒の露光。何も動いていないコマは飛ばす ----
    let c = now
    this.still = this.view.equals(this.prevView) && !this.movers.count
    if (this.on.blur && this.keep && !this.still) {
      this.shut.value = Math.min(0.5, 1 / 160 / Math.max(dt, 1e-3))
      this.run(m.tile, this.tiles[0]); this.run(m.tileMax, this.tiles[1])
      m.blur.uniforms.tC!.value = c.texture
      this.run(m.blur, this.work[0]); c = this.work[0]
    }
    const F = m.final.uniforms
    if (F.uCine!.value > 0.5) { m.dof.uniforms.tC!.value = c.texture; m.dof.uniforms.tE!.value = mt.texture; this.run(m.dof, this.work[1]); c = this.work[1] }
    // ---- 仕上げ ----
    F.tC!.value = c.texture; F.tE!.value = mt.texture; F.uAsp!.value = cam.aspect
    F.uBT!.value.set(1 / this.down[1]!.width, 1 / this.down[1]!.height)
    F.uBloom!.value = this.on.bloom ? 0.055 : 0
    F.uShaft!.value = ray * 0.6
    this.run(m.final, null)
    // ---- 次のコマへ ----
    U.uPP.value.copy(this.d.uP.value)
    this.prevP.set(e[0]!, e[5]!, 0, 0)
    e[8] = e8; e[9] = e9
    cam.projectionMatrixInverse.copy(P).invert()
    this.prevView.copy(this.view); this.prevEye.copy(cam.position)
    this.movers.keep()
    U.uAoS.value.z = this.on.occ ? 1 : 0
    this.keep = true
    this.n++
  }
  dispose() {
    for (const t of [this.scene, ...this.occ, this.vel, ...this.hist, ...this.down, ...this.shafts, ...this.tiles, ...this.work, ...this.meter]) t.dispose()
    for (const x of Object.values(this.m)) x.dispose()
    ;(this.boxes.material as THREE.Material).dispose()
  }
}
