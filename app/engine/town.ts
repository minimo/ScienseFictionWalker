import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { patch } from './atmosphere'
import { M4, instanced } from './city'
import { cullers } from './lod'
import { inArcade } from './market'
import { nearestRoad, onStrip, roadGap, segs } from './roads'
import { addCollider, blocked, coast, height, rng } from './world'

/** 外壁の塗り（線形色）。種 sd から JS とシェーダーで同じ色を選ぶ */
const PAL = [[0.64, 0.63, 0.6], [0.6, 0.54, 0.43], [0.5, 0.5, 0.48], [0.58, 0.44, 0.37], [0.5, 0.54, 0.52], [0.66, 0.65, 0.63], [0.4, 0.385, 0.35], [0.55, 0.53, 0.45]] as const
export const wallTint = (sd: number) => PAL[Math.min(7, Math.floor(sd * 8))]!

/** 階の割り付け: 1 階の店の高さ g0、その上の階数 n、階高 f。基礎は 0.3m */
export const BASE = 0.3
export function floors(H: number, shop: boolean) {
  const h = Math.max(0.5, H - BASE)
  let g0 = shop ? Math.min(3.7, h) : 0, n = Math.floor((h - g0) / 3.1 + 0.35)
  if (!n) { if (shop) g0 = h; else n = 1 }
  return { g0, n, f: n ? (h - g0) / n : 0 }
}

