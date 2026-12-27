import * as THREE from 'three'
import { U, makeSky } from './atmosphere'
import { HULL_LAYER, HULL_LAYERS } from './ships/kit'

/**
 * 画像ベースの照明に使う HDR 環境。空・雲・地面の照り返しと、空を大きく占める巨船を、視点の位置から半精度浮動小数の
 * キューブマップに描き、粗さごとに畳み込む（PMREM）。時間帯が変わったとき・瞬間移動したときは一度に、
 * 歩いて離れたときは 1 コマに 1 面ずつ描き直す
 */
export class HdrEnvironment {
  private sky = new THREE.Scene()
  private cube = new THREE.WebGLCubeRenderTarget(256, { type: THREE.HalfFloatType, generateMipmaps: false })
  private cam = new THREE.CubeCamera(1, 60000, this.cube)
  private pmrem: THREE.PMREMGenerator
  private rt: THREE.WebGLRenderTarget | null = null
  private at = new THREE.Vector3(1e9, 0, 0)
  private face = 6
  private age = 0
  private had = true
  constructor(private r: THREE.WebGLRenderer) {
    this.sky.add(makeSky())
    this.pmrem = new THREE.PMREMGenerator(r)
    this.cam.coordinateSystem = r.coordinateSystem
    this.cam.updateCoordinateSystem()
  }
  private draw(scene: THREE.Scene, i: number, ships: boolean) {
    const r = this.r, c = this.cam.children[i] as THREE.PerspectiveCamera, auto = r.autoClear, on = U.uAoS.value.z
    U.uEnvPass.value = 1; U.uAoS.value.z = 0
    r.setRenderTarget(this.cube, i)
    c.layers.set(0)
    r.autoClear = true
    r.render(this.sky, c)
    if (ships) {
      c.layers.disableAll()
      for (let k = 0; k < HULL_LAYERS; k++) c.layers.enable(HULL_LAYER + k)
      r.autoClear = false
      r.render(scene, c)
    }
    r.autoClear = auto
    r.setRenderTarget(null)
    U.uEnvPass.value = 0; U.uAoS.value.z = on
  }
  private filter(scene: THREE.Scene) {
    this.rt = this.pmrem.fromCubemap(this.cube.texture, this.rt)
    scene.environment = this.rt.texture
  }
  private place(p: THREE.Vector3) {
    this.at.copy(p)
    this.cam.position.set(p.x, Math.max(p.y, 6), p.z)
    this.cam.updateMatrixWorld()
  }
  /** 6 面をその場で描き直す */
  now(scene: THREE.Scene, p: THREE.Vector3, ships: boolean) {
    this.place(p)
    for (let i = 0; i < 6; i++) this.draw(scene, i, ships)
    this.filter(scene)
    this.face = 6; this.age = 0; this.had = ships
  }
  /** 離れるか、船が動いているあいだ、少しずつ描き直す */
  update(scene: THREE.Scene, p: THREE.Vector3, ships: boolean, moving: boolean) {
    this.age++
    if (this.face === 6) {
      if (ships === this.had && p.distanceTo(this.at) < Math.max(45, p.y * 0.08) && !(moving && this.age > 90)) return
      this.had = ships
      this.place(p); this.face = 0; this.age = 0
    }
    this.draw(scene, this.face++, this.had)
    if (this.face === 6) this.filter(scene)
  }
  dispose() { this.cube.dispose(); this.rt?.dispose(); this.pmrem.dispose() }
}
