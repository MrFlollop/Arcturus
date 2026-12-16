// Publish-sound ideas for Arcturus, made live in the browser with Web Audio (no sound files).
// Round 2 (14 Dec): higher, two-beep, Sputnik-style radio blips with a little hiss and a light echo.
let ctx = null;
function audio() {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!ctx) ctx = new AC();
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}
// A shared echo: a soft reverb tail plus one or two distant repeats, like a signal coming back from far away.
function space(c, out, { wet = 0.45, delay = 0.32, feedback = 0.28, tail = 2.6, tone = 1400 } = {}) {
  const input = c.createGain();
  const dry = c.createGain(); dry.gain.value = 0.9;
  const len = Math.floor(c.sampleRate * tail), ir = c.createBuffer(2, len, c.sampleRate);
  for (let ch = 0; ch < 2; ch++) { const d = ir.getChannelData(ch); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3); }
  const rev = c.createConvolver(); rev.buffer = ir;
  const wg = c.createGain(); wg.gain.value = wet;
  const dl = c.createDelay(2); dl.delayTime.value = delay;
  const fb = c.createGain(); fb.gain.value = feedback;
  const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = tone;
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
// Radio hiss: filtered noise under the beeps, like a weak short-wave signal.
function hiss(c, dest, t, dur, { level = 0.05, f = 2600, q = 0.6, crackle = 0 } = {}) {
  const len = Math.floor(c.sampleRate * dur), buf = c.createBuffer(1, len, c.sampleRate), d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (crackle && Math.random() < crackle ? 6 : 1);
  const n = c.createBufferSource(); n.buffer = buf;
  const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = f; bp.Q.value = q;
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(level, t + 0.04);
  g.gain.setValueAtTime(level, t + dur - 0.12); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  n.connect(bp); bp.connect(g); g.connect(dest); n.start(t); n.stop(t + dur);
}
// A beep with a fast wobble in pitch, like a drifting radio signal.
function wobble(c, dest, t, { f = 1000, dur = 0.14, level = 0.3, depth = 14, rate = 28, type = 'sine', cutoff = 4000 } = {}) {
  const o = c.createOscillator(); o.type = type; o.frequency.setValueAtTime(f, t);
  const l = c.createOscillator(); l.frequency.value = rate; const lg = c.createGain(); lg.gain.value = depth; l.connect(lg); lg.connect(o.frequency);
  const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = cutoff;
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(level, t + 0.008);
  g.gain.setValueAtTime(level, t + dur * 0.75); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(lp); lp.connect(g); g.connect(dest); o.start(t); o.stop(t + dur + 0.05); l.start(t); l.stop(t + dur + 0.05);
}
// A bell-like chime: a clean tone with a quieter metallic partial, ringing out.
function chime(c, dest, t, { f = 1600, level = 0.3, decay = 0.9 } = {}) {
  [[1, 1], [2.76, 0.28], [5.4, 0.08]].forEach(([m, a]) => {
    const o = c.createOscillator(); o.type = 'sine'; o.frequency.value = f * m;
    const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(level * a, t + 0.006); g.gain.exponentialRampToValueAtTime(0.0001, t + decay / m);
    o.connect(g); g.connect(dest); o.start(t); o.stop(t + decay + 0.05);
  });
}
// A deep space swell: a low, slow tone that blooms and fades into a long reverb.
function swell(c, dest, t, { f = 98, level = 0.3, attack = 0.25, dur = 1.6, notes = [1] } = {}) {
  notes.forEach((m) => {
    const o = c.createOscillator(); o.type = 'sine'; o.frequency.value = f * m;
    const s2 = c.createOscillator(); s2.type = 'triangle'; s2.frequency.value = f * m * 1.003;
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 700;
    const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(level / notes.length, t + attack); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    const sg = c.createGain(); sg.gain.value = 0.35;
    o.connect(lp); s2.connect(sg); sg.connect(lp); lp.connect(g); g.connect(dest);
    o.start(t); s2.start(t); o.stop(t + dur + 0.05); s2.stop(t + dur + 0.05);
  });
}
function pips(c, d, t) { beep(c, d, t, { f: 1200, dur: 0.07, level: 0.45, cutoff: 5000 }); beep(c, d, t + 0.14, { f: 1200, dur: 0.07, level: 0.45, cutoff: 5000 }); }
const ROUND3 = [
  { id: 'p-land', name: 'Pips + landing', note: 'Your two pips, then a higher chime and a deep space tone blooming underneath with a long reverb. Signal received, all good.',
    play(c, out) { const d = space(c, out, { wet: 0.6, delay: 0.26, feedback: 0.25, tail: 3.6, tone: 2600 }); const t = c.currentTime + 0.05;
      pips(c, d, t); chime(c, d, t + 0.3, { f: 1800, level: 0.26 }); swell(c, d, t + 0.28, { f: 98, level: 0.42, dur: 2.0 }); } },
  { id: 'p-rise', name: 'Pips + rising chime', note: 'The pips, then a chime a step higher, with a lower, longer drone. A little more "complete" than the first.',
    play(c, out) { const d = space(c, out, { wet: 0.7, delay: 0.32, feedback: 0.3, tail: 4.2, tone: 2400 }); const t = c.currentTime + 0.05;
      pips(c, d, t); chime(c, d, t + 0.3, { f: 1600, level: 0.28, decay: 1.2 }); swell(c, d, t + 0.32, { f: 73.4, level: 0.4, attack: 0.4, dur: 2.6 }); } },
  { id: 'p-major', name: 'Pips + bright chord', note: 'The pips, a bright chime, and a warm two-note space chord under it. The most positive and "UI" of the three.',
    play(c, out) { const d = space(c, out, { wet: 0.6, delay: 0.28, feedback: 0.26, tail: 3.8, tone: 2800 }); const t = c.currentTime + 0.05;
      pips(c, d, t); chime(c, d, t + 0.29, { f: 1800, level: 0.24 }); chime(c, d, t + 0.36, { f: 2400, level: 0.12, decay: 0.7 }); swell(c, d, t + 0.3, { f: 110, level: 0.44, dur: 2.2, notes: [1, 1.5] }); } }
];
const SOUNDS = [
  { id: 'sputnik57', name: 'Sputnik 1957', note: 'Two bright, buzzy beeps over a little radio hiss. The closest to the real thing.',
    play(c, out) { const d = space(c, out, { wet: 0.25, delay: 0.2, feedback: 0.18, tail: 1.4, tone: 3000 }); const t = c.currentTime + 0.05;
      hiss(c, out, t - 0.02, 0.75, { level: 0.035 });
      beep(c, d, t, { f: 880, dur: 0.15, type: 'square', level: 0.3, cutoff: 2400 }); beep(c, d, t + 0.27, { f: 880, dur: 0.15, type: 'square', level: 0.3, cutoff: 2400 }); } },
  { id: 'shortwave', name: 'Short-wave', note: 'Two wavering beeps with crackle, like a signal drifting in and out.',
    play(c, out) { const d = space(c, out, { wet: 0.22, delay: 0.18, feedback: 0.16, tail: 1.2, tone: 3200 }); const t = c.currentTime + 0.05;
      hiss(c, out, t - 0.02, 0.7, { level: 0.04, f: 2200, crackle: 0.004 });
      wobble(c, d, t, { f: 1050, dur: 0.13, level: 0.38 }); wobble(c, d, t + 0.22, { f: 1050, dur: 0.13, level: 0.38 }); } },
  { id: 'ground', name: 'Ground station', note: 'Two clean, even beeps with a soft echo. Tidy and calm, the least retro.',
    play(c, out) { const d = space(c, out, { wet: 0.3, delay: 0.24, feedback: 0.2, tail: 1.6, tone: 2600 }); const t = c.currentTime + 0.05;
      beep(c, d, t, { f: 740, dur: 0.12, type: 'triangle', level: 0.45, cutoff: 3000 }); beep(c, d, t + 0.2, { f: 740, dur: 0.12, type: 'triangle', level: 0.45, cutoff: 3000 }); } },
  { id: 'bleepup', name: 'Bleep-bleep up', note: 'A beep and then a higher one, a cheerful "got it". The most celebratory.',
    play(c, out) { const d = space(c, out, { wet: 0.28, delay: 0.22, feedback: 0.2, tail: 1.5, tone: 3000 }); const t = c.currentTime + 0.05;
      hiss(c, out, t - 0.02, 0.6, { level: 0.025 });
      beep(c, d, t, { f: 660, dur: 0.11, type: 'square', level: 0.27, cutoff: 2200 }); beep(c, d, t + 0.17, { f: 990, dur: 0.16, type: 'square', level: 0.27, cutoff: 2600 }); } },
  { id: 'pips', name: 'Radio pips', note: 'Two very short, high pips, like a time signal. The quickest and most minimal.',
    play(c, out) { const d = space(c, out, { wet: 0.2, delay: 0.16, feedback: 0.15, tail: 1.0, tone: 3500 }); const t = c.currentTime + 0.05;
      beep(c, d, t, { f: 1200, dur: 0.07, level: 0.45, cutoff: 5000 }); beep(c, d, t + 0.14, { f: 1200, dur: 0.07, level: 0.45, cutoff: 5000 }); } }
];
const list = document.getElementById('list');
ROUND3.concat(SOUNDS.filter(x => x.id === 'pips')).forEach((s, i) => {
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
