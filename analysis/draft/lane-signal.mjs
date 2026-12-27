// Tests whether lane leads depend on the matchup beyond how each champion does overall.
// Usage: node analysis/draft/lane-signal.mjs <matches.jsonl> [chance-only runs] [patch]
import { readFileSync } from 'node:fs';
const text = readFileSync(process.argv[2], 'utf8'), R = Number(process.argv[3] ?? 200), PATCH = process.argv[4] ?? '16.24';
const ROLES = ['TOP','JUNGLE','MID','BOTTOM','SUPPORT'], obs = {};
for (const line of text.slice(0, text.lastIndexOf('\n')).split('\n')) {
  if (!line) continue; const { rows } = JSON.parse(line);
  if (rows.length !== 10 || rows[0].patch !== PATCH || rows[0].end - rows[0].start < 300000) continue;
  for (const role of ROLES) {
    const l = rows.filter(r => r.role === role).sort((x, y) => x.championId - y.championId);
    if (l.length !== 2) continue;
    for (const t of ['lead10','lead15']) for (const k of ['gold','cs','xp']) {
      const v = l[0][t]?.[k]; if (typeof v !== 'number') continue;
      (obs[`${role} ${t} ${k}`] ??= []).push({ a: l[0].championId, b: l[1].championId, v, w: l[0].won ? 1 : 0 });
    }
  }
}
function fit(o, y, n, A, B) { // y = s[a]-s[b], light ridge
  const s = new Float64Array(n), c = new Float64Array(n).fill(3);
  for (let i = 0; i < y.length; i++) { c[A[i]]++; c[B[i]]++; }
  const list = Array.from({ length: n }, () => []);
  for (let i = 0; i < y.length; i++) { list[A[i]].push(i); list[B[i]].push(~i); }
  for (let k = 0; k < 12; k++) for (let j = 0; j < n; j++) { let t = 0;
    for (const e of list[j]) t += e >= 0 ? y[e] + s[B[e]] : s[A[~e]] - y[~e]; s[j] = t / c[j]; }
  return s;
}
function tau(y, s, A, B, P, np) {
  const S = new Float64Array(np), Q = new Float64Array(np), N = new Float64Array(np); let rss = 0;
  for (let i = 0; i < y.length; i++) { const r = y[i] - s[A[i]] + s[B[i]]; S[P[i]] += r; Q[P[i]] += r*r; N[P[i]]++; rss += r*r; }
  let u = 0, d = 0; for (let p = 0; p < np; p++) { u += S[p]**2 - Q[p]; d += N[p]*(N[p]-1); }
  return { t2: u / d, s2: rss / y.length, S, N };
}
const rnd = (() => { let x = 12345; return () => (x = (x * 1103515245 + 12345) % 2147483648) / 2147483648; })();
const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
for (const [name, o] of Object.entries(obs)) {
  const id = new Map(), pid = new Map(), ix = (m, k) => { if (!m.has(k)) m.set(k, m.size); return m.get(k); };
  const A = o.map(x => ix(id, x.a)), B = o.map(x => ix(id, x.b)), P = o.map(x => ix(pid, x.a + '-' + x.b)), y = o.map(x => x.v);
  const s = fit(o, y, id.size, A, B), real = tau(y, s, A, B, P, pid.size);
  const fitted = y.map((_, i) => s[A[i]] - s[B[i]]), res = y.map((v, i) => v - fitted[i]), nul = [];
  // The chance model shuffles residuals between games and refits, keeping each champion's overall strength.
  for (let r = 0; r < R; r++) { const q = shuffle([...res]), z = q.map((v, i) => v * (rnd() < .5 ? -1 : 1) + fitted[i]); nul.push(tau(z, fit(o, z, id.size, A, B), A, B, P, pid.size).t2); }
  nul.sort((a, b) => a - b); const mean = nul.reduce((a, b) => a + b, 0) / R, t2 = Math.max(0, real.t2 - mean);
  // Five-fold check: does adding the shrunken pair effect predict unseen games better than champion strength alone?
  const fold = shuffle(y.map((_, i) => i % 5)); let e0 = 0, em = 0, ep = 0;
  for (let f = 0; f < 5; f++) { const tr = y.map((_, i) => i).filter(i => fold[i] !== f), a = tr.map(i => A[i]), b = tr.map(i => B[i]), p = tr.map(i => P[i]), yy = tr.map(i => y[i]);
    const sf = fit(o, yy, id.size, a, b), m = tau(yy, sf, a, b, p, pid.size), K = t2 ? m.s2 / t2 : Infinity;
    for (let i = 0; i < y.length; i++) if (fold[i] === f) { const g = sf[A[i]] - sf[B[i]]; e0 += y[i]**2; em += (y[i]-g)**2; ep += (y[i]-g-m.S[P[i]]/(m.N[P[i]]+K))**2; } }
  const K = t2 ? real.s2 / t2 : Infinity, n = [...real.N];
  console.log(name, JSON.stringify({ games: y.length, sd: Math.round(Math.sqrt(real.s2)), pairSd: +Math.sqrt(t2).toFixed(1), nullAtOrAbove: nul.filter(v => v >= real.t2).length + '/' + R,
    gamesForHalfTrust: Math.round(K), r2champ: +(100*(1-em/e0)).toFixed(2), r2pairGain: +(100*(em-ep)/e0).toFixed(3), pairs20: n.filter(v => v >= 20).length, pairs10: n.filter(v => v >= 10).length, champSd: Math.round(Math.sqrt(s.reduce((q, v) => q + v*v, 0) / s.length)) }));
}