/** 汎用の建物の外壁。窓枠・窓台・カーテン・雨だれ・店構えまで描き、奥の部屋はインテリアマッピング */
/** pane: 板 1 枚をまるごと窓 1 組（s[2]>0.5 なら店先のガラス）として描く。施設の窓に使う */
export function townMaterial(pane = false) {
  const B0 = (pane ? 0 : BASE).toFixed(2)
  return patch(new THREE.MeshStandardMaterial({ color: 0xffffff }), {
    key: pane ? 'pane' : 'town', lamps: true,
    vertPars: 'attribute vec4 aSeed; varying vec3 vL; varying vec3 vNL; varying vec3 vVL; varying vec4 vS; varying vec3 vDim; varying vec3 vTX;',
    vert: /* glsl */ `{
      vec3 sc=vec3(length(instanceMatrix[0].xyz),length(instanceMatrix[1].xyz),length(instanceMatrix[2].xyz));
      mat3 R=mat3(instanceMatrix[0].xyz/sc.x,instanceMatrix[1].xyz/sc.y,instanceMatrix[2].xyz/sc.z);
      vL=position*sc; vNL=normal; vS=aSeed; vDim=sc; vVL=(vWP-cameraPosition)*R;
      vTX=R*(abs(normal.x)>abs(normal.z)?vec3(0.,0.,sign(normal.x)):vec3(-sign(normal.z),0.,0.)); }`,
    fragPars: /* glsl */ `
      varying vec3 vL; varying vec3 vNL; varying vec3 vVL; varying vec4 vS; varying vec3 vDim; varying vec3 vTX; float fR,fM; vec3 fE; vec2 fT;
      const vec3 PAL[8]=vec3[8](${PAL.map(c => `vec3(${c.map(v => v.toFixed(3)).join()})`).join()});
      float bx(vec2 p,vec4 r,vec2 w){ vec2 a=smoothstep(r.xz-w,r.xz+w,p)*(1.-smoothstep(r.yw-w,r.yw+w,p)); return a.x*a.y; }
      float ln(float d,float h,float w){ return 1.-smoothstep(h-w*.5,h+w,abs(d)); }`,
    color: /* glsl */ `
      {
        vec3 an=abs(vNL); float sd=vS.x; int st=int(vS.y*5.); fE=vec3(0.); fT=vec2(0.); fM=0.;
        vec3 wall=${pane ? 'vec3(.5,.49,.46)' : 'PAL[int(min(sd*8.,7.))]'};
        if(an.y>.6){ // 屋上: 防水の塗り分けと水たまりの跡
          vec3 c=h11(sd*37.)<.35?vec3(.30,.36,.33):h11(sd*37.)<.8?vec3(.42,.41,.385):vec3(.52,.51,.48);
          float n=vn(vWP.xz*.55), m=vn(vWP.xz*2.7);
          vec2 g=abs(fract(vL.xz/2.+.5)-.5)*2.; float fw=fwidth(vL.x)+fwidth(vL.z);
          c*=.68+.5*n; c=mix(c,vec3(.16,.155,.14),smoothstep(.55,.85,n*.6+m*.4)*.55); c*=1.-.3*(1.-smoothstep(.01,.03+fw,min(g.x,g.y)))*smoothstep(.5,.1,fw);
          diffuseColor.rgb=c; fR=.93;
        } else {
          bool sx=an.x>an.z; vec2 wdt=sx?vDim.zy:vDim.xy;
          vec2 uv=vec2((sx?vL.z*sign(vNL.x):-vL.x*sign(vNL.z))+wdt.x*.5,vL.y-${B0});
          vec3 vd=sx?vec3(vVL.z*sign(vNL.x),vVL.y,-vVL.x*sign(vNL.x)):vec3(-vVL.x*sign(vNL.z),vVL.y,-vVL.z*sign(vNL.z)); vd=normalize(vd); vd.z=max(vd.z,.04);
          float face=sx?(vNL.x>0.?1.:2.):(vNL.z>0.?3.:4.), H=max(.5,wdt.y-${B0});
          float px=max(fwidth(uv.x),fwidth(uv.y)), near=smoothstep(.07,.02,px), mid=smoothstep(.45,.12,px); // 1 画素の大きさ(m)
          bool hasShop=vS.z>.5; float g0=hasShop?${pane ? 'H' : 'min(3.7,H)'}:0.; float nf=${pane ? '1.' : 'floor((H-g0)/3.1+.35)'}; if(nf<.5){ if(hasShop) g0=H; else nf=1.; }
          // 階高 fh が 0 になると室内の計算が 0 除算で NaN・無限大になり、光のにじみで画面中に広がって真っ暗になる。
          // 壁全体が店（g0 = H）なら上端も店、店がない（g0 = 0）なら下端も店にしない。念のため fh に下限も付ける
          bool shop=g0>0.&&(uv.y<g0||g0>=H); float fh=max(shop?g0:(H-g0)/max(nf,1.),.05), fy=shop?uv.y:uv.y-g0;
          // 柱間と窓
          float bay=st==0?3.1:st==1?2.8:st==2?3.4:st==3?3.5:3.9; vec4 r=st==0?vec4(.2,.8,.31,.80):st==1?vec4(.05,.95,.29,.82):st==2?vec4(.24,.76,.29,.79):st==3?vec4(.2,.8,.05,.78):vec4(.13,.87,.05,.72);
          float tile=(st==1||st==3)?1.:step(.86,h11(sd*53.));
          if(shop) bay=4.2;
          float nb=${pane ? '1.' : 'max(1.,floor(wdt.x/bay+.5))'}; vec2 cs=vec2(wdt.x/nb,fh); vec2 id=vec2(floor(uv.x/cs.x),shop?-1.:floor(fy/fh)); vec2 f=vec2(uv.x-id.x*cs.x,shop?fy:fy-id.y*fh);
          float ch=h21(vec2(id.x+face*11.,sd*97.)), occ=h21(id+vec2(face*17.+sd*113.,sd*57.)); bool door=false;
          if(shop) r=vec4(.06,.94,.03,.74);
          else if(st!=1&&st!=3){
            if(ch<.16) r=vec4(0.); else if(ch<.36) r=vec4(.36,.64,.50,.79); else if(ch<.5) r=vec4(.16,.84,.31,.79);
            if(!hasShop&&id.y<.5&&ch>.78){ r=vec4(.36,.36+.95/cs.x,.0,2.08/fh); door=true; }
          }
          ${pane ? 'r=vec4(0.,1.,0.,1.); door=false; id.x=0.; if(!shop) id.y=0.; f=vec2(uv.x,fy);' : 'if(cs.x<1.9&&!shop&&!door&&r.y>0.) r=vec4(.2,.8,.45,.8);'}
          vec4 q=r*cs.xxyy; vec2 w=vec2(px*.7);
          float hole=${pane ? '1.' : 'r.y>0.?bx(f,q,w):0.'}, rec=shop?.22:door?.08:.13;
          vec2 g=f+vd.xy/vd.z*rec; float in1=r.y>0.?mix(1.,bx(g,q,w),mid):0.; // 窓の面
          // 外壁: 塗装・タイル・打放し
          float n1=vn(uv*vec2(.33,.21)+sd*31.+face*7.), n2=vn(vec2(uv.x*2.3+sd*71.,uv.y*.16+face*3.)), n3=vn(uv*9.), n4=vn(uv*34.);
          float up=uv.y/H; vec3 c=wall; float wR=.88;
          if(tile>.5){ c=h11(sd*19.)<.4?vec3(.34,.21,.15):h11(sd*19.)<.7?vec3(.55,.53,.49):vec3(.36,.37,.37); vec2 tl=uv/vec2(.1,.06); tl.x+=.5*mod(floor(tl.y),2.); vec2 tf=abs(fract(tl)-.5);
            c*=mix(1.,.8+.4*h21(floor(tl)),near); c*=1.-.4*near*step(.44,max(tf.x*.93,tf.y)); wR=.5; }
          else c*=.95+.1*n4*near+.06*(n3-.5);
          c*=.80+.30*n1;
          float run=smoothstep(.52,.9,n2)*smoothstep(0.,1.,up)*(.35+.65*smoothstep(.75,1.,up)); // 雨だれ
          float foot=(1.-smoothstep(.0,.9+.7*n1,uv.y))*.45, age=h11(sd*23.);
          float slab=shop?0.:smoothstep(.22,.0,fh-f.y)*smoothstep(.35,.8,n2+.3*n3);
          c=mix(c,c*vec3(.34,.33,.30),clamp((run*.75+foot+slab*.35)*(.35+.8*age),0.,.8));
          c*=1.-.42*mid*ln(f.y-.012,.011,px)*step(.5,id.y+(hasShop?1.:0.)); // 打ち継ぎ目地
          float crack=ln(vn(uv*vec2(.9,.35)+sd*13.+.3*n3)-.5,.0022,fwidth(n1)*.2+.0015)*near*step(.6,age)*(1.-tile); c*=1.-.45*crack;
          fT=(vec2(vn(uv*60.+3.),vn(uv*60.+41.))-.5)*.16*near*(1.-tile)*(1.-hole);
          if(r.y>0.&&!shop){
            // 窓の周り: 窓台、額縁、庇の影、サッシの下の汚れ
            float ux=step(q.x-.05,f.x)*step(f.x,q.y+.05), drop=q.z-f.y;
            if(!door){ c=mix(c,c*vec3(.45,.43,.40),ux*smoothstep(1.1,.0,drop)*step(0.,drop)*smoothstep(.35,.75,vn(vec2(uv.x*7.+sd*9.,uv.y*.3)))*.75*mid);
              c=mix(c,wall*1.12,bx(f,vec4(q.x-.07,q.y+.07,q.z-.075,q.z),w)*mid); c*=1.-.5*bx(f,vec4(q.x-.07,q.y+.07,q.z-.115,q.z-.075),w)*mid; }
          }
          // 彫りの内側の面。上と日陰側を暗く
          vec3 side=wall*(f.y+vd.y/vd.z*rec*.5>q.w-.02?.28:.55); if(f.y<q.z+.2&&g.y<q.z) side=wall*.95;
          float rv=hole*(1.-in1)*mid; c=mix(c,side,rv);
          float gl=hole*in1;
          if(gl>.001){
            vec2 sz=vec2(q.y-q.x,q.w-q.z), p=g-q.xz; vec3 fc=h11(sd*61.)<.45?vec3(.48,.49,.50):h11(sd*61.)<.8?vec3(.035,.033,.03):vec3(.62,.61,.58);
            float kind=h21(id*1.7+sd*5.), fr;
            if(door){ vec3 dc=kind<.5?vec3(.16,.09,.05):vec3(.22,.25,.26); fr=bx(p,vec4(.05,sz.x-.05,0.,sz.y-.05),w); vec3 dd=dc*(.9+.2*vn(uv*vec2(40.,2.)))*(1.-.5*near*ln(abs(p.x-sz.x*.5)-sz.x*.28,.008,px)); dd=mix(dd,vec3(.6),near*bx(p,vec4(sz.x-.17,sz.x-.13,.85,1.15),w)); c=mix(c,mix(fc,dd,fr),gl); wR=.5; gl=0.; }
            else {
            float pn=shop?max(1.,floor(sz.x/1.05+.5)):max(1.,floor(sz.x/.95+.5)); if(!shop&&pn>1.) pn=max(2.,floor(pn*.5+.5)*2.); float pw=sz.x/pn;
            float bar=min(min(p.x,sz.x-p.x),min(p.y,sz.y-p.y)); fr=1.-smoothstep(.045,.045+px*1.2,bar);
            fr=max(fr,ln(abs(fract(p.x/pw+.5)-.5)*pw,.022,px)); // 引き違いの召し合わせ
            if(shop){ fr=max(fr,ln(p.y-2.15,.03,px)); } else if(sz.y>1.75) fr=max(fr,ln(p.y-sz.y*.72,.02,px)*step(.5,h11(sd*29.)));
            fr*=mix(.55,1.,mid);
            float lit=shop?step(.2,occ):step(occ,(.24+.28*h21(floor(id/vec2(4.,1.))+sd*71.+face))*uNight);
            bool shut=shop&&lit<.5;
            float shade=uv.y>0.?smoothstep(.0,.4,q.w-g.y):1.; // 上枠の影
            if(shut){ float sl=fract(p.y/.085); vec3 sc=kind<.4?vec3(.42,.44,.44):kind<.7?vec3(.30,.36,.34):vec3(.45,.40,.32); c=mix(c,sc*(.72+.4*mix(.5,smoothstep(0.,.8,sl),near))*(.75+.35*n1)*shade,gl); c=mix(c,fc,fr*gl); wR=.55; gl=0.; }
            else {
              vec3 lc=kind<.5?vec3(1.,.68,.38):kind<.8?vec3(1.,.86,.68):vec3(.78,.9,1.); int sk=int(h21(vec2(sd*41.,face))*4.); // 店の種類
              if(shop) lc=sk==1?vec3(1.,.72,.42):sk==3?vec3(.9,.96,1.):vec3(1.,.86,.68);
              vec3 day=vec3(.62,.72,.80)*(1.-uNight), room=lc*.34*lit+day*.10;
              float dep=shop?6.5:3.8; vec2 gx=vec2(cs.x,fh);
              if(mid>.02){
                vec3 ro=vec3(g,0.),rd=vd+vec3(1e-4); vec3 t3=(step(0.,rd)*vec3(gx,dep)-ro)/rd; float t=min(t3.x,min(t3.y,t3.z)); vec3 h=ro+rd*t;
                float hu=h11(occ*99.); vec3 wc=mix(vec3(.82,.79,.72),vec3(.62,.66,.66),step(.6,hu)); if(hu>.88) wc=vec3(.55,.42,.30); float sh,vu=h.y/fh;
                vec2 sf=vec2(h.x+h.z,h.y); float row=floor(h.y/.42), it=h21(vec2(floor(sf.x*(7.+7.*h11(row+occ))),row)+id*3.), gap=step(.12,fract(h.y/.42))*step(fract(h.y/.42),.45+.5*h11(it*57.)); vec3 goods=mix(vec3(.60,.54,.45)*(.25+.8*it),vec3(.15+.6*h11(it*7.),.12+.4*h11(it*17.),.10+.35*h11(it*41.)),.5);
                if(t==t3.y){ if(rd.y>0.) sh=.6+3.2*ln(abs(fract(h.x/gx.x*2.)-.5),.1,.05)*smoothstep(.45,.3,abs(fract(h.z/1.8)-.5)); else { sh=.42; wc=shop?vec3(.5,.48,.45):vec3(.45,.30,.18); wc*=.85+.2*step(.5,fract(h.x*2.))*step(.5,fract(h.z*2.)); } }
                else if(t==t3.z){ sh=.55+.35*vu; if(shop&&sk==0&&h.y<2.1) wc*=mix(vec3(.3),goods*1.3,gap*step(.15,it));
                  else if(sk==1&&shop){ wc=mix(wc,vec3(.35,.2,.1),step(h.y,1.1)); vec2 mn=abs(fract(vec2(h.x/.34,h.y/.6))-.5); if(h.y>1.5&&h.y<2.1&&mn.x<.36&&mn.y<.4) wc=vec3(.85,.80,.62); } // 品書き
                  else if(shop){ vec2 po=abs(fract(h.xy/vec2(1.1,1.3)+.1)-.5); vec2 pi=floor(h.xy/vec2(1.1,1.3)+.1); if(h21(pi+id)>.5&&max(po.x,po.y)<.36) wc=mix(vec3(.75),vec3(h21(pi+3.),h21(pi+5.),h21(pi+8.)),.4)*(.7+.5*step(po.y,.2)); } else if(!shop){ float a=.1+.4*hu; wc=mix(wc,vec3(.25,.16,.1),step(a,h.x/gx.x)*step(h.x/gx.x,a+.25)*step(h.y,2.)); } }
                else { sh=(.40+.4*vu)*(1.-.3*h.z/dep); if(shop&&sk==0&&h.y<1.9) wc*=mix(vec3(.3),goods*1.2,gap*step(.15,it)); else if(!shop&&h.y<1.+hu&&abs(h.z-1.6)<.7) wc*=vec3(.5,.42,.36); }
                // 手前の什器: 机と椅子、棚、衣類
                for(int k=0;k<3;k++){ float zk=.9+float(k)*1.5; vec3 b=ro+rd*(zk/rd.z); if(zk>h.z||b.x<.1||b.x>gx.x-.1) continue; float cell=floor(b.x/1.3), u=fract(b.x/1.3)*1.3-.65, hh=h21(vec2(cell+float(k)*7.,id.x*3.+id.y+sd*9.));
                  if(shop){ bool hit=false; vec3 kc=vec3(.4);
                    if(sk==1){ hit=(abs(b.y-.72)<.03&&abs(u)<.45)||(b.y<.72&&abs(abs(u)-.38)<.025)||(abs(abs(u)-.52)<.14&&b.y<.46&&b.y>.40)||(abs(abs(u)-.64)<.02&&b.y<.9); kc=vec3(.42,.26,.14); }
                    else if(sk==2){ hit=b.y>.55&&b.y<1.5&&abs(u)<.55&&hh>.35; kc=mix(vec3(.7,.68,.62),vec3(h11(floor(u*14.)+hh),h11(floor(u*14.)*3.+hh),h11(floor(u*14.)*7.+hh)),.6); hit=hit||(abs(b.y-1.53)<.02&&abs(u)<.6&&hh>.35); }
                    else if(sk==3){ hit=hh>.35&&((b.y<1.&&abs(u)<.6&&k==1)||(k==0&&b.y<.78&&abs(u)<.08)||(b.y>1.&&b.y<1.35&&abs(u)<.22&&k==1)); kc=b.y>1.?vec3(.06):b.y>.95?vec3(.6,.57,.5):vec3(.5,.42,.32); }
                    else { float rw=floor(b.y/.3); hit=b.y<1.25&&abs(u)<.6&&hh>.3; float i2=h21(vec2(floor(u*16.),rw)+hh); kc=fract(b.y/.3)<.22?vec3(.5):fract(b.y/.3)>.7+.25*i2?vec3(.12):mix(vec3(.58,.50,.38)*(.3+.8*i2),vec3(.15+.55*h11(i2*7.),.12+.4*h11(i2*13.),.10+.35*h11(i2*31.)),.5); }
                    if(hit){ wc=kc; sh=.75-.1*float(k); break; } }
                  else if(hh>.6&&b.y<.45+.5*hh&&abs(u)<.5){ wc=vec3(.45,.40,.34)*(.5+hh); sh=.4; break; } }
                float dl=exp(-h.z*.55)*(t==t3.y&&rd.y>0.?.35:1.); // 窓から入る昼の光
                vec3 in2=wc*(lc*sh*.75*lit+day*(.05+.34*dl));
                if(!shop){ // カーテン・障子・ブラインド
                  float ck=h21(id+3.3+sd+face), op=.12+.75*h11(ck*77.); float u=p.x/sz.x; vec3 cc=vec3(0.); float cv=0.;
                  if(st==1){ cv=step(1.-op*.9,p.y/sz.y)*.95; cc=vec3(.70,.69,.65)*(.75+.25*mix(.5,step(.3,fract(p.y/.05)),near)); }
                  else if(ck<.34){ cv=.86; cc=vec3(.78,.77,.73)*(.84+.16*sin(p.x*46.+sin(p.x*9.)*2.)); }
                  else if(ck<.66){ cv=step(op*.5,abs(u-.5)); cc=mix(vec3(.66,.58,.45),ck<.5?vec3(.40,.47,.44):vec3(.55,.36,.30),step(.4,fract(ck*31.)))*(.72+.28*sin(p.x*38.)); }
                  else if(ck<.76){ cv=1.; vec2 sj=abs(fract(p/vec2(.24,.32))-.5); cc=vec3(.8,.77,.70)*(1.-.55*near*step(.46,max(sj.x,sj.y))); }
                  in2=mix(in2,cc*(lc*.36*lit+day*.42),cv); }
                room=mix(room,in2,mid);
              }
              fE=gl*(1.-fr)*room*mix(1.,shop?1.35:1.1,uNight)*mix(.55,1.,shade);
              c=mix(c,vec3(.012,.016,.018),gl); c=mix(c,fc*(.6+.4*shade),fr*gl); gl*=1.-fr;
              vec2 pane=floor(p/vec2(pw,9.)); fT=mix(fT,(vec2(h21(id+pane+1.),h21(id+pane+2.))-.5)*.02,gl);
            } }
          }
          if(${pane ? 'false' : 'shop&&g0>3.2'}){ // 店の上の看板の帯と、足元の幅木
            float sb=floor(id.x/2.); vec3 bc=h21(vec2(sb,sd*7.))<.5?wall*.9:mix(vec3(.36,.10,.07),mix(vec3(.08,.20,.27),vec3(.62,.50,.22),step(.66,h21(vec2(sb,sd*3.)))),step(.33,h21(vec2(sb,sd*3.))));
            float m=bx(vec2(0.,f.y),vec4(-1.,1.,2.83,3.5),w); c=mix(c,bc*(.8+.25*n1),m*.92); c*=1.-.6*mid*(ln(f.y-2.83,.015,px)+ln(f.y-3.5,.015,px)); }
          float at=${pane ? '1.' : `smoothstep(0.,.3,uv.y+${B0})*.4+.6`};
          diffuseColor.rgb=c*at; fR=mix(wR,.06,gl);
        }
      }`,
    rough: 'roughnessFactor=fR; metalnessFactor=fM;',
    normal: 'normal=normalize(normal+mat3(viewMatrix)*(vTX*fT.x+vec3(0.,fT.y,0.)));',
    emis: 'totalEmissiveRadiance+=fE;',
  })
}

