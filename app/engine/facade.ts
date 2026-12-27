import * as THREE from 'three'
import { patch } from './atmosphere'
import { rng } from './world'

// 汎用の建物の外壁。窓の割り付けは表（LAYOUT）で持ち、壁の絵（シェーダー）と立体の付属物（town.ts）が同じ表を引く。

/** 外壁の塗り（線形色）。種 sd から JS とシェーダーで同じ色を選ぶ。白とクリームが多く、色のある家は淡い */
const PAL = [[0.70, 0.69, 0.655], [0.655, 0.6, 0.495], [0.545, 0.54, 0.52], [0.6, 0.515, 0.445], [0.575, 0.6, 0.575], [0.73, 0.725, 0.7], [0.45, 0.425, 0.38], [0.66, 0.64, 0.585]] as const
export const wallTint = (sd: number) => PAL[Math.min(7, Math.floor(sd * 8))]!
/** 乱数を外壁の種にする（1024 段。JS とシェーダーで同じ整数に戻せる） */
export const wallSeed = (v: number) => (Math.floor(v * 1024) + 0.5) / 1024

/** 階の割り付け: 1 階の店の高さ g0、その上の階数 n、階高 f。h は 1 階の床から壁の上端まで */
export function floors(H: number, shop: boolean) {
  const h = Math.max(0.5, H)
  let g0 = shop ? Math.min(3.7, h) : 0, n = Math.floor((h - g0) / 3.1 + 0.35)
  if (!n) { if (shop) g0 = h; else n = 1 }
  return { g0, n, f: n ? (h - g0) / n : 0 }
}

/** 柱間（m）。外壁の型 0–4 ごと。1 と 3 は中層の事務所 */
const BAY = [3.3, 2.8, 3.2, 3.5, 3.6]
/** 窓の種類 1–5 の [幅, 下端, 上端]（階の床から、m）: 1 浴室などのジャロジー窓、2・3 腰窓、4 掃き出し窓、5 4 枚建ての腰窓 */
const WINDOW = [[0, 0, 0], [0.64, 1.42, 2.02], [1.25, 1, 2.08], [1.72, 0.9, 2.08], [1.76, 0.07, 2.06], [2.6, 0.9, 2.1]] as const
/** 窓の割り付け表: 256 通り × 柱間 64。下 3 ビット = 窓の種類（0 は壁）、8 = 1 階の腰窓を掃き出しにする、16 = 窓の上に小庇 */
const LW = 64, LAYOUT = new Uint8Array(LW * 256)
{
  const r = rng(3317)
  for (let j = 0; j < 256; j++) {
    const flag = (r() < 0.55 ? 8 : 0) | (r() < 0.62 ? 16 : 0)
    for (let i = 0, last = 1; i < LW; i++) {
      const u = r(); let k = u < 0.17 ? 0 : u < 0.34 ? 1 : u < 0.52 ? 2 : u < 0.86 ? 3 : 5
      if (k < 2 && last < 2) k = 3 // 窓のない壁や小窓ばかりが続かないように
      last = k
      LAYOUT[j * LW + i] = k | flag
    }
  }
}
const layoutTex = new THREE.DataTexture(LAYOUT, LW, 256, THREE.RedFormat, THREE.UnsignedByteType)
layoutTex.needsUpdate = true

export type Seed = [number, number, number, number]
/** 壁の面の番号（シェーダーと同じ）: 1 +x、2 -x、3 +z、4 -z。多角形の壁はどれも 3 で、辺の番号 salt で割り付けを変える */
export interface Wall { face: number; salt: number; len: number }
export const wallBays = (s: Seed, w: Wall) => { const n = Math.max(1, Math.floor(w.len / BAY[Math.floor(s[1] * 5)]! + 0.5)); return { n, w: w.len / n } }
/** 柱間 i の窓。x は面の中心から（外から見て右が正。onF の t と同じ）、y は階の床から。窓がなければ null */
export function windowAt(s: Seed, w: Wall, i: number, fh: number, o: { ground: boolean; balcony: boolean }) {
  const st = Math.floor(s[1] * 5), b = wallBays(s, w), v = LAYOUT[((Math.floor(s[0] * 1024) * 7 + w.face * 61 + w.salt * 37) & 255) * LW + (i & 63)]!
  let k = v & 7
  if (k > 1 && (o.balcony || (o.ground && v & 8))) k = 4
  const office = st === 1 || st === 3, D = st === 1 ? [b.w - 0.14, 0.85, 2.4] : st === 3 ? [b.w - 0.8, 0.75, 2.4] : WINDOW[k]!
  const W = Math.min(D[0]!, b.w - (st === 1 ? 0.14 : 0.4)), y1 = Math.min(D[2]!, fh - 0.3)
  if ((k === 0 && !office) || b.w < 1.3 || W <= 0.3 || y1 - D[1]! <= 0.35) return null
  return { x: w.len / 2 - (i + 0.5) * b.w, w: W, y0: D[1]!, y1, kind: k, eave: !office && !o.balcony && !!(v & 16) && (k === 2 || k === 3 || k === 5) }
}

