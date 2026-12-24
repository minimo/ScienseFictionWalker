import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { patch } from './atmosphere'
import { M4, hipRoofs, simpleMat, tileMaterial } from './city'
import { surfaceY } from './terrain'
import { cullers } from './lod'
import { FADE_PRE, FADE_V, LOD_BIAS, type Fade, barkMaterial, fadeFrag, fadeKey, farLeafMaterial, fukugiModel, leafMaterial, shrubModel, treeModels } from './plants'
import { nearestRoad, roadGap, segs } from './roads'
import { HOSHINOYA, HOSHI_POOL, TK_LINES, TK_PIERS } from './taketomi-data'
import type { House } from './town'
import { AKAYAMA, DECKS, TOWER, TW, addCollider, blocked, coast, height, inTkVillage, rng, tkRing, vnoise } from './world'

/** 西桟橋: 浜から西の海へまっすぐ延びる低いコンクリートの桟橋（OSM では陸側の端が b） */
const WEST_PIER = { hw: 2.2, y: 1.7 }

/** サンゴの石垣（グック）: 白っぽい石灰岩を空積みにした塀。石の目地と、根元の黒ずみ。
 *  模様は石垣の箱の局所座標（z が道に沿う向き）で決める */
function stoneMaterial() {
  return patch(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95 }), {
    key: 'tkstone',
    vertPars: 'varying vec3 vLoc; varying vec3 vNo; varying float vSeed;',
    vertPre: `{ vec3 sc=vec3(length(instanceMatrix[0].xyz),length(instanceMatrix[1].xyz),length(instanceMatrix[2].xyz));
      vLoc=position*sc; vNo=normal; vSeed=fract(instanceMatrix[3].x*.371+instanceMatrix[3].z*.213)*50.; }`,
    fragPars: 'varying vec3 vLoc; varying vec3 vNo; varying float vSeed;',
    color: `{ vec2 p=abs(vNo.y)>.5?vLoc.xz+vSeed:vec2((abs(vNo.z)>.5?vLoc.x:vLoc.z)+vSeed,vLoc.y);
      // 不揃いなサンゴ石を積んだ面（ずらした格子の最近点 = 石、二番目との差 = 目地）
      vec2 q=p*vec2(3.2,4.4), ci=floor(q); float d1=9.,d2=9.; vec2 id=vec2(0);
      for(int j=-1;j<=1;j++)for(int i=-1;i<=1;i++){ vec2 c=ci+vec2(i,j); vec2 o=c+.15+.7*vec2(h21(c+vSeed),h21(c.yx+vSeed*1.7));
        float d=length((q-o)*vec2(1.,1.25)); if(d<d1){d2=d1;d1=d;id=c;} else if(d<d2) d2=d; }
      float k=h21(id+vSeed*3.), gap=smoothstep(.02,.12,d2-d1);
      vec3 st=mix(vec3(.44,.37,.27),vec3(.76,.66,.50),k)*(.65+.5*vn(p*9.+k*7.));
      st*=1.-.35*smoothstep(.2,.9,d1); // 石の縁ほど陰る（丸い石の面）
      st=mix(st,st*vec3(.62,.62,.64),.45*smoothstep(.5,.85,vn(p*1.7+vSeed))); // 雨だれと地衣で灰色がかる所
      st*=mix(.12,1.,gap)*(1.-.35*smoothstep(.5,.0,vLoc.y));
      diffuseColor.rgb=st; }`,
  })
}

/** 竹富の家の外壁: 雨風で灰色がかった板張り（ところどころ漆喰）。腰はサンゴ石、長手の面に引き戸と雨戸が並ぶ */
export function tkHouseMaterial() {
  return patch(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 }), {
    key: 'tkhouse', lamps: true,
    vertPars: 'varying vec3 vLoc; varying vec3 vNo; varying vec3 vSc; varying float vSeed;',
    vertPre: `{ vSc=vec3(length(instanceMatrix[0].xyz),length(instanceMatrix[1].xyz),length(instanceMatrix[2].xyz));
      vLoc=position*vSc; vNo=normal; vSeed=fract(instanceMatrix[3].x*.731+instanceMatrix[3].z*.377); }`,
    fragPars: 'varying vec3 vLoc; varying vec3 vNo; varying vec3 vSc; varying float vSeed;',
    color: `{ bool sx=abs(vNo.x)>.5; float u=sx?vLoc.z:vLoc.x, len=sx?vSc.z:vSc.x, y=vLoc.y, H=vSc.y;
      bool longF=len>=(sx?vSc.x:vSc.z)-.01;
      vec3 c;
      if(vSeed<.68){ // 板張り
        float b=fract(u/.19); c=mix(vec3(.17,.14,.11),vec3(.30,.26,.21),h21(vec2(floor(u/.19),vSeed*40.)))*(.75+.4*vn(vec2(u*3.,y*.6)+vSeed*9.));
        c*=1.-.35*(1.-smoothstep(.0,.08,min(b,1.-b)));
        c=mix(c,c*vec3(.85,.9,.95)+.05,smoothstep(.2,.9,y/H)*.5); // 上の方は日に焼けて白っぽい
      } else c=mix(vec3(.56,.54,.50),vec3(.70,.68,.63),vSeed)*(.82+.25*vn(vec2(u,y)*2.));
      // 引き戸と雨戸（長手の面の柱間ごと）
      float bay=len/max(1.,floor(len/1.8)); float id=floor((u+len*.5)/bay), fu=(u+len*.5)-id*bay;
      float open_=step(.35,h21(vec2(id,vSeed*91.+(sx?3.:7.))))*(longF?1.:step(.7,h21(vec2(id,vSeed*13.))));
      float inDoor=step(.08,fu)*step(fu,bay-.08)*step(.55,y)*step(y,2.25)*open_;
      if(inDoor>.5){ float g=fract((fu-.08)/((bay-.16)*.5)); vec3 sh=h21(vec2(id,vSeed))<.5?vec3(.13,.10,.08):vec3(.05,.06,.065);
        c=mix(sh,vec3(.24,.20,.16),(1.-smoothstep(.0,.04,min(g,1.-g)))+(1.-smoothstep(.0,.03,abs(y-1.45)))); }
      if(y<.5) c=mix(vec3(.38,.37,.33),vec3(.6,.58,.52),h21(floor(vec2(u/.4,y/.17))+vSeed))*(.7+.4*vn(vec2(u,y)*7.));
      c*=1.-.45*smoothstep(H-.6,H,y); // 軒の陰
      diffuseColor.rgb=c; }`,
  })
}