// ---- 立体の付属物（近くだけ描く） ----
/** 付属物を付ける建物。ring は多角形の輪郭、side は道に面した外向きの角度 */
export interface House { x: number; z: number; w: number; d: number; ry: number; lo: number; hi: number; h: number; s: [number, number, number, number]; hip: boolean; side?: number; ring?: [number, number][] }
type Kind = 'big' | 'small' | 'ac' | 'tank' | 'rail' | 'vend' | 'wire'
interface Item { m: THREE.Matrix4; c: THREE.Color }

const tinted = (g: THREE.BufferGeometry, c: number) => {
  const q = g.index ? g.toNonIndexed() : g, k = new THREE.Color(c), n = q.attributes.position!.count, a = new Float32Array(n * 3)
  for (let i = 0; i < n; i++) a.set([k.r, k.g, k.b], i * 3)
  q.setAttribute('color', new THREE.BufferAttribute(a, 3))
  q.deleteAttribute('uv')
  return q
}
const bx = (x: number, y: number, z: number, w: number, h: number, d: number, c = 0xffffff) => tinted(new THREE.BoxGeometry(w, h, d).translate(x, y, z), c)
function shapes(): Record<Exclude<Kind, 'vend'>, THREE.BufferGeometry> {
  const box = () => bx(0, 0.5, 0, 1, 1, 1)
  // 室外機（正面は +Z）
  const ac = [bx(0, 0.36, 0, 0.82, 0.6, 0.29), bx(-0.3, 0.03, 0, 0.08, 0.06, 0.34, 0x444444), bx(0.3, 0.03, 0, 0.08, 0.06, 0.34, 0x444444), tinted(new THREE.CircleGeometry(0.235, 20).translate(-0.11, 0.37, 0.147), 0x17191b), bx(0.3, 0.37, 0.147, 0.006, 0.56, 0.004, 0x777777), bx(0.44, 0.25, 0.03, 0.05, 0.22, 0.12, 0xb8b8b4)]
  for (let k = 0; k < 4; k++) ac.push(tinted(new THREE.TorusGeometry(0.06 + k * 0.058, 0.004, 3, 18).translate(-0.11, 0.37, 0.155), 0xb0b2b2))
  for (let k = 0; k < 4; k++) ac.push(tinted(new THREE.BoxGeometry(0.46, 0.008, 0.006).rotateZ(k * 0.785).translate(-0.11, 0.37, 0.156), 0xb0b2b2))
  // 屋上の貯水槽（架台つき）
  const tank = [tinted(new THREE.CylinderGeometry(0.55, 0.55, 1.15, 20).translate(0, 1.2, 0), 0xffffff), tinted(new THREE.CylinderGeometry(0.18, 0.56, 0.14, 20).translate(0, 1.84, 0), 0xf0f0f0), tinted(new THREE.CylinderGeometry(0.16, 0.16, 0.06, 12).translate(0, 1.93, 0), 0x999999), bx(0, 0.6, 0, 1.1, 0.06, 1.1, 0x8a8d8f), bx(0.62, 0.9, 0.2, 0.05, 1.8, 0.05, 0x777a7c)]
  for (const y of [0.85, 1.2, 1.55]) tank.push(tinted(new THREE.TorusGeometry(0.552, 0.014, 4, 20).rotateX(Math.PI / 2).translate(0, y, 0), 0xd0d0d0))
  for (const a of [-1, 1]) for (const b of [-1, 1]) tank.push(bx(a * 0.48, 0.3, b * 0.48, 0.06, 0.6, 0.06, 0x8a8d8f))
  // 手すり（幅 1、高さ 1）
  const rail = [bx(0, 0.98, 0, 1, 0.05, 0.06), bx(0, 0.1, 0, 1, 0.035, 0.035), ...Array.from({ length: 8 }, (_, k) => bx(-0.4375 + k * 0.125, 0.54, 0, 0.018, 0.86, 0.018))]
  return { big: box(), small: box(), ac: mergeGeometries(ac)!, tank: mergeGeometries(tank)!, rail: mergeGeometries(rail)!, wire: bx(0, 0, 0.5, 1, 1, 1) }
}
/** 自動販売機（絵柄は架空） */
function vending() {
  const c = document.createElement('canvas'); c.width = 256; c.height = 512
  const g = c.getContext('2d')!, r = rng(5)
  g.fillStyle = '#e8e8e6'; g.fillRect(0, 0, 256, 512); g.fillStyle = '#12202c'; g.fillRect(14, 60, 228, 250); g.fillStyle = '#b5442e'; g.fillRect(0, 0, 256, 48)
  g.fillStyle = '#fff'; g.font = '700 26px sans-serif'; g.textAlign = 'center'; g.fillText('つめた〜い 星茶', 128, 34)
  for (let j = 0; j < 3; j++) for (let i = 0; i < 8; i++) {
    const x = 20 + i * 27.5, y = 68 + j * 82
    g.fillStyle = `hsl(${Math.floor(r() * 12) * 30} ${30 + r() * 40}% ${35 + r() * 35}%)`; g.beginPath(); g.roundRect(x + 2, y, 19, 50, 4); g.fill()
    g.fillStyle = 'rgba(255,255,255,.75)'; g.fillRect(x + 4, y + 14, 15, 12); g.fillStyle = '#d8d8d4'; g.fillRect(x, y + 54, 23, 12); g.fillStyle = '#3aa0e0'; g.fillRect(x + 7, y + 58, 9, 5)
  }
  g.fillStyle = '#c9c9c6'; g.fillRect(14, 322, 228, 60); g.fillStyle = '#222'; g.fillRect(196, 332, 30, 8); g.fillRect(190, 350, 42, 24); g.fillStyle = '#16181a'; g.fillRect(40, 410, 150, 54); g.strokeStyle = '#8a8a88'; g.lineWidth = 4; g.strokeRect(40, 410, 150, 54)
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8
  const geo = new THREE.BoxGeometry(1, 1.83, 0.72).translate(0, 0.915, 0), uv = geo.attributes.uv!
  for (let i = 0; i < uv.count; i++) if (Math.floor(i / 4) !== 4) uv.setXY(i, 0.5, 0.02) // 正面（+Z）以外は無地
  return { geo, mat: patch(new THREE.MeshStandardMaterial({ map: t, roughness: 0.4 }), { key: 'vend', lamps: true, emis: 'totalEmissiveRadiance+=sampledDiffuseColor.rgb*step(.39,vMapUv.y)*step(vMapUv.y,.89)*mix(.12,1.1,uNight);' }) }
}

