<script setup lang="ts">
import type { Engine } from '~/engine/Engine'

const host = ref<HTMLElement>()
const progress = ref(0)
const status = ref('起動中')
const error = ref('')
const started = ref(false)
const help = ref(true)
const views = ref<{ name: string; sub: string }[]>([])
const st = reactive({ note: '', trip: '', depart: '', flying: false, inTram: false, near: false, act: '', place: '', preset: '', fps: 0, pr: 0, prTop: 0, speed: 1 })
let engine: Engine | undefined
let dead = false

const panel = ref(false)
const ships = ref<{ file: string; name: string }[]>([])
const busy = ref(-1)
const message = ref('')

const onKey = (e: KeyboardEvent) => {
  if (e.repeat || e.metaKey || e.ctrlKey) return
  if (e.code === 'KeyH') help.value = !help.value
  if (e.code === 'KeyG' && started.value) {
    panel.value = !panel.value
    if (panel.value) { document.exitPointerLock(); ships.value = engine?.shipList() ?? [] }
  }
}

async function save(i: number) {
  if (busy.value >= 0 || !engine) return
  busy.value = i
  message.value = ''
  await new Promise(r => setTimeout(r, 50)) // 「書き出し中」を描画してから重い処理に入る
  try {
    const { file, data } = await engine.exportShip(i)
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([data], { type: 'model/gltf-binary' }))
    a.download = file
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 10000)
    message.value = `${file}（${(data.byteLength / 1048576).toFixed(1)} MB）を保存しました`
  } catch (e) {
    console.error(e)
    message.value = '書き出しに失敗しました。もう一度お試しください'
  }
  busy.value = -1
}

onMounted(async () => {
  window.addEventListener('keydown', onKey)
  try {
    const m = await import('~/engine/Engine')
    if (dead || !host.value) return
    views.value = m.VIEWS
    engine = new m.Engine(host.value)
    engine.onState = s => Object.assign(st, s)
    await engine.build((t, p) => { status.value = t; progress.value = p })
    if (dead) { engine.dispose(); return }
    const q = new URLSearchParams(location.search)
    if (q.has('view')) { engine.go(+q.get('view')! - 1); started.value = true }
    if (import.meta.dev) (window as unknown as { __walker: Engine }).__walker = engine
    engine.start()
  } catch (e) {
    console.error(e)
    error.value = 'この環境では WebGL2 を初期化できませんでした。ハードウェアアクセラレーションを確認してください。'
  }
})
onBeforeUnmount(() => { dead = true; window.removeEventListener('keydown', onKey); engine?.dispose() })

function enter(i?: number) {
  if (progress.value < 1) return
  if (i !== undefined) engine?.go(i)
  engine?.audio.start()
  started.value = true
}
</script>

<template>
  <div class="stage">
    <div ref="host" class="host" />
    <div v-if="!started" class="title" :class="{ ready: progress >= 1 }">
      <p v-if="error" class="err">{{ error }}</p>
      <template v-else>
        <h1>星間連絡船の島</h1>
        <div v-if="progress < 1" class="load">
          <div class="bar"><i :style="{ transform: `scaleX(${progress})` }" /></div>
          <span>{{ status }}</span>
        </div>
        <template v-else>
          <button class="go" @click="enter()">START</button>
          <ol>
            <li v-for="(v, i) in views" :key="v.name"><button @click="enter(i)"><b>{{ i < 10 ? (i + 1) % 10 : "・" }}</b>{{ v.name }}<small>{{ v.sub }}</small></button></li>
          </ol>
        </template>
      </template>
    </div>
    <template v-else>
      <div v-if="help" class="hud">
        <p class="where">{{ st.place }}<small>{{ st.preset }}{{ st.speed > 1 ? `　▶▶ ${st.speed} 倍速` : '' }}</small></p>
        <p v-if="st.trip" class="trip">{{ st.trip }}</p>
        <dl>
          <dt>W A S D</dt><dd>{{ st.flying ? '視線の方向へ飛ぶ（Shift で加速、＋Alt で超高速）' : '歩く（Shift で走る、＋Alt で高速移動）' }}</dd>
          <dt>マウス</dt><dd>見回す（ホイールで望遠）</dd>
          <dt>F</dt><dd>{{ st.flying ? '降りる（船の上にも降りられます）' : '飛ぶ' }}</dd>
          <template v-if="st.flying"><dt>Space / Q</dt><dd>上昇 / 下降</dd></template>
          <template v-if="!st.flying"><dt>E</dt><dd>連絡船の乗船・下船（発着場の光柱の中で）</dd></template>
          <template v-if="st.depart"><dt>R</dt><dd>{{ st.depart }} を宇宙へ出航させる（乗ったままでも行けます）</dd></template>
          <dt>1 – 9, 0</dt><dd>視点を移動</dd>
          <dt>L</dt><dd>船の展望室へ（押すごとに次の船）</dd>
          <dt>T</dt><dd>時間帯を変える</dd>
          <dt>X</dt><dd>早送り（等速 → 2 → 3 → 5 → 10 倍速 → 等速）</dd>
          <dt>G</dt><dd>船を glTF で書き出す</dd>
          <dt>C / M / H</dt><dd>シネマ枠 / 消音 / 表示切替</dd>
        </dl>
      </div>
      <section v-if="panel" class="export" aria-label="船を書き出す">
        <h2>船を書き出す（.glb）</h2>
        <button v-for="(s, i) in ships" :key="s.file" :disabled="busy >= 0" @click="save(i)">{{ s.name }}<span>{{ busy === i ? '書き出し中' : '保存' }}</span></button>
        <p aria-live="polite">{{ message || 'G キーで閉じます' }}</p>
      </section>
      <p v-if="st.note" class="act" role="status">{{ st.note }}</p>
      <p v-else-if="st.act" class="act">{{ st.act }}</p>
    </template>
    <!-- 地図データの利用条件により、表示切替に関わらず常に出す -->
    <p class="credit"><a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap contributors</a>　標高: <a href="https://maps.gsi.go.jp/development/ichiran.html" target="_blank" rel="noopener">国土地理院 標高タイル</a>を加工</p>
    <!-- タイトル画面から表示する -->
    <div v-if="help && st.fps" class="fps">
      <p>{{ Math.round(st.fps) }} <small>FPS</small></p>
      <!-- 描画解像度（画面の画素に対する倍率）と、自動調整で戻せる上限 -->
      <p class="pr">解像度 {{ st.pr.toFixed(2) }}<small> / {{ st.prTop.toFixed(2) }}</small></p>
    </div>
  </div>