/** 集落の道の両側に石垣を積み、内側に生け垣・ブーゲンビリア・フクギを植える */
function makeWalls() {
  const r = rng(9090), wall: THREE.Matrix4[] = [], hedge: THREE.Matrix4[] = [], flower: THREE.Matrix4[] = [], fukugi: THREE.Matrix4[] = []
  for (const s of segs) {
    if (s.type < 2 || inTkVillage((s.ax + s.bx) / 2, (s.az + s.bz) / 2) < 0.5) continue
    const ux = (s.bx - s.ax) / s.len, uz = (s.bz - s.az) / s.len, ry = Math.atan2(ux, uz)
    for (const side of [-1, 1]) {
      const off = s.hw + 1.1, nx = -uz * side, nz = ux * side
      let gate = 6 + r() * 14 // 次の門までの距離
      for (let t = 0.8; t < s.len - 0.8; t += 1.6) {
        const x = s.ax + ux * t + nx * off, z = s.az + uz * t + nz * off
        gate -= 1.6
        if (gate < 0) {
          if (gate < -2.4) {
            gate = 10 + r() * 16
            // ヒンプン: 門の口の奥に立てる石積みの衝立（伝統家屋には玄関がなく、外から母屋が見通せないようにする）
            const tc = t - 1.6, hx = s.ax + ux * tc + nx * (off + 2.5), hz = s.az + uz * tc + nz * (off + 2.5)
            if (inTkVillage(hx, hz) > 0.5 && roadGap(hx, hz) > 2.5 && !blocked(hx, hz, 1.9) && coast(hx, hz) > 4 && Math.hypot(hx - AKAYAMA.x, hz - AKAYAMA.z) > AKAYAMA.r1 + 2) {
              wall.push(M4(hx, height(hx, hz) - 0.3, hz, 0.7, 1.55 + vnoise(hx * 0.3, hz * 0.3) * 0.2 + 0.3, 3.4, ry))
              addCollider(hx, hz, 0.7, 3.4, ry)
            }
          }
          continue
        } // 門の口
        if (inTkVillage(x, z) < 0.5 || roadGap(x, z) < 0.6 || blocked(x, z, 0.4) || coast(x, z) < 4 || onParkPath(x, z)) continue
        const h = 1.35 + vnoise(x * 0.3, z * 0.3) * 0.4
        wall.push(M4(x, height(x, z) - 0.3, z, 0.6, h + 0.3, 1.75, ry))
        addCollider(x, z, 0.6, 1.75, ry)
        // 内側の植え込み
        const bx = x + nx * 1.7, bz = z + nz * 1.7, y = height(bx, bz)
        if (blocked(bx, bz, 0.8)) continue
        const v = vnoise(bx * 0.05 + 3, bz * 0.05)
        if (r() < 0.16) fukugi.push(M4(bx + nx * 0.6, y - 0.2, bz + nz * 0.6, 1.3 + r() * 0.4, 3.2 + r() * 1.6, 1.3 + r() * 0.4, r() * 6.28))
        else if (v > 0.62 && r() < 0.5) flower.push(M4(bx - nx * 0.5, y + 0.2, bz - nz * 0.5, 1.1 + r() * 0.4, 0.9 + r() * 0.4, 1.1 + r() * 0.4, r() * 6.28))
        else if (r() < 0.55) hedge.push(M4(bx, y - 0.1, bz, 1 + r() * 0.5, 0.9 + r() * 0.5, 1 + r() * 0.5, r() * 6.28))
      }
    }
  }
  akayamaPark(r, wall, hedge, fukugi)
  hoshinoyaWalls(r, wall, hedge, fukugi, flower)
  hoshinoyaGreen(r, hedge, fukugi, flower)
  const forest: THREE.Matrix4[][] = [[], [], []]
  aiyaruForest(r, hedge, fukugi, forest)
  const g = new THREE.Group(), add = adder(g)
  add(new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), stoneMaterial(), wall, 900, true)
  plantSets(g, { hedge, flower, fukugi })
  // 南東の林の木（市街の林と同じ 3 種の樹形）。遠景は樹冠のかたまりをなぞった粗い球。幹に当たり判定
  const forms = treeModels(), flN = leafMaterial('foliage', '', 0.62, NF), flM = leafMaterial('foliage', '', 0.62, MF), flM2 = leafMaterial('foliage', '', 0.62, MF2), fb = barkMaterial(), fFar = farLeafMaterial('tkforest', '', FF)
  forms.forEach((f, i) => {
    const ms = forest[i]!
    for (const m of ms) addCollider(m.elements[12]!, m.elements[14]!, 0.6, 0.6)
    add(f.near, flN, ms, 64, true); add(f.wood, fb, ms, 64, true); add(f.mid, flM, ms, 130, true, 36); add(f.mid, flM2, ms, 280, false, 130); add(f.woodFar, fb, ms, 160, true, 64); add(f.lo0, fFar, ms, 1500, false, 240)
  })
  return g
}

const shared = new WeakMap<THREE.Matrix4[], ReturnType<typeof cullers.add>>()
/** 群れを、距離 r0–r1 の間だけ描くインスタンスとして g に足す */
const adder = (g: THREE.Group) => (geo: THREE.BufferGeometry, mat: THREE.Material, ms: THREE.Matrix4[], r1: number, shadow: boolean, r0 = 0) => {
  if (!ms.length) return
  const o = new THREE.InstancedMesh(geo, mat, ms.length)
  ms.forEach((m, i) => o.setMatrixAt(i, m))
  o.castShadow = shadow; o.receiveShadow = true
  o.computeBoundingSphere()
  shared.set(ms, cullers.add(o, r1, false, r0, shared.get(ms))) // 遠近の組で元の行列を共有する
  g.add(o)
}
const NF: Fade = { out: [36, 64] }, MF: Fade = { in: [36, 64] }, MF2: Fade = { out: [240, 280] }, FF: Fade = { in: [240, 280] }
let plantKit: ReturnType<typeof makePlantKit> | undefined
function makePlantKit() {
  // 近景（葉の板）・中景（大きめの板）・遠景（かたまり）を距離で切り替える。境の前後では画素を混ぜて少しずつ入れ替える
  // 中景の板は 260 m あたりまで使い（その先の木は小さいので、かたまりにしても目立たない）、影を落とすのは 130 m まで
  // 葉の色味: 生け垣はふつうの緑、フクギは濃くつやのある緑、花木は赤い花びらをブーゲンビリアの赤紫・橙とハイビスカスの赤に塗り分ける
  const TS = 'diffuseColor.rgb*=mix(vec3(.85,.95,.8),vec3(1.05,1.,.85),vK);', TF = 'diffuseColor.rgb*=vec3(.5,.68,.45)*mix(.8,1.05,vK);'
  const TB = `{ float fl=smoothstep(.04,.16,diffuseColor.r-diffuseColor.g*1.3), L=dot(diffuseColor.rgb,vec3(.6,.3,.1));
    vec3 c=vK<.55?vec3(.78,.06,.42):vK<.8?vec3(.9,.36,.1):vec3(.85,.05,.08);
    diffuseColor.rgb=mix(diffuseColor.rgb,c*L*2.4,fl); }`
  const bloomFar = patch(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.62, vertexColors: true }), {
    key: 'tkbloom' + fadeKey(FF), shadowEdge: true, uniforms: { uLodBias: LOD_BIAS }, vertPars: 'varying float vK;' + FADE_V, vertPre: FADE_PRE + 'vK=fract(instanceMatrix[3].x*.137+instanceMatrix[3].z*.071);', fragPars: 'varying float vK;' + FADE_V,
    color: fadeFrag(FF) + `{ float f=smoothstep(.5,.68,vn(vWP.xz*3.3+vWP.y*2.7)*.75+vn(vWP.xz*11.+vWP.y*9.)*.35+.1*vK)*.85;
      vec3 fl=vK<.55?vec3(.40,.03,.16):vK<.8?vec3(.48,.13,.05):vec3(.45,.03,.03);
      diffuseColor.rgb=mix(vec3(.094,.193,.037)*vec3(1.10,1.06,1.12)*mix(vec3(.58,.62,.52),vec3(.94,.84,.66),vK)*(.7+.6*vn(vWP.xz*2.6)),fl*(.7+.5*vn(vWP.xz*9.)),f)*vColor.rgb; }`,
  })
  type Mats = [THREE.Material, THREE.Material, THREE.Material, THREE.Material]
  const kinds: Record<'hedge' | 'flower' | 'fukugi', Mats> = {
    hedge: [leafMaterial('tkshrub', TS, 0.62, NF), leafMaterial('tkshrub', TS, 0.62, MF), leafMaterial('tkshrub', TS, 0.62, MF2), farLeafMaterial('tkhedge', TS, FF)],
    flower: [leafMaterial('tkbloomleaf', TB, 0.62, NF), leafMaterial('tkbloomleaf', TB, 0.62, MF), leafMaterial('tkbloomleaf', TB, 0.62, MF2), bloomFar],
    fukugi: [leafMaterial('tkfkleaf', TF, 0.66, NF), leafMaterial('tkfkleaf', TF, 0.66, MF), leafMaterial('tkfkleaf', TF, 0.66, MF2), farLeafMaterial('tkfukugi', TF, FF)],
  }
  return { kinds, bark: barkMaterial(0xc8bfb0), hedge: shrubModel('small'), flower: shrubModel('flower', 1), fukugi: fukugiModel() }
}
/** 生け垣・花木・フクギを、近景から遠景まで描き分けて g に足す（竹富の集落と、石垣島の家の庭） */
export function plantSets(g: THREE.Group, { hedge, flower, fukugi }: { hedge: THREE.Matrix4[]; flower: THREE.Matrix4[]; fukugi: THREE.Matrix4[] }) {
  const K = (plantKit ??= makePlantKit()), add = adder(g)
  // フクギは縦横同じ倍率で（高さ 4〜8 m）。幹には当たり判定
  const trees = fukugi.map(m => {
    const p = new THREE.Vector3(), q = new THREE.Quaternion(), sc = new THREE.Vector3()
    m.decompose(p, q, sc)
    const k = sc.y / 4.3
    addCollider(p.x, p.z, 0.5 * k, 0.5 * k)
    return new THREE.Matrix4().compose(p, q, new THREE.Vector3(k, k, k))
  })
  // 低木は 450 m より先は見えないので描かない
  for (const [ms, P, [near, mid, mid2, far], rw, rf] of [[hedge, K.hedge, K.kinds.hedge, 30, 450], [flower, K.flower, K.kinds.flower, 30, 450], [trees, K.fukugi, K.kinds.fukugi, 90, 1200]] as const) {
    add(P.near, near, ms, 64, true); add(P.mid, mid, ms, 130, true, 36); add(P.mid, mid2, ms, 280, false, 130); add(P.far, far, ms, rf, false, 240); add(P.wood, K.bark, ms, rw, true)
  }
}

