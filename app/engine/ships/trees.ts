import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import type { Ship } from './kit'

/**
 * 船内のラウンジの木と植え込み。幹から枝分かれする枝ぶりと、葉の房を描いた板（透かし）を枝先に束ねた樹冠で作る。
 * 板の法線は樹冠の中心から外向きにそろえて、樹冠を 1 つの塊として明暗をつけ、内側と下側は頂点の色で暗くする。
 * Grove に木を足していき、build で幹と葉をそれぞれ 1 つの形にまとめる（部屋の m 単位）
 */

/** 葉の房の絵（256px、背景は透明）。小枝から葉が放射状に出る */
function leafTexture() {
  const N = 256, c = document.createElement('canvas')
  c.width = c.height = N
  const g = c.getContext('2d')!
  let seed = 7
  const r = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
  // 小枝
  g.strokeStyle = '#4a3a28'; g.lineCap = 'round'
  const tips: [number, number][] = []
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2 + r() * 0.6, l = N * (0.26 + r() * 0.14)
    const x = N / 2 + Math.cos(a) * l, y = N / 2 + Math.sin(a) * l
    g.lineWidth = 2.2; g.beginPath(); g.moveTo(N / 2, N / 2); g.quadraticCurveTo(N / 2 + Math.cos(a + 0.4) * l * 0.5, N / 2 + Math.sin(a + 0.4) * l * 0.5, x, y); g.stroke()
    tips.push([x, y])
  }
  // 葉: 枝先の近くほど密に、中心にも少し。奥の葉は暗く、手前の葉は明るい
  for (let i = 0; i < 260; i++) {
    const [tx, ty] = tips[i % tips.length]!, k = r()
    const x = i < 200 ? tx + (N / 2 - tx) * k * 0.9 + (r() - 0.5) * 26 : N / 2 + (r() - 0.5) * N * 0.5
    const y = i < 200 ? ty + (N / 2 - ty) * k * 0.9 + (r() - 0.5) * 26 : N / 2 + (r() - 0.5) * N * 0.5
    if (Math.hypot(x - N / 2, y - N / 2) > N * 0.47) continue
    const len = 13 + r() * 11, wid = len * (0.38 + r() * 0.12), a = Math.atan2(y - N / 2, x - N / 2) + (r() - 0.5) * 1.6
    const light = 20 + (i / 260) * 20 + r() * 8, hue = 88 + r() * 22, sat = 38 + r() * 18
    g.save(); g.translate(x, y); g.rotate(a)
    g.fillStyle = `hsl(${hue},${sat}%,${light}%)`
    g.beginPath(); g.moveTo(-len / 2, 0); g.quadraticCurveTo(0, -wid, len / 2, 0); g.quadraticCurveTo(0, wid, -len / 2, 0); g.fill()
    g.strokeStyle = `hsla(${hue - 10},${sat}%,${light + 14}%,.55)`; g.lineWidth = 0.8
    g.beginPath(); g.moveTo(-len / 2, 0); g.lineTo(len / 2 - 1, 0); g.stroke()
    g.restore()
  }
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 4
  return t
}
let TEX: THREE.Texture | null = null

/** 木と植え込みの材質（幹は樹皮の縞、葉は房の絵の透かし。葉は影も絵の形で落とす） */
export function groveMats(s: Ship) {
  TEX ??= leafTexture()
  const wood = s.roomMat(0x5b4a3a, 0.92, 0, '{ vec3 q=vOP*uS; diffuseColor.rgb*=.72+.28*vn(vec2(atan(q.z,q.x)*3.,q.y*5.))+.12*vn(q.xz*9.+q.y*14.); }')
  const leaf = s.roomMat(0xffffff, 0.75)
  leaf.map = TEX; leaf.alphaTest = 0.45; leaf.side = THREE.DoubleSide; leaf.vertexColors = true
  const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: TEX, alphaTest: 0.45, side: THREE.DoubleSide })
  return { wood, leaf, depth }
}

type V = THREE.Vector3
const v3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z)