export function makeDetails(houses: House[], lamps: { x: number; z: number }[]) {
  const g = new THREE.Group(), r = rng(9021), CELL = 700, cells = new Map<string, Record<Kind, Item[]>>()
  const put = (k: Kind, m: THREE.Matrix4, c: THREE.Color) => {
    const key = `${Math.floor(m.elements[12]! / CELL)},${Math.floor(m.elements[14]! / CELL)}`
    let o = cells.get(key)
    if (!o) cells.set(key, (o = { big: [], small: [], ac: [], tank: [], rail: [], vend: [], wire: [] }))
    o[k].push({ m, c })
  }
  const C = (v: number) => new THREE.Color(v), WHITE = C(0xe2e2dd), STEEL = C(0x9a9ea0), DARK = C(0x2a2c2e), CONC = C(0x9c9a93)

  for (const b of houses) {
    const { x, z, w, d, ry, lo, hi, h } = b, top = hi + h, y0 = lo + BASE, shop = b.s[2] > 0.5, F = floors(hi - lo + h, shop), st = Math.floor(b.s[1] * 5)
    const wc = new THREE.Color().setRGB(...(wallTint(b.s[0]) as unknown as [number, number, number])), trim = r() < 0.5 ? wc : wc.clone().lerp(C(0xffffff), 0.35)
    const ph = 0.3 + r() * 0.6
    if (b.ring) {
      b.ring.forEach(([ax, az], i) => {
        const [qx, qz] = b.ring![(i + 1) % b.ring!.length]!, L = Math.hypot(qx - ax, qz - az)
        if (L > 0.3) put('big', M4((ax + qx) / 2, top - 0.12, (az + qz) / 2, L + 0.1, ph + 0.12, 0.2, Math.atan2(qz - az, -(qx - ax))), trim)
      })
      continue
    }
    const c = Math.cos(ry), s = Math.sin(ry)
    /** 建物の局所座標（u = 幅、v = 奥行き） */
    const at = (u: number, v: number): [number, number] => [x + u * c + v * s, z - u * s + v * c]
    const on = (k: Kind, u: number, y: number, v: number, sx: number, sy: number, sz: number, col: THREE.Color, a = 0, rx = 0) => { const [px, pz] = at(u, v); put(k, M4(px, y, pz, sx, sy, sz, ry + a, rx), col) }
    // 面 0:+v 1:+u 2:-v 3:-u
    const faces = [0, 1, 2, 3].map((k) => {
      const a = (k * Math.PI) / 2, side = k % 2 === 1, dep = (side ? w : d) / 2, len = side ? d : w
      const p = (t: number, o: number): [number, number] => [t * Math.cos(a) + (dep + o) * Math.sin(a), -t * Math.sin(a) + (dep + o) * Math.cos(a)]
      const free = (o: number) => [-0.42, 0, 0.42].every(t => !blocked(...at(...p(t * len, o + 0.25)), 0.15))
      return { k, a, len, p, free, road: b.side !== undefined && Math.cos(ry + a - b.side) > 0.8, south: -Math.cos(ry + a) }
    })
    type Fc = (typeof faces)[number]
    const onF = (f: Fc, k: Kind, t: number, y: number, o: number, sx: number, sy: number, sz: number, col: THREE.Color) => { const [u, v] = f.p(t, o); on(k, u, y, v, sx, sy, sz, col, f.a) }

    if (b.hip) on('big', 0, top - 0.16, 0, w + 0.5, 0.16, d + 0.5, WHITE) // 軒裏
    else if (Math.min(w, d) > 2) {
      for (const f of faces) onF(f, 'big', 0, top - 0.14, -0.07, f.len + 0.06, ph + 0.14, 0.2, trim)
      if (r() < 0.5) for (const f of faces) onF(f, 'small', 0, top + ph, -0.07, f.len + 0.12, 0.05, 0.28, STEEL)
    }
    // 各階を回る庇
    const tall = F.n + (shop ? 1 : 0), ringed = st !== 1 && st !== 3 && r() < 0.42 && faces.every(f => f.free(0.5))
    if (ringed) {
      const e = 0.7 + r() * 0.5
      for (let k = 1; k <= F.n; k++) { const y = y0 + F.g0 + k * F.f; if (k < F.n || !b.hip) on('big', 0, y - 0.16, 0, w + e, 0.13, d + e, trim) }
      if (shop && F.n) on('big', 0, y0 + F.g0 - 0.1, 0, w + e, 0.13, d + e, trim)
    }
    // ベランダ
    let bal: Fc | undefined
    if (tall > 1 && F.n && st !== 1 && st !== 3 && r() < 0.62) {
      bal = [...faces].sort((p, q) => (q.road ? 1.2 : 0) + q.south + q.len * 0.05 - (p.road ? 1.2 : 0) - p.south - p.len * 0.05).find(f => f.len > 4.5 && f.free(1.05))
      if (bal) {
        const L = bal.len - 0.3, solid = r() < 0.5, D = 1.1
        for (let k = shop ? 0 : 1; k < F.n; k++) {
          const y = y0 + F.g0 + k * F.f
          onF(bal, 'big', 0, y - 0.14, D / 2, L, 0.14, D, trim)
          if (solid) { onF(bal, 'big', 0, y, D - 0.06, L, 0.95, 0.12, wc); onF(bal, 'small', 0, y + 1.02, D - 0.06, L, 0.045, 0.06, STEEL); for (const q of [-1, 1]) onF(bal, 'big', q * (L / 2 - 0.06), y, D / 2, 0.12, 0.95, D, wc) }
          else { const n = Math.ceil(L); for (let i = 0; i < n; i++) onF(bal, 'rail', -L / 2 + ((i + 0.5) * L) / n, y, D - 0.06, L / n, 1.08, 1, st === 0 ? DARK : STEEL); for (const q of [-1, 1]) onF(bal, 'big', q * (L / 2 - 0.05), y, D / 2, 0.1, 1.08, D, wc) }
          const u = Math.max(1, Math.round(L / 6.5))
          for (let i = 0; i < u; i++) {
            if (i) onF(bal, 'big', -L / 2 + (i * L) / u, y, D / 2, 0.06, F.f - 0.5, D - 0.15, WHITE)
            if (r() < 0.8) onF(bal, 'ac', -L / 2 + (i * L) / u + 0.75, y, 0.5, 1, 1, 1, WHITE)
            if (r() < 0.6) onF(bal, 'small', -L / 2 + ((i + 0.5) * L) / u, y + F.f - 0.75, D - 0.3, (L / u) * 0.6, 0.03, 0.03, STEEL) // 物干し竿
          }
        }
      }
    }
    // 縦樋、室外機
    for (const f of faces) if (r() < 0.45 && f !== bal) onF(f, 'small', (r() < 0.5 ? -1 : 1) * (f.len / 2 - 0.25), y0 - 0.2, 0.06, 0.075, top - y0 + 0.1, 0.075, r() < 0.5 ? WHITE : trim)
    for (let i = 0; i < (shop ? 1 : 2); i++) {
      const f = faces[Math.floor(r() * 4)]!, t = (r() - 0.5) * (f.len - 1.6)
      if (f.road || f === bal || f.len < 3 || r() < 0.25 || (shop && roadGap(...at(...f.p(0, 3))) < 2)) continue
      const [u, v] = f.p(t, 0.3), [px, pz] = at(u, v), [fx, fz] = at(...f.p(t, 0.85))
      if (blocked(fx, fz, 0.2) || roadGap(px, pz) < 1.2) continue
      onF(f, 'ac', t, y0 - BASE + (hi - lo) - 0.02, 0.3, 1, 1, 1, WHITE)
      onF(f, 'small', t + 0.46, y0 + 0.3, 0.05, 0.07, Math.min(2, h - 0.8), 0.06, WHITE)
      if (F.n > 1 && r() < 0.4 && !ringed) { const y = y0 + F.g0 + F.f + 0.35; onF(f, 'ac', t, y, 0.26, 1, 1, 1, WHITE); onF(f, 'small', t, y - 0.04, 0.22, 0.8, 0.04, 0.44, STEEL) }
    }
    // 屋上
    if (!b.hip && Math.min(w, d) > 4) {
      const U = w / 2 - 1.7, V = d / 2 - 1.7, big = h > 8 && Math.min(w, d) > 7.5
      const spot = (): [number, number] => [(r() - 0.5) * 2 * U, (r() - 0.5) * 2 * V]
      if (big) {
        const q = r() < 0.5 ? -1 : 1, e = r() < 0.5 ? -1 : 1, u = q * (w / 2 - 1.8), v = e * (d / 2 - 2.3)
        on('big', u, top, v, 3, 2.5, 3.8, wc); on('big', u, top + 2.5, v, 3.4, 0.14, 4.2, trim); on('big', u - q * 1.5, top + 0.1, v, 0.06, 1.95, 0.85, STEEL)
        if (r() < 0.7) { on('tank', u, top + 2.6, v, 1.1, 1, 1.1, WHITE) }
        const n = 1 + Math.floor(r() * 5)
        for (let i = 0; i < n; i++) on('ac', -q * (w / 2 - 1.3), top, -e * (d / 2 - 1.3 - i * 1.05), 1.1, 1.5, 1.2, WHITE, (q * Math.PI) / 2)
        if (r() < 0.6) { on('big', -q * 0.6, top + 0.25, -e * (d / 2 - 2.2), 2.2, 1.5, 1.6, C(0xd9d6c4)); on('big', -q * 0.6, top, -e * (d / 2 - 2.2), 2.3, 0.25, 1.7, CONC) }
        on('small', u, top + 2.6, v + e * 1.2, 0.05, 3.4, 0.05, STEEL); for (const k of [0, 1, 2, 3]) on('small', u, top + 5 + k * 0.22, v + e * 1.2, 0.9 - k * 0.12, 0.02, 0.02, STEEL)
      } else {
        if (r() < 0.5) { const [u, v] = spot(); on('tank', u, top, v, 1, 1, 1, r() < 0.6 ? WHITE : C(0xc3c8cb)) }
        if (r() < 0.22) { const [u, v] = spot(), a = -ry + Math.PI; on('big', u, top + 0.35, v, 2, 0.07, 1.2, C(0x151d2b), a, 0.35); on('small', u, top, v, 1.8, 0.4, 0.06, STEEL, a); const [px, pz] = at(u, v); put('big', M4(px, top + 0.75, pz + 0.62, 2.1, 0.4, 0.4, Math.PI), WHITE) } // 太陽熱温水器
        if (r() < 0.45) { const [u, v] = spot(); on('small', u, top, v, 0.04, 2.6, 0.04, STEEL); for (const k of [0, 1, 2]) on('small', u, top + 2 + k * 0.2, v, 0.8 - k * 0.14, 0.018, 0.018, STEEL) }
        if (h < 7.5 && r() < 0.2) for (const q of [-1, 1]) for (const e of [-1, 1]) on('big', q * (w / 2 - 0.25), top, e * (d / 2 - 0.25), 0.34, 0.75 + ph * 0.6, 0.34, CONC) // 増築用に残した柱
        if (r() < 0.35) { const [u, v] = spot(); for (const q of [-1, 1]) on('small', u + q * 1.3, top, v, 0.05, 1.7, 0.05, STEEL); on('small', u, top + 1.6, v, 2.6, 0.03, 0.03, STEEL) }
      }
    }
    // 店先
    const front = faces.find(f => f.road)
    if (shop && front) {
      if (r() < 0.3) {
        const t = (r() < 0.5 ? -1 : 1) * (front.len / 2 - 0.65), [px, pz] = at(...front.p(t, 0.42))
        if (front.len > 3 && roadGap(px, pz) > 0.9 && !blocked(...at(...front.p(t, 0.75)), 0.3)) { onF(front, 'vend', t, hi, 0.42, 1, 1, 1, C(0xffffff)); addCollider(px, pz, 1, 0.75, ry + front.a) }
      }
      for (let i = 0; i < 3; i++) if (r() < 0.4) {
        const t = (r() - 0.5) * (front.len - 1), [px, pz] = at(...front.p(t, 0.3))
        if (roadGap(px, pz) < 0.7 || blocked(...at(...front.p(t, 0.6)), 0.2)) continue
        onF(front, 'small', t, hi, 0.3, 0.6, 0.3, 0.26, C(0x7a4630)); for (let q = 0; q < 5; q++) onF(front, 'small', t - 0.22 + q * 0.11, hi + 0.28, 0.28 + (q % 2) * 0.05, 0.09, 0.15 + r() * 0.25, 0.09, C([0x2f5a26, 0x3d6b2c, 0x8a2f4c][q % 3]!))
      }
    }
  }

  // ---- 電柱と電線（生活道路） ----
  const last = new Map<number, { x: number; y: number; z: number; q: number }>(), up = new THREE.Vector3(0, 1, 0), POLE = C(0x8b8a85)
  const lampNear = new Set(lamps.map(l => `${Math.round(l.x / 4)},${Math.round(l.z / 4)}`))
  for (const s of segs) {
    if (s.type < 2 || s.type > 4) continue
    const ux = (s.bx - s.ax) / s.len, uz = (s.bz - s.az) / s.len, gap = 31
    for (let q = Math.ceil(s.u / gap); q * gap < s.u + s.len; q++) {
      const t = q * gap - s.u, sd = s.way % 2 ? 1 : -1, o = s.hw + 0.3, x = s.ax + ux * t + uz * sd * o, z = s.az + uz * t - ux * sd * o
      if (x < -3000 || x > 2300 || z > 3000 || onStrip(x, z) || coast(x, z) < 12 || inArcade(x, z)) continue
      if (!nearHouse(x, z) || blocked(x, z, 0.4) || roadGap(x, z) < 0.15 || lampNear.has(`${Math.round(x / 4)},${Math.round(z / 4)}`)) continue
      const y = height(x, z), a = Math.atan2(ux, uz)
      put('big', M4(x, y, z, 0.28, 9.6, 0.28, a), POLE); addCollider(x, z, 0.3, 0.3, a)
      put('small', M4(x, y + 0.6, z, 0.3, 1.2, 0.3, a), C(0xc9a431)) // 足元の標識板
      for (const h of [9.1, 8.2]) put('small', M4(x, y + h, z, 1.5, 0.08, 0.08, a), STEEL)
      for (const h of [9.18, 8.28]) for (const k of [-0.65, 0, 0.65]) put('small', M4(x + uz * k, y + h, z - ux * k, 0.07, 0.16, 0.07, a), WHITE)
      if (q % 3 === 0) put('tank', M4(x - ux * 0.05 + uz * 0.4, y + 6.2, z - uz * 0.05 - ux * 0.4, 0.42, 0.75, 0.42, a), C(0xb9bcbc))
      const p = last.get(s.way)
      last.set(s.way, { x, y, z, q })
      if (!p || q - p.q > 1) continue
      const N = 6
      const wires: [number, number, number][] = [[9.34, -0.65, 0.017], [9.34, 0, 0.017], [9.34, 0.65, 0.017], [8.44, -0.65, 0.017], [8.44, 0.65, 0.017], [6.6, 0.16, 0.036], [6.1, 0.16, 0.028]]
      for (const [h, k, th] of wires) {
        const P = (f: number) => new THREE.Vector3(p.x + (x - p.x) * f + uz * k, p.y + (y - p.y) * f + h - 4 * f * (1 - f) * (0.35 + (h < 8 ? 0.25 : 0)), p.z + (z - p.z) * f - ux * k)
        for (let i = 0; i < N; i++) {
          const A = P(i / N), B = P((i + 1) / N), dir = B.clone().sub(A), len = dir.length()
          put('wire', new THREE.Matrix4().lookAt(dir, new THREE.Vector3(), up).scale(new THREE.Vector3(th, th, len)).setPosition(A), DARK)
        }
      }
    }
  }

  const geo = shapes(), V = vending()
  const mat = patch(new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.82 }), { key: 'detail', lamps: true, color: 'diffuseColor.rgb*=(.72+.34*vn(vec2(vWP.x+vWP.z,vWP.y*.35)*1.7))*(.94+.12*vn(vWP.xz*13.+vWP.y*11.));' })
  const FAR: Record<Kind, number> = { big: 360, small: 110, ac: 130, tank: 320, rail: 170, vend: 260, wire: 150 }
  for (const o of cells.values()) for (const k of Object.keys(FAR) as Kind[]) {
    const l = o[k]
    if (!l.length) continue
    // 影が届くのは近くだけなので、影を落とす組と落とさない組に分ける
    const cast = k === 'big' || k === 'tank'
    for (const [a, b] of cast ? [[0, 130], [130, FAR[k]]] as const : [[0, FAR[k]]] as const) {
      const im = instanced(k === 'vend' ? V.geo : geo[k], k === 'vend' ? V.mat : mat, l.map(q => q.m), cast && !a)
      im.receiveShadow = true
      l.forEach((q, i) => im.setColorAt(i, q.c))
      im.frustumCulled = false
      cullers.add(im, b, false, a)
      g.add(im)
    }
  }
  return g

  /** 建物が近くにある場所だけ電柱を立てる */
  function nearHouse(x: number, z: number) {
    for (let a = 0; a < 8; a++) if (blocked(x + Math.cos(a * 0.785) * 7, z + Math.sin(a * 0.785) * 7, 3)) return true
    return false
  }
}