/** 赤山丘から最寄りの道へ向かう向き（公園の入口と塔の階段をそちらへ向ける） */
let front: { ux: number; uz: number } | undefined
const parkFront = () => {
  if (front) return front
  const q = nearestRoad(AKAYAMA.x, AKAYAMA.z, 60, 6), L = q ? Math.hypot(q.dx, q.dz) || 1 : 1
  return (front = q ? { ux: q.dx / L, uz: q.dz / L } : { ux: 0, uz: -1 })
}
/** 公園の入口から頂への通り道の上か（石垣を開けておく） */
const onParkPath = (x: number, z: number) => {
  const { ux, uz } = parkFront(), dx = x - AKAYAMA.x, dz = z - AKAYAMA.z, along = dx * ux + dz * uz
  return along > 0 && along < AKAYAMA.r1 + 6 && Math.abs(dx * uz - dz * ux) < 1.9
}

/** 赤山丘の公園: 裾を石垣で囲み、入口から頂へ石段を上げる。斜面は茂みと木に覆われる */
function akayamaPark(r: () => number, wall: THREE.Matrix4[], hedge: THREE.Matrix4[], fukugi: THREE.Matrix4[]) {
  const { x: cx, z: cz, r0, r1 } = AKAYAMA, { ux, uz } = parkFront(), fa = Math.atan2(ux, uz)
  // 裾の石垣（入口は道の側に 3 m 開ける）
  const R = r1 + 0.8
  for (let a = 0; a < Math.PI * 2; a += 1.6 / R) {
    const da = Math.atan2(Math.sin(a - fa), Math.cos(a - fa))
    if (Math.abs(da) * R < 1.8) continue
    const x = cx + Math.sin(a) * R, z = cz + Math.cos(a) * R
    if (roadGap(x, z) < 0.6 || blocked(x, z, 0.4)) continue
    const h = 1.2 + vnoise(x * 0.3, z * 0.3) * 0.3
    wall.push(M4(x, height(x, z) - 0.3, z, 0.6, h + 0.3, 1.75, a + Math.PI / 2))
    addCollider(x, z, 0.6, 1.75, a + Math.PI / 2)
  }
  // 斜面の茂みと木（石段の通り道と頂の広場は空ける）
  for (let k = 0; k < 70; k++) {
    const a = r() * Math.PI * 2, q = r0 + 0.8 + Math.sqrt(r()) * (r1 - r0 - 0.6), x = cx + Math.sin(a) * q, z = cz + Math.cos(a) * q
    const along = (x - cx) * ux + (z - cz) * uz, side = Math.abs((x - cx) * uz - (z - cz) * ux)
    if ((along > 0 && side < 2.2) || roadGap(x, z) < 1 || blocked(x, z, 0.6)) continue
    const y = height(x, z)
    if (q > r0 + 3 && r() < 0.18) fukugi.push(M4(x, y - 0.2, z, 1.5 + r() * 0.6, 3.2 + r() * 1.6, 1.5 + r() * 0.6, r() * 6.28))
    else hedge.push(M4(x, y - 0.2, z, 1.1 + r() * 0.6, 0.7 + r() * 0.7, 1.1 + r() * 0.6, r() * 6.28))
  }
}

/** 赤山丘の石段: 入口から頂の広場まで、斜面に沿ってサンゴ石の段を据える */
function akayamaSteps() {
  const { x: cx, z: cz, r0, r1 } = AKAYAMA, { ux, uz } = parkFront(), ry = Math.atan2(ux, uz), ms: THREE.Matrix4[] = []
  for (let q = r1 + 0.6; q > r0 - 0.4; q -= 0.75) {
    const x = cx + ux * q, z = cz + uz * q
    ms.push(M4(x, height(x, z) - 0.12, z, 1.5, 0.3, 0.8, ry))
  }
  return ms
}

/** 風雨に晒された鉄筋コンクリート: 灰色の地に、上から流れる黒い雨だれと、根元の緑がかった汚れ */
const agedConcrete = () => patch(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95 }), {
  key: 'tkaged',
  color: `{ vec3 n=normalize(cross(dFdx(vWP),dFdy(vWP))); float u=abs(n.x)>abs(n.z)?vWP.z:vWP.x;
    float st=smoothstep(.45,.85,vn(vec2(u*5.,vWP.y*.35))*.7+vn(vec2(u*17.,vWP.y*.8))*.4);
    vec3 c=mix(vec3(.50,.49,.45),vec3(.66,.65,.60),vn(vWP.xz*2.+vWP.y*1.3))*(.85+.2*vn(vWP.xz*9.+vWP.y*7.));
    c=mix(c,vec3(.17,.17,.16),st*.65*(abs(n.y)<.5?1.:.4));
    c=mix(c,c*vec3(.72,.82,.62),.55*smoothstep(1.2,.0,vWP.y-${AKAYAMA.y.toFixed(2)}));
    diffuseColor.rgb=c; }`,
})

/** なごみの塔: 1953 年、赤山丘の頂に建てた鉄筋コンクリートの物見台（高さ 4.5 m、国の登録有形文化財）。
 *  四角い塔身の正面に、すれ違えないほど狭く急な階段が付き、上は手すり壁に囲まれた狭い見晴らし台。
 *  実物は老朽化で上れないが、ここでは上って集落を見渡せる（寸法は world.ts の TW と合わせる） */
function makeNagomi() {
  const { x, z, y } = AKAYAMA, { ux, uz } = parkFront(), ry = Math.atan2(-ux, -uz)
  const parts: THREE.BufferGeometry[] = []
  const B = (sx: number, sy: number, sz: number, px: number, py: number, pz: number, rx = 0) => parts.push(new THREE.BoxGeometry(sx, sy, sz).rotateX(rx).translate(px, py, pz))
  // 局所座標: 階段のある正面が -z（道の側）
  B(2.5, 0.3, 2.5, 0, 0.1, 0) // 根元の台
  B(1.8, 3.5, 1.8, 0, 1.9, 0) // 塔身
  const top = TW.deck, ph = 0.74, P = 1.09
  B(2.3, 0.16, 2.3, 0, top - 0.08, 0) // 見晴らし台の床（少し張り出す）
  B(2.3, ph, 0.12, 0, top + ph / 2, P) // 手すり壁（奥）
  B(0.12, ph, 2.3, P, top + ph / 2, 0); B(0.12, ph, 2.3, -P, top + ph / 2, 0)
  B(TW.sx0 + 1.15, ph, 0.12, (TW.sx0 - 1.15) / 2, top + ph / 2, -P) // 正面は階段の口を開ける
  B(1.15 - TW.sx1, ph, 0.12, (TW.sx1 + 1.15) / 2, top + ph / 2, -P)
  for (const [a, b] of [[1, 1], [1, -1], [-1, 1], [-1, -1]] as const) B(0.2, ph + 0.06, 0.2, a * P, top + ph / 2 + 0.03, b * P) // 隅の柱形
  // 階段: 幅 0.6 m、蹴上げ 0.235 m・踏面 0.15 m の急な直階段（約 57°）で、見晴らし台の縁に着く。両脇に袖壁
  const n = 16, rise = top / n, run = (TW.sz1 - TW.sz0) / n, sx = (TW.sx0 + TW.sx1) / 2, len = Math.hypot(n * run, top), ang = -Math.atan2(top, n * run), mz = (TW.sz0 + TW.sz1) / 2
  for (let k = 0; k < n; k++) B(TW.sx1 - TW.sx0, rise, run + 0.04, sx, (k + 0.5) * rise, TW.sz0 + (k + 0.5) * run)
  for (const wx of [TW.sx0 - 0.06, TW.sx1 + 0.06]) B(0.1, 0.95, len + 0.2, wx, top / 2 + 0.45, mz, ang)
  B(TW.sx1 - TW.sx0 + 0.2, 0.22, len, sx, top / 2 - 0.12, mz + 0.06, ang) // 階段の下の斜めの版
  const m = new THREE.Mesh(mergeGeometries(parts.map(q => q.toNonIndexed())), agedConcrete())
  m.castShadow = m.receiveShadow = true
  m.position.set(x, y - 0.05, z); m.rotation.y = ry
  Object.assign(TOWER, { x, z, ry, y: y - 0.05, on: true })
  // 入口から頂への石段
  const st = akayamaSteps(), sim = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), stepMaterial(), st.length)
  st.forEach((q, i) => sim.setMatrixAt(i, q))
  sim.receiveShadow = true; sim.computeBoundingSphere()
  cullers.add(sim, 600)
  const out = new THREE.Group()
  out.add(m, sim)
  return out
}

