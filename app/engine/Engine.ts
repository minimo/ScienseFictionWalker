import * as THREE from 'three'
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js'
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js'
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js'
import { FXAAShader } from 'three/addons/shaders/FXAAShader.js'
import { GlowField, PRESETS, U, makeNoiseTexture, makeSky, setPreset } from './atmosphere'
import { Ambience } from './audio'
import { makeBuildings } from './buildings'
import { makeDetails } from './town'
import { makeCityHall } from './cityhall'
import { makeCrossing, type Crossing } from './crossing'
import { inArcade, makeMarket } from './market'
import { makeBusTerminal, makeTerminal } from './landmarks'
import { AIRPORT_VIEW, makeAirport } from './airport'
import { isDowntown, makeRoadTextures, placeLamps } from './roads'
import { makeStreetProps, makeTrees } from './city'
import { makeKabira } from './kabira'
import { makeTaketomi, makeTkHouses } from './taketomi'
import { TkFerries, makeTkPort } from './tkport'
import { FERRY, ferryFloor } from './ferry'
import { CABIN, STEP, Tenders, stepY, type Tender } from './tender'
import { Life, Tram } from './life'
import { FleetCollider, type Surface } from './ships/collide'
import { Fleet } from './ships/fleet'
import { HULL_LAYER, HULL_LAYERS, type Ship } from './ships/kit'
import type { Flight } from './ships/flight'
import { cullers } from './lod'
import { PlanarReflection, makeCoastTexture, makeGrass, makeKabiraTexture, makePortTexture, makeTaketomiTexture, makeTerrain, makeWater, releaseSurface, updateGrass } from './terrain'
import { HALL, PIER, PLACES, STATIONS, STREET_Y, TOWN, TRAM, clamp, coast, fieldGap, height, inTown, quaySouth, resolve, shore, PLATFORM, inStationHouse, standable, stationFloor, walkHeight, lineBand } from './world'
import { Stations } from './station'

/** 影の中心を求める作業用 */
const SUN_X = new THREE.Vector3(), SUN_Y = new THREE.Vector3(), SUN_Z = new THREE.Vector3(), UP_Y = new THREE.Vector3(0, 1, 0)
/** 光のにじみ（ブルーム）を計算する解像度の幅の上限 */
const BLOOM_W = 1280
/** 格納庫の位置を求める作業用 */
const HANGAR_AT = new THREE.Vector3()

export interface View { name: string; sub: string; x: number; z: number; yaw: number; pitch: number; fov: number; preset: string; tram?: boolean; /** 上空の視点の高度 */ alt?: number; /** 数字キーのない視点（?view=11 以降）。草木の密度には影響させない */ extra?: boolean }
// yaw: 0 で -Z（南）方向、正で左（東）。π で北
export const VIEWS: View[] = [
  { name: '海岸通り', sub: 'C1 アンヴィル', x: -1156, z: shore(-1156) + 35, yaw: -0.5, pitch: 0.11, fov: 40, preset: 'blue' },
  { name: 'バンナ岳', sub: '市街と連絡船を見下ろす', x: -675, z: 3858, yaw: -0.2, pitch: -0.03, fov: 40, preset: 'golden' },
  { name: '東の遊歩道', sub: 'T-03 モノリス', x: -1156, z: shore(-1156) + 7, yaw: 0.34, pitch: 0.22, fov: 50, preset: 'fog' },
  { name: '離島ターミナル', sub: 'LN-057 ハルシオン', x: 168, z: 46, yaw: 0, pitch: 0.3, fov: 70, preset: 'golden' },
  { name: '真栄里ビーチ', sub: 'ターミナルの連絡船と夕日', x: -760, z: shore(-760) - 24, yaw: -1.45, pitch: 0.14, fov: 64, preset: 'sunset' },
  { name: '高架トラム', sub: '車窓から軌道塔を望む', x: 0, z: 0, yaw: 0, pitch: 0.02, fov: 56, preset: 'golden', tram: true },
  { name: '市街地', sub: '美崎町', x: 66, z: 306, yaw: 0.46, pitch: 0.12, fov: 62, preset: 'blue' },
  { name: '川平湾', sub: '川平公園の展望台から', x: 1439, z: 13617, yaw: 2.1, pitch: -0.12, fov: 60, preset: 'noon' },
  { name: '平久保崎', sub: '島の最北端', x: -16140, z: 29830, yaw: -2.6, pitch: -0.03, fov: 50, preset: 'noon' },
  { name: '石垣島上空', sub: '島の全景', x: -2500, z: -7000, yaw: 2.98, pitch: -0.82, fov: 66, preset: 'noon', alt: 19000 },
  { name: '730交差点', sub: '730記念碑', x: -41.6, z: 91.6, yaw: 4.15, pitch: -0.02, fov: 58, preset: 'noon', extra: true },
  { name: 'バスターミナル', sub: 'のりば', x: 49, z: 92, yaw: -1.5, pitch: 0.12, fov: 62, preset: 'golden', extra: true },
  { name: '公設市場', sub: '市場アーケード', x: -77.2, z: 238.6, yaw: 2.84, pitch: 0.12, fov: 76, preset: 'noon', extra: true },
  { name: '旧市役所', sub: '移転前の庁舎', x: 135.2, z: 289.4, yaw: HALL.ry + 0.1, pitch: 0.13, fov: 64, preset: 'noon', extra: true },
  { name: '石垣空港', sub: '駐機場と滑走路', x: AIRPORT_VIEW.x, z: AIRPORT_VIEW.z, yaw: AIRPORT_VIEW.yaw, pitch: 0.06, fov: 60, preset: 'golden' },
  { name: '竹富島', sub: '赤瓦と石垣の集落', x: 7262, z: -757, yaw: -1.92, pitch: 0.02, fov: 62, preset: 'golden', extra: true },
  { name: '西桟橋', sub: '竹富島の夕日', x: 7880, z: -659, yaw: -Math.PI / 2, pitch: 0.04, fov: 58, preset: 'sunset', extra: true },
  { name: 'なごみの塔', sub: '見晴らし台から赤瓦の集落を望む', x: 7250.4, z: -746.6, yaw: 2.4, pitch: -0.12, fov: 60, preset: 'golden', extra: true },
  { name: '星のや竹富島', sub: '石垣に囲まれた客室とプール', x: 6152, z: -1748, yaw: 1.06, pitch: -0.02, fov: 62, preset: 'dusk', extra: true },
  { name: 'アイヤル浜', sub: '竹富島の東の端', x: 5760, z: -1935, yaw: Math.PI / 2, pitch: 0.0, fov: 60, preset: 'golden', extra: true },
  { name: '竹富港', sub: '石垣島からの高速船が着く浮桟橋', x: 6463, z: -131, yaw: 2.15, pitch: 0.02, fov: 64, preset: 'golden', extra: true },
  // 駅前の広場から、駅舎と高架のホームを見上げる
  (() => { const S = STATIONS[2]!, c = S.at(95, 100), t = S.at(20, 54); return { name: '石垣空港駅', sub: '高架トラムの終点', x: c.x, z: c.z, yaw: Math.atan2(c.x - t.x, c.z - t.z), pitch: 0.1, fov: 62, preset: 'golden', extra: true } })(),
]
/** 竹富島の中心（地形を細かくし、木を植える） */
const TAKETOMI = { x: 7100, z: -950 }