/** 店の看板（店名は架空）。横 8:縦 1 を 2 列 × 8 段 */
let shopTex: THREE.Texture | undefined
function shopSigns() {
  if (shopTex) return shopTex
  const c = document.createElement('canvas'); c.width = 2048; c.height = 1024
  const g = c.getContext('2d')!, r = rng(515)
  const L: [string, string, string, string][] = [
    ['八重山そば 星屋', 'そば・定食', '#e9e2d0', '#3a2417'], ['軌道珈琲店', 'COFFEE & TOAST', '#2c2a28', '#e8dcc4'], ['浜風薬局', '処方せん受付', '#eef0ec', '#1f6a4a'], ['まるみ商店', '酒・たばこ・食料品', '#dcd6c6', '#8c2a1e'],
    ['南星理容室', 'BARBER', '#e4e6e6', '#1d3c66'], ['てぃだ食堂', '日替わり定食', '#8f2f22', '#f3ead6'], ['潮騒工務店', '新築・増改築', '#d9dbd8', '#243f5c'], ['ハルシオン旅行社', '離島・軌道 きっぷ', '#1f3d58', '#eef1f0'],
    ['みやら時計店', '時計・めがね', '#e6e1d4', '#30302e'], ['島の民芸 結', 'みんさー・陶器', '#4a3524', '#eadfc8'], ['やいま電器', '家電・修理', '#e9e9e4', '#a33222'], ['居酒屋 ゆんたく', '泡盛・島料理', '#241d18', '#e6b765'],
    ['石垣クリーニング', '当日仕上げ', '#dfe7ea', '#1c5682'], ['つり具の海人', 'えさ・氷', '#2a5f7c', '#f0ede2'], ['星図書房', '本・雑誌・文具', '#ece7d8', '#2f4a36'], ['花城不動産', '賃貸・売買', '#e8e4da', '#7a2a3a'],
  ]
  L.forEach(([a, b, bg, fg], i) => {
    const x = (i % 2) * 1024, y = Math.floor(i / 2) * 128
    g.fillStyle = bg; g.fillRect(x, y, 1024, 128); g.fillStyle = fg; g.textBaseline = 'middle'
    g.textAlign = 'left'; g.font = `700 ${72 + Math.floor(r() * 12)}px "Hiragino Sans","Noto Sans JP",sans-serif`
    const wa = g.measureText(a).width
    g.font = g.font.replace(/^700/, '700')
    g.fillText(a, x + 512 - wa / 2 - 110, y + 66)
    g.font = '500 34px "Hiragino Sans","Noto Sans JP",sans-serif'; g.fillText(b, x + 512 + wa / 2 - 80, y + 74)
  })
  const t = (shopTex = new THREE.CanvasTexture(c)); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8
  return t
}

/** 外壁の材質。窓枠・窓台・カーテン・雨だれ・店構えまで描き、奥の部屋はインテリアマッピング、窓の彫りと小庇の影は太陽の向きから解析的に求める。
 *  aSeed = [種, 型, 1 階が店, 壁の下端から 1 階の床までの高さ（基礎）]、aFace = [玄関の面, 玄関の柱間, ベランダの面（+8 で小庇なし）, 割り付けのずらし] */