/** 石段: 平たいサンゴ石 */
const stepMaterial = () => patch(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95 }), {
  key: 'tkstep',
  color: `diffuseColor.rgb=mix(vec3(.46,.42,.35),vec3(.70,.65,.55),vn(vWP.xz*3.))*(.7+.45*vn(vWP.xz*11.+vWP.y*5.));`,
})

/** 潮と日差しで白っぽく褪せたコンクリート。打ち継ぎ目と、水に近いほど濡れて黒ずむ（竹富港の岸壁にも使う） */
let concrete: THREE.Material | undefined
export const pierConcrete = () => (concrete ??= patch(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92 }), {
  key: 'tkpier',
  color: `{ float n=vn(vWP.xz*1.3)*.6+vn(vWP.xz*7.)*.4, j=fract(vWP.x/4.);
    vec3 c=mix(vec3(.50,.49,.46),vec3(.72,.70,.66),n)*(1.-.35*(1.-smoothstep(.0,.025,min(j,1.-j))));
    c*=mix(.45,1.,smoothstep(.2,1.4,vWP.y)); c=mix(c,c*vec3(.75,.85,.7),.4*smoothstep(1.,.3,vWP.y));
    diffuseColor.rgb=c; }`,
}))

/** 西桟橋と東港の防波堤 */
function makePiers() {
  const con = pierConcrete(), parts: THREE.BufferGeometry[] = []
  // 輪郭のある防波堤（東港）: 細長いものは防波堤として高く。浮桟橋は tkport.ts で作る
  for (const b of TK_PIERS) {
    const r = tkRing(b), n = r.length / 2, pts: THREE.Vector2[] = []
    for (let i = 0; i < n; i++) pts.push(new THREE.Vector2(r[i * 2]!, -r[i * 2 + 1]!))
    if (pts.every(p => Math.hypot(p.x - 6439, p.y - 109) < 25)) continue
    const xs = pts.map(p => p.x), zs = pts.map(p => p.y), long = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs)) > 80
    const top = long ? 3.6 : 2.4
    parts.push(new THREE.ExtrudeGeometry(new THREE.Shape(pts), { depth: top + 6, bevelEnabled: false }).rotateX(-Math.PI / 2).translate(0, -6, 0))
  }
  // 線だけのもの: 西桟橋（短い 2 点）は歩ける低い桟橋、ほかは防波堤
  for (const b of TK_LINES) {
    const r = tkRing(b), n = r.length / 2, pier = n === 2
    for (let i = 0; i < n - 1; i++) {
      const ax = r[i * 2]!, az = r[i * 2 + 1]!, bx = r[i * 2 + 2]!, bz = r[i * 2 + 3]!, L = Math.hypot(bx - ax, bz - az), ry = Math.atan2(bx - ax, bz - az)
      const hw = pier ? WEST_PIER.hw : 3, top = pier ? WEST_PIER.y : 3.6
      parts.push(new THREE.BoxGeometry(hw * 2, top + 6, L + (pier ? 6 : hw)).translate(0, (top - 6) / 2, 0).rotateY(ry).translate((ax + bx) / 2, 0, (az + bz) / 2))
      if (pier) DECKS.push({ ax: ax + (ax - bx) / L * 3, az: az + (az - bz) / L * 3, bx: bx - (ax - bx) / L * 3, bz: bz - (az - bz) / L * 3, hw, y: top })
      else for (let t = 0; t <= L; t += 4) addCollider(ax + (bx - ax) * t / L, az + (bz - az) * t / L, hw * 2, 4.5, ry)
    }
  }
  const geo = mergeGeometries(parts.map(g => { const q = g.index ? g.toNonIndexed() : g; q.deleteAttribute('uv'); return q }))
  geo.computeVertexNormals()
  const m = new THREE.Mesh(geo, con)
  m.castShadow = m.receiveShadow = true
  return m
}

/** 竹富島の小物 */
export function makeTaketomi() {
  const g = new THREE.Group()
  g.add(makePiers(), makeNagomi(), makeHoshinoya())
  g.add(makeWalls(), makeAiyaru())
  return g
}

/** 竹富の家の屋根の張り出し: 南へ向く長手の面（表）には、軒をさらに AMAHAJI m 深く出してアマハジ（柱の並ぶ軒下）にする */
const AMAHAJI = 1.1
/** 集落の家の寄棟屋根。表の向き（nx, nz）と寸法も返す */
export function tkRoof(x: number, z: number, w: number, d: number, ry: number, y: number) {
  const c = Math.cos(ry), s = Math.sin(ry), wide = w >= d
  const sg = wide ? (c > 0 ? -1 : 1) : s > 0 ? 1 : -1
  const nx = wide ? sg * s : sg * c, nz = wide ? sg * c : -sg * s
  const W = w + 2.4 + (wide ? 0 : AMAHAJI), D = d + 2.4 + (wide ? AMAHAJI : 0), H = Math.min(w, d) * 0.36
  const rx = x + (nx * AMAHAJI) / 2, rz = z + (nz * AMAHAJI) / 2
  return { m: M4(rx, y, rz, W, H, D, ry), nx, nz, W, D, H, wide, rx, rz, y }
}

