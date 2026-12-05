import * as THREE from 'three'
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js'
import { cutDistance, type HullOpt, type Ship } from './kit'

// 頂点: x,y,z, nx,ny,nz, u,v
type Vert = number[]
type Field = (v: Vert) => number

const mix = (a: Vert, b: Vert, t: number) => a.map((k, i) => k + (b[i]! - k) * t)

/** 多角形を f >= 0 の側だけ残して切る */
function clip(poly: Vert[], f: Field) {
  const out: Vert[] = []
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!, b = poly[(i + 1) % poly.length]!, fa = f(a), fb = f(b)
    if (fa >= 0) out.push(a)
    if (fa >= 0 !== fb >= 0) out.push(mix(a, b, fa / (fa - fb)))
  }
  return out
}

function polygons(g: THREE.BufferGeometry) {
  const p = g.attributes.position!, n = g.attributes.normal!, u = g.attributes.uv!, ix = g.index
  const at = (k: number): Vert => {
    const i = ix ? ix.getX(k) : k
    return [p.getX(i), p.getY(i), p.getZ(i), n.getX(i), n.getY(i), n.getZ(i), u.getX(i), u.getY(i)]
  }
  const out: Vert[][] = []
  for (let k = 0; k < (ix ? ix.count : p.count); k += 3) out.push([at(k), at(k + 1), at(k + 2)])
  return out
}

function toGeometry(polys: Vert[][]) {
  const pos: number[] = [], nor: number[] = [], uv: number[] = []
  for (const q of polys) for (let i = 1; i < q.length - 1; i++) for (const v of [q[0]!, q[i]!, q[i + 1]!]) {
    const l = Math.hypot(v[3]!, v[4]!, v[5]!) || 1
    pos.push(v[0]!, v[1]!, v[2]!); nor.push(v[3]! / l, v[4]! / l, v[5]! / l); uv.push(v[6]!, v[7]!)
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3))
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  return mergeVertices(g, 1e-4)
}

/** シェーダーの discard と同じ切り欠きをポリゴンで切り抜く。縁の近くだけ細分する */
function cutOut(polys: Vert[][], o: HullOpt) {
  const cuts = o.cuts || []
  if (!cuts.length) return polys
  const sd: Field = v => cutDistance(cuts, v[0]!, v[1]!, v[2]!)
  const fine = Math.max(0.8, Math.min(...cuts.map(c => (c[4] < 0 ? -c[4] : Math.min(c[4], c[5])))) * 0.8)
  const out: Vert[][] = []
  const walk = (t: Vert[], depth: number) => {
    const [a, b, c] = t as [Vert, Vert, Vert]
    const d = (p: Vert, q: Vert) => Math.hypot(p[0]! - q[0]!, p[1]! - q[1]!)
    const e = Math.max(d(a, b), d(b, c), d(c, a))
    const s = sd(mix(mix(a, b, 0.5), c, 1 / 3))
    if (s > e) { out.push(t); return }
    if (s < -e) return
    if (e > fine && depth < 4) {
      const ab = mix(a, b, 0.5), bc = mix(b, c, 0.5), ca = mix(c, a, 0.5)
      for (const q of [[a, ab, ca], [ab, b, bc], [ca, bc, c], [ab, bc, ca]]) walk(q, depth + 1)
      return
    }
    const q = clip(t, sd)
    if (q.length > 2) out.push(q)
  }
  polys.forEach(t => walk(t, 0))
  return out
}

/** 描画専用の属性を除いた参照コピー */
function plain(g: THREE.BufferGeometry) {
  const q = new THREE.BufferGeometry()
  for (const k of ['position', 'normal', 'uv']) q.setAttribute(k, g.attributes[k]!)
  return q.setIndex(g.index)
}
const standard = (m: THREE.MeshStandardMaterial, name: string, color?: number) => new THREE.MeshStandardMaterial({
  name, color: color ?? m.color, roughness: m.roughness, metalness: m.metalness, side: m.side,
})

