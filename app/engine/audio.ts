// 環境音（すべて WebAudio で合成）: 波・風・船の低周波・足音
export class Ambience {
  ctx?: AudioContext
  private master!: GainNode; private wave!: GainNode; private hum!: GainNode; private roar!: GainNode; private tram!: GainNode; private siren?: GainNode; private sirenLp?: BiquadFilterNode
  private noise!: AudioBuffer
  muted = false
  start() {
    if (this.ctx) { this.ctx.resume(); return }
    const c = (this.ctx = new AudioContext())
    this.master = c.createGain(); this.master.gain.value = this.muted ? 0 : 0.5; this.master.connect(c.destination)
    const b = (this.noise = c.createBuffer(1, c.sampleRate * 5, c.sampleRate)), d = b.getChannelData(0)
    let l = 0
    for (let i = 0; i < d.length; i++) { l = l * 0.97 + (Math.random() * 2 - 1) * 0.12; d[i] = l }
    const layer = (f: number, q: number, type: BiquadFilterType, lfo: number, depth: number) => {
      const s = c.createBufferSource(); s.buffer = b; s.loop = true
      const fl = c.createBiquadFilter(); fl.type = type; fl.frequency.value = f; fl.Q.value = q
      const m = c.createGain(), g = c.createGain(); m.gain.value = 1 - depth; g.gain.value = 0
      const o = c.createOscillator(), og = c.createGain(); o.frequency.value = lfo; og.gain.value = depth
      o.connect(og).connect(m.gain); o.start()
      s.connect(fl).connect(m).connect(g).connect(this.master); s.start()
      return g
    }
    this.wave = layer(650, 0.4, 'lowpass', 0.067, 0.45)
    layer(380, 1.2, 'bandpass', 0.11, 0.4).gain.value = 0.35
    this.tram = layer(170, 1.5, 'bandpass', 1.9, 0.3)
    this.roar = layer(95, 0.6, 'lowpass', 0.31, 0.25)
    this.hum = c.createGain(); this.hum.gain.value = 0; this.hum.connect(this.master)
    for (const [f, a] of [[36, 0.5], [54.3, 0.3], [72.4, 0.16], [108.9, 0.06]] as const) {
      const o = c.createOscillator(), g = c.createGain()
      o.frequency.value = f; g.gain.value = a; o.connect(g).connect(this.hum); o.start()
    }
  }
  set(wave: number, hum: number, tram: number) {
    if (!this.ctx) return
    const t = this.ctx.currentTime
    this.wave.gain.setTargetAtTime(wave, t, 0.6); this.hum.gain.setTargetAtTime(hum, t, 0.8); this.tram.gain.setTargetAtTime(tram, t, 0.4)
  }
  /** 発進前の警報。ビー、ビーと低く鳴る警報ブザー（使うときに作る）。
   *  g は音量、far は 0（間近）〜 1（遠方）。遠いほど高い音が空気に吸われてこもる */
  alarm(g: number, far = 0) {
    const c = this.ctx
    if (!c || (!this.siren && g < 1e-3)) return
    if (!this.siren) {
      const out = (this.siren = c.createGain()); out.gain.value = 0
      const lp = (this.sirenLp = c.createBiquadFilter()); lp.type = 'lowpass'; lp.frequency.value = 1100; lp.Q.value = 0.7
      const sh = c.createWaveShaper(), k = new Float32Array(1024)
      for (let i = 0; i < k.length; i++) { const x = i / 511.5 - 1; k[i] = Math.tanh(x * 2.2) }
      sh.curve = k
      for (const [d, a] of [[0.5, 0.45], [1, 0.4], [1.007, 0.3]] as const) {
        const o = c.createOscillator(), og = c.createGain(); o.type = 'sawtooth'; o.frequency.value = 190 * d
        og.gain.value = a; o.connect(og).connect(sh); o.start()
      }
      // ビー、ビーと断続させる（0.6 秒鳴って 0.6 秒止まる）。切り替えの角は丸めてプツ音を防ぐ
      const gate = c.createGain(); gate.gain.value = 0.5
      const sq = c.createOscillator(), sm = c.createBiquadFilter(), sd = c.createGain()
      sq.type = 'square'; sq.frequency.value = 1 / 1.2; sm.type = 'lowpass'; sm.frequency.value = 40; sd.gain.value = 0.5
      sq.connect(sm).connect(sd).connect(gate.gain); sq.start()
      // 港に響く残響の代わりに少し遅れた音を重ねる
      const dl = c.createDelay(1), fb = c.createGain(); dl.delayTime.value = 0.23; fb.gain.value = 0.22
      sh.connect(gate).connect(lp).connect(out); lp.connect(dl).connect(fb).connect(out); fb.connect(dl)
      out.connect(this.master)
    }
    this.siren.gain.setTargetAtTime(g, c.currentTime, 0.25)
    this.sirenLp!.frequency.setTargetAtTime(1100 - 800 * far, c.currentTime, 0.25)
  }
  /** トラムの扉の音。open: 開くときの「ピンポーン」、close: 閉まる前の「ピッ、ピッ…」と続くブザー */
  door(kind: 'open' | 'close', g: number) {
    if (!this.ctx || this.muted) return
    const c = this.ctx, t0 = c.currentTime
    const tone = (f: number, at: number, len: number, a: number, type: OscillatorType = 'sine') => {
      const o = c.createOscillator(), e = c.createGain()
      o.type = type; o.frequency.value = f
      e.gain.setValueAtTime(0, t0 + at); e.gain.linearRampToValueAtTime(a * g, t0 + at + 0.01); e.gain.exponentialRampToValueAtTime(0.001, t0 + at + len)
      o.connect(e).connect(this.master); o.start(t0 + at); o.stop(t0 + at + len + 0.05)
    }
    if (kind === 'open') { tone(988, 0, 0.9, 0.22); tone(784, 0.42, 1.3, 0.22) }
    else for (let k = 0; k < 8; k++) tone(1046, k * 0.5, 0.22, 0.12, 'triangle')
  }
  /** 主機の轟音 */
  engine(g: number) { if (this.ctx) this.roar.gain.setTargetAtTime(g, this.ctx.currentTime, 0.9) }
  step(soft: boolean) {
    if (!this.ctx || this.muted) return
    const c = this.ctx, s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain()
    s.buffer = this.noise
    f.type = 'bandpass'; f.frequency.value = (soft ? 420 : 900) * (0.85 + Math.random() * 0.3); f.Q.value = 0.8
    g.gain.setValueAtTime(soft ? 0.5 : 0.65, c.currentTime); g.gain.exponentialRampToValueAtTime(0.001, c.currentTime + (soft ? 0.16 : 0.09))
    s.connect(f).connect(g).connect(this.master); s.start(0, Math.random() * 4, 0.2)
  }
  toggle() { this.muted = !this.muted; if (this.ctx) this.master.gain.setTargetAtTime(this.muted ? 0 : 0.5, this.ctx.currentTime, 0.1); return this.muted }
  dispose() { this.ctx?.close() }
}