/** 集落の家の作り込み: アマハジの柱と縁側、屋根の隅棟の漆喰、屋根の上のシーサー */
export const makeTkHouses = (houses: House[]) => tkHouseDetails(houses.filter(b => b.hip && !b.ring && inTkVillage(b.x, b.z) > 0.5))
function tkHouseDetails(houses: House[]) {
  const post: THREE.Matrix4[] = [], floor: THREE.Matrix4[] = [], ridge: THREE.Matrix4[] = [], shisa: THREE.Matrix4[] = []
  const V = THREE.Vector3, Z = new V(0, 0, 1)
  const beam = (a: THREE.Vector3, b: THREE.Vector3, t: number) => {
    const d = b.clone().sub(a), L = d.length()
    return new THREE.Matrix4().compose(a.clone().add(b).multiplyScalar(0.5), new THREE.Quaternion().setFromUnitVectors(Z, d.normalize()), new V(t, t * 0.8, L))
  }
  for (const b of houses) {
    const R = tkRoof(b.x, b.z, b.w, b.d, b.ry, b.hi + b.h), c = Math.cos(b.ry), s = Math.sin(b.ry)
    // 長手方向の単位ベクトル（表の面に沿う）
    const tx = R.wide ? c : s, tz = R.wide ? -s : c
    const hd = (R.wide ? b.d : b.w) / 2, L = R.wide ? b.w : b.d, Dn = (R.wide ? R.D : R.W) / 2, Ln = (R.wide ? R.W : R.D) / 2
    // 屋根の下面の高さ（寄棟の 4 面のうち低い方）
    const Sn = Math.min(Dn, Ln), roofY = (q: number, u: number) => R.y + (R.H * Math.min(Dn - Math.abs(q), Ln - Math.abs(u), Sn)) / Sn - 0.06
    // アマハジの柱: 壁から 1.7 m 出たところに、柱間 2 m 以下で並べる
    const nP = Math.max(2, Math.ceil(L / 2) + 1), q = hd + 1.7 - AMAHAJI / 2
    for (let i = 0; i < nP; i++) {
      const u = -L / 2 + (L * i) / (nP - 1), x = R.rx + R.nx * q + tx * u, z = R.rz + R.nz * q + tz * u, y = surfaceY(x, z)
      const top = roofY(q, u)
      if (top - y < 1.8) continue
      post.push(M4(x, y - 0.1, z, 0.13, top - y + 0.1, 0.13, b.ry))
      addCollider(x, z, 0.3, 0.3, b.ry)
    }
    // 縁側: 壁沿いの低い板の床
    const fx = b.x + R.nx * (hd + 0.45), fz = b.z + R.nz * (hd + 0.45)
    floor.push(M4(fx, Math.max(surfaceY(fx, fz), b.hi) + 0.32, fz, R.wide ? L - 0.4 : 0.9, 0.1, R.wide ? 0.9 : L - 0.4, b.ry))
    // 棟と隅棟の漆喰（四隅から棟の端へ）
    const rl = (Math.max(R.W, R.D) - Math.min(R.W, R.D)) / 2, wide = R.W >= R.D
    const at = (lx: number, lz: number, y: number) => new V(R.rx + lx * c + lz * s, y, R.rz - lx * s + lz * c), end = (a: number, e: number) => at(wide ? a * rl : 0, wide ? 0 : e * rl, R.y + R.H)
    for (const [a, e] of [[1, 1], [1, -1], [-1, 1], [-1, -1]] as const) ridge.push(beam(at((a * R.W) / 2, (e * R.D) / 2, R.y + 0.03), end(a, e), 0.13))
    if (rl > 0.1) ridge.push(beam(end(-1, -1), end(1, 1), 0.2))
    // シーサー: 表の面の上の方に、外を向いて座る（9 割ほどの家）
    const hh = ((Math.imul(Math.round(b.x * 10), 2654435761) ^ Math.imul(Math.round(b.z * 10), 40503)) >>> 0) / 4294967296
    if (hh < 0.9) {
      const t = 0.72, sx = R.rx + R.nx * Dn * (1 - t), sz = R.rz + R.nz * Dn * (1 - t)
      shisa.push(M4(sx, R.y + R.H * t - 0.05, sz, 1, 1, 1, Math.atan2(R.nx, R.nz)))
    }
  }
  const g = new THREE.Group()
  const add = (geo: THREE.BufferGeometry, mat: THREE.Material, ms: THREE.Matrix4[], r1: number) => {
    if (!ms.length) return
    const o = new THREE.InstancedMesh(geo, mat, ms.length)
    ms.forEach((m, i) => o.setMatrixAt(i, m))
    o.castShadow = o.receiveShadow = true
    o.computeBoundingSphere()
    cullers.add(o, r1)
    g.add(o)
  }
  const box = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0)
  const wood = simpleMat(0x3b2e24, 0.85, 0, 'tkwood')
  add(box, wood, post, 500)
  add(box, wood, floor, 400)
  add(new THREE.BoxGeometry(1, 1, 1), simpleMat(0xd9d5cc, 0.9, 0, 'tkmortar'), ridge, 1800)
  add(shisaGeometry(), shisaMaterial(), shisa, 350)
  return g
}

/** シーサー（瓦と漆喰で作った屋根の獅子）。高さ 0.55 m、+z を向いて座る */
export function shisaGeometry() {
  const p: THREE.BufferGeometry[] = []
  const B = (sx: number, sy: number, sz: number, x: number, y: number, z: number, rx = 0) => p.push(new THREE.BoxGeometry(sx, sy, sz).rotateX(rx).translate(x, y, z).toNonIndexed())
  B(0.34, 0.08, 0.4, 0, 0.04, 0) // 漆喰の台
  B(0.26, 0.2, 0.3, 0, 0.18, -0.04) // 腰
  B(0.22, 0.26, 0.17, 0, 0.32, 0.06, -0.25) // 胸
  for (const x of [-0.07, 0.07]) B(0.07, 0.22, 0.07, x, 0.19, 0.13) // 前足
  B(0.27, 0.22, 0.22, 0, 0.47, 0.1) // 頭
  B(0.17, 0.09, 0.09, 0, 0.42, 0.24) // 口元
  B(0.31, 0.24, 0.1, 0, 0.45, 0.0) // たてがみ
  for (const x of [-0.1, 0.1]) B(0.06, 0.07, 0.05, x, 0.6, 0.06) // 耳
  B(0.1, 0.16, 0.06, 0, 0.32, -0.2, 0.4) // 尾
  const g = mergeGeometries(p)
  g.computeVertexNormals()
  return g
}
const shisaMaterial = () => patch(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85 }), {
  key: 'tkshisa',
  color: `diffuseColor.rgb=mix(vec3(.42,.17,.09),vec3(.62,.58,.52),smoothstep(.55,.75,vn(vWP.xz*14.+vWP.y*11.)))*(.75+.4*vn(vWP.xz*31.+vWP.y*23.));`,
})

// ---- 星のや竹富島 ----
/** 星のや竹富島（2012 年開業）: 島の南東、集落を模して 48 棟の離れの客室を並べたリゾート。
 *  客室は琉球石灰岩の石垣に囲まれ、庭には珊瑚の白砂を敷き、赤瓦の屋根を載せる。真ん中に全長 46 m の楕円のプール。
 *  建物の位置と大きさは OSM の輪郭、ほかは公式の説明による見立て */
const villaList = () => HOSHINOYA.map(([x, z, w, d, ry]) => ({ x: x!, z: z!, w: w!, d: d!, ry: ry!, big: w! * d! > 200 }))
/** 客室の庭を囲む石垣の輪（建物の外接矩形を 2.2 m 広げる） */
const GARDEN = 2.2

function makeHoshinoya() {
  const g = new THREE.Group(), body: THREE.Matrix4[] = [], roof: THREE.Matrix4[] = [], foot: THREE.Matrix4[] = [], houses: House[] = []
  for (const v of villaList()) {
    const c = Math.cos(v.ry), s = Math.sin(v.ry)
    const ys = ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([a, b]) => surfaceY(v.x + (a * v.w * c + b * v.d * s) / 2, v.z + (-a * v.w * s + b * v.d * c) / 2))
    const lo = Math.min(...ys) - 0.5, hi = Math.max(...ys), h = v.big ? 4.2 : 3.1
    body.push(M4(v.x, hi - 0.05, v.z, v.w, h + 0.05, v.d, v.ry)) // 縁の下と戸の高さは、敷地の一番高い所を基準にする
    if (hi - lo > 0.6) foot.push(M4(v.x, lo, v.z, v.w + 0.5, hi - lo + 0.02, v.d + 0.5, v.ry))
    addCollider(v.x, v.z, v.w, v.d, v.ry)
    // 大きい棟（フロント・食事処）は勾配をゆるくして、軒を回すだけにする
    if (v.big) roof.push(M4(v.x, hi + h, v.z, v.w + 2.4, Math.min(v.w, v.d) * 0.2, v.d + 2.4, v.ry))
    else {
      roof.push(tkRoof(v.x, v.z, v.w, v.d, v.ry, hi + h).m)
      houses.push({ x: v.x, z: v.z, w: v.w, d: v.d, ry: v.ry, lo, hi, fl: hi, h, s: [0, 0, 0, 0], hip: true })
    }
  }
  const add = (geo: THREE.BufferGeometry, mat: THREE.Material, ms: THREE.Matrix4[], r1: number) => {
    const o = new THREE.InstancedMesh(geo, mat, ms.length)
    ms.forEach((m, i) => o.setMatrixAt(i, m))
    o.castShadow = o.receiveShadow = true
    o.computeBoundingSphere()
    cullers.add(o, r1)
    g.add(o)
  }
  const box = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0)
  add(box, tkHouseMaterial(), body, 2500)
  if (foot.length) add(box, pierConcrete(), foot, 900)
  g.add(hipRoofs(roof, tileMaterial(), false))
  g.add(tkHouseDetails(houses), makePool())
  return g
}