/** 船を、原点基準・メートル単位・標準マテリアルだけの構成に変換する */
export function toPlainGroup(ship: Ship, name: string) {
  const root = new THREE.Group()
  root.name = name
  root.scale.setScalar(ship.scale)
  const add = (g: THREE.BufferGeometry, m: THREE.Material, n: string) => {
    if (!g.attributes.position?.count) return
    const o = new THREE.Mesh(g, m)
    o.name = n
    root.add(o)
  }
  const dark = standard(ship.darkMat, 'Machinery')
  let hull = 0, light = 0, part = 0
  for (const o of ship.group.children) {
    if (!(o instanceof THREE.Mesh) || ship.isEffect(o) || o.userData.lite || o.userData.room) continue // 船内の部屋は書き出さない
    const m = o.material as THREE.MeshStandardMaterial
    if (o instanceof THREE.InstancedMesh) {
      // Blender などで扱えるよう、インスタンスは実体化して結合する
      const t = new THREE.Matrix4(), l: THREE.BufferGeometry[] = []
      for (let i = 0; i < (o.userData.full ?? o.count); i++) { o.getMatrixAt(i, t); l.push(plain(o.geometry).clone().applyMatrix4(t)) }
      add(mergeGeometries(l), dark, `Greeble_${++part}`)
    } else if (m === ship.darkMat || o.userData.tall || (o.userData.rig && !(m instanceof THREE.MeshBasicMaterial) && !m.userData.hull)) add(plain(o.geometry), dark, 'Machinery')
    else if (m instanceof THREE.MeshBasicMaterial) {
      const c = (m.userData.base as THREE.Color | undefined) ?? m.color, k = Math.max(c.r, c.g, c.b, 1e-4)
      add(o.geometry, new THREE.MeshStandardMaterial({
        name: `Light_${++light}`, color: 0x000000, emissive: new THREE.Color(c.r / k, c.g / k, c.b / k), emissiveIntensity: k, side: m.side,
      }), `Light_${light}`)
    } else {
      const opt = m.userData.hull as HullOpt, n = `Hull_${++hull}`, polys = cutOut(polygons(o.geometry), opt)
      const mat = standard(m, n)
      if (opt.band) {
        const [x0, w, col] = opt.band
        const lo: Field = v => v[0]! - x0, hi: Field = v => x0 + w - v[0]!
        const keep = (...f: Field[]) => polys.map(q => f.reduce(clip, q)).filter(q => q.length > 2)
        add(toGeometry([...keep(v => -lo(v)), ...keep(v => -hi(v))]), mat, n)
        add(toGeometry(keep(lo, hi)), standard(m, `${n}_Band`, col), `${n}_Band`)
      } else add(toGeometry(polys), mat, n)
      // 船体番号は外板から少し浮かせたデカール面にする
      if (opt.decal && opt.decalRect && o.userData.outer) {
        const [x0, y0, w, h] = opt.decalRect
        const f: Field[] = [v => v[0]! - x0, v => x0 + w - v[0]!, v => v[1]! - y0, v => y0 + h - v[1]!]
        const d = polys.filter(q => q.every(v => Math.abs(v[5]!) > 0.2)).map(q => f.reduce(clip, q)).filter(q => q.length > 2)
          .map(q => q.map((v) => {
            const x = (v[0]! - x0) / w, e = Math.max(1.2, w * 0.004) // 遠くから見ても外板とちらつかないすき間
            return [v[0]! + v[3]! * e, v[1]! + v[4]! * e, v[2]! + v[5]! * e, v[3]!, v[4]!, v[5]!, x, ((v[1]! - y0) / h) * 0.5 + (v[5]! > 0 ? 0.5 : 0)]
          }))
        const map = opt.decal.clone()
        map.colorSpace = THREE.SRGBColorSpace
        add(toGeometry(d), new THREE.MeshStandardMaterial({ name: 'Decal', map, transparent: true, roughness: 0.6 }), 'Decal')
      }
    }
  }
  return root
}

export async function exportShip(ship: Ship, name: string) {
  const root = toPlainGroup(ship, name)
  const glb = await new GLTFExporter().parseAsync(root, { binary: true }) as ArrayBuffer
  const shared = new Set(ship.group.children.map(o => (o as THREE.Mesh).geometry))
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return
    if (!shared.has(o.geometry)) o.geometry.dispose()
    ;(o.material as THREE.Material).dispose()
  })
  return glb
}