</template>

<style scoped>
.stage, .host { position: fixed; inset: 0; }
.stage { font-family: "Hiragino Sans", "Noto Sans JP", sans-serif; color: #f3ece2; }
.host :deep(canvas) { display: block; cursor: crosshair; }
.title { position: absolute; inset: 0; display: flex; flex-direction: column; justify-content: flex-end; align-items: flex-start; padding: clamp(24px, 6vw, 88px); background: #0b0e14; transition: background 1.6s; }
.title.ready { background: linear-gradient(to top, rgb(8 10 16 / .82), rgb(8 10 16 / .1) 65%); }
h1 { margin: 0 0 24px; font-weight: 300; font-size: clamp(34px, 6vw, 76px); letter-spacing: .06em; line-height: 1.15; }
.load { width: min(360px, 80vw); font-size: 14px; }
.bar { height: 2px; background: rgb(255 255 255 / .18); margin-bottom: 12px; }
.bar i { display: block; height: 100%; background: #ffb878; transform-origin: left; transition: transform .4s; }
button { font: inherit; color: inherit; background: none; border: 0; cursor: pointer; text-align: left; }
button:focus-visible { outline: 2px solid #ffb878; outline-offset: 3px; }
.go { background: #ffb878; color: #17120c; padding: 14px 26px; font-weight: 600; font-size: 16px; border-radius: 2px; }
.go:hover { background: #ffd0a2; }
ol { list-style: none; display: flex; flex-wrap: wrap; gap: 10px 28px; padding: 0; margin: 28px 0 0; }
ol button { padding: 4px 0; font-size: 14px; border-bottom: 1px solid transparent; }
ol button:hover { border-color: #ffb878; }
ol b { color: #ffb878; font-weight: 500; margin-right: 8px; }
small { display: block; opacity: .68; font-size: 12px; margin-top: 3px; }
.hud { position: absolute; left: 24px; bottom: 22px; pointer-events: none; text-shadow: 0 1px 6px rgb(0 0 0 / .7); }
.where { margin: 0 0 12px; font-size: 20px; font-weight: 300; letter-spacing: .04em; }
.trip { margin: 0 0 12px; font-size: 14px; color: #ffcf9f; font-variant-numeric: tabular-nums; }
dl { display: grid; grid-template-columns: auto auto; gap: 3px 14px; margin: 0; font-size: 12px; justify-content: start; }
dt { color: #ffcf9f; } dd { margin: 0; opacity: .85; }
.act { position: absolute; left: 50%; bottom: 15%; transform: translateX(-50%); margin: 0; padding: 9px 18px; background: rgb(8 10 16 / .62); border-radius: 2px; font-size: 14px; }
.fps { position: absolute; right: 24px; top: 18px; text-align: right; font-size: 20px; font-weight: 300; font-variant-numeric: tabular-nums; pointer-events: none; text-shadow: 0 1px 6px rgb(0 0 0 / .7); }
.credit { position: absolute; right: 12px; bottom: 8px; margin: 0; font-size: 11px; opacity: .8; text-shadow: 0 1px 4px rgb(0 0 0 / .8); }
.credit a { color: inherit; }
.fps p { margin: 0; }
.fps small { display: inline; margin: 0; }
.fps .pr { margin-top: 2px; font-size: 12px; opacity: .85; }
.fps .pr small { opacity: .7; }
.export { position: absolute; right: 24px; top: 78px; width: min(320px, calc(100vw - 48px)); box-sizing: border-box; padding: 18px 20px; background: rgb(8 10 16 / .84); border-radius: 2px; font-size: 14px; }
.export h2 { margin: 0 0 10px; font-size: 16px; font-weight: 500; }
.export button { display: flex; justify-content: space-between; width: 100%; padding: 9px 0; border-bottom: 1px solid rgb(255 255 255 / .12); }
.export button span { color: #ffb878; }
.export button:hover:enabled { background: rgb(255 255 255 / .07); }
.export button:disabled { cursor: default; opacity: .6; }
.export p { margin: 12px 0 0; font-size: 12px; opacity: .85; }
.err { max-width: 34em; line-height: 1.8; }
</style>
