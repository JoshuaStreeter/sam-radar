/* Sounds for the Rotation Reel soundtrack. */

/** Short filtered noise tick — one flap settling. */
export function flapTick(c: BaseAudioContext, dest: AudioNode, at: number, gain = 0.09) {
  const len = Math.floor(c.sampleRate * 0.018);
  const buf = c.createBuffer(1, len, c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
  const src = c.createBufferSource();
  src.buffer = buf;
  const bp = c.createBiquadFilter();
  bp.type = "bandpass";
  bp.frequency.value = 2400 + Math.random() * 900;
  bp.Q.value = 1.4;
  const g = c.createGain();
  g.gain.value = gain;
  src.connect(bp).connect(g).connect(dest);
  src.start(at);
}

/** The two-tone cabin chime (high-low). */
export function chimeAt(c: BaseAudioContext, dest: AudioNode, at: number, gain = 0.22) {
  for (const [f, dt] of [[1318.5, 0], [987.8, 0.42]] as [number, number][]) {
    for (const h of [1, 2.01, 3.02]) {
      const o = c.createOscillator();
      o.type = "sine";
      o.frequency.value = f * h;
      const g = c.createGain();
      const t = at + dt;
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(gain / (h * h), t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 1.6);
      o.connect(g).connect(dest);
      o.start(t);
      o.stop(t + 1.7);
    }
  }
}
