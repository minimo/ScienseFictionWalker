import * as THREE from 'three'
import { patch } from './atmosphere'
import type { House } from './town'
import { inArcade } from './market'
import { nearestRoad, onStrip, roadGap } from './roads'
import { surfaceY } from './terrain'
import { M4 } from './city'
import { PARKED, addCollider, airfield, blocked, coast, inBusYard, inLineBand, inTkVillage, taketomiW, vnoise } from './world'

// 家の敷地: 建物を囲むブロック塀と門柱、花ブロック、庭の植え込み、駐車場。塀の有無や位置は見立て。

/** 建物の外向きの面。n は外向きの角度、(cx, cz) は面の中央の足元 */
export interface Fc { k: number; n: number; cx: number; cz: number; len: number }
/** 玄関: 面の番号、面の中央からの位置 t、階段の先までの出 run */
export interface Entry { k: number; t: number; run: number }
export type Put = (k: 'wall' | 'hana' | 'small', m: THREE.Matrix4, c: THREE.Color) => void
export interface Plants { hedge: THREE.Matrix4[]; flower: THREE.Matrix4[]; fukugi: THREE.Matrix4[] }

const RAW = new THREE.Color(0.36, 0.355, 0.34), CAP = new THREE.Color(0.46, 0.455, 0.435), PLATE = new THREE.Color(0.05, 0.05, 0.05)

/** ブロック塀。暗い色は素地のブロック（40×20 cm の目地）、明るい色は塗った塀（目地は薄い）。上から黒い筋、足元に湿り */
export const lotWallMaterial = () => patch(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92 }), {
  key: 'lotwall', lamps: true,
  vertPars: 'varying vec3 vBk;', vert: 'vBk=position*vec3(length(instanceMatrix[0].xyz),length(instanceMatrix[1].xyz),length(instanceMatrix[2].xyz));', fragPars: 'varying vec3 vBk;', // 塀に沿った実寸の座標
  color: `{ vec3 n=abs(normalize(cross(dFdx(vWP),dFdy(vWP)))); float lum=dot(diffuseColor.rgb,vec3(.333)), px=max(fwidth(vBk.x)+fwidth(vBk.z),fwidth(vWP.y)), u=vBk.x+vBk.z, near=smoothstep(.06,.012,px);
    float row=floor(vWP.y/.2), x=u/.4+.5*mod(row,2.); float j=min(abs(fract(x+.5)-.5)*.4,abs(fract(vWP.y/.2+.5)-.5)*.2);
    float s1=vn(vec2(u*6.,vWP.y*.7)+vWP.xz*.13), s2=vn(vec2(u*21.,vWP.y*1.3)), m=vn(vWP.xz*1.7+vWP.y*1.3), big=vn(vWP.xz*.23);
    vec3 c=diffuseColor.rgb*(.9+.14*big+.1*(m-.5)); if(n.y<.6){ c*=mix(1.,.86+.26*h21(vec2(floor(x),row)),near*step(lum,.4)); c*=1.-(lum<.4?.5:.16)*near*(1.-smoothstep(.004,.008+px*.5,j)); }
    c=mix(c,c*vec3(.33,.33,.29),clamp(smoothstep(.42,.85,s1*.6+s2*.4)*.75+smoothstep(.5,.85,m*.6+big*.4)*.35,0.,.8));
    diffuseColor.rgb=c; }`,
})