/** 客室ごとの石垣（道に面した側に門を開けてヒンプンを立てる）と、庭の植え込み */
function hoshinoyaWalls(r: () => number, wall: THREE.Matrix4[], hedge: THREE.Matrix4[], fukugi: THREE.Matrix4[], flower: THREE.Matrix4[]) {
  for (const v of villaList()) {
    if (v.big) continue
    const c = Math.cos(v.ry), s = Math.sin(v.ry), A = v.w / 2 + GARDEN, Bd = v.d / 2 + GARDEN
    // 門: 最寄りの道の方の辺のまん中
    const q = nearestRoad(v.x, v.z, 40, 6), lx = q ? q.dx * c - q.dz * s : 0, lz = q ? q.dx * s + q.dz * c : -1
    const gate: [number, number] = Math.abs(lx) / A > Math.abs(lz) / Bd ? [Math.sign(lx), 0] : [0, Math.sign(lz)]
    const P = (u: number, w: number): [number, number] => [v.x + u * c + w * s, v.z - u * s + w * c]
    for (const [ax, az, bx, bz] of [[-A, -Bd, A, -Bd], [A, -Bd, A, Bd], [A, Bd, -A, Bd], [-A, Bd, -A, -Bd]] as const) {
      const L = Math.hypot(bx - ax, bz - az), side: [number, number] = [Math.sign((ax + bx) / 2) * (Math.abs(ax + bx) > 0.1 ? 1 : 0), Math.sign((az + bz) / 2) * (Math.abs(az + bz) > 0.1 ? 1 : 0)]
      const isGate = side[0] === gate[0] && side[1] === gate[1], ry = v.ry + Math.atan2(bx - ax, bz - az)
      for (let t = 0.8; t < L; t += 1.6) {
        if (isGate && Math.abs(t - L / 2) < 1.8) continue
        const [x, z] = P(ax + ((bx - ax) * t) / L, az + ((bz - az) * t) / L)
        if (roadGap(x, z) < 0.4 || blocked(x, z, 0.4)) continue
        const h = 1.4 + vnoise(x * 0.3, z * 0.3) * 0.3
        wall.push(M4(x, height(x, z) - 0.3, z, 0.6, h + 0.3, 1.75, ry))
        addCollider(x, z, 0.6, 1.75, ry)
        // 内側の植え込み（客室の壁との間）
        if (r() < 0.45) {
          const [bx2, bz2] = P((ax + ((bx - ax) * t) / L) * 0.9, (az + ((bz - az) * t) / L) * 0.9)
          if (blocked(bx2, bz2, 0.5)) continue
          const y = height(bx2, bz2), k = r()
          if (k < 0.12) fukugi.push(M4(bx2, y - 0.2, bz2, 1.2 + r() * 0.4, 3 + r() * 1.4, 1.2 + r() * 0.4, r() * 6.28))
          else if (k < 0.3) flower.push(M4(bx2, y + 0.1, bz2, 0.9 + r() * 0.4, 0.8 + r() * 0.4, 0.9 + r() * 0.4, r() * 6.28))
          else hedge.push(M4(bx2, y - 0.1, bz2, 0.8 + r() * 0.4, 0.7 + r() * 0.4, 0.8 + r() * 0.4, r() * 6.28))
        }
      }
    }
    // ヒンプン: 門の内側 1.4 m に、門より広い石積みの衝立
    const [hx, hz] = P(gate[0] * (A - 1.4), gate[1] * (Bd - 1.4)), hry = v.ry + (gate[0] ? 0 : Math.PI / 2)
    if (!blocked(hx, hz, 0.3)) {
      wall.push(M4(hx, height(hx, hz) - 0.3, hz, 0.6, 1.8, 2.8, hry))
      addCollider(hx, hz, 0.6, 2.8, hry)
    }
  }
}

/** 客室の間の植え込み: 小道と庭とプールを避けて、低木と木を散らす */
function hoshinoyaGreen(r: () => number, hedge: THREE.Matrix4[], fukugi: THREE.Matrix4[], flower: THREE.Matrix4[]) {
  for (let z = -1925; z < -1665; z += 3) for (let x = 5965; x < 6225; x += 3) {
    const px = x + (r() - 0.5) * 2.6, pz = z + (r() - 0.5) * 2.6
    if (r() > 0.42 || roadGap(px, pz) < 1.3 || blocked(px, pz, 1) || nearVilla(px, pz, GARDEN + 0.6)) continue
    const y = height(px, pz), k = r()
    if (k < 0.14) fukugi.push(M4(px, y - 0.2, pz, 1.4 + r() * 0.6, 3.4 + r() * 2, 1.4 + r() * 0.6, r() * 6.28))
    else if (k < 0.24) flower.push(M4(px, y + 0.1, pz, 1 + r() * 0.4, 0.8 + r() * 0.4, 1 + r() * 0.4, r() * 6.28))
    else hedge.push(M4(px, y - 0.2, pz, 1.1 + r() * 0.6, 0.8 + r() * 0.7, 1.1 + r() * 0.6, r() * 6.28))
  }
}

/** 楕円のプール: 白い石の縁と、まわりの石敷き。水は浅い青緑で、夜は水中の灯りで光る */
function makePool() {
  const ring = tkRing(HOSHI_POOL), n = ring.length / 2, pts: THREE.Vector2[] = []
  for (let i = 0; i < n; i++) pts.push(new THREE.Vector2(ring[i * 2]!, ring[i * 2 + 1]!))
  let cx = 0, cz = 0
  for (const p of pts) { cx += p.x / n; cz += p.y / n }
  // 輪郭を中心から外へ広げる（楕円に近いので中心からの放射で十分）
  const grow = (k: number) => pts.map(p => { const dx = p.x - cx, dz = p.y - cz, L = Math.hypot(dx, dz); return new THREE.Vector2(p.x + (dx / L) * k, p.y + (dz / L) * k) })
  let y0 = 0
  for (const p of pts) y0 = Math.max(y0, height(p.x, p.y))
  y0 += 0.15
  // ShapeGeometry は x-y 平面。rotateX(π/2) で y → z に（z を反転しないよう、形の y に -z を入れて -π/2 で回す）
  const flat = (outer: THREE.Vector2[], hole?: THREE.Vector2[]) => {
    const sh = new THREE.Shape(outer.map(p => new THREE.Vector2(p.x, -p.y)))
    if (hole) sh.holes.push(new THREE.Path(hole.map(p => new THREE.Vector2(p.x, -p.y))))
    return sh
  }
  const deck = new THREE.ExtrudeGeometry(flat(grow(4.5), pts), { depth: 1.2, bevelEnabled: false }).rotateX(-Math.PI / 2).translate(0, y0 - 1.2, 0)
  const rim = new THREE.ExtrudeGeometry(flat(grow(0.45), pts), { depth: 0.12, bevelEnabled: false }).rotateX(-Math.PI / 2).translate(0, y0, 0)
  const water = new THREE.ShapeGeometry(flat(pts)).rotateX(-Math.PI / 2).translate(0, y0 - 0.12, 0)
  const stone = patch(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 }), {
    key: 'hpdeck', color: 'diffuseColor.rgb=mix(vec3(.62,.59,.53),vec3(.78,.75,.69),vn(vWP.xz*1.7))*(.85+.2*vn(vWP.xz*8.));',
  })
  const wmat = patch(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.08, metalness: 0.1 }), {
    key: 'hpwater',
    color: `{ float c=vn(vWP.xz*.9+uTime*vec2(.05,.03))*.6+vn(vWP.xz*2.7-uTime*vec2(.04,.07))*.4;
      diffuseColor.rgb=mix(vec3(.04,.30,.34),vec3(.20,.58,.60),c); }`,
    emis: 'totalEmissiveRadiance+=vec3(.10,.55,.60)*smoothstep(.1,.5,uNight)*(.6+.4*vn(vWP.xz*1.3+uTime*.2));',
  })
  const g = new THREE.Group()
  const m1 = new THREE.Mesh(deck, stone), m2 = new THREE.Mesh(rim, stone), m3 = new THREE.Mesh(water, wmat)
  m1.receiveShadow = m2.receiveShadow = m3.receiveShadow = true
  m2.castShadow = true
  g.add(m1, m2, m3)
  // 水の中へは入れない（輪郭の内側を小さな箱で塞ぐ）
  const inside = (x: number, z: number) => { let k = false; for (let i = 0, j = n - 1; i < n; j = i++) { const a = pts[i]!, b = pts[j]!; if (a.y > z !== b.y > z && x < ((b.x - a.x) * (z - a.y)) / (b.y - a.y) + a.x) k = !k } return k }
  for (let z = cz - 15; z < cz + 15; z += 1.5) for (let x = cx - 26; x < cx + 26; x += 1.5) if (inside(x, z)) addCollider(x, z, 1.5, 1.5)
  return g
}