/** NaN・無限大の画素を黒に置き換える。1 画素でも残ると光のにじみが画面中に広げて真っ暗になる */
const SanitizeShader = {
  uniforms: { tDiffuse: { value: null } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
  fragmentShader: 'varying vec2 vUv; uniform sampler2D tDiffuse; void main(){ vec4 c=texture2D(tDiffuse,vUv); gl_FragColor=vec4(any(not(lessThan(abs(c.rgb),vec3(6e4))))?vec3(0.):c.rgb,1.); }',
}

const FinalShader = {
  uniforms: { tDiffuse: { value: null }, uExp: { value: 1 }, uT: { value: 0 }, uAsp: { value: 1.7 }, uCine: { value: 0 }, uFade: { value: 0 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
  fragmentShader: /* glsl */ `
    varying vec2 vUv; uniform sampler2D tDiffuse; uniform float uExp,uT,uAsp,uCine,uFade;
    vec3 RRT(vec3 v){ vec3 a=v*(v+.0245786)-.000090537; vec3 b=v*(.983729*v+.4329510)+.238081; return a/b; }
    vec3 aces(vec3 c){
      const mat3 I=mat3(.59719,.07600,.02840,.35458,.90834,.13383,.04823,.01566,.83777);
      const mat3 O=mat3(1.60475,-.10208,-.00327,-.53108,1.10813,-.07276,-.07367,-.00605,1.07602);
      return clamp(O*RRT(I*c),0.,1.); }
    float h(vec2 p){ vec3 q=fract(vec3(p.xyx)*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
    void main(){
      vec2 d=vUv-.5; float r2=dot(d*vec2(1.,1./uAsp*1.2),d*vec2(1.,1./uAsp*1.2));
      vec2 ca=d*r2*.005;
      vec3 c=vec3(texture2D(tDiffuse,vUv-ca).r,texture2D(tDiffuse,vUv).g,texture2D(tDiffuse,vUv+ca).b);
      c*=uExp*(1.-r2*.75)*1.45;
      c=aces(c);
      float l=dot(c,vec3(.2126,.7152,.0722));
      c=mix(c,c*vec3(.93,1.,1.08),(1.-smoothstep(0.,.45,l))*.7); // 影を青へ
      c=mix(c,c*vec3(1.04,1.,.95),smoothstep(.45,1.,l)*.7);
      c=mix(vec3(l),c,1.06);
      c=c*.985+.008;
      c=pow(c,vec3(1./2.2));
      c+=(h(gl_FragCoord.xy+fract(uT)*917.)-.5)*.022;
      c*=1.-uFade;
      float bar=uCine*(.5-.5*uAsp/2.39); if(abs(d.y)>.5-max(bar,0.)) c=vec3(0.);
      gl_FragColor=vec4(c,1.);
    }`,
}

const UP = new THREE.Vector3(0, 1, 0), DOWN = new THREE.Vector3(0, -1, 0)
/** 船底の光柱（乗船口）。top は船底側の端、bot は発着場の足もと（ワールド座標） */
interface Gate { ship: Ship; top: THREE.Vector3; bot: THREE.Vector3 }
/** 光柱の昇降。up は乗船、go は昇降中（下船は暗転してから降り始める） */
interface Lift extends Gate { up: boolean; go: boolean; t: number; dur: number; from: THREE.Vector3; deck?: THREE.Vector3 }
const next = () => new Promise(r => setTimeout(r, 16))
/** 早送りの倍率（X キーで順に切り替える） */
const SPEEDS = [1, 2, 3, 5, 10]
/** よくある画面の書き換え回数（Hz）。見た FPS の最大から、どれに張り付いているかを見積もる */
const HZ = [60, 75, 90, 100, 120, 144, 165, 240]

/** 原点（離島ターミナルの街側の端）の向き: ワールドの X = 西、Y = 上、Z = 北 を、地球の中心から見た向きに移す */
const GEO0 = (() => {
  const lon = THREE.MathUtils.degToRad(124.1555 + 160 / (111320 * Math.cos(THREE.MathUtils.degToRad(24.45)))), lat = THREE.MathUtils.degToRad(24.337482)
  const E = new THREE.Vector3(-Math.sin(lon), Math.cos(lon), 0)
  const N = new THREE.Vector3(-Math.sin(lat) * Math.cos(lon), -Math.sin(lat) * Math.sin(lon), Math.cos(lat))
  const Up = new THREE.Vector3(Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat))
  return new THREE.Matrix4().makeBasis(E.negate(), Up, N)
})()
const GEO_M = new THREE.Matrix4(), GEO_R = new THREE.Matrix4(), GEO_A = new THREE.Vector3()

export class Engine {
  private crossing!: Crossing
  r: THREE.WebGLRenderer
  scene = new THREE.Scene()
  cam = new THREE.PerspectiveCamera(55, 1, 0.12, 70000)
  composer!: EffectComposer
  bloom!: UnrealBloomPass
  final!: ShaderPass
  fxaa!: ShaderPass
  sun = new THREE.DirectionalLight(0xffffff, 1)
  refl = new PlanarReflection()
  fleet!: Fleet; life!: Life; tram!: Tram; stations!: Stations; tenders!: Tenders; water!: THREE.Mesh
  audio = new Ambience()
  pos = new THREE.Vector3()
  flying = false
  private grass!: THREE.Group
  private ride = new THREE.Matrix4()
  private reflYaw = 9; private reflPitch = 9
  private takeoff = new THREE.Vector3()
  collider = new FleetCollider()
  /** 乗っている船（甲板を歩いているとき） */
  ship: Ship | null = null
  private takeoffShip: Ship | null = null
  /** 並んで飛んでいる船（航行中の甲板から飛び立ったとき）。船の移動に付いていく */
  private escort: Ship | null = null
  /** 乗っている船の傾き。甲板の上では船の床を水平として扱う */
  private tilt = new THREE.Quaternion()
  private baked = new Map<Ship, [number, number]>()
  private lift: Lift | null = null
  /** 画面の暗転 0〜1 と、その目標 */
  private fade = 0; private fadeTo = 0
  note = ''; private noteT = 0
  yaw = 0; pitch = 0; inTram = false; local = new THREE.Vector3()
  /** 乗っている連絡艇。boatLocal は艇の座標での立ち位置 */
  boat: Tender | null = null; boatLocal = new THREE.Vector3()
  /** 乗っている高速船（TkFerries の何隻目か）。ferryLocal は船の座標での立ち位置（y は床） */
  ferry: number | null = null; ferryLocal = new THREE.Vector3()
  preset = 'golden'
  private tYaw = 0; private tPitch = 0; private tFov = 55
  private vel = new THREE.Vector3(); private vy = 0; private bob = 0; private stepAcc = 0
  private keys = new Set<string>()
  /** 操作パネルのボタンで押されているキー（キーボードの押下とは別に持ち、どちらかが押されていれば押下とみなす） */
  private pad = new Set<string>()
  private held(c: string) { return this.keys.has(c) || this.pad.has(c) }
  private pmrem!: THREE.PMREMGenerator
  private envScene = new THREE.Scene()
  private envRT?: THREE.WebGLRenderTarget
  /** 早送りの倍率（X キーで 1→2→3→5→10→1 倍）。乗り物・人・船など世界の時間だけ速め、自分の歩く速さと視点の動きは等速のまま */
  private speed = 1
  private raf = 0; private last = 0; private time = 0
  private acc = 0; private frames = 0; private tick = 0
  private airport!: ReturnType<typeof makeAirport>
  /** 石垣港と竹富港を行き来する高速船 */
  private ferries = new TkFerries()
  private pr = 1
  /** 近景の影の範囲の中心と、そのときの太陽の向き */
  private shadowAt = new THREE.Vector3(); private shadowSun = new THREE.Vector3()
  /** 起動時の解像度（自動調整の上限）、見た FPS の最大（ゆっくり減らす）、解像度を上げるまでに軽い状態が続くべき秒数、最後に上げた時刻 */
  private prTop = 1.5; private top = 0; private wait = 8; private upAt = -1e9; private nextPr = 0; private slow = 0; private fast = 0
  private off: (() => void)[] = []
  fps = 0
  cine = false
  onState: (s: { fleet: { name: string; status: string; ready: boolean; near: boolean; aboard: boolean }[]; muted: boolean; cine: boolean; presetKey: string; flying: boolean; inTram: boolean; near: boolean; act: string; note: string; trip: string; depart: string; place: string; preset: string; fps: number; pr: number; prTop: number; speed: number }) => void = () => {}

  constructor(private el: HTMLElement) {
    this.r = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance', reversedDepthBuffer: true })
    this.r.toneMapping = THREE.NoToneMapping
    this.r.outputColorSpace = THREE.LinearSRGBColorSpace
    U.uRevZ.value = this.r.capabilities.reversedDepthBuffer ? 1 : 0
    this.r.shadowMap.enabled = true
    this.r.shadowMap.type = THREE.PCFShadowMap
    this.r.shadowMap.autoUpdate = false // 影は 2 フレームに 1 度、反射パスの先頭で更新する
    el.appendChild(this.r.domElement)
    for (let i = 0; i < HULL_LAYERS; i++) { this.cam.layers.enable(HULL_LAYER + i); this.refl.cam.layers.enable(HULL_LAYER + i) }
  }

  async build(progress: (t: string, p: number) => void) {
    const s = this.scene
    progress('大気を生成中', 0.05); await next()
    U.uNoise.value = makeNoiseTexture()
    new THREE.TextureLoader().load('/earth/land.png', t => {
      t.colorSpace = THREE.NoColorSpace; t.wrapS = THREE.RepeatWrapping; t.anisotropy = 4
      U.uLand.value = t
    })
    s.add(makeSky())
    this.envScene.add(makeSky())
    this.pmrem = new THREE.PMREMGenerator(this.r)
    const glow = new GlowField()
    progress('石垣島を造成中', 0.12); await next()
    // 建物の足元は、描いている地形の面に合わせる（先に地形を作る）
    const spots = VIEWS.filter(v => !v.alt && !v.tram && !v.extra), terrain = makeTerrain([...spots, TAKETOMI])
    const { group: houses, yards, density, houses: list } = makeBuildings(glow), terminal = makeTerminal(glow), buses = makeBusTerminal(glow), crossing = (this.crossing = makeCrossing(glow)), market = makeMarket(glow), hall = makeCityHall(glow), stations = (this.stations = new Stations(glow))
    const roads = makeRoadTextures(), { lamps, texture } = placeLamps(density)
    U.uRoadG.value = roads.grid; U.uRoadL.value = roads.list; U.uLamp.value = texture
    U.uCoast.value = makeCoastTexture(yards)
    U.uCoastK.value = makeKabiraTexture()
    U.uTake.value = makeTaketomiTexture()
    U.uPort.value = makePortTexture()
    const v2 = VIEWS[1]!
    const grass = (this.grass = makeGrass(v2.x, v2.z - 6))
    this.water = makeWater()
    s.add(terrain, grass, this.water)
    progress('港町と集落を建設中', 0.3); await next()
    const details = makeDetails(list, lamps), airport = (this.airport = makeAirport(glow))
    s.add(houses, details, airport, terminal, buses, crossing.group, market, hall, stations.group, makeStreetProps(glow, lamps), makeKabira(), makeTaketomi(), makeTkPort(glow), this.ferries.group, makeTkHouses(list), makeTrees([...spots.map(v => ({ x: v.x, z: v.z, r: 1100, n: 2600 })), { x: -900, z: 1100, r: 2000, n: 5000 }, { ...TAKETOMI, r: 1500, n: 6000 }]))
    releaseSurface()
    progress('星間連絡船を建造中', 0.45); await next()
    this.fleet = new Fleet()
    s.add(this.fleet.group)
    for (const ship of this.fleet.ships) { progress('船体の当たり判定を計算中', 0.7); await next(); this.collider.add(ship) }
    progress('人と車を配置中', 0.8); await next()
    this.life = new Life(v2)
    this.tram = new Tram()
    this.tenders = new Tenders(this.fleet)
    s.add(this.life.group, this.tram.group, this.tenders.group, glow.build())
    this.refl.hidden.push(this.water, grass, houses, details, airport, ...this.fleet.small(), ...this.tenders.cabins())

    const sh = this.sun.shadow
    this.sun.castShadow = true
    sh.mapSize.set(2048, 2048)
    sh.camera.left = sh.camera.bottom = -95
    sh.camera.right = sh.camera.top = 95
    sh.camera.near = 1; sh.camera.far = 900
    sh.bias = this.r.capabilities.reversedDepthBuffer ? 0.00032 : -0.00032 // 反転深度では符号が逆
    sh.normalBias = 0.16; sh.radius = 2.5
    s.add(this.sun, this.sun.target)

    // MSAA は使わない（Retina では 1 フレーム 10ms 以上かかる）。輪郭のぎざぎざは最後に FXAA で均す
    const rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthTexture: new THREE.DepthTexture(4, 4, THREE.FloatType) })
    this.composer = new EffectComposer(this.r, rt)
    this.composer.addPass(new RenderPass(s, this.cam))
    this.composer.addPass(new ShaderPass(SanitizeShader))
    this.bloom = new UnrealBloomPass(new THREE.Vector2(512, 288), 0.26, 0.7, 1.0)
    this.composer.addPass(this.bloom)
    this.final = new ShaderPass(FinalShader)
    this.composer.addPass(this.final)
    this.fxaa = new ShaderPass(FXAAShader)
    this.composer.addPass(this.fxaa)

    this.pr = this.prTop = Math.min(devicePixelRatio, 1.5)
    this.resize()
    this.bind()
    progress('シェーダーを編成中', 0.92); await next()
    this.go(3)
    // ふだんは描かない船内の部屋なども含めて、先にシェーダーを作っておく（乗船した瞬間に止まらないように）
    this.r.compile(this.scene, this.cam)
    this.frame(0.016)
    progress('', 1)
  }

  setTime(k: string) {
    const p = PRESETS[k]!
    this.preset = k
    setPreset(p)
    this.sun.color.set(p.sunCol)
    this.sun.intensity = p.sunI
    this.final.uniforms.uExp!.value = p.exposure
    this.envRT?.dispose()
    this.envRT = this.pmrem.fromScene(this.envScene, 0.015, 0.1, 100)
    this.scene.environment = this.envRT.texture
    this.scene.environmentIntensity = p.env
    this.fleet.bake(this.r, U.uSunDir.value)
    this.setSpace()
  }

  go(i: number) {
    const v = VIEWS[i]
    if (!v) return
    this.inTram = !!v.tram
    this.boat = null; this.ferry = null
    this.flying = !!v.alt
    this.ship = this.escort = null
    this.lift = null; this.fade = this.fadeTo = 0
    this.tilt.identity()
    this.tick = 0
    this.tYaw = this.yaw = v.yaw; this.tPitch = this.pitch = v.pitch
    this.tFov = this.cam.fov = v.fov
    this.cam.updateProjectionMatrix()
    this.vel.set(0, 0, 0)
    if (v.tram) { this.local.set(2.57, 0, 0.95); this.tram.place(-900) } else if (v.alt) { this.pos.set(v.x, v.alt, v.z); const t = VIEWS[3]!; this.takeoff.set(t.x, walkHeight(t.x, t.z), t.z); this.takeoffShip = null } else this.pos.set(v.x, walkHeight(v.x, v.z), v.z)
    this.setTime(v.preset)
  }
  /** 展望室の入口で、決まった向き（なければ船首の方）を向く */
  private faceLounge(s: Ship) {
    const l = s.lounge!
    if (l.look) {
      const d = l.look.clone().sub(l.spawn).transformDirection(s.home)
      this.tYaw = this.yaw = Math.atan2(-d.x, -d.z)
    } else {
      const e = s.home.elements, fx = e[0]! * s.nose, fz = e[2]! * s.nose
      this.tYaw = this.yaw = Math.atan2(-fx, -fz)
    }
    this.tPitch = this.pitch = 0.02
  }
  /** L: 展望室を持つ船の展望室へ順に移る（押すごとに次の船。出航中の船でも行ける） */
  toLounge() {
    const list = this.fleet.ships.filter(s => s.lounge)
    if (!list.length) return
    const i = this.ship ? list.indexOf(this.ship) : -1
    const s = list[(i >= 0 ? i + 1 : this.loungeAt + 1) % list.length]!
    this.loungeAt = list.indexOf(s)
    this.inTram = false; this.boat = null; this.ferry = null; this.flying = false
    this.lift = null; this.fade = this.fadeTo = 0
    this.tilt.identity()
    this.vel.set(0, 0, 0); this.vy = 0
    this.ship = s; this.escort = null
    this.pos.copy(s.lounge!.spawn).applyMatrix4(s.home)
    this.faceLounge(s)
    this.say(`${s.name} ${s.lounge!.name}`)
  }
  private loungeAt = -1
  shipList() { return this.fleet.catalog.map(c => ({ file: c.file, name: c.name })) }
  async exportShip(i: number) {
    const c = this.fleet.catalog[i]!
    const { exportShip } = await import('./ships/export')
    return { file: `${c.file}.glb`, data: await exportShip(c.ship, c.file) }
  }
  /** 甲板の上では pos は停泊時の船に固定した座標。これは実際の位置 */
  private worldPos() { return this.ship ? this.pos.clone().applyMatrix4(this.ship.delta) : this.pos }
  private flightOf(s: Ship | null) { return this.fleet.flights.find(f => f.ship === s) }
  /** R で出航する船: 乗っている船、なければ一番近い船 */
  private nextTrip(): Flight | undefined {
    if (this.ship) { const f = this.flightOf(this.ship); return f?.phase === 'dock' ? f : undefined }
    const p = this.worldPos()
    return this.fleet.flights.filter(f => f.phase === 'dock').sort((a, b) => a.ship.group.position.distanceTo(p) - b.ship.group.position.distanceTo(p))[0]
  }
  depart() {
    if (this.lift) return
    const f = this.nextTrip()
    if (!f) return
    f.start()
    this.say(`${f.ship.name} が出航します`)
  }
  /** 操作パネルから、どの船でも選んで出航させる（停泊中の船だけ） */
  departShip(i: number) {
    if (this.lift) return
    const f = this.fleet.flights[i]
    if (!f || f.phase !== 'dock') return
    f.start()
    this.say(`${f.ship.name} が出航します`)
    this.emit()
  }
  /** 出航できる船の一覧と、それぞれの今の状態 */
  private fleetState() {
    const next = this.nextTrip()
    return this.fleet.flights.map(f => {
      const s = Math.max(0, Math.round(f.left))
      const status = f.phase === 'dock' ? '停泊中' : f.phase === 'out' ? f.label() : `${f.label()}　帰港まで ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
      return { name: f.ship.name, status, ready: f.phase === 'dock', near: f === next, aboard: f.ship === this.ship }
    })
  }
  /** 高度に合わせて、描画距離・環境光・周回中の地表の位置を変える */
  private setSpace() {
    const y = this.cam.position.y, k = THREE.MathUtils.smoothstep(y, 18000, 75000)
    const away = this.fleet.flights.some(f => f.phase !== 'dock') && this.r.capabilities.reversedDepthBuffer
    const far = away || y > 25000 ? 400000 : 70000
    if (far !== this.cam.far) { this.cam.far = far; this.cam.updateProjectionMatrix() }
    this.scene.environmentIntensity = PRESETS[this.preset]!.env * (1 - 0.55 * k)
    const f = this.flightOf(this.ship ?? this.escort)
    U.uOrb.value.set(f ? f.dir.x * f.orbit : 0, f ? f.dir.z * f.orbit : 0)
    // 周回で回った分だけ、原点の真下を船首方向の大円に沿って進める
    const o = U.uOrb.value, ol = o.length()
    GEO_M.copy(GEO0)
    if (ol > 1) GEO_M.multiply(GEO_R.makeRotationAxis(GEO_A.set(o.y / ol, 0, -o.x / ol), ol / 6371000))
    U.uGeo.value.setFromMatrix4(GEO_M)
  }
  /** 駅のホームか階段に立っていれば、その床 */
  onStation() {
    if (this.inTram || this.boat || this.ferry !== null || this.flying || this.ship || this.lift) return null
    const f = stationFloor(this.pos.x, this.pos.z)
    return f && this.pos.y > f.y - 0.7 ? f : null
  }
  /** ホームで、停車中のトラムの前にいるか */
  nearTram() {
    const st = this.onStation()
    const tp = this.tram.train.position
    return !!st && st.kind === 'platform' && this.tram.at === st.i && Math.hypot(this.pos.x - tp.x, this.pos.z - tp.z) < PLATFORM.len + 6
  }
  /** 列車に沿った局所座標（x = 編成の前後、z = 北が正） */
  private tramLocal(p: THREE.Vector3) { return p.clone().setY(this.tram.train.position.y).applyMatrix4(this.tram.train.matrixWorld.clone().invert()) }
  /** 扉口かその前に人がいるか（いる間は扉を閉めない） */
  private inDoorway() {
    const t = this.tram
    if (t.at < 0) return false
    if (this.inTram) return this.local.z > 1.0 && Math.abs(this.local.x - Tram.doorNear(this.local.x).x) < Tram.DW / 2
    if (!this.nearTram()) return false
    const q = this.tramLocal(this.pos)
    return q.z < Tram.W / 2 + 0.85 && Math.abs(q.x - Tram.doorNear(q.x).x) < Tram.DW / 2 + 0.1
  }
  toggleFly() {
    if (this.lift) return
    if (this.inLounge() || this.inHangar()) { this.say('船内では飛べません'); return }
    if (this.boat) { this.say('連絡艇の上では飛べません'); return }
    if (this.ferry !== null) { this.say('高速船の上では飛べません'); return }
    if (!this.flying) {
      if (this.inTram) this.leaveTram()
      this.takeoff.copy(this.pos)
      this.takeoffShip = this.ship
      if (this.ship) {
        // 飛行時の離隔（12m）を確保してから離れる。頭上に構造物があればその手前まで
        const up = this.collider.probe(this.pos.clone().setY(this.pos.y + 1.7), UP, 30)
        this.pos.y += up ? Math.max(1, Math.min(13, up.t / 2)) : 13
      }
      this.escort = this.ship?.away ? this.ship : null
      if (this.ship) this.pos.applyMatrix4(this.ship.delta)
      this.ship = null
      this.flying = true
      this.vel.set(0, 14, 0)
      return
    }
    // 真下が船なら甲板へ。急斜面しかなければ降りずに飛び続ける
    const deck = this.deckBelow()
    if (!deck && this.pos.y > 15000 && this.escort) { this.say('船の真上で降りてください'); return }
    if (deck === 'steep') { this.say('ここは傾きが急で降りられません'); return }
    if (deck) {
      this.flying = false
      this.ship = deck.ship
      this.pos.copy(deck.p)
      this.escort = null
      this.vel.set(0, 0, 0)
      this.vy = 0
      return
    }
    // 着地: 歩ける場所の上空なら真下へ、海や船の上なら離陸地点へ戻る
    this.flying = false
    this.escort = null
    this.vel.set(0, 0, 0)
    this.vy = 0
    const p = { x: this.pos.x, z: this.pos.z }
    resolve(p, p.x, p.z)
    if (Math.hypot(p.x - this.pos.x, p.z - this.pos.z) < 40) this.pos.set(p.x, walkHeight(p.x, p.z), p.z)
    else { this.pos.copy(this.takeoff); this.ship = this.takeoffShip }
  }
  private say(t: string) { this.note = t; this.noteT = 3; this.emit() }
  /** 真下（急なら周囲 60m まで）で立てる甲板を探す */
  private deckBelow() {
    const p = new THREE.Vector3(), E = this.escort ?? undefined
    const me = E ? this.pos.clone().applyMatrix4(E.deltaInv) : this.pos // 並んで飛んでいる間は船に固定した座標で探す
    let steep = false
    for (let i = 0; i < 25; i++) {
      const r = i ? 12 * Math.ceil(i / 5) : 0, a = i * 2.4
      p.set(me.x + Math.cos(a) * r, me.y + 1, me.z + Math.sin(a) * r)
      const h = this.collider.probe(p, DOWN, 9000, E)
      if (!h || (!E && h.y < Math.max(2, height(p.x, p.z)))) { if (!i) return null; continue }
      if (h.n.y < 0.75) { steep = true; continue }
      // 立つ空間があるか
      const s = new THREE.Vector3(p.x, h.y, p.z)
      if (!E) s.applyMatrix4(h.ship.deltaInv)
      if (this.collider.probe(s.clone().setY(s.y + 0.3), UP, 3, h.ship)) { steep = true; continue }
      return { ship: h.ship, p: s }
    }
    return steep ? 'steep' as const : null
  }
  /** 甲板の上を歩く。外板の起伏に沿い、部品は壁、急斜面と縁からは落ちない */
  private walkDeck(dt: number) {
    const C = this.collider, sh = this.ship!, p = this.pos, v = new THREE.Vector3(this.vel.x * dt, 0, this.vel.z * dt)
    const d = new THREE.Vector3(), o = new THREE.Vector3()
    const wall = () => {
      const len = v.length()
      if (len < 1e-5) return null
      d.copy(v).divideScalar(len)
      for (const h of [0.45, 1.2, 1.75]) {
        const w = C.probe(o.set(p.x, p.y + h, p.z), d, len + 0.45, sh)
        if (w && w.n.y < 0.5) return w
      }
      return null
    }
    for (let i = 0; i < 2; i++) {
      const w = wall()
      if (!w) break
      w.n.y = 0
      if (i || w.n.lengthSq() < 1e-4) { v.set(0, 0, 0); break }
      w.n.normalize()
      v.addScaledVector(w.n, -v.dot(w.n))
    }
    const ground = (x: number, z: number) => {
      const l = Math.hypot(x - p.x, z - p.z), top = p.y + 0.7 + l * 1.8
      return C.probe(o.set(x, top, z), DOWN, 30 + top - p.y, sh)
    }
    const ok = (s: Surface | null) => s && s.n.y > 0.55
    let g: Surface | null = null
    for (const [x, z] of [[v.x, v.z], [v.x, 0], [0, v.z]] as const) {
      const t = ground(p.x + x, p.z + z)
      if (ok(t)) { p.x += x; p.z += z; g = t; break }
    }
    g ??= ground(p.x, p.z)
    const y = g ? g.y : p.y
    if (this.held('Space') && p.y <= y + 0.05) this.vy = 4.2
    this.vy -= 12 * dt
    p.y += this.vy * dt
    if (p.y <= y || (this.vy <= 0 && p.y - y < 0.5)) { p.y = y; this.vy = 0 }
  }
  private fly(dt: number, f: number, st: number, up: number, run: boolean, boost: boolean) {
    const sp = run ? (boost ? 2000 : 400) : 80, cp = Math.cos(this.pitch), sy = Math.sin(this.yaw), cy = Math.cos(this.yaw)
    const want = new THREE.Vector3(-sy * cp * f + cy * st, Math.sin(this.pitch) * f + up, -cy * cp * f - sy * st)
    if (want.lengthSq() > 1) want.normalize()
    want.applyQuaternion(this.tilt)
    this.vel.lerp(want.multiplyScalar(sp), 1 - Math.exp(-dt * 3.5))
    // 船体に当たったら止まる（斜めなら沿って滑る）。速度も実際の移動に合わせる
    const E = this.escort, at = this.pos.clone()
    if (E) at.applyMatrix4(this.ride)
    const to = at.clone().addScaledVector(this.vel, dt), hit = this.collider.move(this.pos, to, 12)
    if (hit.distanceToSquared(to) > 1e-4) this.vel.copy(hit).sub(at).divideScalar(dt)
    if (E) {
      // 高空では船から離れすぎないように留める。低空で離れたら自由になる
      const c = E.group.position, lim = E.radius * E.scale * 2.2, d = hit.distanceTo(c)
      if (!E.away || (d > lim && hit.y < 15000)) this.escort = null
      else if (d > lim) hit.sub(c).multiplyScalar(lim / d).add(c)
    }
    this.pos.copy(hit)
    if (!this.escort) {
      this.pos.x = clamp(this.pos.x, -34000, 24000)
      this.pos.z = clamp(this.pos.z, -24000, 46000)
      this.pos.y = clamp(this.pos.y, Math.max(0.5, walkHeight(this.pos.x, this.pos.z)), 22000)
    }
    this.cam.position.set(this.pos.x, this.pos.y + 1.68, this.pos.z)
    this.look()
  }
  /** 視線の向き。乗っている（並んで飛んでいる）船が傾けば一緒に傾く */
  private look() {
    this.cam.rotation.set(this.pitch, this.yaw, 0, 'YXZ')
    this.cam.quaternion.premultiply(this.tilt)
  }
  /** 光柱の両端（停泊中の船のみ）。船底は少し下、足もとは地面の高さ */
  private ends(ship: Ship, b: Ship['beams'][number]): Gate {
    const top = new THREE.Vector3(b.x, b.y, b.z).applyMatrix4(ship.home), bot = new THREE.Vector3(b.x, b.y2, b.z).applyMatrix4(ship.home)
    top.y -= 6
    bot.y = walkHeight(bot.x, bot.z)
    return { ship, top, bot }
  }
  /** 船内の展望室（展望ドームなど）にいるか */
  private inLounge() {
    const s = this.ship
    return !!s?.lounge && s.lounge.has(this.pos.clone().applyMatrix4(new THREE.Matrix4().copy(s.home).invert()))
  }
  /** 連絡船の乗船口（連絡艇の着く所）にいるか */
  private inHangar() {
    const s = this.ship, H = s?.hangar
    if (!s || !H) return false
    return H.inside(this.pos.clone().applyMatrix4(new THREE.Matrix4().copy(s.home).invert()))
  }
  private docked(s: Ship) { return !s.away && (this.flightOf(s)?.phase ?? 'dock') === 'dock' }
  /** 立っている場所に降りている、停泊中の船の光柱 */
  private gate(): Gate | null {
    if (this.flying || this.inTram || this.boat || this.ferry !== null || this.ship || this.lift) return null
    const p = this.pos
    for (const ship of this.fleet.ships) {
      if (!this.docked(ship)) continue
      for (const b of ship.beams) {
        const bot = new THREE.Vector3(b.x, b.y2, b.z).applyMatrix4(ship.home)
        // 光柱の裾が足もとから 40m 以内に届いているときだけ
        if (Math.hypot(p.x - bot.x, p.z - bot.z) < b.r * ship.scale * 1.3 && bot.y - p.y < 40 && bot.y - p.y > -5) return this.ends(ship, b)
      }
    }
    return null
  }
  /** 乗っている船から下りられる光柱（裾が歩ける場所に届いているもの） */
  private exit(): Gate | null {
    const s = this.ship
    if (!s || this.lift || !this.docked(s)) return null
    for (const b of s.beams) {
      const g = this.ends(s, b)
      if (standable(g.bot.x, g.bot.z) && new THREE.Vector3(b.x, b.y2, b.z).applyMatrix4(s.home).y - g.bot.y < 40) return g
    }
    return null
  }
  /** (x, z) の近くで、船の上の立てる平らな場所（停泊時の座標）。アンテナの天辺などは避ける */
  private deckOn(ship: Ship, x: number, z: number) {
    const C = this.collider, o = new THREE.Vector3(), top = (px: number, pz: number) => C.probe(o.set(px, 30000, pz), DOWN, 40000, ship)
    for (let i = 0; i < 90; i++) {
      const r = i ? 4 * Math.ceil(i / 6) : 0, a = i * 2.4, px = x + Math.cos(a) * r, pz = z + Math.sin(a) * r
      const h = top(px, pz)
      if (!h || h.n.y < 0.85) continue
      if ([[2.5, 0], [-2.5, 0], [0, 2.5], [0, -2.5]].some(([dx, dz]) => { const g = top(px + dx!, pz + dz!); return !g || Math.abs(g.y - h.y) > 0.8 })) continue
      const s = new THREE.Vector3(px, h.y, pz)
      if (C.probe(s.clone().setY(h.y + 0.3), UP, 3, ship)) continue
      return s
    }
    return null
  }
  /** E: トラムの乗り降り、連絡船の乗船・下船 */
  use() {
    if (this.lift) return
    if (this.ferry !== null) { const st = this.ferries.boats[this.ferry]!.st; this.say(st.open ? '後ろのデッキの舷門からタラップを渡って降りてください' : st.at >= 0 ? 'タラップが掛かるまでお待ちください' : `${TkFerries.PORTS[st.to]!.name} に着くまでお待ちください`); return }
    if (this.boat || this.berth()) { this.useBoat(); return }
    const g = this.gate()
    if (g) {
      // 展望室のある船はその中へ、なければ上甲板へ出る
      const deck = g.ship.lounge ? g.ship.lounge.spawn.clone().applyMatrix4(g.ship.home) : this.deckOn(g.ship, g.top.x, g.top.z)
      if (!deck) { this.say('この船には乗れません'); return }
      this.lift = { ...g, up: true, go: true, t: 0, dur: clamp((g.top.y - this.pos.y) / 24, 4, 14), from: this.pos.clone(), deck }
      this.vel.set(0, 0, 0); this.vy = 0
      this.say(`${g.ship.name} に乗船します`)
      return
    }
    const x = this.exit()
    if (x) {
      this.lift = { ...x, up: false, go: false, t: 0, dur: clamp((x.top.y - x.bot.y) / 24, 4, 14), from: x.top.clone() }
      this.vel.set(0, 0, 0); this.vy = 0
      this.say(`${x.ship.name} から下船します`)
    }
  }
  /** 光柱の中を昇り降りする。乗船は船底で暗転して甲板へ、下船は暗転してから船底を出て発着場へ降りる */
  private climb(dt: number) {
    const L = this.lift!, p = this.pos
    if (!L.go) {
      // 甲板で暗転を待ってから光柱の上端へ
      this.fadeTo = 1
      if (this.fade < 1) { this.walkDeckCam(); return }
      L.go = true; this.ship = null; p.copy(L.from); this.fadeTo = 0
    }
    L.t += dt
    const k = Math.min(1, L.t / L.dur), e = THREE.MathUtils.smootherstep(k, 0, 1)
    if (L.up) {
      // 最初の 1.5 秒で光柱の中心へ寄り、昇っていく
      const c = THREE.MathUtils.smoothstep(L.t, 0, 1.5)
      p.set(L.from.x + (L.top.x - L.from.x) * c, L.from.y + (L.top.y - L.from.y) * e, L.from.z + (L.top.z - L.from.z) * c)
      if (L.dur - L.t < 0.55) this.fadeTo = 1
      if (k >= 1 && this.fade >= 1) {
        this.ship = L.ship; p.copy(L.deck!); this.lift = null; this.fadeTo = 0
        if (L.ship.lounge) this.faceLounge(L.ship)
        this.say(L.ship.lounge ? `${L.ship.name} ${L.ship.lounge.name}` : `${L.ship.name} に乗船しました`)
      }
    } else {
      p.set(L.bot.x, L.top.y + (L.bot.y - L.top.y) * e, L.bot.z)
      if (k >= 1) { this.lift = null; this.say('発着場に降りました') }
    }
    this.cam.position.set(p.x, p.y + 1.68, p.z)
    this.look()
  }
  private walkDeckCam() {
    this.cam.position.set(this.pos.x, this.pos.y + 1.68, this.pos.z).applyMatrix4(this.ship!.delta)
    this.look()
  }
  /** 画面下に出す操作の案内 */
  private act() {
    if (this.lift) return ''
    const t = this.tram
    if (this.inTram) {
      const at = t.at
      if (at < 0) return `${STATIONS[t.bound]!.name}駅まで あと ${Math.ceil(t.eta(t.bound))} 秒`
      const here = `${STATIONS[at]!.name}駅`
      return t.closing ? `${here}　ドアが閉まります` : t.open ? `${here}　開いているドアからホームへ降りられます　発車まで ${Math.ceil(t.wait)} 秒` : t.door > 0 ? `${here}　ドアが開きます` : `${here}に到着しました`
    }
    const st = this.onStation()
    if (st) {
      const to = STATIONS[t.dest(st.i)]!.name
      if (t.at !== st.i) return `${to} 行きのトラムは あと約 ${Math.ceil(t.eta(st.i) / 10) * 10} 秒で着きます`
      return t.closing ? `${to} 行き　ドアが閉まります　ご注意ください` : t.open ? `${to} 行き　開いているドアから乗れます　発車まで ${Math.ceil(t.wait)} 秒` : t.door > 0 ? `${to} 行き　ドアが開きます` : `${to} 行きのトラムが到着しました`
    }
    if (this.ferry !== null) {
      const b = this.ferries.boats[this.ferry]!, st = b.st, P = TkFerries.PORTS
      if (st.at < 0) return `高速船 ${b.name}　${P[st.to]!.name} 行き　到着まで約 ${Math.ceil(st.eta)} 秒`
      return st.open ? `${P[st.at]!.name}　後ろのデッキの舷門からタラップで降りられます　出発まで ${Math.ceil(st.wait)} 秒` : st.wait > 20 ? `${P[st.at]!.name} に着きました　タラップを掛けています` : `${P[st.at]!.name}　まもなく出発します`
    }
    {
      const n = this.ferryPier()
      if (n) {
        const P = TkFerries.PORTS, to = P[1 - n.port]!.name
        if (n.boat >= 0) { const st = this.ferries.boats[n.boat]!.st; return st.open ? `${to} 行きの高速船　船の後ろのタラップから乗れます　出発まで ${Math.ceil(st.wait)} 秒` : st.wait > 20 ? `${to} 行きの高速船が着きました　タラップを掛けています` : `${to} 行きの高速船　まもなく出発します` }
        return `${to} 行きの高速船は あと約 ${Math.ceil(n.eta / 10) * 10} 秒で着きます`
      }
    }
    if (this.boat) {
      const b = this.boat, st = b.state()
      if (st.at < 0) return `${b.stopName(1 - st.leg)} 行き　到着まで ${Math.ceil(st.eta)} 秒`
      return b.walkable ? `${b.stopName(st.at)}　開いている扉から降りられます　出発まで ${Math.ceil(st.wait)} 秒` : b.opening ? `${b.stopName(st.at)} に着きました　扉が開きます` : `${b.stopName(st.at)}　まもなく出発します`
    }
    const bn = this.berth(), R = bn?.route
    if (bn && R) return bn.boat ? (bn.boat.walkable ? `${R.stopName(1 - bn.stop)} 行きの連絡艇　開いている扉の踏み段から乗れます　出発まで ${Math.ceil(bn.boat.state().wait)} 秒` : bn.boat.opening ? `${R.stopName(1 - bn.stop)} 行きの連絡艇　扉が開きます` : `${R.stopName(1 - bn.stop)} 行きの連絡艇　まもなく出発します`) : !R.ready() ? `${R.ship.name} の出航中は連絡艇は運休です` : bn.eta > 25 ? `E：連絡艇を呼ぶ（${R.stopName(1 - bn.stop)} 行き）` : `${R.stopName(1 - bn.stop)} 行きの連絡艇はあと ${Math.ceil(bn.eta)} 秒で着きます`
    const g = this.gate()
    if (g) return `E：${g.ship.name} に乗船する`
    return this.exit() ? 'E：下船する（光柱で発着場へ降ります）' : ''
  }
  /** 立っている場所の前にある連絡艇ののりば（発着場か、連絡船の乗船口） */
  private berth() {
    if (this.flying || this.inTram || this.boat || this.lift) return null
    return this.tenders.near(this.pos, this.ship)
  }
  /** 高速船ののりばに立っているか */
  private ferryPier() {
    if (this.flying || this.inTram || this.boat || this.ferry !== null || this.ship || this.lift) return null
    return this.ferries.near(this.pos)
  }
  private ferryYaw(i: number) { const f = new THREE.Vector3(1, 0, 0).applyQuaternion(this.ferries.boats[i]!.o.quaternion); return Math.atan2(-f.z, f.x) }
  /** のりばからタラップへ歩き入ると高速船に乗る */
  private boardFerry() {
    const h = this.ferries.boardAt(this.pos)
    if (!h) return false
    const by = this.ferryYaw(h.i), b = this.ferries.boats[h.i]!
    this.ferry = h.i
    this.ferryLocal.copy(h.local)
    this.yaw -= by; this.tYaw -= by; this.vel.applyAxisAngle(UP_Y, -by); this.vy = 0
    this.say(`高速船 ${b.name} に乗りました　${TkFerries.PORTS[b.st.to]!.name} 行き`)
    return true
  }
  /** タラップを渡りきって、のりばへ降りる */
  private leaveFerry() {
    const i = this.ferry!, b = this.ferries.boats[i]!, by = this.ferryYaw(i)
    const p = this.ferryLocal.clone().applyMatrix4(b.o.matrixWorld)
    this.yaw += by; this.tYaw += by; this.vel.applyAxisAngle(UP_Y, by); this.vy = 0
    this.ferry = null
    p.y = Math.max(p.y, walkHeight(p.x, p.z))
    this.pos.copy(p)
    this.say(`${TkFerries.PORTS[b.st.at]!.name} に降りました`)
  }
  /** 連絡艇の向き（世界座標での船首の方位） */
  private boatYaw(b: Tender) { const f = new THREE.Vector3(1, 0, 0).applyQuaternion(b.group.quaternion); return Math.atan2(-f.z, f.x) }
  /** E: のりばで連絡艇を呼ぶ（乗り降りは開いた扉の踏み段を歩いて行う） */
  private useBoat() {
    if (this.boat) {
      const b = this.boat, st = b.state()
      this.say(st.at < 0 ? `${b.stopName(1 - st.leg)} に着くまでお待ちください` : '開いている扉から歩いて降りてください')
      return
    }
    const n = this.berth()
    if (!n) return
    if (n.boat) { this.say('連絡艇の開いている扉の踏み段から歩いて乗ってください'); return }
    const e = n.call()
    this.say(e < 0 ? `${n.route.ship.name} の出航中は連絡艇は運休です` : e < n.eta - 1 ? `連絡艇を呼びました　あと ${Math.ceil(e)} 秒で着きます` : `連絡艇はあと ${Math.ceil(e)} 秒で着きます`)
  }
  /**
   * 停泊中の連絡艇のそばを歩くとき: 下りた踏み段に歩き入ると乗る（true を返す）。艇の胴と機関ポッドには入れない（ox, oz へ戻す）。
   * ship は立っている船（格納庫の甲板。pos は停泊時の船の座標）、null なら地上
   */
  private nearBoats(ship: Ship | null, ox: number, oz: number) {
    const W = (x: number, z: number) => { const w = new THREE.Vector3(x, this.pos.y, z); return ship ? w.applyMatrix4(ship.delta) : w }
    const inv = new THREE.Matrix4(), q = new THREE.Vector3()
    for (const R of this.tenders.routes) {
      if (ship && ship !== R.ship) continue
      for (const b of R.boats) {
        if (b.group.position.distanceToSquared(W(this.pos.x, this.pos.z)) > 40 * 40) continue
        inv.copy(b.group.matrixWorld).invert()
        const loc = (x: number, z: number) => q.copy(W(x, z)).applyMatrix4(inv)
        const l = loc(this.pos.x, this.pos.z)
        if (l.y < -2 || l.y > 3.4) continue
        if (b.walkable && b.state().at === (ship ? 1 : 0) && l.x > STEP.x0 && l.x < STEP.x1 && l.z > STEP.z1 - 0.06 && l.z < STEP.z0) {
          const by = this.boatYaw(b)
          this.boat = b; this.ship = null; this.escort = null
          this.boatLocal.set(l.x, stepY(l.z), l.z)
          this.yaw -= by; this.tYaw -= by; this.vel.applyAxisAngle(UP_Y, -by); this.vy = 0
          this.say(`連絡艇 はやて に乗りました　${R.stopName(1 - b.state().at)} 行き`)
          return true
        }
        const solid = (v: THREE.Vector3) => (v.x > -12.4 && v.x < 12.8 && Math.abs(v.z) < 2.5) || (v.x > -5.8 && v.x < 6.8 && Math.abs(v.z) < 4.4)
        if (!solid(l)) continue
        if (!solid(loc(this.pos.x, oz))) this.pos.z = oz
        else if (!solid(loc(ox, this.pos.z))) this.pos.x = ox
        else { this.pos.x = ox; this.pos.z = oz }
      }
    }
    return false
  }
  /** 連絡艇の踏み段を下りきって外へ出る（発着場か、船の乗船口） */
  private leaveBoat() {
    const b = this.boat!, st = b.state(), by = this.boatYaw(b)
    const p = this.boatLocal.clone().setY(stepY(this.boatLocal.z)).applyMatrix4(b.group.matrixWorld)
    this.yaw += by; this.tYaw += by; this.vel.applyAxisAngle(UP_Y, by); this.vy = 0
    if (st.at === 1) {
      // 船の乗船口へ。立ち位置は停泊時の船の座標で持つ
      this.ship = b.ship; this.escort = null
      if (b.ship.away) p.applyMatrix4(b.ship.deltaInv)
    }
    this.pos.copy(p)
    this.boat = null
    this.say(st.at === 1 ? `${b.ship.name} に乗船しました` : `${b.stopName(st.at)} に降りました`)
  }
  /** 停車中の扉口からホームへ降りる（扉口の外へ歩き出たとき） */
  private alight() {
    const tr = this.tram.train, ry = tr.rotation.y, p = this.local.clone().applyMatrix4(tr.matrixWorld)
    const S = STATIONS[this.tram.at]!, q = S.ud(p.x, p.z), w = S.at(q.u, Math.max(PLATFORM.d0 + 0.02, q.d))
    this.inTram = false
    this.pos.set(w.x, S.y, w.z); this.vy = 0
    this.yaw += ry; this.tYaw += ry; this.vel.applyAxisAngle(UP_Y, ry)
    this.say(`${STATIONS[this.tram.at]!.name}駅で降りました`)
  }
  /** ホームから開いている扉口へ歩き入る。q は列車に沿った局所座標 */
  private board(q: THREE.Vector3) {
    const ry = this.tram.train.rotation.y
    this.inTram = true
    this.local.set(q.x, 0, clamp(q.z, 0.95, Tram.W / 2 + 0.2))
    this.yaw -= ry; this.tYaw -= ry; this.vel.applyAxisAngle(UP_Y, -ry)
    this.say(`高架トラム ${STATIONS[this.tram.toward]!.name} 行きに乗りました`)
  }
  /** 飛び立つときなど、扉を通らずに車外へ出る（高架の下の地上へ） */
  leaveTram() {
    if (!this.inTram) return
    this.inTram = false
    this.vel.set(0, 0, 0); this.vy = 0
    // 高架の海側の真下の地面へ
    const tr = this.tram.train, ry = tr.rotation.y, x = tr.position.x - Math.sin(ry) * 5, z = tr.position.z - Math.cos(ry) * 5
    this.pos.set(x, walkHeight(x, z), z)
    this.yaw = this.tYaw += this.tram.train.rotation.y
  }

  /** T: 次の時間帯へ */
  nextTime() { const k = Object.keys(PRESETS); this.setTime(k[(k.indexOf(this.preset) + 1) % k.length]!) }
  /** 時間帯の一覧（操作パネル用） */
  presets() { return Object.entries(PRESETS).map(([key, p]) => ({ key, name: p.name })) }
  readonly speeds = SPEEDS
  /** X: 早送りの倍率を次へ */
  nextSpeed() { this.setSpeed(SPEEDS[(SPEEDS.indexOf(this.speed) + 1) % SPEEDS.length]!) }
  setSpeed(n: number) {
    if (!SPEEDS.includes(n) || n === this.speed) return
    this.speed = n
    this.say(n === 1 ? '等速に戻しました' : `${n} 倍速で早送りします`)
  }
  /** 操作パネルのボタンでキーを押し続ける / 離す */
  hold(code: string, down: boolean) { if (down) this.pad.add(code); else this.pad.delete(code) }
  /** 操作パネルの切り替えボタン（走る・高速など）が押しっぱなしか */
  holding(code: string) { return this.pad.has(code) }

  private bind() {
    const on = (t: EventTarget, e: string, f: (ev: never) => void) => { t.addEventListener(e, f as EventListener); this.off.push(() => t.removeEventListener(e, f as EventListener)) }
    const dom = this.r.domElement
    on(window, 'resize', () => this.resize())
    on(window, 'keydown', (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey) return
      if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault()
      if (e.repeat) return
      this.keys.add(e.code)
      const n = /^Digit([0-9])$/.exec(e.code)
      if (n) this.go((+n[1]! + 9) % 10)
      if (e.code === 'KeyT') this.nextTime()
      if (e.code === 'KeyE') this.use()
      if (e.code === 'KeyF') this.toggleFly()
      if (e.code === 'KeyR') this.depart()
      if (e.code === 'KeyL') this.toLounge()
      if (e.code === 'KeyC') this.cine = !this.cine
      if (e.code === 'KeyM') this.audio.toggle()
      if (e.code === 'KeyX') this.nextSpeed()
    })
    on(window, 'keyup', (e: KeyboardEvent) => this.keys.delete(e.code))
    on(window, 'blur', () => { this.keys.clear(); this.pad.clear() })
    let drag = false
    on(dom, 'pointerdown', () => { drag = true; this.audio.start(); try { (dom.requestPointerLock() as unknown as Promise<void> | undefined)?.catch?.(() => {}) } catch { /* ドラッグ操作で代替 */ } })
    on(window, 'pointerup', () => { drag = false })
    on(window, 'pointermove', (e: PointerEvent) => {
      if (!drag && document.pointerLockElement !== dom) return
      const k = 0.0021 * (this.cam.fov / 60)
      this.tYaw -= clamp(e.movementX, -200, 200) * k
      this.tPitch = clamp(this.tPitch - clamp(e.movementY, -200, 200) * k, -1.35, 1.45)
    })
    on(dom, 'wheel', (e: WheelEvent) => { this.tFov = clamp(this.tFov + e.deltaY * 0.03, 16, 75) })
  }

  resize() {
    const w = this.el.clientWidth || innerWidth, h = this.el.clientHeight || innerHeight
    this.r.setPixelRatio(this.pr)
    this.r.setSize(w, h)
    this.composer.setPixelRatio(this.pr)
    this.composer.setSize(w, h)
    // 光のにじみは画面の解像度に比例させない（幅 BLOOM_W 画素相当まで）。ぼかすので解像度を落としても見た目はほぼ変わらない
    const bk = Math.min(1, BLOOM_W / (w * this.pr))
    this.bloom.setSize(Math.round(w * this.pr * bk), Math.round(h * this.pr * bk))
    this.cam.aspect = w / h
    this.cam.updateProjectionMatrix()
    U.uPxH.value = h * this.pr
    this.final.uniforms.uAsp!.value = w / h
    this.fxaa.uniforms.resolution!.value.set(1 / (w * this.pr), 1 / (h * this.pr))
    this.refl.resize(w * this.pr * 0.5, h * this.pr * 0.5)
  }

  private move(dt: number) {
    const k = { has: (c: string) => this.held(c) }, has = (...a: string[]) => a.some(c => k.has(c))
    const f = +has('KeyW', 'ArrowUp') - +has('KeyS', 'ArrowDown'), st = +has('KeyD', 'ArrowRight') - +has('KeyA', 'ArrowLeft')
    const run = has('ShiftLeft', 'ShiftRight')
    const len = Math.hypot(f, st) || 1
    const sp = this.inTram || this.boat ? 1.5 : this.ferry !== null ? 2.2 : run ? (has('AltLeft') ? 40 : 10) : 2.6
    const sy = Math.sin(this.yaw), cy = Math.cos(this.yaw)
    const a = 1 - Math.exp(-dt * 9)
    const walk = !this.flying && !this.lift
    if (walk) this.vel.x += (((-sy * f + cy * st) / len) * sp - this.vel.x) * a
    if (walk) this.vel.z += (((-cy * f - sy * st) / len) * sp - this.vel.z) * a
    const s = 1 - Math.exp(-dt * 26)
    this.yaw += (this.tYaw - this.yaw) * s
    this.pitch += (this.tPitch - this.pitch) * s
    if (this.flying) this.fly(dt, f, st, +has('Space') - +has('KeyQ'), run, has('AltLeft', 'AltRight'))
    const speed = walk ? Math.hypot(this.vel.x, this.vel.z) : 0
    this.bob += speed * dt * (run ? 1.5 : 2.4)
    const by = Math.abs(Math.sin(this.bob)) * Math.min(1, speed / 2.6) * 0.035
    if (this.lift) {
      this.climb(dt)
    } else if (this.ferry !== null) {
      // 船内を歩く: 客室の通路、後ろの扉口と後部デッキ。港でタラップが掛かっていれば、舷門から渡って降りられる
      const L = this.ferryLocal, b = this.ferries.boats[this.ferry]!, pl = this.ferries.plank(this.ferry)
      const nx = L.x + this.vel.x * dt, nz = L.z + this.vel.z * dt
      if (pl && nx * pl.s > pl.x1 - 0.12 && L.z > FERRY.gate[0] && L.z < FERRY.gate[1]) { L.x = nx; this.leaveFerry(); return }
      if (ferryFloor(nx, nz, pl) !== null) { L.x = nx; L.z = nz } else if (ferryFloor(nx, L.z, pl) !== null) L.x = nx
      else if (ferryFloor(L.x, nz, pl) !== null) L.z = nz
      // タラップが引き込まれ始めたら、板の上の人は岸側の半分なら降ろし、船側の半分なら甲板へ戻す
      if (ferryFloor(L.x, L.z, pl) === null) {
        const P = b.st.at >= 0 ? TkFerries.PORTS[b.st.at]!.plank : null
        if (P && L.x * P.s > (P.x0 + P.x1) / 2 && L.x * P.s > FERRY.half) { L.x = P.s * (P.x1 - 0.05); L.y = P.y1; this.leaveFerry(); return }
        L.x = clamp(L.x, -(FERRY.beam / 2 - 0.5), FERRY.beam / 2 - 0.5)
        if (ferryFloor(L.x, L.z, pl) === null) { L.x = 0; L.z = clamp(L.z, FERRY.rear + 1, FERRY.stern - 0.5) }
      }
      L.y = ferryFloor(L.x, L.z, pl) ?? FERRY.deck
      this.stepAcc += speed * dt
      if (this.stepAcc > 1.25) { this.stepAcc = 0; this.audio.step(false) }
      const o = b.o, p = L.clone(); p.y += 1.62 + by
      this.cam.position.copy(p.applyMatrix4(o.matrixWorld))
      this.pos.copy(L).applyMatrix4(o.matrixWorld)
      this.cam.quaternion.copy(o.quaternion).multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(this.pitch, this.yaw, 0, 'YXZ')))
    } else if (this.boat) {
      // 客室の中を歩く: 座席の間の通路と、後ろの立ち席。踏み段が下りていれば、左舷の扉口から踏み段を下りて外へ出られる
      const L = this.boatLocal, C = CABIN, b = this.boat, open = b.walkable
      let nx = clamp(L.x + this.vel.x * dt, C.x0, C.x1)
      if (Math.abs(L.z) > C.aisle) nx = Math.min(nx, C.rear)
      if (L.z < -C.rearZ) nx = clamp(nx, STEP.x0, STEP.x1)
      L.x = nx
      const inDoor = nx >= STEP.x0 && nx <= STEP.x1 && open
      // 踏み段が上がり始めたら、段の上にいる人は外へ降ろし、扉口にいる人は客室へ戻す
      const nz = !open && L.z < -C.rearZ ? (L.z < STEP.z0 - 0.2 && b.state().at >= 0 ? STEP.z1 - 0.1 : -C.rearZ)
        : clamp(L.z + this.vel.z * dt, nx < C.rear ? (inDoor ? -9 : -C.rearZ) : -C.aisle, nx < C.rear ? C.rearZ : C.aisle)
      L.z = nz
      if (L.z < STEP.z1 - 0.05) { this.leaveBoat(); return }
      L.y = stepY(L.z)
      const o = b.group, p = L.clone(); p.y += 1.62 + by
      this.cam.position.copy(p.applyMatrix4(o.matrixWorld))
      this.pos.copy(L).applyMatrix4(o.matrixWorld)
      this.cam.quaternion.copy(o.quaternion).multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(this.pitch, this.yaw, 0, 'YXZ')))
    } else if (this.inTram) {
      // 車内を歩く。扉口（側面より外へ出た所）は、扉が開いている間だけ通れて、外まで出るとホームへ降りる
      const t = this.tram, L = this.local, { x: dx, cx } = Tram.doorNear(L.x), half = Tram.DW / 2 - 0.35
      let nx = L.x + this.vel.x * dt, nz = L.z + this.vel.z * dt
      if (L.z > 0.95) nx = clamp(nx, dx - half, dx + half)
      const inDoor = Math.abs(nx - dx) <= half + 1e-6, edge = Tram.W / 2 + 0.25
      nz = clamp(nz, -0.95, inDoor ? (t.open ? edge + 0.05 : Math.max(0.95, Math.min(L.z, edge))) : 0.95)
      // 車端の貫通路を通って隣の車両へ行ける（口の幅の中だけ）
      const gw = Tram.GW / 2 - 0.25, inGap = (x: number) => Math.abs(x - Math.round(x / Tram.CAR) * Tram.CAR) > 10.3
      if (inGap(L.x)) nz = clamp(nz, -gw, gw)
      else if (inGap(nx) && Math.abs(nz) > gw) nx = clamp(nx, cx - 10.3, cx + 10.3)
      L.x = clamp(nx, -Tram.CAR - 10.3, Tram.CAR + 10.3); L.z = nz
      if (t.open && L.z > edge) { this.alight(); return }
      const p = this.local.clone(); p.y = 1.5 + by + Math.sin(this.time * 9) * 0.003
      this.cam.position.copy(p.applyMatrix4(this.tram.train.matrixWorld))
      this.cam.rotation.set(this.pitch, this.yaw + this.tram.train.rotation.y, Math.sin(this.time * 1.3) * 0.002, 'YXZ')
    } else if (this.ship) {
      const ox = this.pos.x, oz = this.pos.z
      this.walkDeck(dt)
      if (this.nearBoats(this.ship, ox, oz)) return
      this.stepAcc += speed * dt
      if (this.stepAcc > (run ? 2.1 : 1.25)) { this.stepAcc = 0; this.audio.step(false) }
      this.cam.position.set(this.pos.x, this.pos.y + 1.68 + by, this.pos.z).applyMatrix4(this.ship.delta)
      this.look()
    } else if (!this.flying) {
      const ox = this.pos.x, oz = this.pos.z, up = this.onStation()
      this.pos.x += this.vel.x * dt; this.pos.z += this.vel.z * dt
      resolve(this.pos, ox, oz)
      if (this.nearBoats(null, ox, oz)) return
      if (this.boardFerry()) return
      // ホームから、停車中のトラムの開いている扉口へ歩き入ると乗る
      if (up && up.kind === 'platform' && this.tram.at === up.i && this.tram.open) {
        const q = this.tramLocal(this.pos)
        if (q.z < Tram.W / 2 + 0.25 && Math.abs(q.x - Tram.doorNear(q.x).x) < Tram.DW / 2 - 0.35) { this.board(q); return }
      }
      // 駅の中では床のある所だけを歩ける（ホームは手すりと線路側の縁、駅舎は壁で囲まれ、出入口からだけ出られる）。
      // 地上から駅舎へは出入口からコンコースへだけ入れる（高架の下から階段の下へは入れない）
      const out = up
        ? (x: number, z: number) => !stationFloor(x, z) && (up.y - walkHeight(x, z) > 0.5 || inStationHouse(x, z))
        : (x: number, z: number) => { if (!inStationHouse(x, z) || inStationHouse(ox, oz)) return false; const f = stationFloor(x, z); return !f || f.kind !== 'hall' || Math.abs(this.pos.y - f.y) > 0.7 }
      if (out(this.pos.x, this.pos.z)) {
        if (!out(this.pos.x, oz)) this.pos.z = oz
        else if (!out(ox, this.pos.z)) this.pos.x = ox
        else { this.pos.x = ox; this.pos.z = oz }
      }
      const sf = stationFloor(this.pos.x, this.pos.z)
      const g = sf && this.pos.y > sf.y - 0.7 ? Math.max(sf.y, walkHeight(this.pos.x, this.pos.z)) : walkHeight(this.pos.x, this.pos.z)
      const grounded = this.vy <= 0 && Math.abs(this.pos.y - g) < 0.02
      if (k.has('Space') && this.pos.y <= g + 0.02) this.vy = 4.2
      if (grounded && this.vy <= 0) {
        // 接地中は重力をかけず地面へ寄せるだけにする。毎フレーム沈めて戻すと視点が mm 単位で上下し、濡れた路面などがちらつく
        this.vy = 0
        this.pos.y = g + (this.pos.y - g) * Math.exp(-dt * 16)
      } else {
        this.vy -= 12 * dt
        this.pos.y += this.vy * dt
        if (this.pos.y < g + (this.vy <= 0 && this.vy > -2 ? 0.3 : 0)) { this.pos.y = this.pos.y < g ? g + (this.pos.y - g) * Math.exp(-dt * 16) : this.vy > -1.5 && this.vy <= 0 ? g + (this.pos.y - g) * Math.exp(-dt * 16) : this.pos.y; if (this.pos.y <= g + 0.02) this.vy = 0 }
      }
      if (this.pos.y < g - 0.4) this.pos.y = g - 0.4
      this.stepAcc += speed * dt
      if (this.stepAcc > (run ? 2.1 : 1.25)) { this.stepAcc = 0; this.audio.step(g < 3.9 || g > 5) }
      this.cam.position.set(this.pos.x, this.pos.y + 1.68 + by, this.pos.z)
      this.cam.rotation.set(this.pitch, this.yaw, 0, 'YXZ')
    }
    if (Math.abs(this.cam.fov - this.tFov) > 0.01) { this.cam.fov += (this.tFov - this.cam.fov) * (1 - Math.exp(-dt * 10)); this.cam.updateProjectionMatrix() }
  }

  frame(real: number) {
    // 世界の時間は早送りの倍率で進める。1 回に進める量は等速の上限（0.05 秒）の倍率倍まで
    const dt = real * this.speed
    this.time += dt
    U.uTime.value = this.time
    this.tram.hold = this.inDoorway()
    this.tram.update(dt)
    if (this.tram.chime) {
      // 扉の開閉の音。車内では大きく、外では車両からの距離で小さくなる
      const g = this.inTram ? 0.9 : 0.9 * Math.exp(-this.cam.position.distanceTo(this.tram.train.position) / 45)
      if (g > 0.02) this.audio.door(this.tram.chime, g)
    }
    this.stations.update(dt, this.inTram || this.boat || this.ferry !== null || this.flying || this.ship || this.lift ? null : this.pos, this.tram)
    this.tenders.update(dt)
    this.life.update(this.time, dt, this.cam)
    this.airport.update(this.time)
    this.ferries.update(this.time)
    this.crossing.update(this.time)
    const E = this.escort, before = E && E.deltaInv.clone()
    this.fleet.update(this.time, dt)
    for (const f of this.fleet.flights) this.collider.sync(f.ship)
    if (E && before) this.ride.copy(E.delta).multiply(before)
    const on = this.ship ?? this.escort
    if (on) this.tilt.setFromRotationMatrix(on.delta)
    else if (this.tilt.w < 1) this.tilt.slerp(new THREE.Quaternion(), 1 - Math.exp(-real * 2))
    this.move(real)
    this.life.people(dt, this.cam)
    this.setSpace()
    this.rebake()
    // 近景の影はカメラ周辺だけに落とす。範囲の中心は視点の前方 55 m だが、そこから 25 m 以上ずれたときだけ動かす
    // （見回すたびに影マップを動かすと、細い影の縁や床の影がちらつく）。動かすときは太陽から見た座標系でテクセル単位にそろえる
    const c = this.cam.position, d = U.uSunDir.value
    const fx = -Math.sin(this.yaw) * 55, fz = -Math.cos(this.yaw) * 55, q = 190 / 2048, sc = this.shadowAt
    if (this.tick === 0 || Math.hypot(c.x + fx - sc.x, c.z + fz - sc.z) > 25 || Math.abs(c.y - sc.y) > 20 || d.distanceToSquared(this.shadowSun) > 1e-8) {
      sc.set(c.x + fx, c.y, c.z + fz); this.shadowSun.copy(d)
      const lz = SUN_Z.copy(d).normalize(), lx = SUN_X.crossVectors(UP_Y, lz).normalize(), ly = SUN_Y.crossVectors(lz, lx)
      const a = Math.round(sc.dot(lx) / q) * q, b = Math.round(sc.dot(ly) / q) * q, e = Math.round(sc.dot(lz) / 4) * 4
      this.sun.target.position.copy(lx).multiplyScalar(a).addScaledVector(ly, b).addScaledVector(lz, e)
      this.sun.position.copy(this.sun.target.position).addScaledVector(lz, 450)
    }
    this.cam.updateMatrixWorld()
    cullers.update(this.cam, this.cam.rotation.y, this.pitch)
    const pxRad = U.uPxH.value / (2 * Math.tan((this.cam.fov * Math.PI) / 360))
    this.fleet.updateLod(c, pxRad)
    this.tenders.updateLod(c, pxRad, this.boat)
    // 展望室の中では、内面のディスプレイに船外の景色が映る。船体を描かずに外をそのまま見せる
    const inside = this.inLounge()
    // 隠すのは乗っている船の船体だけ（ほかの船は外の景色として見える）
    for (const s of this.fleet.ships) if (s.layer) { if (inside && s === this.ship) this.cam.layers.disable(s.layer); else this.cam.layers.enable(s.layer) }
    for (const s of this.fleet.ships) s.lounge?.shade(inside && s === this.ship)
    // 船内の仕掛け（自動扉など）。立っている位置は停泊時の船の座標で渡す
    const here = this.ship ? this.pos.clone().applyMatrix4(new THREE.Matrix4().copy(this.ship.home).invert()) : null
    for (const s of this.fleet.ships) s.lounge?.tick?.(s === this.ship ? here : null, inside && s === this.ship, dt)
    // 船内の部屋は船体に囲まれて外から見えないので、乗っている間（乗り降りの途中を含む）か、格納庫の扉が開いていて近くにいる間だけ描く
    for (const s of this.fleet.ships) if (s.rooms.length) {
      let on = s === this.ship || this.boat?.ship === s || this.lift?.ship === s
      if (!on && s.hangar && s.hangarOpen > 0) on = c.distanceTo(HANGAR_AT.copy(s.hangar.stop).applyMatrix4(s.group.matrixWorld)) < 4000
      s.showRooms(on)
    }
    updateGrass(this.grass, c, this.cam.fov)
    // 反射と近景影は交互に更新して負荷を分ける。反射は自前の行列で参照するので 1 フレーム古くてもずれない
    const turn = Math.abs(this.yaw - this.reflYaw) + Math.abs(this.pitch - this.reflPitch), first = this.tick === 0
    if (c.y < 25000 && (first || this.tick % 2 === 0 || turn > 0.035)) {
      this.refl.render(this.r, this.scene, this.cam, c.y > 5.2 ? 4.02 : 0)
      this.reflYaw = this.yaw; this.reflPitch = this.pitch
    }
    // 影の更新は反射の後に予約する。先に予約すると、建物などを隠した反射の描画で影が作られ、見回すと影が出たり消えたりする
    this.r.shadowMap.needsUpdate = first || this.tick % 2 === 1
    this.tick++
    this.final.uniforms.uT!.value = this.time
    this.final.uniforms.uCine!.value = this.cine ? 1 : 0
    this.fade = this.fadeTo > this.fade ? Math.min(this.fadeTo, this.fade + real / 0.45) : Math.max(this.fadeTo, this.fade - real / 0.7)
    this.final.uniforms.uFade!.value = this.fade
    this.composer.render(real)
  }

  /** 航行中の船の自己影は、傾きか脚が変わったときだけ焼き直す */
  private rebake() {
    for (const { ship } of this.fleet.flights) {
      const a = ship.group.quaternion.angleTo(new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().extractRotation(ship.home))), f = +(ship.fold >= 0.5)
      const b = this.baked.get(ship) ?? [0, 0]
      if (Math.abs(a - b[0]) < 0.035 && f === b[1]) continue
      this.baked.set(ship, [a, f])
      ship.bakeShadow(this.r, U.uSunDir.value)
    }
  }

  place() {
    if (this.inTram) { const t = this.tram; return t.at >= 0 ? `高架トラム 石垣臨港線　${STATIONS[t.at]!.name}駅` : `高架トラム 石垣臨港線　${STATIONS[t.toward]!.name} 行き` }
    { const st = this.onStation(); if (st) return st.kind === 'hall' ? `${STATIONS[st.i]!.name}駅 コンコース` : `高架トラム ${STATIONS[st.i]!.name}駅` }
    if (this.ferry !== null) { const b = this.ferries.boats[this.ferry]!, st = b.st, P = TkFerries.PORTS; return st.at >= 0 ? `高速船 ${b.name}　${P[st.at]!.name}` : `高速船 ${b.name}　${P[st.to]!.name} 行き　八重山の海の上` }
    if (this.boat) { const b = this.boat, st = b.state(); return st.at >= 0 ? `連絡艇 はやて　${b.stopName(st.at)}` : `連絡艇 はやて　${b.stopName(1 - st.leg)} 行き　高度 ${Math.round(this.pos.y)} m` }
    const { x, z } = this.pos, d = z - shore(x)
    const alt = (y: number) => y >= 20000 ? `${(y / 1000).toFixed(1)} km` : `${Math.round(y)} m`
    if (this.lift) return `${this.lift.ship.name} 乗船口　高度 ${alt(this.cam.position.y - 1.68)}`
    if (this.inHangar()) return `${this.ship!.name} ${this.ship!.hangar!.name}　高度 ${alt(this.worldPos().y)}`
    if (this.inLounge()) return `${this.ship!.name} ${this.ship!.lounge!.name}　高度 ${alt(this.worldPos().y)}`
    if (this.ship) return `${this.ship.name} 船上　高度 ${alt(this.worldPos().y)}`
    if (this.flying) {
      let best = coast(x, z) > 0 || this.pos.y > 8000 ? '石垣島上空' : '海上', m = 1
      for (const s of this.fleet.ships) {
        const k = this.pos.distanceTo(s.group.position) / (s.radius * s.scale)
        if (k < m) { m = k; best = s.name }
      }
      return `${best}　高度 ${alt(this.pos.y)}　${Math.round(this.vel.length())} m/s`
    }
    if (z < -3 && this.pos.y > 3.8 && coast(x, z) < 0 && x > -10 && x < 360) return Math.abs(x - PIER.x) > 60 && z < quaySouth(x) - 1 || (Math.abs(x - PIER.x) > PIER.w + 1 && z < quaySouth(x) - 1 && z > -140) ? '離島桟橋' : z > quaySouth(x) - 2 && z > -96 ? '離島ターミナル' : z < PIER.z1 + 20 ? '連絡船発着場' : '連絡船桟橋'
    if (Math.hypot(x + 60, z - 88) < 34) return '730交差点'
    if (Math.hypot(x - 145, z - 340) < 54) return '旧市役所'
    if (Math.hypot(x + 92, z - 250) < 26) return '公設市場'
    if (inArcade(x, z)) return '市場アーケード'
    if (x > -30 && x < 92 && z > 72 && z < 116) return 'バスターミナル'
    if (inTown(x) && d < TOWN.depth) return d < -5 ? '砂浜' : d < 14 ? '遊歩道' : d < 43 ? '海岸通り' : '石垣市街'
    { const q = lineBand(x, z); if (q && q.lat > -40 && q.lat < -8) return '海岸通り' }
    if (isDowntown(x, z)) return '石垣市街'
    if (fieldGap(x, z) < 60) return '石垣空港'
    let best = '', m = 2200
    for (const p of PLACES) { const k = Math.hypot(p.x - x, p.z - z); if (k < m) { m = k; best = p.name } }
    return best || '石垣島'
  }

  private trip() {
    const f = this.flightOf(this.ship ?? this.escort)
    const on = f && f.phase !== 'dock' ? f : this.fleet.flights.find(q => q.phase !== 'dock')
    if (!on) return ''
    const s = Math.max(0, Math.round(on.left)), eta = on.phase === 'out' ? '' : `　帰港まで ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
    return `${on.ship.name}　${on.label()}${eta}`
  }
  private emit() {
    this.onState({ fleet: this.fleetState(), muted: this.audio.muted, cine: this.cine, presetKey: this.preset, trip: this.trip(), depart: this.nextTrip()?.ship.name ?? '', note: this.note, flying: this.flying, inTram: this.inTram, near: this.nearTram(), act: this.act(), place: this.place(), preset: PRESETS[this.preset]!.name, fps: this.fps, pr: this.pr, prTop: this.prTop, speed: this.speed })
  }
  start() {
    this.last = performance.now()
    const loop = (t: number) => {
      this.raf = requestAnimationFrame(loop)
      const raw = (t - this.last) / 1000, dt = Math.min(0.05, Math.max(0.001, raw))
      this.last = t
      // サイズ変更はキャンバスを消去するため、必ず描画の直前に行う（直後だと黒い画面が 1 フレーム出る）
      if (this.nextPr) { this.pr = this.nextPr; this.nextPr = 0; this.resize() }
      this.frame(dt)
      if (raw > 0.5 || raw < 0) return // タブ復帰などの長い停止や時刻の逆行は計測に含めない
      this.acc += raw; this.frames++
      if (this.acc > 1) {
        this.fps = this.frames / this.acc
        this.acc = this.frames = 0
        // 描画負荷に応じて解像度を自動調整。軽くなれば起動時の解像度まで戻す。
        // 上げた直後にまた重くなったときは、次に上げるまでの待ちを倍にして上げ下げの往復を防ぎ、上げた解像度が 30 秒もてば待ちを縮める
        // 上げるのは、画面の書き換えに張り付いている（余裕が測れない）か、上げても 45 FPS 以上出る見込みのとき。
        // 見込みは、1 フレームの時間の半分が描く画素の数に比例するとみる。一時的に下回った秒は数え直さず、2 秒分だけ差し引く
        this.top = Math.max(this.fps, this.top * 0.995)
        const hz = HZ.find(h => h >= this.top * 0.97) ?? this.top, up = Math.min(this.prTop, this.pr + 0.1)
        this.slow = this.fps < 38 ? this.slow + 1 : 0
        this.fast = this.fps > hz * 0.92 || this.fps / (0.5 + 0.5 * (up / this.pr) ** 2) > 45 ? this.fast + 1 : Math.max(0, this.fast - 2)
        if (this.slow >= 2 && this.pr > 0.7) {
          if (t - this.upAt < 6000) this.wait = Math.min(64, this.wait * 2)
          this.nextPr = Math.max(0.7, this.pr - 0.15)
          this.slow = this.fast = 0
        } else if (this.fast >= this.wait && this.pr < this.prTop - 0.01) {
          this.nextPr = Math.min(this.prTop, this.pr + 0.1)
          this.fast = 0; this.upAt = t
        }
        if (this.wait > 8 && t - this.upAt > 30000) { this.wait = Math.max(8, this.wait / 2); this.upAt = t - 6000 }
        const ears = this.cam.position
        let roar = 0, siren = 0
        for (const f of this.fleet.flights) {
          const q = ears.distanceTo(f.ship.group.position) / (f.ship.radius * f.ship.scale)
          // 真空では外の音は届かない。甲板に伝わる振動だけ残す
          roar = Math.max(roar, f.thrust * 2.6 / (1 + q * q * 0.5) * (this.ship === f.ship ? Math.max(0.25, Math.exp(-ears.y / 25000)) : Math.exp(-ears.y / 25000)))
        }
        this.audio.engine(roar)
        // 警報は船体から離れるほど弱まる（距離に反比例し、遠方では空気にも吸われる）。
        // 警報は船外へ向けて流すので、乗船中は間近で聞く音の半分
        let far = 1
        for (const f of this.fleet.flights) if (f.siren > 0) {
          const on = this.ship === f.ship, d = on ? 0 : Math.max(0, ears.distanceTo(f.ship.group.position) - f.ship.radius * f.ship.scale * 0.5)
          const g = f.siren * 1.3 * 500 / (500 + d) * Math.exp(-d / 12000) * (on ? 0.5 : 1)
          if (g > siren) { siren = g; far = Math.min(1, d / 6000) }
        }
        this.audio.alarm(siren, far)
        const x = ears.x, z = ears.z, hd = Math.hypot(x - PIER.x, z - PIER.padZ)
        this.audio.set(this.inTram ? 0.15 : 1.5 * Math.exp(-Math.max(0, coast(x, z)) / 90 - Math.max(0, ears.y - 8) / 160), 0.12 + 0.55 * Math.exp(-hd / 260), this.inTram ? 2.2 : 0)
        this.noteT = Math.max(0, this.noteT - 1)
        if (!this.noteT) this.note = ''
        this.emit()
      }
    }
    this.raf = requestAnimationFrame(loop)
  }
  dispose() {
    cancelAnimationFrame(this.raf)
    this.off.forEach(f => f())
    this.audio.dispose()
    this.r.dispose()
    this.r.domElement.remove()
  }
}