/** pane: 板 1 枚をまるごと窓 1 組（s[2]>0.5 なら店先のガラス）として描く。施設の窓に使う */
export function townMaterial(pane = false) {
  return patch(new THREE.MeshStandardMaterial({ color: 0xffffff }), {
    key: pane ? 'pane' : 'town', lamps: true, direct: 'fS', plain: 'fP',
    uniforms: pane ? {} : { uLayout: { value: layoutTex }, uShop: { value: shopSigns() } },
    vertPars: 'attribute vec4 aSeed; attribute vec4 aFace; varying vec3 vL; varying vec3 vNL; varying vec3 vVL; varying vec4 vS; flat varying vec4 vF; varying vec3 vDim; varying vec3 vTX;',
    vert: /* glsl */ `{
      vec3 sc=vec3(length(instanceMatrix[0].xyz),length(instanceMatrix[1].xyz),length(instanceMatrix[2].xyz));
      mat3 R=mat3(instanceMatrix[0].xyz/sc.x,instanceMatrix[1].xyz/sc.y,instanceMatrix[2].xyz/sc.z);
      vL=position*sc; vNL=normal; vS=aSeed; vF=aFace; vDim=sc; vVL=(vWP-cameraPosition)*R;
      vTX=R*(abs(normal.x)>abs(normal.z)?vec3(0.,0.,sign(normal.x)):vec3(-sign(normal.z),0.,0.)); }`,
    fragPars: /* glsl */ `
      varying vec3 vL; varying vec3 vNL; varying vec3 vVL; varying vec4 vS; flat varying vec4 vF; varying vec3 vDim; varying vec3 vTX; float fR,fM,fS,fP; vec3 fE; vec2 fT;
      ${pane ? '' : 'uniform sampler2D uLayout,uShop;'}
      const vec3 PAL[8]=vec3[8](${PAL.map(c => `vec3(${c.map(v => v.toFixed(3)).join()})`).join()});
      float bx(vec2 p,vec4 r,vec2 w){ vec2 a=smoothstep(r.xz-w,r.xz+w,p)*(1.-smoothstep(r.yw-w,r.yw+w,p)); return a.x*a.y; }
      float ln(float d,float h,float w){ return 1.-smoothstep(h-w*.5,h+w,abs(d)); }
      /** 間隔 p の目地までの距離 */
      float jd(float x,float p){ return abs(fract(x/p+.5)-.5)*p; }`,
    color: /* glsl */ `
      {
        vec3 an=abs(vNL); float sd=vS.x; int st=int(vS.y*5.); fE=vec3(0.); fT=vec2(0.); fM=0.; fS=1.; fP=0.;
        vec3 wall=${pane ? 'vec3(.5,.49,.46)' : 'PAL[int(min(sd*8.,7.))]'};
        if(an.y>.6){ // 屋上: 防水の塗り分け、継ぎ目、水たまりの跡と黒ずみ
          float k=h11(sd*37.); vec3 c=k<.25?vec3(.27,.32,.295):k<.75?vec3(.375,.37,.345):vec3(.47,.46,.435);
          float n=vn(vWP.xz*.55), m=vn(vWP.xz*2.7), s=vn(vWP.xz*13.); vec2 e=vDim.xz*.5-abs(vL.xz); float fw=fwidth(vL.x)+fwidth(vL.z);
          c*=.84+.2*n+.12*(s-.5); c=mix(c,vec3(.13,.13,.115),smoothstep(.5,.9,n*.55+m*.3+s*.15)*.6);
          c=mix(c,vec3(.12,.12,.105),smoothstep(1.1,.1,min(e.x,e.y)+m*.7)*.55); // 立ち上がりのきわに溜まる汚れ
          c*=1.-.35*(1.-smoothstep(.008,.02+fw,min(jd(vL.x,2.4),jd(vL.z,2.4))))*smoothstep(.5,.1,fw);
          diffuseColor.rgb=c; fR=mix(.93,.7,smoothstep(.6,.9,n));
        } else {
          bool sx=an.x>an.z; vec2 wdt=sx?vDim.zy:vDim.xy; float B0=vS.w;
          vec2 uv=vec2((sx?vL.z*sign(vNL.x):-vL.x*sign(vNL.z))+wdt.x*.5,vL.y-B0);
          vec3 vd=sx?vec3(vVL.z*sign(vNL.x),vVL.y,-vVL.x*sign(vNL.x)):vec3(-vVL.x*sign(vNL.z),vVL.y,-vVL.z*sign(vNL.z)); vd=normalize(vd); vd.z=max(vd.z,.04);
          float face=sx?(vNL.x>0.?1.:2.):(vNL.z>0.?3.:4.), H=max(.5,wdt.y-B0);
          float px=max(fwidth(uv.x),fwidth(uv.y)), near=smoothstep(.07,.02,px), mid=smoothstep(.45,.12,px); // 1 画素の大きさ(m)
          vec3 sL=vec3(dot(uSunDir,vTX),uSunDir.y,dot(uSunDir,cross(vec3(0.,1.,0.),vTX))); // 壁の座標での太陽の向き（z は壁の外向き）
          bool hasShop=vS.z>.5; float g0=hasShop?${pane ? 'H' : 'min(3.7,H)'}:0.; float nf=${pane ? '1.' : 'floor((H-g0)/3.1+.35)'}; if(nf<.5){ if(hasShop) g0=H; else nf=1.; }
          // 階高 fh が 0 になると室内の計算が 0 除算で NaN・無限大になり、光のにじみで画面中に広がって真っ暗になる。
          // 壁全体が店（g0 = H）なら上端も店、店がない（g0 = 0）なら下端も店にしない。念のため fh に下限も付ける
          bool shop=g0>0.&&(uv.y<g0||g0>=H); float fh=max(shop?g0:(H-g0)/max(nf,1.),.05), fy=shop?uv.y:uv.y-g0;
          vec2 w=vec2(px*.7);
          // ---- 柱間と窓の割り付け（windowAt と同じ式） ----
          bool office=st==1||st==3, door=false, eave=false, jal=false; vec4 q=vec4(0.);
          ${pane ? `
          vec2 cs=vec2(wdt.x,fh), id=vec2(0.,shop?-1.:0.), f=vec2(uv.x,fy); q=vec4(0.,cs.x,0.,fh);` : `
          float bay=shop?4.2:st==0?${BAY[0]!.toFixed(1)}:st==1?${BAY[1]!.toFixed(1)}:st==2?${BAY[2]!.toFixed(1)}:st==3?${BAY[3]!.toFixed(1)}:${BAY[4]!.toFixed(1)};
          float nb=max(1.,floor(wdt.x/bay+.5)); vec2 cs=vec2(wdt.x/nb,fh); vec2 id=vec2(clamp(floor(uv.x/cs.x),0.,nb-1.),shop?-1.:floor(fy/fh)); vec2 f=vec2(uv.x-id.x*cs.x,shop?fy:fy-id.y*fh);
          if(uv.y<0.){}
          else if(shop) q=vec4(.2,cs.x-.2,.05,min(2.62,fh-.3));
          else {
            int lay=int(texelFetch(uLayout,ivec2(int(id.x)&63,(int(sd*1024.)*7+int(face)*61+int(vF.w+.5)*37)&255),0).r*255.+.5), kd=lay&7, bz=int(vF.z+.5);
            bool low=id.y<.5&&!hasShop, balc=abs(float(bz&7)-face)<.5&&!low;
            door=low&&abs(vF.x-face)<.5&&abs(vF.y-id.x)<.5;
            if(kd>1&&(balc||(low&&(lay&8)!=0))) kd=4;
            vec3 D=st==1?vec3(cs.x-.14,.85,2.4):st==3?vec3(cs.x-.8,.75,2.4):${WINDOW.slice(1, 5).map((d, i) => `kd==${i + 1}?vec3(${d.map(v => v.toFixed(2)).join()})`).join(':')}:vec3(${WINDOW[5]!.map(v => v.toFixed(2)).join()});
            float ww=min(D.x,cs.x-(st==1?.14:.4)), hd=min(D.z,fh-.3);
            if(!door&&(kd>0||office)&&cs.x>=1.3&&ww>.3&&hd-D.y>.35) q=vec4(cs.x*.5-ww*.5,cs.x*.5+ww*.5,D.y,hd);
            jal=kd==1&&!office; eave=q.y>0.&&bz<8&&!balc&&!office&&(lay&16)!=0&&(kd==2||kd==3||kd==5);
          }`}
          float occ=h21(id+vec2(face*17.+sd*113.+vF.w*5.,sd*57.));
          bool win=q.y>0.; float hole=${pane ? '1.' : 'win?bx(f,q,w):0.'}, rec=shop?.2:.11;
          vec2 g=f+vd.xy/vd.z*rec; float in1=win?mix(1.,bx(g,q,w),mid):0.; // 窓の面
          // ---- 直達光の影: 窓の彫りと、上の小庇 ----
          if(sL.z>.01){
            if(hole*in1>0.) fS=mix(1.,bx(g+sL.xy/sL.z*rec,q,w+.006),hole*in1*mid);
            if(eave){ vec2 o=in1>.5?g:f; float dy=q.w+.17-o.y, k=dy/max(sL.y,.02), z=k*sL.z-(in1>.5&&hole>.5?rec:0.), x=o.x+sL.x*k;
              fS*=1.-mid*step(0.,dy)*step(0.,z)*(1.-smoothstep(.40,.45,z))*smoothstep(q.x-.24,q.x-.18,x)*(1.-smoothstep(q.y+.18,q.y+.24,x)); }
          }
          // ---- 外壁の仕上げ: 0 塗装、1 吹き付け、2 小口タイル、3 打放し ----
          float fk=h11(sd*53.), age=.08+.95*pow(h11(sd*23.),1.5); int fin=office?(fk<.5?2:fk<.8?0:3):fk<.52?0:fk<.84?1:fk<.92?2:3;
          float tone=vn(uv*vec2(.22,.3)+sd*31.+face*7.), mot=vn(uv*vec2(2.7,2.1)+sd*17.), fine=vn(uv*37.);
          vec3 c=wall; float wR=.86;
          if(fin==2){ float t=h11(sd*19.); c=t<.35?vec3(.33,.215,.16):t<.75?vec3(.60,.58,.53):vec3(.40,.40,.39); vec2 ts=vec2(.1,.05), tl=uv/ts; vec2 tj=vec2(jd(uv.x,.1),jd(uv.y,.05));
            c*=mix(1.,.86+.28*h21(floor(tl+.5)),near); c=mix(c,vec3(.34,.33,.31),near*smoothstep(.0045,.002,min(tj.x,tj.y)-px*.25)*.8); wR=.42; }
          else if(fin==3){ vec2 fj=vec2(jd(uv.x,1.8),jd(uv.y,.9)), pc=vec2(jd(uv.x+.225,.45),jd(uv.y+.225,.6)); // 型枠の目地とセパレーターの穴
            c=vec3(.42,.415,.395)*(.93+.14*h21(floor(uv/vec2(1.8,.9)+.5)+sd*9.)); c*=1.-.35*mid*max(ln(fj.x,.005,px),ln(fj.y,.005,px)); c*=1.-.6*near*(1.-smoothstep(.011,.014+px,length(pc))); wR=.8; }
          else if(fin==1) fT=(vec2(vn(uv*46.+3.),vn(uv*46.+41.))-.5)*.34*near;
          c*=.955+.075*tone+.06*(mot-.5)+.07*(fine-.5)*near;
          if(fin<2&&h11(sd*71.)<.22) c=mix(c,c*vec3(.62,.58,.54),step(uv.y,.95)*step(0.,uv.y)); // 腰壁の塗り分け
          // ---- 汚れ: 上端から垂れる黒い筋、窓台の両端の筋、足元の泥はね ----
          float s1=vn(vec2(uv.x*7.+sd*9.+face*5.,uv.y*.3)), s2=vn(vec2(uv.x*23.+sd*5.,uv.y*.6+face)), s3=vn(vec2(uv.x*.9+sd*71.,uv.y*.1+face*3.)), dt=H-uv.y;
          float dirt=smoothstep(.34,.8,s1*.55+s2*.45)*exp(-max(dt,0.)/(.25+2.8*s3*s3))*.95+smoothstep(.45,.95,s3*.6+mot*.4)*.22;
          float slab=shop?0.:fh-f.y; if(!shop&&id.y<nf-1.) dirt+=smoothstep(.5,.0,slab)*smoothstep(.4,.8,s1)*.3;
          if(win&&!shop&&${pane ? 'false' : 'true'}){ float dr=q.z-f.y, e=min(abs(f.x-q.x),abs(f.x-q.y)); // 窓台から垂れた筋
            dirt+=step(0.,dr)*(smoothstep(1.5,.0,dr)*(1.-smoothstep(.02,.09,e))*(.35+.65*s2)*.75+smoothstep(.8,.0,dr)*step(q.x,f.x)*step(f.x,q.y)*smoothstep(.45,.8,s2)*.45)*mid; }
          dirt*=age; c=mix(c,c*vec3(.27,.27,.245),clamp(dirt,0.,.82));
          float foot=(1.-smoothstep(.0,.28+.5*mot,uv.y))*(.25+.3*age); c=mix(c,c*vec3(.52,.47,.40),foot);
          if(fin<2&&uv.y>0.) c*=1.-.22*mid*ln(f.y-.012,.007,px)*step(.5,id.y+(hasShop?1.:0.)); // 打ち継ぎ目地
          float ck=vn(uv*vec2(.7,.3)+sd*13.+.35*mot+.05*fine); if(fin<2) c*=1.-.4*near*step(.62,age)*ln(ck-.5,.0012,fwidth(ck)*.7); // ひび
          ${pane ? '' : `
          if(uv.y<0.){ // 基礎と擁壁: 型枠の跡が残るコンクリート。床下の換気口、水切り、地面から上がる湿り
            float dn=-uv.y; c=vec3(.41,.40,.375)*(.84+.18*tone+.14*(mot-.5)+.12*(fine-.5)*near);
            c*=1.-.35*mid*max(ln(jd(uv.x,1.8),.006,px),ln(jd(dn-.9,.9),.006,px)*step(.5,dn));
            c=mix(c,c*vec3(.36,.36,.30),smoothstep(.4,.85,s1*.5+s2*.2+mot*.4)*(.35+.35*smoothstep(0.,1.5,dn)));
            if(!hasShop&&B0>.7){ float v=bx(vec2(f.x-cs.x*.5,dn),vec4(-.2,.2,.12,.27),w); c=mix(c,vec3(.03)+.22*step(.55,fract(f.x/.045))*near,v*mid); }
            c*=1.-.5*mid*ln(uv.y+.014,.012,px); wR=.9; fT*=.4;
          }`}
          if(win&&!shop&&mid>0.) { // 窓台と額縁
            float sill=bx(f,vec4(q.x-.06,q.y+.06,q.z-.06,q.z),w); c=mix(c,(fin==2?vec3(.5):wall)*1.06,sill*mid); c*=1.-.45*mid*bx(f,vec4(q.x-.06,q.y+.06,q.z-.085,q.z-.06),w); }
          // 彫りの内側の面。上と、日の当たらない側を暗く
          vec3 side=wall*(f.y+vd.y/vd.z*rec*.5>q.w-.02?.30:.55); if(f.y<q.z+.2&&g.y<q.z) side=wall*.95;
          c=mix(c,side,hole*(1.-in1)*mid);
          float gl=hole*in1;
          if(gl>.001){
            vec2 sz=vec2(q.y-q.x,q.w-q.z), p=g-q.xz; float af=h11(sd*61.);
            vec3 fc=af<.42?vec3(.47,.48,.49):af<.78?vec3(.06,.052,.045):vec3(.64,.64,.62); // サッシ: 銀、ブロンズ、白
            float kind=h21(id*1.7+sd*5.), fr, bar=min(min(p.x,sz.x-p.x),min(p.y,sz.y-p.y)); fP=gl;
            if(jal){ // ジャロジー窓: 横に並ぶ型板ガラスの羽根
              fr=1.-smoothstep(.026,.026+px*1.2,bar); float sl=fract(p.y/.095); vec3 jc=vec3(.22,.25,.245)*(.6+.5*mix(.5,sl,near))*(1.-.7*near*(1.-smoothstep(.0,.18,sl)));
              c=mix(c,mix(jc,fc,fr),gl); fT=mix(fT,vec2(0.,.26*(1.-fr)*near),gl); wR=mix(wR,mix(.2,.45,fr),gl); fE=gl*(1.-fr)*vec3(1.,.76,.46)*.2*step(occ,.3*uNight); gl=0.; }
            else {
            float pn=${pane ? 'shop?max(1.,floor(sz.x/1.05+.5)):max(1.,floor(sz.x/.95+.5)); if(!shop&&pn>1.) pn=max(2.,floor(pn*.5+.5)*2.)' : 'shop?max(1.,floor(sz.x/1.2+.5)):office?2.:sz.x>2.2?4.:sz.x>.9?2.:1.'}; float pw=sz.x/pn, pi=clamp(floor(p.x/pw),0.,pn-1.);
            fr=1.-smoothstep(.036,.036+px*1.2,bar);
            fr=max(fr,ln(jd(p.x,pw),.024,px)); // 引き違いの召し合わせ
            if(!shop) fr=max(fr,1.-smoothstep(.062,.062+px*1.2,min(p.y,sz.y-p.y)));
            if(shop){ fr=max(fr,ln(p.y-2.12,.028,px)*step(2.4,sz.y)); fr=max(fr,1.-smoothstep(.1,.1+px,p.y)); } else if(${pane ? 'sz.y>1.75' : 'false'}) fr=max(fr,ln(p.y-sz.y*.72,.02,px)*step(.5,h11(sd*29.)));
            fr*=mix(.5,1.,mid); float back=shop?0.:mod(pi,2.); // 奥側の障子
            float lit=shop?step(.2,occ):step(occ,(.24+.28*h21(floor(id/vec2(4.,1.))+sd*71.+face))*uNight);
            bool shut=shop&&lit<.5;
            float shade=uv.y>0.?smoothstep(.0,.4,q.w-g.y):1.; // 上枠の影
            if(shut){ float sl=fract(p.y/.085); vec3 sc=kind<.4?vec3(.42,.43,.42):kind<.7?vec3(.33,.36,.35):vec3(.46,.43,.37); // 降りたシャッター
              c=mix(c,sc*(.74+.36*mix(.5,smoothstep(0.,.8,sl),near))*(.84+.2*mot)*mix(1.,.6,smoothstep(.55,.9,s1)*smoothstep(1.2,.0,p.y)),gl); fT=mix(fT,vec2(0.,(sl-.5)*.5*near),gl); c=mix(c,fc,fr*gl); wR=mix(wR,.5,gl); gl=0.; }
            else {
              vec3 lc=kind<.5?vec3(1.,.68,.38):kind<.8?vec3(1.,.86,.68):vec3(.78,.9,1.); int sk=int(h21(vec2(sd*41.,face))*4.); // 店の種類
              if(shop) lc=sk==1?vec3(1.,.72,.42):sk==3?vec3(.9,.96,1.):vec3(1.,.86,.68);
              float il=mix(.34,1.,uNight); // 昼の室内は外よりずっと暗く見える
              vec3 day=vec3(.62,.70,.76)*(1.-uNight)*.6, room=lc*.34*lit*il+day*.07;
              float dep=shop?6.5:3.8; vec2 gx=vec2(cs.x,fh);
              if(mid>.02){
                vec3 ro=vec3(g,0.),rd=vd+vec3(1e-4); vec3 t3=(step(0.,rd)*vec3(gx,dep)-ro)/rd; float t=min(t3.x,min(t3.y,t3.z)); vec3 h=ro+rd*t;
                float hu=h11(occ*99.); vec3 wc=mix(vec3(.82,.79,.72),vec3(.62,.66,.66),step(.6,hu)); if(hu>.88) wc=vec3(.55,.42,.30); float sh,vu=h.y/fh;
                vec2 sf=vec2(h.x+h.z,h.y); float row=floor(h.y/.42), it=h21(vec2(floor(sf.x*(7.+7.*h11(row+occ))),row)+id*3.), gap=step(.12,fract(h.y/.42))*step(fract(h.y/.42),.45+.5*h11(it*57.)); vec3 goods=mix(vec3(.60,.54,.45)*(.25+.8*it),vec3(.15+.5*h11(it*7.),.13+.36*h11(it*17.),.12+.32*h11(it*41.)),.4);
                if(t==t3.y){ if(rd.y>0.) sh=.6+3.2*ln(abs(fract(h.x/gx.x*2.)-.5),.1,.05)*smoothstep(.45,.3,abs(fract(h.z/1.8)-.5)); else { sh=.42; wc=shop?vec3(.5,.48,.45):vec3(.45,.30,.18); wc*=.85+.2*step(.5,fract(h.x*2.))*step(.5,fract(h.z*2.)); } }
                else if(t==t3.z){ sh=.55+.35*vu; if(shop&&sk==0&&h.y<2.1) wc*=mix(vec3(.3),goods*1.3,gap*step(.15,it));
                  else if(sk==1&&shop){ wc=mix(wc,vec3(.35,.2,.1),step(h.y,1.1)); vec2 mn=abs(fract(vec2(h.x/.34,h.y/.6))-.5); if(h.y>1.5&&h.y<2.1&&mn.x<.36&&mn.y<.4) wc=vec3(.85,.80,.62); } // 品書き
                  else if(shop){ vec2 po=abs(fract(h.xy/vec2(1.1,1.3)+.1)-.5); vec2 pi2=floor(h.xy/vec2(1.1,1.3)+.1); if(h21(pi2+id)>.5&&max(po.x,po.y)<.36) wc=mix(vec3(.75),vec3(h21(pi2+3.),h21(pi2+5.),h21(pi2+8.)),.25)*(.7+.4*step(po.y,.2)); } else if(!shop){ float a=.1+.4*hu; wc=mix(wc,vec3(.25,.16,.1),step(a,h.x/gx.x)*step(h.x/gx.x,a+.25)*step(h.y,2.)); } }
                else { sh=(.40+.4*vu)*(1.-.3*h.z/dep); if(shop&&sk==0&&h.y<1.9) wc*=mix(vec3(.3),goods*1.2,gap*step(.15,it)); else if(!shop&&h.y<1.+hu&&abs(h.z-1.6)<.7) wc*=vec3(.5,.42,.36); }
                // 手前の什器: 机と椅子、棚、衣類
                for(int k=0;k<3;k++){ float zk=.9+float(k)*1.5; vec3 b=ro+rd*(zk/rd.z); if(zk>h.z||b.x<.1||b.x>gx.x-.1) continue; float cell=floor(b.x/1.3), u=fract(b.x/1.3)*1.3-.65, hh=h21(vec2(cell+float(k)*7.,id.x*3.+id.y+sd*9.));
                  if(shop){ bool hit=false; vec3 kc=vec3(.4);
                    if(sk==1){ hit=(abs(b.y-.72)<.03&&abs(u)<.45)||(b.y<.72&&abs(abs(u)-.38)<.025)||(abs(abs(u)-.52)<.14&&b.y<.46&&b.y>.40)||(abs(abs(u)-.64)<.02&&b.y<.9); kc=vec3(.42,.26,.14); }
                    else if(sk==2){ hit=b.y>.55&&b.y<1.5&&abs(u)<.55&&hh>.35; float hc=h11(floor(u*14.)+hh*31.); kc=mix(vec3(.62,.60,.55),mix(vec3(.12,.15,.22),mix(vec3(.45,.40,.33),vec3(.34,.14,.12),step(.72,hc)),step(.35,hc)),.8)*(.7+.5*hc); hit=hit||(abs(b.y-1.53)<.02&&abs(u)<.6&&hh>.35); }
                    else if(sk==3){ hit=hh>.35&&((b.y<1.&&abs(u)<.6&&k==1)||(k==0&&b.y<.78&&abs(u)<.08)||(b.y>1.&&b.y<1.35&&abs(u)<.22&&k==1)); kc=b.y>1.?vec3(.06):b.y>.95?vec3(.6,.57,.5):vec3(.5,.42,.32); }
                    else { float rw=floor(b.y/.3); hit=b.y<1.25&&abs(u)<.6&&hh>.3; float i2=h21(vec2(floor(u*16.),rw)+hh); kc=fract(b.y/.3)<.22?vec3(.5):fract(b.y/.3)>.7+.25*i2?vec3(.12):mix(vec3(.58,.50,.38)*(.3+.8*i2),vec3(.15+.45*h11(i2*7.),.12+.34*h11(i2*13.),.10+.3*h11(i2*31.)),.4); }
                    if(hit){ wc=kc; sh=.75-.1*float(k); break; } }
                  else if(hh>.6&&b.y<.45+.5*hh&&abs(u)<.5){ wc=vec3(.45,.40,.34)*(.5+hh); sh=.4; break; } }
                float dl=exp(-h.z*.55)*(t==t3.y&&rd.y>0.?.35:1.); // 窓から入る昼の光
                vec3 in2=wc*(lc*sh*.75*lit*il+day*(.035+.26*dl));
                if(!shop){ // カーテン・障子・ブラインド
                  float ck=h21(id+3.3+sd+face), op=.12+.75*h11(ck*77.); float u=p.x/sz.x; vec3 cc=vec3(0.); float cv=0.;
                  if(st==1){ cv=step(1.-op*.9,p.y/sz.y)*.95; cc=vec3(.70,.69,.65)*(.75+.25*mix(.5,step(.3,fract(p.y/.05)),near)); }
                  else if(ck<.38){ cv=.86; cc=vec3(.76,.75,.71)*(.84+.16*sin(p.x*46.+sin(p.x*9.)*2.)); }
                  else if(ck<.7){ cv=step(op*.5,abs(u-.5)); cc=mix(vec3(.62,.56,.46),ck<.54?vec3(.42,.46,.43):vec3(.50,.40,.35),step(.4,fract(ck*31.)))*(.72+.28*sin(p.x*38.)); }
                  else if(ck<.78){ cv=1.; vec2 sj=abs(fract(p/vec2(.24,.32))-.5); cc=vec3(.8,.77,.70)*(1.-.55*near*step(.46,max(sj.x,sj.y))); }
                  in2=mix(in2,cc*(lc*.36*lit+day*.24+uSunCol*(1.-uNight)*max(sL.z,0.)*.16*fS),cv); }
                room=mix(room,in2,mid);
              }
              // 網戸: 引き違いの片側だけ、外側に張った細かい網で反射が鈍る
              float scr=!shop&&pn>1.&&kind>.4?1.-step(.5,abs(pi-(kind>.7?0.:pn-1.))):0.;
              fE=gl*(1.-fr)*room*mix(1.,shop?1.35:1.1,uNight)*mix(.55,1.,shade)*mix(1.,.62,scr);
              fc*=mix(1.,.7,back*near*(1.-step(.036,-bar+.072)))*(.7+.3*shade);
              // ガラス: 地の色を消して、2 面分の反射率を金属の反射色として与える（斜めから見るほど空や向かいの建物が映る）
              c=mix(c,vec3(.085,.092,.096)*mix(1.,.45,scr),gl); c=mix(c,fc,fr*gl); wR=mix(wR,.42,gl*fr); gl*=1.-fr;
              vec2 pq=vec2(pi,id.y)+id*3.1; fT=mix(fT,(vec2(h21(pq+1.),h21(pq+2.))-.5)*.014+(vec2(vn(p*1.4+pq*7.),vn(p*1.4+pq*7.+9.))-.5)*.022,gl); // 1 枚ごとの傾きと、わずかなゆがみ
              wR=mix(wR,mix(.05,.5,scr),gl); fM=gl; gl=0.;
            } }
          }
          ${pane ? '' : `
          if(shop&&g0>3.2&&f.y>2.7){ // 店の上の看板。2 間続きの板に店名を書く
            float sb=floor(id.x/2.), x0=sb*2.*cs.x, gw=min(2.*cs.x,wdt.x-x0), hs=h21(vec2(sb+face*3.,sd*77.)); float m=bx(vec2(uv.x-x0,f.y),vec4(.16,gw-.16,2.84,3.46),w);
            if(hs<.72){ int si=int(hs/.72*16.); vec2 t=vec2((x0+gw*.5-uv.x)/(.62*8.)+.5,(f.y-2.84)/.62); t.x=clamp(t.x,.004,.996); float lod=clamp(log2(max(px,1e-4)*128./.62),0.,6.);
              t=(vec2(float(si&1),float(7-(si>>1)))+clamp(t,vec2(0.),vec2(1.)))/vec2(2.,8.); vec3 sg=textureLod(uShop,t,lod).rgb*mix(.92,1.,mot)*(1.-.35*dirt); c=mix(c,sg*.8,m); wR=mix(wR,.45,m); fP=max(fP,m); fE+=m*sg*.55*uNight*step(.3,h11(hs*91.)); }
            else c=mix(c,wall*.9*(.9+.15*tone),m);
            c*=1.-.55*mid*(ln(f.y-2.84,.012,px)+ln(f.y-3.46,.012,px))*step(.14,uv.x-x0)*step(uv.x-x0,gw-.14); }`}
          diffuseColor.rgb=c*${pane ? '1.' : '(.74+.26*smoothstep(-.35,.3,uv.y))'}; fR=wR;
        }
      }`,
    rough: 'roughnessFactor=fR; metalnessFactor=fM;',
    normal: 'normal=normalize(normal+mat3(viewMatrix)*(vTX*fT.x+vec3(0.,fT.y,0.)));',
    emis: 'totalEmissiveRadiance+=fE;',
  })
}