export class Grove {
  private wood: THREE.BufferGeometry[] = []
  private lp: number[] = []; private ln: number[] = []; private lc: number[] = []; private lu: number[] = []
  constructor(private rnd: () => number) {}

  /** 枝 1 本（a → b、太さ r0 → r1 の先細りの筒） */
  private limb(a: V, b: V, r0: number, r1: number) {
    const d = b.clone().sub(a), len = d.length()
    if (len < 1e-3) return
    const g = new THREE.CylinderGeometry(r1, r0, len, 7, 1, true).translate(0, len / 2, 0)
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(v3(0, 1, 0), d.normalize())).translate(a.x, a.y, a.z)
    this.wood.push(g)
  }
  /** 葉の房 1 つ（中心 c、半径 rc、枚数 n）。法線は樹冠の中心 o から外向き、明るさは高さと外寄りで決める */
  private tuft(c: V, rc: number, n: number, o: V, R: number, y0: number, H: number) {
    const rnd = this.rnd
    for (let i = 0; i < n; i++) {
      const p = c.clone().add(v3(rnd() - 0.5, (rnd() - 0.5) * 0.8, rnd() - 0.5).multiplyScalar(rc * 1.3))
      const size = rc * (1.2 + rnd() * 0.6), nr = v3(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).normalize()
      const t1 = v3(0, 1, 0).cross(nr); if (t1.lengthSq() < 1e-4) t1.set(1, 0, 0)
      t1.normalize().applyAxisAngle(nr, rnd() * Math.PI * 2)
      const t2 = nr.clone().cross(t1).normalize(), hs = size / 2
      const out = p.clone().sub(o); out.y = out.y * 0.8 + R * 0.35
      out.normalize()
      const up = THREE.MathUtils.clamp((p.y - y0) / H, 0, 1), rim = THREE.MathUtils.clamp(p.clone().sub(o).length() / R, 0, 1)
      const k = (0.42 + 0.38 * up + 0.3 * rim) * (0.85 + rnd() * 0.25), tint = 0.94 + rnd() * 0.1
      const corners = [[-1, -1, 0, 0], [1, -1, 1, 0], [1, 1, 1, 1], [-1, 1, 0, 1]] as const
      const q = corners.map(([a, b]) => p.clone().addScaledVector(t1, a * hs).addScaledVector(t2, b * hs))
      for (const j of [0, 1, 2, 0, 2, 3]) {
        const w = q[j]!, [, , u, vv] = corners[j]!
        this.lp.push(w.x, w.y, w.z); this.ln.push(out.x, out.y, out.z); this.lc.push(k * tint, k, k * (2 - tint)); this.lu.push(u, vv)
      }
    }
  }
  /** 木 1 本（根元 x, y, z、高さ h） */
  tree(x: number, y: number, z: number, h: number) {
    const rnd = this.rnd, base = v3(x, y, z), r0 = 0.1 + h * 0.03
    // 幹: 3 節で少し曲げ、上へ行くほど細く。樹冠の下端は幹の 55〜65%
    const th = h * (0.55 + rnd() * 0.1), lean = v3((rnd() - 0.5) * 0.25, 0, (rnd() - 0.5) * 0.25)
    const trunk: V[] = [base]
    for (let i = 1; i <= 4; i++) trunk.push(base.clone().add(v3(lean.x * i + (rnd() - 0.5) * 0.12, (h * 0.82 * i) / 4, lean.z * i + (rnd() - 0.5) * 0.12)))
    for (let i = 0; i < 4; i++) this.limb(trunk[i]!, trunk[i + 1]!, r0 * (1 - i * 0.2), r0 * (1 - (i + 1) * 0.2))
    // 根元の張り出し
    this.limb(base.clone().setY(y - 0.05), base.clone().setY(y + 0.35), r0 * 1.6, r0)
    const o = v3(x + lean.x * 2.5, y + th + (h - th) * 0.5, z + lean.z * 2.5), R = Math.max(1.6, h * 0.42)
    const y0 = y + th - 0.4, H = h - th + 1.2
    // 主枝: 幹の上部から外へ斜めに伸び、先で上へ反る。各主枝から 2〜3 本の小枝
    const nb = 4 + Math.floor(rnd() * 3), a0 = rnd() * Math.PI * 2
    for (let i = 0; i < nb; i++) {
      const az = a0 + (i / nb) * Math.PI * 2 + (rnd() - 0.5) * 0.6, el = 0.55 + rnd() * 0.45
      const sy = th + (h * 0.82 - th) * (i / nb) * 0.9, s = base.clone().add(v3(lean.x * (sy / h) * 4, sy, lean.z * (sy / h) * 4))
      const L = R * (0.75 + rnd() * 0.35), dir = v3(Math.cos(az) * Math.cos(el), Math.sin(el), Math.sin(az) * Math.cos(el))
      const m = s.clone().addScaledVector(dir, L * 0.55), e = m.clone().addScaledVector(dir.clone().setY(dir.y + 0.35).normalize(), L * 0.45)
      const rb = r0 * (0.45 - (i / nb) * 0.12)
      this.limb(s, m, rb, rb * 0.65); this.limb(m, e, rb * 0.65, rb * 0.3)
      this.tuft(e, R * 0.45, 14, o, R, y0, H)
      const ns = 2 + Math.floor(rnd() * 2)
      for (let j = 0; j < ns; j++) {
        const f = 0.35 + rnd() * 0.5, sp = s.clone().lerp(e, f), b = az + (rnd() < 0.5 ? -1 : 1) * (0.5 + rnd() * 0.7)
        const d2 = v3(Math.cos(b) * 0.7, 0.45 + rnd() * 0.5, Math.sin(b) * 0.7).normalize(), ep = sp.clone().addScaledVector(d2, L * (0.35 + rnd() * 0.2))
        this.limb(sp, ep, rb * 0.4, rb * 0.15)
        this.tuft(ep, R * 0.38, 11, o, R, y0, H)
      }
    }
    // 頂: 幹の先と、樹冠の中を埋める房
    const top = trunk[4]!
    this.tuft(top.clone().setY(top.y + R * 0.25), R * 0.5, 16, o, R, y0, H)
    for (let i = 0; i < 7; i++) {
      const a = rnd() * Math.PI * 2, rr = R * (0.2 + rnd() * 0.45)
      this.tuft(o.clone().add(v3(Math.cos(a) * rr, (rnd() - 0.3) * R * 0.5, Math.sin(a) * rr)), R * 0.42, 9, o, R, y0, H)
    }
  }
  /** 植え込みの低木（中心 x, y, z、半径 r、高さ h。幹なし） */
  bush(x: number, y: number, z: number, r: number, h = r * 1.1) {
    const rnd = this.rnd, o = v3(x, y + h * 0.45, z)
    for (let i = 0; i < Math.max(3, Math.round(r * 3)); i++) {
      const a = rnd() * Math.PI * 2, rr = r * Math.sqrt(rnd()) * 0.7
      this.tuft(v3(x + Math.cos(a) * rr, y + h * (0.3 + rnd() * 0.4), z + Math.sin(a) * rr), Math.min(0.6, r * 0.5), 9, o, r, y, h)
    }
  }
  /** 幹と葉の形（どちらも無ければ空） */
  build(m: ReturnType<typeof groveMats>) {
    const out: THREE.Mesh[] = []
    if (this.wood.length) {
      const w = new THREE.Mesh(mergeGeometries(this.wood.map(g => (g.index ? g.toNonIndexed() : g)))!, m.wood)
      w.castShadow = w.receiveShadow = true; out.push(w)
    }
    if (this.lp.length) {
      const g = new THREE.BufferGeometry()
      g.setAttribute('position', new THREE.Float32BufferAttribute(this.lp, 3))
      g.setAttribute('normal', new THREE.Float32BufferAttribute(this.ln, 3))
      g.setAttribute('color', new THREE.Float32BufferAttribute(this.lc, 3))
      g.setAttribute('uv', new THREE.Float32BufferAttribute(this.lu, 2))
      const l = new THREE.Mesh(g, m.leaf)
      l.customDepthMaterial = m.depth; l.castShadow = l.receiveShadow = true; l.userData.lite = true
      out.push(l)
    }
    return out
  }
}