// ---- アイヤル浜 ----
/** アイヤル浜: 島の東の端の浜。潮が速く遊泳禁止で、打ち上げられたサンゴのかけらと、波打ち際の平たいビーチロックが多い。
 *  背後は防潮林（アダン・低木・木）に覆われ、浜への道はその林を抜けてくる */
const AIYARU = { x: 5797, z: -1935 }
const SE = { x0: 5600, x1: 6420, z0: -2260, z1: -1440 } // 防潮林を作る範囲（南東の細かい標高の内側）

/** 南東の林: 星のや竹富島のまわりからアイヤル浜まで、陸はほとんど深い林に覆われている。
 *  海岸から 7〜55 m は防潮林（低木と木を密に）、その奥は高さ 5〜9 m の木が枝を重ね、下を低木が埋める。
 *  集落の側からアイヤル浜へ向かう道も、両側 30 m ほどは林の中を通る。道と客室の庭は空ける */
const FOREST = { x0: 5600, x1: 6800, z0: -2260, z1: -1200 }
const inForest = (x: number, z: number) => {
  if (x < FOREST.x0 || x > FOREST.x1 || z < FOREST.z0 || z > FOREST.z1 || inTkVillage(x, z) > 0.05) return false
  if (x < SE.x1 && z < SE.z1) return true
  const q = nearestRoad(x, z, 30, 6)
  return !!q && q.gap < 30
}
function aiyaruForest(r: () => number, hedge: THREE.Matrix4[], fukugi: THREE.Matrix4[], forest: THREE.Matrix4[][]) {
  // 木
  for (let z = FOREST.z0; z < FOREST.z1; z += 4.6) for (let x = FOREST.x0; x < FOREST.x1; x += 4.6) {
    const px = x + (r() - 0.5) * 4, pz = z + (r() - 0.5) * 4, d = coast(px, pz)
    if (d < 13 || !inForest(px, pz)) continue
    // 道や海岸から見える縁は密に、奥は大きめの木をまばらに（上からは樹冠がつながって見える）
    const g = roadGap(px, pz)
    if (r() > 0.8) continue
    if (g < 1.6 || blocked(px, pz, 1.2) || nearVilla(px, pz, 7) || inHoshinoyaSite(px, pz)) continue
    const k = (0.75 + r() * 0.55) * Math.min(1, 0.6 + d / 60), y = height(px, pz)
    const m = M4(px, y - 0.1, pz, k, k * (0.85 + r() * 0.35), k, r() * 6.28)
    // 同じ種類が寄り集まる。ところどころフクギ
    const v = vnoise(px * 0.02 + 9, pz * 0.02 + 9)
    if (v > 0.68 && r() < 0.5) fukugi.push(M4(px, y - 0.2, pz, 1, 4.3 * k * 1.1, 1, r() * 6.28))
    else forest[Math.floor(v * 2.2 + r() * 0.9) % 3]!.push(m)
  }
  // 低木: 海岸の防潮林と道の縁は密に、林の中はまばらに
  for (let z = FOREST.z0; z < FOREST.z1; z += 3.4) for (let x = FOREST.x0; x < FOREST.x1; x += 3.4) {
    const px = x + (r() - 0.5) * 3, pz = z + (r() - 0.5) * 3, d = coast(px, pz)
    if (d < 7 || !inForest(px, pz)) continue
    const g = roadGap(px, pz), edge = d < 55 || g < 6
    if (r() > (edge ? 0.85 - Math.min(d, 55) * 0.004 : 0.4)) continue
    if (g < 1.2 || blocked(px, pz, 1) || nearVilla(px, pz) || inHoshinoyaSite(px, pz)) continue
    const y = height(px, pz)
    if (d < 55 && d > 16 && r() < 0.2) fukugi.push(M4(px, y - 0.2, pz, 1.4 + r() * 0.8, 3 + r() * 2.5, 1.4 + r() * 0.8, r() * 6.28))
    else hedge.push(M4(px, y - 0.3, pz, 1.3 + r() * 0.9, 1.0 + r() * 0.9 + Math.min(d, 55) * 0.02, 1.3 + r() * 0.9, r() * 6.28))
  }
}
/** 星のや竹富島の客室の並ぶ内側（庭木は hoshinoyaGreen が植える） */
const inHoshinoyaSite = (x: number, z: number) => HOSHINOYA.some(([vx, vz]) => Math.hypot(x - vx!, z - vz!) < 16)
const nearVilla = (x: number, z: number, m = 4) => HOSHINOYA.some(([vx, vz, w, d, ry]) => {
  const c = Math.cos(ry!), s = Math.sin(ry!), dx = x - vx!, dz = z - vz!
  return Math.abs(dx * c - dz * s) < w! / 2 + m && Math.abs(dx * s + dz * c) < d! / 2 + m
}) || (Math.abs(x - 6125) < 35 && Math.abs(z + 1763) < 22) // プール

/** アダン（タコノキ）: 斜めの幹と支柱根、先に細長い葉が放射状に垂れる */
function adanGeometry(n = 64, N = 8) {
  const trunk: THREE.BufferGeometry[] = [], leaf: THREE.BufferGeometry[] = []
  const lean = 0.35
  trunk.push(new THREE.CylinderGeometry(0.09, 0.13, 2.4, 6).translate(0, 1.2, 0).rotateZ(lean))
  for (let k = 0; k < 3; k++) trunk.push(new THREE.CylinderGeometry(0.03, 0.04, 1.1, 4).translate(0, 0.5, 0).rotateZ(-0.5).rotateY((k * Math.PI * 2) / 3).translate(-0.15, 0, 0))
  const top = new THREE.Vector3(0, 2.4, 0).applyAxisAngle(new THREE.Vector3(0, 0, 1), lean)
  // 葉: 細長い帯（長さ 1.2〜1.9 m、幅 8 cm ほど）が螺旋に付き、斜め上へ伸びて先が弓なりに垂れる。中央の葉脈で V 字に折れる
  const q = rng(77), pos: number[] = []
  for (let k = 0; k < n; k++) {
    const a = k * 2.39996 + q() * 0.3, up = 0.15 + q() * 1.15, L = 1.2 + q() * 0.7, W = (0.075 + q() * 0.03) * Math.sqrt(64 / n), bend = 1.3 + q() * 1.2
    const ca = Math.cos(a), sa = Math.sin(a), rows: THREE.Vector3[][] = []
    for (let i = 0; i <= N; i++) {
      const t = i / N, d = L * t, w = W * Math.sin(Math.PI * Math.min(1, 0.12 + t * 0.95)) * (1 - 0.3 * t)
      // 局所: 葉の長さ方向 u（水平 + 上下）、幅方向 v
      let u = 0, y = 0
      for (let j = 0; j < 8; j++) { const ee = up - bend * ((t * j) / 8) ** 2; u += (Math.cos(ee) * d) / 8; y += (Math.sin(ee) * d) / 8 }
      const at = (v: number, dy: number) => new THREE.Vector3(top.x + ca * u - sa * v, top.y + y + dy, top.z + sa * u + ca * v)
      rows.push([at(-w, -w * 0.5), at(0, 0), at(w, -w * 0.5)])
    }
    for (let i = 0; i < N; i++) for (let j = 0; j < 2; j++) {
      const A = rows[i]![j]!, B = rows[i]![j + 1]!, C = rows[i + 1]![j]!, D = rows[i + 1]![j + 1]!
      pos.push(...A.toArray(), ...C.toArray(), ...B.toArray(), ...B.toArray(), ...C.toArray(), ...D.toArray())
    }
  }
  const lg = new THREE.BufferGeometry()
  lg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  lg.computeVertexNormals()
  leaf.push(lg)
  const m = (l: THREE.BufferGeometry[]) => mergeGeometries(l.map(q => { const t = q.index ? q.toNonIndexed() : q; t.deleteAttribute('uv'); return t }))
  return { trunk: m(trunk), leaf: m(leaf), fruit: adanFruit(top) }
}