/** 敷地を作る。faces は面 0–3（隣り合う順）。r は乱数、put は付属物の置き場 */
export function makeLot(b: House, e: Entry, faces: Fc[], r: () => number, put: Put, plants: Plants, tint: THREE.Color) {
  if (Math.min(b.w, b.d) < 4.5 || Math.max(b.w, b.d) > 28 || b.h > 11 || taketomiW(b.x, b.z) > 0.3 || inTkVillage(b.x, b.z) > 0 || onStrip(b.x, b.z)) return
  const F = faces[e.k]!, pt = (f: Fc, t: number, o: number): [number, number] => [f.cx + t * Math.cos(f.n) + o * Math.sin(f.n), f.cz - t * Math.sin(f.n) + o * Math.cos(f.n)]
  const front = Math.max(e.run + 0.9, 2.2 + r() * 1.8), m = faces.map(() => 1 + r() * 1.1)
  m[e.k] = front
  // 駐車場: 玄関と反対の端に、車 1 台が道に向いて入る場所があれば
  let car: number | undefined
  if (F.len > 5.5 && r() < 0.55) {
    const t = (e.t > 0 ? -1 : 1) * (F.len / 2 - 1.3), [x, z] = pt(F, t, 3.1)
    const q = nearestRoad(x, z, 9, 4)
    if (Math.abs(t - e.t) > 2.6 && q && q.dx * Math.sin(F.n) + q.dz * Math.cos(F.n) > 0 && [0.9, 3.1, 5.1].every(o => { const p = pt(F, t, o); return !blocked(...p, 0.95) && roadGap(...p) > 0.5 }) && Math.abs(surfaceY(x, z) - b.hi) < 0.7) {
      car = t; m[e.k] = Math.max(front, 5.5)
      if (r() < 0.72) PARKED.push({ x, z, y: surfaceY(x, z), a: F.n + (r() < 0.7 ? Math.PI : 0) })
    }
  }
  // 歩行者は道の縁から 0.8 m を歩くので、体が塀に掛からないだけ離す
  const clear = (x: number, z: number) => !blocked(x, z, 0.5) && roadGap(x, z) > 1.35 && !nearestRoad(x, z, 2.3, 2) && coast(x, z) > 8 && !onStrip(x, z) && !inArcade(x, z) && !inBusYard(x, z) && !inLineBand(x, z, 2) && airfield(x, z) < 0.2
  const kind = r(), H = kind < 0.2 ? 0.75 : 1.15 + r() * 0.4, col = kind < 0.62 ? RAW : tint, hana = kind > 0.45 && kind < 0.8, green = r()
  for (const f of faces) {
    const L0 = -(f.len / 2 + m[(f.k + 3) % 4]!), L1 = f.len / 2 + m[(f.k + 1) % 4]!, o = m[f.k]!, n = Math.max(1, Math.round((L1 - L0) / 1.05)), s = (L1 - L0) / n, main = f.k === e.k
    let run: { a: number; b: number; lo: number; hi: number } | null = null
    const flush = () => {
      const q = run; run = null
      if (!q || q.b - q.a < 0.9) return
      const L = q.b - q.a, [x, z] = pt(f, (q.a + q.b) / 2, o), y0 = q.lo - 0.35, open = hana && main && L > 1.5, h = open ? 0.55 : H
      put('wall', M4(x, y0, z, L + 0.06, q.hi + h - y0, 0.13, f.n), col)
      if (open) { // 下は塀、上は花ブロック
        const k = Math.max(1, Math.round(L / 0.95))
        for (let i = 0; i < k; i++) { const [hx, hz] = pt(f, q.a + ((i + 0.5) * L) / k, o); put('hana', M4(hx, q.hi + h, hz, L / k, H - h, 1, f.n), CAP) }
      }
      put('wall', M4(x, q.hi + H, z, L + 0.1, 0.06, 0.2, f.n), CAP)
      addCollider(x, z, L, 0.22, f.n)
    }
    for (let i = 0; i < n; i++) {
      const a = L0 + i * s, t = a + s / 2, [x, z] = pt(f, t, o)
      if ((main && (Math.abs(t - e.t) < 1.15 || (car !== undefined && Math.abs(t - car) < 1.75))) || !clear(x, z) || roadGap(...pt(f, a, o)) < 1.3 || roadGap(...pt(f, a + s, o)) < 1.3) { flush(); continue }
      const y = [surfaceY(x, z), surfaceY(...pt(f, a, o)), surfaceY(...pt(f, a + s, o))], lo = Math.min(...y), hi = Math.max(...y)
      if (run && Math.max(run.hi, hi) - Math.min(run.lo, lo) > 0.4) flush()
      run = run ? { a: run.a, b: a + s, lo: Math.min(run.lo, lo), hi: Math.max(run.hi, hi) } : { a, b: a + s, lo, hi }
      // 塀の内側の植え込み
      if (r() < (green < 0.3 ? 0.62 : green < 0.75 ? 0.2 : 0.05)) {
        const k = Math.min(0.42 + r() * 0.42, (o - 0.75) / 1.7), back = 0.12 + k * 1.02, [px, pz] = pt(f, t + (r() - 0.5) * 0.5, o - back) // 葉が塀を突き抜けない大きさと位置
        if (k > 0.3 && !blocked(px, pz, 0.3)) {
          const v = vnoise(px * 0.05 + 3, pz * 0.05), y1 = surfaceY(px, pz)
          if (o > 2.2 && r() < 0.1) plants.fukugi.push(M4(px - Math.sin(f.n) * 0.5, y1 - 0.1, pz - Math.cos(f.n) * 0.5, 0.62 + r() * 0.2, 2.5 + r() * 1.4, 0.62 + r() * 0.2, r() * 6.28))
          else (v > 0.6 && r() < 0.55 ? plants.flower : plants.hedge).push(M4(px, y1 - 0.08, pz, k, k * (0.9 + r() * 0.5), k, r() * 6.28))
        }
      }
    }
    flush()
    // 門柱と表札
    if (main) for (const q of [-1, 1]) {
      const t = e.t + q * 1.25, [x, z] = pt(f, t, o)
      if (t < L0 || t > L1 || !clear(x, z)) continue
      const y = surfaceY(x, z)
      put('wall', M4(x, y - 0.3, z, 0.32, H + 0.55, 0.32, f.n), tint); put('wall', M4(x, y + H + 0.25, z, 0.4, 0.06, 0.4, f.n), CAP)
      if (q > 0) { const [sx, sz] = pt(f, t, o + 0.165); put('small', M4(sx, y + H - 0.12, sz, 0.2, 0.12, 0.015, f.n), PLATE) }
      addCollider(x, z, 0.34, 0.34, f.n)
    }
  }
}
