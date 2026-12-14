// Publish-sound ideas for Arcturus, made live in the browser with Web Audio (no sound files).
// Each is a short, low, satellite-like "beep beep" with a little space echo.
let ctx = null;
function audio() {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!ctx) ctx = new AC();
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}
// A shared echo: a soft reverb tail plus one or two distant repeats, like a signal coming back from far away.
function space(c, out, { wet = 0.45, delay = 0.32, feedback = 0.28, tail = 2.6 } = {}) {
  const input = c.createGain();
  const dry = c.createGain(); dry.gain.value = 0.9;
  const len = Math.floor(c.sampleRate * tail), ir = c.createBuffer(2, len, c.sampleRate);
  for (let ch = 0; ch < 2; ch++) { const d = ir.getChannelData(ch); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3); }
  const rev = c.createConvolver(); rev.buffer = ir;
  const wg = c.createGain(); wg.gain.value = wet;
  const dl = c.createDelay(2); dl.delayTime.value = delay;
  const fb = c.createGain(); fb.gain.value = feedback;
  const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1400;
  input.connect(dry); dry.connect(out);
  input.connect(rev); rev.connect(wg); wg.connect(out);
  input.connect(dl); dl.connect(lp); lp.connect(fb); fb.connect(dl); lp.connect(wg);
  return input;
}
// One beep: a tone with a soft start and end, optionally a sub note underneath and a gentle wobble.
function beep(c, dest, t, { f = 220, dur = 0.12, type = 'sine', level = 0.35, sub = 0, glide = 0, cutoff = 2200 } = {}) {
  const g = c.createGain(), lp = c.createBiquadFilter();
  lp.type = 'lowpass'; lp.frequency.value = cutoff;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(level, t + 0.012);
  g.gain.setValueAtTime(level, t + dur * 0.7);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  const o = c.createOscillator(); o.type = type; o.frequency.setValueAtTime(f, t);
  if (glide) o.frequency.exponentialRampToValueAtTime(f * glide, t + dur);
  o.connect(lp); lp.connect(g); g.connect(dest); o.start(t); o.stop(t + dur + 0.05);
  if (sub) { const s = c.createOscillator(); s.type = 'sine'; s.frequency.setValueAtTime(f / 2, t); const sg = c.createGain(); sg.gain.value = sub; s.connect(sg); sg.connect(g); s.start(t); s.stop(t + dur + 0.05); }
}
const SOUNDS = [
  { id: 'deep', name: 'Deep beacon', note: 'Two low, round beeps with a long echo. The calmest of the five.',
    play(c, out) { const d = space(c, out, { wet: 0.55, delay: 0.42, feedback: 0.32 }); const t = c.currentTime + 0.05;
      beep(c, d, t, { f: 196, dur: 0.16, sub: 0.6, level: 0.42, cutoff: 900 }); beep(c, d, t + 0.26, { f: 196, dur: 0.16, sub: 0.6, level: 0.42, cutoff: 900 }); } },
  { id: 'sputnik', name: 'Old satellite', note: 'A buzzier, retro pulse, three quick beeps like early radio from orbit.',
    play(c, out) { const d = space(c, out, { wet: 0.35, delay: 0.3, feedback: 0.22 }); const t = c.currentTime + 0.05;
      [0, 0.22, 0.44].forEach(k => beep(c, d, t + k, { f: 147, dur: 0.11, type: 'square', level: 0.34, cutoff: 700, sub: 0.4 })); } },
  { id: 'uplink', name: 'Uplink confirmed', note: 'A low note then one a step higher, as if the signal was received. The most "done!" of the five.',
    play(c, out) { const d = space(c, out, { wet: 0.45, delay: 0.36, feedback: 0.26 }); const t = c.currentTime + 0.05;
      beep(c, d, t, { f: 165, dur: 0.15, sub: 0.5, level: 0.4, cutoff: 1100 }); beep(c, d, t + 0.22, { f: 247, dur: 0.22, sub: 0.5, level: 0.38, cutoff: 1300 }); } },
  { id: 'sonar', name: 'Deep-space ping', note: 'One soft, very deep ping with a falling echo, more sonar than beep.',
    play(c, out) { const d = space(c, out, { wet: 0.7, delay: 0.5, feedback: 0.38, tail: 3.4 }); const t = c.currentTime + 0.05;
      beep(c, d, t, { f: 110, dur: 0.5, sub: 0.7, level: 0.36, cutoff: 600, glide: 0.94 }); beep(c, d, t, { f: 880, dur: 0.08, level: 0.05, cutoff: 3000 }); } },
  { id: 'chirp', name: 'Telemetry chirp', note: 'Two short beeps that dip slightly in pitch, a little brighter and quicker than the others.',
    play(c, out) { const d = space(c, out, { wet: 0.4, delay: 0.28, feedback: 0.24 }); const t = c.currentTime + 0.05;
      beep(c, d, t, { f: 330, dur: 0.09, level: 0.5, glide: 0.85, sub: 0.35, cutoff: 1600 }); beep(c, d, t + 0.16, { f: 330, dur: 0.09, level: 0.5, glide: 0.85, sub: 0.35, cutoff: 1600 }); } }
];
const list = document.getElementById('list');
SOUNDS.forEach((s, i) => {
  const row = document.createElement('div'); row.className = 'snd';
  row.innerHTML = '<button class="play" type="button" aria-label="Play ' + s.name + '">▶</button><div><div class="tag">SOUND ' + (i + 1) + '</div><b>' + s.name + '</b><span>' + s.note + '</span></div>';
  row.querySelector('button').addEventListener('click', () => {
    const c = audio(); const out = c.createGain(); out.gain.value = 0.9; out.connect(c.destination);
    s.play(c, out);
    document.querySelectorAll('.snd.playing').forEach(x => x.classList.remove('playing'));
    row.classList.add('playing'); clearTimeout(row._t); row._t = setTimeout(() => row.classList.remove('playing'), 2200);
  });
  list.appendChild(row);
});
