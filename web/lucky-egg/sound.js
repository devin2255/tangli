// Short noise grains drive the shell transients. Water uses rising, damped bubble tones.
export function createAudio() {
  let ctx,
    gain,
    soundOn = true;
  const voices = new Set();
  function wake() {
    if (!soundOn || !window.AudioContext) return;
    if (!ctx) {
      try {
        ctx = new AudioContext();
      } catch {
        return;
      }
      gain = ctx.createGain();
      gain.gain.value = 0.71;
      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -12;
      gain.connect(compressor).connect(ctx.destination);
    }
    if (ctx.state === "suspended") ctx.resume().catch(() => {});
  }
  function stop() {
    for (const source of voices) source.stop();
    voices.clear();
  }
  function voice(source, wait, duration, vol, filter) {
    const start = ctx.currentTime + wait,
      channel = ctx.createGain();
    channel.gain.setValueAtTime(0.0001, start);
    channel.gain.exponentialRampToValueAtTime(vol, start + 0.002);
    channel.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    const last = filter ? source.connect(filter) : source;
    last.connect(channel).connect(gain);
    source.start(start);
    source.stop(start + duration + 0.01);
    voices.add(source);
    source.onended = () => voices.delete(source);
  }
  function ring(delay, hz, final, duration, volume) {
    const o = ctx.createOscillator();
    o.frequency.setValueAtTime(hz, ctx.currentTime + delay);
    o.frequency.exponentialRampToValueAtTime(final, ctx.currentTime + delay + duration * 0.6);
    voice(o, delay, duration, volume);
  }
  function noise(delay, hz, duration, volume) {
    const src = ctx.createBufferSource();
    const b = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * duration), ctx.sampleRate);
    const a = b.getChannelData(0);
    for (let i = 0; i < a.length; i++) a[i] = Math.random() * 2 - 1;
    src.buffer = b;
    const eq = ctx.createBiquadFilter();
    eq.type = "bandpass";
    eq.frequency.value = hz;
    eq.Q.value = 0.74;
    voice(src, delay, duration, volume, eq);
  }
  function play(kind, intensity = 1) {
    if (!ctx || !soundOn) return;
    if (kind === "pearl" || kind === "petal") {
      const n = [523.25, 587.33, 659.25, 783.99, 880, 1046.5, 1174.66][intensity % 7];
      if (kind === "pearl") {
        ring(0, 670 + n * 0.21, 135, 0.105, 0.43);
        ring(0.021, 220, n, 0.114, 0.16);
        noise(0.003, 2600, 0.041, 0.36);
        noise(0.041, 5400, 0.023, 0.19);
        ring(0.05, n, n, 0.49, 0.096);
        ring(0.051, n * 2, n * 2, 0.22, 0.034);
      } else {
        for (let i = 0; i < 9; i++) noise(0.011 * i, 2600 + i * 235, 0.022 + i * 0.004, 0.17);
        ring(0.016, n, n, 0.72, 0.066);
        ring(0.08, n * 1.52, n * 1.5, 0.56, 0.042);
      }
    }
    if (kind === "tap") {
      ring(0, 480, 285, 0.095, 0.135);
      ring(0.001, 1260, 925, 0.048, 0.045);
      noise(0, 3200, 0.031, 0.23);
    }
    if (kind === "crack" || kind === "burst") {
      const main = kind === "burst",
        length = main ? 0.28 : 0.08;
      const level = intensity * (main ? 0.98 : 0.7);
      noise(0, main ? 960 : 2160, 0.115, 0.51 * level);
      ring(0, main ? 254 : 724, 132, 0.069, 0.115 * level);
      for (let i = 0; i < (main ? 30 : 9); i++) {
        const t = Math.random() ** 1.65 * length;
        const freq = 1450 + Math.random() * 5100;
        noise(t, freq, 0.012 + Math.random() * 0.06, 0.42 * level * (1 - t * 0.8));
        if (i % 4 === 0) ring(t, freq * 0.62, freq * 0.54, 0.024, 0.063 * level);
      }
      if (main) for (let i = 0; i < 9; i++) noise(0.32 + Math.random() * 0.45, 2640, 0.038, 0.2);
    }
    if (kind === "drop" || kind === "splash") {
      const big = kind === "splash";
      noise(0.01, 1280, big ? 0.52 : 0.19, (big ? 0.31 : 0.15) * intensity);
      for (let i = 0; i < (big ? 16 : 4); i++) {
        const t = Math.random() * (big ? 0.35 : 0.12),
          freq = 260 + Math.random() * 970;
        ring(t, freq * 0.62, freq * 1.7, 0.07 + Math.random() * 0.087, 0.075 * intensity);
      }
      ring(0, big ? 158 : 344, big ? 425 : 791, 0.27, 0.2 * intensity);
    }
    if (kind === "bloom") {
      for (const [i, hz] of [659.25, 880, 1174.66].entries()) {
        ring(i * 0.139, hz, hz, 1.23, 0.047);
        ring(i * 0.139, hz * 2, hz * 2, 1.11, 0.017);
      }
    }
  }
  return {
    wake,
    stop,
    play,
    close() {
      stop();
      ctx?.close().catch(() => {});
    },
    toggle() {
      soundOn = !soundOn;
      if (!soundOn) stop();
      else {
        wake();
        play("drop", 0.48);
      }
      return soundOn;
    },
  };
}