/** アダンの実: 樹冠の下に垂れるパイナップルのような集合果（長さ 20 cm ほど）。六角の面をもつ小果が数十個寄り集まり、
 *  一つ一つの先は焦げ茶にくぼむ。aF.x は小果の中心からの距離（先の色）、aF.y は小果ごとの熟し具合のゆらぎ（負なら柄） */
function adanFruit(top: THREE.Vector3) {
  const r = rng(91), parts: THREE.BufferGeometry[] = []
  const c = new THREE.Vector3(top.x + 0.3, top.y - 0.4, top.z + 0.12), R = new THREE.Vector3(0.1, 0.13, 0.1)
  const tag = (g: THREE.BufferGeometry, f: (y: number, rad: number) => number, k: number) => {
    const p = g.attributes.position!, a: number[] = []
    for (let i = 0; i < p.count; i++) a.push(f(p.getY(i), Math.hypot(p.getX(i), p.getZ(i))), k)
    g.setAttribute('aF', new THREE.Float32BufferAttribute(a, 2))
    return g
  }
  const n = 58, up = new THREE.Vector3(0, 1, 0)
  for (let k = 0; k < n; k++) {
    // 楕円体の面に均等に並べ、外向きに立てる（根元と先は小さく）
    const y = 1 - (2 * (k + 0.5)) / n, a = k * 2.39996, s = Math.sqrt(1 - y * y)
    const d = new THREE.Vector3(Math.cos(a) * s, y, Math.sin(a) * s), nrm = new THREE.Vector3(d.x / R.x, d.y / R.y, d.z / R.z).normalize()
    const w = 0.03 * (0.75 + 0.25 * s), h = 0.055
    const g = tag(new THREE.CylinderGeometry(w * 0.92, w * 0.55, h, 6, 1), (py, rad) => (py > h / 2 - 1e-4 ? Math.min(1, rad / w) : 1), r())
    g.rotateY(r() * 1.05).translate(0, -h / 2 + 0.012, 0)
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(up, nrm)).translate(c.x + d.x * R.x, c.y + d.y * R.y, c.z + d.z * R.z)
    parts.push(g.toNonIndexed())
  }
  parts.push(tag(new THREE.SphereGeometry(1, 10, 8).scale(R.x * 0.92, R.y * 0.92, R.z * 0.92).translate(c.x, c.y, c.z), () => 0.6, 0.5).toNonIndexed()) // 芯（小果の隙間を埋める）
  parts.push(tag(new THREE.CylinderGeometry(0.014, 0.018, 0.42, 5).rotateZ(0.6).translate(c.x - 0.13, c.y + R.y + 0.16, c.z), () => 1, -1).toNonIndexed()) // 柄
  for (const g of parts) g.deleteAttribute('uv')
  const g = mergeGeometries(parts)!
  g.computeVertexNormals()
  return g
}
/** 実の色: 若い実は緑、熟すと黄から橙・朱になる。熟し具合は木ごとに違い、根元の小果から先に色づく */
const adanFruitMaterial = () => patch(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.55, flatShading: true }), {
  key: 'tkadanf',
  vertPars: 'attribute vec2 aF; varying vec2 vF; varying float vK; varying float vY;',
  vertPre: 'vF=aF; vK=fract(instanceMatrix[3].x*.531+instanceMatrix[3].z*.217); vY=position.y;',
  fragPars: 'varying vec2 vF; varying float vK; varying float vY;',
  color: `{ float rp=clamp(vK*1.5-.3+(vF.y-.5)*.35,0.,1.);
    vec3 c=rp<.5?mix(vec3(.16,.26,.06),vec3(.62,.55,.10),rp*2.):mix(vec3(.62,.55,.10),vec3(.80,.24,.04),rp*2.-1.);
    c=mix(vec3(.10,.06,.03),c,smoothstep(.15,.7,vF.x));
    diffuseColor.rgb=vF.y<0.?vec3(.20,.22,.09):c; }`,
})

/** アイヤル浜の小物: 浜際のアダン、打ち上げられたサンゴのかけら、波打ち際のビーチロック */
function makeAiyaru() {
  const r = rng(3131), adan: THREE.Matrix4[] = [], rubble: THREE.Matrix4[] = [], slab: THREE.Matrix4[] = []
  for (let z = SE.z0; z < SE.z1; z += 2.2) for (let x = SE.x0; x < SE.x1; x += 2.2) {
    const px = x + (r() - 0.5) * 2, pz = z + (r() - 0.5) * 2, d = coast(px, pz)
    if (d < -14 || d > 22) continue
    const near = Math.hypot(px - AIYARU.x, pz - AIYARU.z) < 260 ? 1 : 0.35
    const y = height(px, pz)
    if (d > 3 && d < 22 && r() < 0.16 * near && roadGap(px, pz) > 1.5 && !blocked(px, pz, 1)) adan.push(M4(px, y - 0.1, pz, 0.8 + r() * 0.5, 0.8 + r() * 0.5, 0.8 + r() * 0.5, r() * 6.28))
    if (d > -8 && d < 3 && r() < 0.5 * near) for (let k = 0; k < 3; k++) {
      const qx = px + (r() - 0.5) * 2, qz = pz + (r() - 0.5) * 2, sc = 0.08 + r() * r() * 0.35
      rubble.push(M4(qx, height(qx, qz) - sc * 0.3, qz, sc * (1 + r()), sc * (0.6 + r() * 0.5), sc * (1 + r()), r() * 6.28, r() * 0.6, r() * 0.6))
    }
    if (d > -13 && d < -3 && r() < 0.35 * near) {
      const sc = 0.8 + r() * 2.2
      slab.push(M4(px, Math.max(y, -0.9) + 0.05, pz, sc * (1 + r()), 0.25 + r() * 0.3, sc, r() * 6.28, (r() - 0.5) * 0.12, (r() - 0.5) * 0.12))
    }
  }
  const g = new THREE.Group()
  const add = (geo: THREE.BufferGeometry, mat: THREE.Material, ms: THREE.Matrix4[], r1: number, shadow = true, r0 = 0) => {
    if (!ms.length) return
    const o = new THREE.InstancedMesh(geo, mat, ms.length)
    ms.forEach((m, i) => o.setMatrixAt(i, m))
    o.castShadow = shadow; o.receiveShadow = true
    o.computeBoundingSphere()
    cullers.add(o, r1, false, r0)
    g.add(o)
  }
  // 葉は 90 m より先は枚数と節を減らした形にし、影も落とさない
  const ad = adanGeometry(), adFar = adanGeometry(26, 3).leaf
  const adLeaf = patch(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.7, side: THREE.DoubleSide }), {
    key: 'tkadanl', color: 'diffuseColor.rgb=mix(vec3(.10,.17,.05),vec3(.30,.36,.12),vn(vWP.xz*3.+vWP.y*2.))*(.8+.3*vn(vWP.xz*13.));',
  })
  add(ad.trunk, simpleMat(0x6b6256, 0.9, 0, 'tkadant'), adan, 600)
  add(ad.leaf, adLeaf, adan, 90)
  add(adFar, adLeaf, adan, 600, false, 90)
  // 実は 6 割ほどの木に下がる
  add(ad.fruit, adanFruitMaterial(), adan.filter(m => { const e = m.elements; return (((e[12]! * 0.173 + e[14]! * 0.291) % 1) + 1) % 1 < 0.6 }), 220)
  // サンゴのかけら: 白っぽい灰色。濡れた所（低い所）は暗い
  const coral = patch(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, flatShading: true }), {
    key: 'tkcoral', color: 'diffuseColor.rgb=mix(vec3(.40,.38,.34),vec3(.80,.78,.72),vn(vWP.xz*5.))*mix(.55,1.,smoothstep(-.2,.6,vWP.y));',
  })
  add(new THREE.DodecahedronGeometry(1, 0), coral, rubble, 260, false)
  // ビーチロック: 黒ずんだ平たい岩
  add(new THREE.DodecahedronGeometry(0.6, 1).scale(1, 0.5, 1), patch(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, flatShading: true }), {
    key: 'tkbrock', color: 'diffuseColor.rgb=mix(vec3(.16,.16,.15),vec3(.42,.40,.35),vn(vWP.xz*2.3))*(.75+.35*vn(vWP.xz*9.));',
  }), slab, 900)
  return g
}
