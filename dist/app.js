'use strict';

/* ============================================================
   antifitna — Cédric contre Issa
   Données : Supabase si configuré (config.js), sinon localStorage.
   ============================================================ */

const CFG = window.ANTIFITNA_CONFIG || {};
const SUPABASE_CDN = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.min.js';
const LOCAL_KEY = 'antifitna-v4';
const SEEN_KEY = 'antifitna-lastseen';
const MIGRATED_KEY = 'antifitna-migrated';
const PL = {
  C: { name: 'Cédric', short: 'CÉD', cls: 'c' },
  I: { name: 'Issa', short: 'ISS', cls: 'i' }
};
const other = p => (p === 'C' ? 'I' : 'C');
const ROUTES = ['affiche', 'records', 'jeux', 'defis', 'coop', 'historique', 'saisons', 'fil'];
const SEASON_NAMES = ['Hiver', 'Printemps', 'Été', 'Automne'];
const DAY = 86400000;

/* ---------- Helpers ---------- */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nf = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 });
const reduceMotion = () => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const uid = () => (window.crypto && crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); }));
const pad2 = n => String(n).padStart(2, '0');
const localISO = d => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const today = () => localISO(new Date());
const addDays = (iso, n) => { const d = new Date(`${iso}T12:00:00`); d.setDate(d.getDate() + n); return localISO(d); };
const dLabel = iso => new Date(`${iso}T12:00:00`).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' });
const dShort = iso => new Date(`${iso}T12:00:00`).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short' });
const tsLabel = ts => new Date(ts).toLocaleString('fr-FR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
const pName = p => (p === 'duo' ? '<span class="p-duo">Le duo</span>' : `<span class="p-${PL[p].cls}">${PL[p].name}</span>`);
const safeUrl = u => { try { const x = new URL(u); return /^https?:$/.test(x.protocol) ? x.href : ''; } catch { return ''; } };
const plural = (n, w, wp) => `${n} ${n > 1 ? (wp || w + 's') : w}`;
function hash(str) { let h = 2166136261; for (const ch of String(str)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }
const pick = (list, seed) => list[hash(seed) % list.length];
const fill = (tpl, vars) => tpl.replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? '');

/* ---------- Valeurs (points, chrono) ---------- */
const better = (dir, a, b) => (dir === 'high' ? a > b : a < b);
function fmtTime(sec) {
  if (!Number.isFinite(sec)) return '—';
  const m = Math.floor(sec / 60), s = sec - m * 60;
  if (m === 0) return `${s.toFixed(2).replace('.', ',')} s`;
  return `${m}:${s.toFixed(2).padStart(5, '0').replace('.', ',')}`;
}
function fmtVal(v, g) {
  if (v == null || !Number.isFinite(Number(v))) return '—';
  if (g && g.direction === 'time') return fmtTime(Number(v));
  return nf.format(Number(v)) + (g && g.unit ? ` ${esc(g.unit)}` : '');
}
function parseVal(str, g) {
  const s = String(str ?? '').trim().replace(/\s/g, '').replace(',', '.');
  if (!s) return NaN;
  if (g && g.direction === 'time' && s.includes(':')) {
    const parts = s.split(':').map(Number);
    if (parts.some(n => !Number.isFinite(n) || n < 0)) return NaN;
    return parts.reduce((acc, n) => acc * 60 + n, 0);
  }
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
}
const valInput = (v, g) => (v == null ? '' : g && g.direction === 'time' ? fmtTime(v).replace(' s', '') : String(v).replace('.', ','));

/* ---------- Saisons (trimestres) ---------- */
function seasonKey(iso) { const y = +iso.slice(0, 4), m = +iso.slice(5, 7); return `${y}-${Math.floor((m - 1) / 3) + 1}`; }
function seasonInfo(key) {
  const [y, q] = key.split('-').map(Number);
  const start = localISO(new Date(y, (q - 1) * 3, 1));
  const end = localISO(new Date(y, q * 3, 0));
  return { key, y, q, name: `${SEASON_NAMES[q - 1]} ${y}`, start, end };
}
const daysUntil = iso => Math.ceil((new Date(`${iso}T23:59:59`).getTime() - Date.now()) / DAY);

/* ============================================================
   Stockage
   ============================================================ */
let items = [];
let mode = 'local';
let client = null;
let remoteError = '';
let legacyImported = 0;

const readLocal = () => { try { const v = JSON.parse(localStorage.getItem(LOCAL_KEY) || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };
const writeLocal = () => localStorage.setItem(LOCAL_KEY, JSON.stringify(items));
function upsertItem(row) { const i = items.findIndex(x => x.id === row.id); if (i >= 0) items[i] = row; else items.push(row); }
function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src; s.onload = resolve; s.onerror = () => reject(new Error('Impossible de charger le client Supabase'));
    document.head.appendChild(s);
  });
}

/* Reprise des parties de l'ancienne version (clé antifitna-matches-v3) :
   chaque jeu devient un duel au score, chaque partie un duel. */
const LEGACY_KEY = 'antifitna-matches-v3';
const LEGACY_DONE_KEY = 'antifitna-imported-v3';
function importLegacy() {
  if (localStorage.getItem(LEGACY_DONE_KEY)) return 0;
  let old;
  try { old = JSON.parse(localStorage.getItem(LEGACY_KEY) || '[]'); } catch { old = []; }
  if (!Array.isArray(old) || !old.length) return 0;
  const rows = readLocal();
  const games = new Map(rows.filter(r => r.kind === 'game').map(r => [String(r.data.name).trim().toLowerCase(), r]));
  const sorted = old.filter(m => m && m.game && /^\d{4}-\d{2}-\d{2}$/.test(m.date || '')).slice().sort((a, b) => a.date.localeCompare(b.date));
  let n = 0;
  sorted.forEach((m, idx) => {
    const c = Number(m.cedricScore), i = Number(m.issaScore);
    if (!Number.isFinite(c) || !Number.isFinite(i)) return;
    const ts = new Date(Date.parse(`${m.date}T12:00:00Z`) + idx).toISOString();
    const key = String(m.game).trim().toLowerCase();
    if (!games.has(key)) {
      const g = { id: uid(), kind: 'game', data: { name: String(m.game).trim(), url: '', type: 'duel', format: 'score', direction: 'high', unit: '' }, created_at: ts, updated_at: ts };
      games.set(key, g); rows.push(g);
    }
    rows.push({ id: uid(), kind: 'match', data: { gameId: games.get(key).id, date: m.date, c, i, comment: '' }, created_at: ts, updated_at: ts });
    n++;
  });
  localStorage.setItem(LOCAL_KEY, JSON.stringify(rows));
  localStorage.setItem(LEGACY_DONE_KEY, new Date().toISOString());
  return n;
}

const db = {
  async init() {
    try { legacyImported = importLegacy(); } catch (e) { console.error('Import ancienne version impossible', e); }
    if (CFG.supabaseUrl && CFG.supabaseAnonKey) {
      try {
        await loadScript(SUPABASE_CDN);
        client = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseAnonKey);
        const { data, error } = await client.from('items').select('*').order('created_at');
        if (error) throw error;
        items = data || [];
        mode = 'remote';
        client.channel('antifitna-items')
          .on('postgres_changes', { event: '*', schema: 'public', table: 'items' }, payload => {
            if (payload.eventType === 'DELETE') items = items.filter(x => x.id !== payload.old.id);
            else if (payload.new) upsertItem(payload.new);
            scheduleRender();
          })
          .subscribe();
        return;
      } catch (e) {
        console.error(e);
        remoteError = e.message || String(e);
      }
    }
    mode = 'local';
    items = readLocal();
    window.addEventListener('storage', e => { if (e.key === LOCAL_KEY) { items = readLocal(); scheduleRender(); } });
  },
  async add(kind, data) {
    const now = new Date().toISOString();
    const row = { id: uid(), kind, data, created_at: now, updated_at: now };
    if (mode === 'remote') {
      const { data: res, error } = await client.from('items').insert(row).select().single();
      if (error) throw error;
      upsertItem(res);
      return res;
    }
    items.push(row); writeLocal();
    return row;
  },
  async update(id, data) {
    const now = new Date().toISOString();
    if (mode === 'remote') {
      const { data: res, error } = await client.from('items').update({ data, updated_at: now }).eq('id', id).select().single();
      if (error) throw error;
      upsertItem(res);
      return res;
    }
    const row = items.find(x => x.id === id);
    if (row) { row.data = data; row.updated_at = now; writeLocal(); }
    return row;
  },
  async remove(ids) {
    if (!ids.length) return;
    if (mode === 'remote') {
      const { error } = await client.from('items').delete().in('id', ids);
      if (error) throw error;
    }
    const set = new Set(ids);
    items = items.filter(x => !set.has(x.id));
    if (mode === 'local') writeLocal();
  },
  async migrateLocal() {
    const rows = readLocal();
    if (!rows.length || mode !== 'remote') return 0;
    const { error } = await client.from('items').upsert(rows, { onConflict: 'id', ignoreDuplicates: true });
    if (error) throw error;
    rows.forEach(upsertItem);
    return rows.length;
  }
};

/* ============================================================
   Modèle dérivé
   ============================================================ */
const byTime = (a, b) => (a.date || '').localeCompare(b.date || '') || (a.created_at || '').localeCompare(b.created_at || '');
const flat = x => ({ ...x.data, id: x.id, kind: x.kind, created_at: x.created_at, updated_at: x.updated_at });

function matchWinner(m, g) {
  if (g.format === 'result') return m.result || 'D';
  const c = Number(m.c), i = Number(m.i);
  if (!Number.isFinite(c) || !Number.isFinite(i) || c === i) return 'D';
  if (g.format === 'rounds') return c > i ? 'C' : 'I';
  return better(g.direction, c, i) ? 'C' : 'I';
}

function buildModel() {
  const games = items.filter(x => x.kind === 'game').map(flat).sort((a, b) => a.name.localeCompare(b.name, 'fr'));
  const gameById = new Map(games.map(g => [g.id, g]));
  const of = kind => items.filter(x => x.kind === kind).map(flat);
  const matches = of('match').filter(m => gameById.has(m.gameId)).map(m => ({ ...m, winner: matchWinner(m, gameById.get(m.gameId)) })).sort(byTime);
  const coop = of('coop').filter(r => gameById.has(r.gameId)).sort(byTime);
  const challenges = of('challenge').filter(c => gameById.has(c.gameId)).sort(byTime);
  const chById = new Map(challenges.map(c => [c.id, c]));
  const attempts = of('attempt').filter(a => chById.has(a.challengeId)).sort(byTime);
  const M = { games, gameById, matches, coop, challenges, chById, attempts };
  M.chState = new Map(challenges.map(c => [c.id, challengeState(c, M)]));
  M.records = computeRecords(M);
  return M;
}

function challengeState(ch, M) {
  const g = M.gameById.get(ch.gameId);
  const at = M.attempts.filter(a => a.challengeId === ch.id);
  const to = other(ch.from);
  const beat = at.find(a => better(g.direction, a.score, ch.target));
  const best = at.reduce((b, a) => (b == null || better(g.direction, a.score, b.score) ? a : b), null);
  const left = daysUntil(ch.deadline);
  let status = 'open';
  if (beat) status = 'won';
  else if (left < 0) status = 'failed';
  return { status, attempts: at, best, beat, to, left };
}

/* Toutes les valeurs « record » d'un jeu, dans l'ordre chronologique */
function gameValues(M, g) {
  const out = [];
  if (g.type === 'duel' && g.format === 'score') {
    M.matches.filter(m => m.gameId === g.id).forEach(m => {
      ['C', 'I'].forEach(p => { const v = Number(m[p === 'C' ? 'c' : 'i']); if (Number.isFinite(v)) out.push({ v, who: p, date: m.date, created_at: m.created_at, src: m.id }); });
    });
  } else if (g.type === 'coop') {
    M.coop.filter(r => r.gameId === g.id).forEach(r => out.push({ v: Number(r.score), who: 'duo', date: r.date, created_at: r.created_at, src: r.id }));
  } else if (g.type === 'solo') {
    M.challenges.filter(c => c.gameId === g.id).forEach(c => out.push({ v: Number(c.target), who: c.from, date: c.date, created_at: c.created_at, src: c.id }));
    M.attempts.filter(a => M.chById.get(a.challengeId).gameId === g.id).forEach(a => out.push({ v: Number(a.score), who: other(M.chById.get(a.challengeId).from), date: a.date, created_at: a.created_at, src: a.id }));
  }
  return out.filter(x => Number.isFinite(x.v)).sort(byTime);
}

function computeRecords(M) {
  const map = new Map();
  M.games.forEach(g => {
    const vals = gameValues(M, g);
    let best = null; const progression = []; const broken = [];
    vals.forEach(x => {
      if (!best || better(g.direction, x.v, best.v)) {
        if (best) broken.push({ ...x, prev: best });
        best = x;
      }
      progression.push(best.v);
    });
    map.set(g.id, { best, progression, broken, count: vals.length });
  });
  return map;
}

function elo(list) {
  const r = { C: 1000, I: 1000 };
  const hist = [{ C: 1000, I: 1000 }];
  const delta = new Map();
  list.forEach(m => {
    const eC = 1 / (1 + 10 ** ((r.I - r.C) / 400));
    const s = m.winner === 'C' ? 1 : m.winner === 'I' ? 0 : 0.5;
    const d = Math.round(32 * (s - eC));
    r.C += d; r.I -= d;
    delta.set(m.id, d);
    hist.push({ C: r.C, I: r.I });
  });
  return { r, hist, delta };
}

function tally(list) {
  const t = { C: 0, I: 0, D: 0 };
  list.forEach(m => { t[m.winner]++; });
  return t;
}

function streaks(list) {
  let cur = { p: null, n: 0 };
  const best = { C: 0, I: 0 };
  list.forEach(m => {
    if (m.winner === 'D') { cur = { p: null, n: 0 }; return; }
    if (cur.p === m.winner) cur.n++; else cur = { p: m.winner, n: 1 };
    best[cur.p] = Math.max(best[cur.p], cur.n);
  });
  return { cur, best };
}

/* ---------- Chambrage ---------- */
const TAUNTS = {
  win: [
    '{l} a demandé une revanche. Refusée, pour son bien.',
    '{w} a joué. {l} a regardé.',
    '{l} va encore dire que c’était la manette.',
    '{l} accuse le lag. Le lag porte plainte pour diffamation.',
    'C’était pas un match, c’était un tutoriel offert par {w}.',
    '{l} cherche une excuse. Les recherches continuent.',
    '{w} n’a même pas transpiré. {l}, si.',
    '{l} est prié de rendre sa manette à l’accueil.',
    'On a retrouvé la dignité de {l}. Ah non, fausse alerte.',
    '{l} jouait les yeux fermés ? Ça expliquerait beaucoup.',
    '{w} remercie {l} pour sa généreuse participation.',
    '{l} a été vu en train de googler « comment jouer à {g} ».'
  ],
  draw: [
    'Match nul. Personne n’est content, c’est déjà ça.',
    'Égalité : vous avez été aussi nuls l’un que l’autre.',
    'Nul. Le jeu lui-même a refusé de choisir un perdant.'
  ],
  fanny: [
    '{l} termine à zéro. Fanny. On encadre.',
    'Zéro pointé pour {l}. Même pas un point de consolation.'
  ],
  record: [
    'Nouveau record de {w} sur {g}. {l} peut l’encadrer, il va le regarder longtemps.',
    '{w} vient de mettre la barre là où {l} ne la verra jamais.',
    'Record pulvérisé par {w}. {l} est officiellement dans le rétro.'
  ],
  recordDuo: [
    'Nouveau record du duo sur {g}. Ensemble, vous êtes presque bons.',
    'Record coop battu. Comme quoi, à deux on fait moins de bêtises.'
  ],
  streak: [
    '{w} enchaîne {n} victoires. {l} envisage une reconversion.',
    '{n} d’affilée pour {w}. À ce stade, {l} est un sparring-partner.',
    'Série de {n} pour {w}. {l} a déposé une main courante.'
  ],
  break: [
    '{w} met fin à la série de {l} ({n}). La fête est finie.',
    'Série de {l} stoppée à {n}. {w} a sorti le balai.'
  ],
  challenge: [
    'Avis de recherche lancé. {t} a jusqu’au {d} pour prouver qu’il sait jouer.',
    '{f} a posé {s}. {t}, c’est ton tour de pleurer.'
  ],
  chWon: [
    '{t} a pulvérisé le défi de {f}. Retour à l’envoyeur.',
    'Défi battu. {f} va devoir trouver un nouveau score à défendre.'
  ],
  chFail: [
    'Deadline passée. {t} n’a pas été à la hauteur, littéralement.',
    '{t} n’a pas battu {s}. Le défi gagne par abandon.',
    'Temps écoulé. {f} garde son trône, {t} garde ses excuses.'
  ],
  attempt: [
    'Tentative de {t} : {v}. Il manque {gap}. Et un peu de talent.',
    '{t} tente {v}. Pas encore. Ni bientôt, apparemment.',
    '{t} s’accroche : {v}. Le défi rigole encore.'
  ],
  coop: [
    'Session coop sur {g} : {v}. Le record ({r}) dort tranquille.',
    '{v} en duo sur {g}. Peut mieux faire, à deux.'
  ]
};

function buildFeed(M) {
  const ev = [];
  const push = e => ev.push(e);
  const g = id => M.gameById.get(id);

  // Duels, séries, remontadas (tous temps, ordre chronologique)
  let cur = { p: null, n: 0 };
  M.matches.forEach(m => {
    const game = g(m.gameId);
    const w = m.winner, l = w === 'D' ? null : other(w);
    const score = matchScoreLabel(m, game);
    if (w === 'D') {
      push({ ts: m.created_at, who: null, id: m.id, title: `Match nul sur ${esc(game.name)} (${score})`, taunt: pick(TAUNTS.draw, m.id), comment: m.comment });
    } else {
      const isFanny = game.format !== 'result' && (game.format === 'rounds' || game.direction === 'high') && Number(m[l === 'C' ? 'c' : 'i']) === 0;
      const vars = { w: PL[w].name, l: PL[l].name, g: game.name };
      push({ ts: m.created_at, who: w, id: m.id, title: `${pName(w)} bat ${pName(l)} sur ${esc(game.name)} (${score})`, taunt: fill(pick(isFanny ? TAUNTS.fanny : TAUNTS.win, m.id), vars), comment: m.comment });
    }
    if (w === 'D') { cur = { p: null, n: 0 }; return; }
    if (cur.p === w) cur.n++;
    else {
      if (cur.n >= 3) push({ ts: m.created_at, who: w, id: m.id + 'b', title: `${pName(w)} casse la série de ${pName(cur.p)}`, taunt: fill(pick(TAUNTS.break, m.id), { w: PL[w].name, l: PL[cur.p].name, n: cur.n }) });
      cur = { p: w, n: 1 };
    }
    if ([3, 5, 7, 10, 15, 20].includes(cur.n)) push({ ts: m.created_at, who: w, id: m.id + 's', title: `${pName(w)} : série de ${cur.n} victoires`, taunt: fill(pick(TAUNTS.streak, m.id + cur.n), { w: PL[w].name, l: PL[other(w)].name, n: cur.n }) });
  });

  // Records battus
  M.games.forEach(game => {
    const rec = M.records.get(game.id);
    rec.broken.forEach(x => {
      const vars = { w: x.who === 'duo' ? 'Le duo' : PL[x.who].name, l: x.who === 'duo' ? '' : PL[other(x.who)].name, g: game.name };
      push({ ts: x.created_at, who: x.who, id: x.src + 'r', record: true, title: `Record sur ${esc(game.name)} : ${fmtVal(x.v, game)} par ${pName(x.who)}`, taunt: fill(pick(x.who === 'duo' ? TAUNTS.recordDuo : TAUNTS.record, x.src), vars) });
    });
  });

  // Coop
  M.coop.forEach(r => {
    const game = g(r.gameId), rec = M.records.get(game.id);
    const isRecord = rec.broken.some(x => x.src === r.id);
    if (isRecord) return;
    push({ ts: r.created_at, who: 'duo', id: r.id, title: `Session coop sur ${esc(game.name)} : ${fmtVal(r.score, game)}`, taunt: fill(pick(TAUNTS.coop, r.id), { g: game.name, v: fmtVal(r.score, game), r: fmtVal(rec.best && rec.best.v, game) }), comment: r.comment });
  });

  // Défis
  M.challenges.forEach(ch => {
    const game = g(ch.gameId), st = M.chState.get(ch.id);
    const vars = { f: PL[ch.from].name, t: PL[st.to].name, s: fmtVal(ch.target, game), d: dShort(ch.deadline), g: game.name };
    push({ ts: ch.created_at, who: ch.from, id: ch.id, title: `${pName(ch.from)} défie ${pName(st.to)} : ${fmtVal(ch.target, game)} sur ${esc(game.name)}, avant le ${dShort(ch.deadline)}`, taunt: fill(pick(TAUNTS.challenge, ch.id), vars), comment: ch.comment });
    st.attempts.forEach(a => {
      if (st.beat && a.id === st.beat.id) {
        push({ ts: a.created_at, who: st.to, id: a.id, title: `Défi réussi : ${pName(st.to)} fait ${fmtVal(a.score, game)} sur ${esc(game.name)}`, taunt: fill(pick(TAUNTS.chWon, a.id), vars) });
      } else if (!st.beat || a.created_at < st.beat.created_at) {
        const gap = Math.abs(Number(ch.target) - Number(a.score));
        push({ ts: a.created_at, who: st.to, id: a.id, title: `Tentative de ${pName(st.to)} sur ${esc(game.name)} : ${fmtVal(a.score, game)}`, taunt: fill(pick(TAUNTS.attempt, a.id), { ...vars, v: fmtVal(a.score, game), gap: game.direction === 'time' ? fmtTime(gap) : nf.format(gap) }) });
      }
    });
    if (st.status === 'failed') {
      push({ ts: new Date(`${ch.deadline}T23:59:59`).toISOString(), who: ch.from, id: ch.id + 'f', title: `Défi raté : ${pName(st.to)} n’a pas battu ${fmtVal(ch.target, game)} sur ${esc(game.name)}`, taunt: fill(pick(TAUNTS.chFail, ch.id), vars) });
    }
  });

  return ev.sort((a, b) => b.ts.localeCompare(a.ts) || (b.record ? 1 : 0) - (a.record ? 1 : 0));
}

/* ---------- Trophées ---------- */
const TROPHIES = [
  { id: 'firstblood', icon: '1ER', name: 'Premier sang', desc: 'Première victoire d’une saison' },
  { id: 'streak5', icon: '×5', name: 'Rouleau compresseur', desc: '5 victoires d’affilée' },
  { id: 'remontada', icon: '↺', name: 'Remontada', desc: 'Casser une série adverse de 3 ou plus' },
  { id: 'fanny', icon: '0', name: 'Fanny', desc: 'Gagner en laissant l’autre à zéro' },
  { id: 'records', icon: '★', name: 'Recordman', desc: 'Records détenus en ce moment' },
  { id: 'hunter', icon: '◎', name: 'Chasseur de prime', desc: 'Défis réussis' },
  { id: 'executioner', icon: '⚑', name: 'Bourreau', desc: 'Défis lancés que l’autre a ratés' },
  { id: 'champion', icon: '♛', name: 'Champion de saison', desc: 'Saisons terminées en tête' }
];

function computeTrophies(M) {
  const t = { C: {}, I: {} };
  TROPHIES.forEach(x => { t.C[x.id] = 0; t.I[x.id] = 0; });
  const seen = new Set();
  let cur = { p: null, n: 0 };
  M.matches.forEach(m => {
    const w = m.winner;
    if (w === 'D') { cur = { p: null, n: 0 }; return; }
    const sk = seasonKey(m.date);
    if (!seen.has(sk)) { seen.add(sk); t[w].firstblood++; }
    const game = M.gameById.get(m.gameId), l = other(w);
    if (game.format !== 'result' && (game.format === 'rounds' || game.direction === 'high') && Number(m[l === 'C' ? 'c' : 'i']) === 0) t[w].fanny++;
    if (cur.p === w) cur.n++;
    else { if (cur.n >= 3) t[w].remontada++; cur = { p: w, n: 1 }; }
    if (cur.n === 5) t[w].streak5++;
  });
  M.records.forEach(rec => { if (rec.best && rec.best.who !== 'duo') t[rec.best.who].records++; });
  M.challenges.forEach(ch => {
    const st = M.chState.get(ch.id);
    if (st.status === 'won') t[st.to].hunter++;
    if (st.status === 'failed') t[ch.from].executioner++;
  });
  seasonsList(M).forEach(s => { if (s.finished && s.champion && s.champion !== 'D') t[s.champion].champion++; });
  return t;
}

function seasonsList(M) {
  const keys = new Set([seasonKey(today())]);
  M.matches.forEach(m => keys.add(seasonKey(m.date)));
  M.coop.forEach(r => keys.add(seasonKey(r.date)));
  M.challenges.forEach(c => keys.add(seasonKey(c.date)));
  const curKey = seasonKey(today());
  return [...keys].sort().reverse().map(key => {
    const info = seasonInfo(key);
    const list = M.matches.filter(m => seasonKey(m.date) === key);
    const E = elo(list), T = tally(list);
    let champion = null;
    if (list.length) {
      if (E.r.C !== E.r.I) champion = E.r.C > E.r.I ? 'C' : 'I';
      else champion = T.C === T.I ? 'D' : T.C > T.I ? 'C' : 'I';
    }
    return { ...info, list, E, T, champion, finished: key < curKey, current: key === curKey };
  });
}

/* ============================================================
   Rendu
   ============================================================ */
let M = null;
let route = 'affiche';
let histFilter = 'all';
let recGame = null;
let renderQueued = false;

function scheduleRender() {
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => { renderQueued = false; render(); });
}

function lastSeen() { return localStorage.getItem(SEEN_KEY) || ''; }

function render() {
  M = buildModel();
  const feed = buildFeed(M);
  const seen = lastSeen();
  const unseen = seen ? feed.filter(e => e.ts > seen && e.ts <= new Date().toISOString()).length : 0;
  const badge = $('#feedBadge');
  badge.hidden = !unseen || route === 'fil';
  badge.textContent = unseen > 99 ? '99+' : unseen;

  $$('[data-nav]').forEach(a => { if (a.dataset.nav === route) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
  const views = { affiche: viewAffiche, records: viewRecords, jeux: viewJeux, defis: viewDefis, coop: viewCoop, historique: viewHistorique, saisons: viewSaisons, fil: viewFil };
  $('#view').innerHTML = views[route](M, feed, seen);
  renderBanner();
  renderStatus();
  if (route === 'fil') localStorage.setItem(SEEN_KEY, new Date().toISOString());
}

function renderStatus() {
  $('#syncStatus').innerHTML = mode === 'remote'
    ? '<span class="sync-dot on"></span>En ligne · synchronisé avec Supabase'
    : '<span class="sync-dot"></span>Stockage local · ce navigateur uniquement';
}

function renderBanner() {
  const el = $('#banner');
  if (remoteError) {
    el.innerHTML = `<div class="banner warn"><span><strong>Supabase injoignable</strong> (${esc(remoteError)}). Les scores sont enregistrés dans ce navigateur seulement.</span></div>`;
    return;
  }
  const localRows = mode === 'remote' && !localStorage.getItem(MIGRATED_KEY) ? readLocal().length : 0;
  if (localRows) {
    el.innerHTML = `<div class="banner info"><span>${plural(localRows, 'entrée locale', 'entrées locales')} trouvée${localRows > 1 ? 's' : ''} dans ce navigateur.</span><span><button class="btn btn-small btn-ink" data-action="migrate">Envoyer vers Supabase</button> <button class="link-btn" data-action="skip-migrate">Ignorer</button></span></div>`;
    return;
  }
  el.innerHTML = '';
}

/* ---------- Petits composants ---------- */
function matchScoreLabel(m, g) {
  if (g.format === 'result') return m.winner === 'D' ? 'nul' : `victoire ${PL[m.winner].name}`;
  if (g.format === 'rounds') return `${m.c}–${m.i}${m.bestOf ? ` · BO${m.bestOf}` : ''}`;
  return `${fmtVal(m.c, g)} – ${fmtVal(m.i, g)}`;
}
const typeTag = g => (g.type === 'duel' ? '<span class="tag tag-duel">Duel</span>' : g.type === 'coop' ? '<span class="tag tag-coop">Coop</span>' : '<span class="tag tag-solo">Défi solo</span>');
const formatLabel = g => (g.type !== 'duel' ? '' : g.format === 'score' ? 'score' : g.format === 'rounds' ? 'manches' : 'victoire / défaite');
const dirLabel = g => (g.direction === 'time' ? 'chrono' : g.direction === 'low' ? 'plus bas = mieux' : 'plus haut = mieux');

function spark(values, cls = '') {
  if (values.length < 2) return '';
  const w = 200, h = 40, min = Math.min(...values), max = Math.max(...values), span = max - min || 1;
  const pts = values.map((v, i) => `${(i / (values.length - 1) * (w - 6) + 3).toFixed(1)},${(h - 4 - (v - min) / span * (h - 8)).toFixed(1)}`);
  const last = pts[pts.length - 1].split(',');
  return `<svg class="spark ${cls}" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true"><polyline points="${pts.join(' ')}" vector-effect="non-scaling-stroke"/><circle cx="${last[0]}" cy="${last[1]}" r="3.5"/></svg>`;
}

function eloChart(hist) {
  if (hist.length < 2) return '<div class="empty small"><p>La courbe ELO apparaît après le premier duel de la saison.</p></div>';
  const w = 600, h = 200, padL = 36, padR = 10, padT = 12, padB = 20;
  const all = hist.flatMap(x => [x.C, x.I]);
  const min = Math.min(...all) - 10, max = Math.max(...all) + 10, span = max - min;
  const X = i => padL + i / (hist.length - 1) * (w - padL - padR);
  const Y = v => padT + (1 - (v - min) / span) * (h - padT - padB);
  const line = p => hist.map((x, i) => `${X(i).toFixed(1)},${Y(x[p]).toFixed(1)}`).join(' ');
  const ticks = [min + 10, (min + max) / 2, max - 10].map(v => Math.round(v));
  return `<svg class="chart" viewBox="0 0 ${w} ${h}" role="img" aria-label="Évolution de l'ELO de la saison">
    ${ticks.map(t => `<line class="grid-line" x1="${padL}" x2="${w - padR}" y1="${Y(t)}" y2="${Y(t)}"/><text x="0" y="${Y(t) + 3}">${t}</text>`).join('')}
    <polyline class="line line-c" points="${line('C')}"/><polyline class="line line-i" points="${line('I')}"/>
    <text x="${padL}" y="${h - 4}">début</text><text x="${w - padR}" y="${h - 4}" text-anchor="end">${plural(hist.length - 1, 'duel')}</text>
  </svg><div class="legend"><span><i style="background:var(--red)"></i>Cédric</span><span><i style="background:var(--blue)"></i>Issa</span></div>`;
}

function formCells(list) {
  if (!list.length) return '<p class="muted">Aucun duel pour l’instant.</p>';
  return `<div class="form-row">${list.map(m => {
    const g = M.gameById.get(m.gameId);
    const cls = m.winner === 'C' ? 'c' : m.winner === 'I' ? 'i' : 'd';
    const label = m.winner === 'D' ? 'N' : PL[m.winner].short[0];
    return `<span class="form-cell ${cls}" title="${esc(g.name)} · ${esc(dShort(m.date))} · ${esc(matchScoreLabel(m, g))}">${label}</span>`;
  }).join('')}</div>`;
}

function feedItems(list, seen) {
  if (!list.length) return '<div class="empty small"><p>Rien pour l’instant. Le premier résultat lancera les hostilités.</p></div>';
  return list.map(e => `<div class="feed-item ${e.who ? (e.who === 'duo' ? 'duo' : PL[e.who].cls) : ''}${seen && e.ts > seen ? ' is-new' : ''}"><span class="bar"></span><div>
    <div class="feed-title">${e.title}</div>
    <div class="feed-taunt">${esc(e.taunt)}</div>
    ${e.comment ? `<div class="feed-taunt">« ${esc(e.comment)} »</div>` : ''}
    <div class="feed-meta">${esc(tsLabel(e.ts))}</div></div></div>`).join('');
}

function wantedCard(ch, mini = false) {
  const g = M.gameById.get(ch.gameId), st = M.chState.get(ch.id);
  const count = st.status === 'open' ? (st.left === 0 ? 'Dernier jour' : `J-${st.left}`) : '';
  const stamp = st.status === 'won' ? '<span class="stamp-static won">RÉUSSI</span>' : st.status === 'failed' ? '<span class="stamp-static failed">RATÉ</span>' : '';
  const bestTxt = st.best ? `Meilleure tentative : ${fmtVal(st.best.score, g)} · ${plural(st.attempts.length, 'essai')}` : 'Aucune tentative';
  return `<article class="wanted${mini ? ' mini' : ''}">
    <div class="w-head">Avis de recherche</div>
    <div class="w-sub">lancé par ${PL[ch.from].name} · ${esc(dShort(ch.date))}</div>
    <div class="w-who ${PL[st.to].cls}">${PL[st.to].name}</div>
    <div class="w-sub">doit battre</div>
    <div class="w-target">${fmtVal(ch.target, g)}</div>
    <div class="w-game">sur ${esc(g.name)} · avant le ${esc(dShort(ch.deadline))}</div>
    ${count ? `<span class="w-count${st.left <= 1 ? ' urgent' : ''}">${count}</span>` : ''}
    <div class="w-attempts">${bestTxt}</div>
    ${ch.comment ? `<div class="w-attempts">« ${esc(ch.comment)} »</div>` : ''}
    ${stamp}
    ${mini ? '' : `<div class="w-actions">
      ${st.status === 'open' ? `<button class="btn btn-small btn-ink" data-action="attempt" data-id="${ch.id}">Poster une tentative</button>` : ''}
      <button class="link-btn" data-action="edit" data-id="${ch.id}">Modifier</button>
      <button class="link-btn danger" data-action="del" data-id="${ch.id}">Supprimer</button>
    </div>
    ${st.attempts.length ? `<div class="rows" style="text-align:left;margin-top:6px">${st.attempts.slice().reverse().map(a => `<div class="row"><span class="row-meta">${esc(dShort(a.date))}</span><span class="row-value" style="font-size:20px">${fmtVal(a.score, g)}</span><div class="row-actions"><button class="link-btn" data-action="edit" data-id="${a.id}">Modifier</button><button class="link-btn danger" data-action="del" data-id="${a.id}">Supprimer</button></div></div>`).join('')}</div>` : ''}`}
  </article>`;
}

/* ---------- Vue : Affiche ---------- */
function viewAffiche(M, feed, seen) {
  if (!M.games.length) {
    return `<section class="poster">
      <div class="poster-top"><span>Saison ${esc(seasonInfo(seasonKey(today())).name)}</span><span>Épisode 00</span></div>
      <div class="poster-fight"><div class="fighter c"><h2>CÉDRIC</h2></div><div class="poster-vs"><span class="vs-word">contre</span></div><div class="fighter i"><h2>ISSA</h2></div></div>
      <div class="sticker">Le ring est vide. Créez votre premier jeu et que le meilleur gagne (spoiler : ce sera pas Issa).</div>
      <p style="margin-top:22px"><button class="btn btn-red" data-action="new-game">+ Créer un jeu</button></p>
    </section>`;
  }
  const S = seasonInfo(seasonKey(today()));
  const sm = M.matches.filter(m => seasonKey(m.date) === S.key);
  const E = elo(sm), T = tally(sm), ST = streaks(sm);
  const last = sm[sm.length - 1];
  const d = last ? E.delta.get(last.id) : 0;
  const deltaTxt = p => {
    if (!last || !d) return '';
    const v = p === 'C' ? d : -d;
    return ` <span class="${v > 0 ? 'delta-up' : 'delta-down'}">${v > 0 ? '+' : ''}${v}</span>`;
  };
  const totalW = T.C + T.I;
  const pctC = totalW ? T.C / totalW * 100 : 50;
  const lead = E.r.C === E.r.I ? 'Égalité parfaite' : `${PL[E.r.C > E.r.I ? 'C' : 'I'].name} mène`;
  const sticker = feed[0];
  const allST = streaks(M.matches);
  const open = M.challenges.filter(c => M.chState.get(c.id).status === 'open');
  const recCount = { C: 0, I: 0 };
  M.records.forEach(r => { if (r.best && r.best.who !== 'duo') recCount[r.best.who]++; });
  const recRows = M.games.map(g => ({ g, r: M.records.get(g.id) })).filter(x => x.r.best);

  return `<section class="poster">
    <div class="poster-top"><span>Saison ${esc(S.name)}</span><span>Épisode ${pad2(sm.length)}</span><span>${daysUntil(S.end) <= 0 ? 'Dernier jour' : `Fin dans ${plural(daysUntil(S.end), 'jour')}`}</span></div>
    <div class="poster-fight">
      <div class="fighter c"><span class="corner">COIN ROUGE</span><h2>CÉDRIC</h2><div class="elo">${E.r.C}</div><div class="elo-label">ELO${deltaTxt('C')}</div></div>
      <div class="poster-vs"><span class="vs-word">contre</span><div class="tally">${T.C}–${T.D}–${T.I}</div><small>V · N · V</small></div>
      <div class="fighter i"><span class="corner">COIN BLEU</span><h2>ISSA</h2><div class="elo">${E.r.I}</div><div class="elo-label">${deltaTxt('I')} ELO</div></div>
    </div>
    <div class="tug" aria-hidden="true"><span style="width:${pctC}%"></span></div>
    <div class="tug-legend"><span>${plural(T.C, 'victoire')}</span><span>${esc(lead)}</span><span>${plural(T.I, 'victoire')}</span></div>
    ${sticker ? `<div class="sticker">${esc(sticker.taunt)}<small>${sticker.title.replace(/<[^>]+>/g, '')}</small></div>` : '<div class="sticker">Aucun résultat cette saison. Les excuses sont encore toutes disponibles.</div>'}
  </section>
  <div class="strip">
    <div><div class="label">Série en cours</div><div class="value">${allST.cur.n ? `<span class="${PL[allST.cur.p].cls}">${PL[allST.cur.p].name} ×${allST.cur.n}</span>` : '—'}</div><div class="sub">tous jeux confondus</div></div>
    <div><div class="label">Meilleure série · saison</div><div class="value"><span class="c">${ST.best.C}</span> / <span class="i">${ST.best.I}</span></div><div class="sub">Cédric / Issa</div></div>
    <div><div class="label">Défis en cours</div><div class="value">${open.length}</div><div class="sub">${open.length ? `prochaine deadline ${esc(dShort(open.map(c => c.deadline).sort()[0]))}` : 'personne n’ose ?'}</div></div>
    <div><div class="label">Records détenus</div><div class="value"><span class="c">${recCount.C}</span> / <span class="i">${recCount.I}</span></div><div class="sub">Cédric / Issa</div></div>
  </div>

  <div class="grid grid-2" style="margin-top:20px">
    <section class="box"><div class="box-head"><h3>ELO de la saison</h3><span class="tag">${plural(sm.length, 'duel')}</span></div>${eloChart(E.hist)}</section>
    <section class="box"><div class="box-head"><h3>Forme récente</h3><span class="tag">10 derniers</span></div>${formCells(M.matches.slice(-10))}
      <div style="margin-top:16px"><div class="box-head"><h3 style="font-size:22px">Défis en cours</h3><a class="link-btn" href="#defis">Tous les défis</a></div>
      ${open.length ? `<div class="grid grid-2">${open.slice(0, 2).map(c => wantedCard(c, true)).join('')}</div>` : `<div class="empty small"><p>Aucun défi. <button class="link-btn" data-action="new-challenge">Lancer un défi</button></p></div>`}</div>
    </section>
  </div>

  <div class="grid grid-2" style="margin-top:16px">
    <section class="box"><div class="box-head"><h3>Records</h3><a class="link-btn" href="#records">Stats et évolution</a></div>
      ${recRows.length ? `<div class="rows">${recRows.map(({ g, r }) => `<div class="row"><div><div class="row-title">${esc(g.name)} ${typeTag(g)}</div><div class="row-meta">${pName(r.best.who)} · ${esc(dShort(r.best.date))}</div></div><div class="row-value">${fmtVal(r.best.v, g)}</div></div>`).join('')}</div>` : '<div class="empty small"><p>Les records apparaissent dès qu’un score est saisi.</p></div>'}
    </section>
    <section class="box"><div class="box-head"><h3>Fil d’activité</h3><a class="link-btn" href="#fil">Tout voir</a></div>${feedItems(feed.slice(0, 5), seen)}</section>
  </div>`;
}

/* ---------- Vue : Records ---------- */
const WHO_COLOR = { C: 'var(--red)', I: 'var(--blue)', duo: 'var(--green)' };
const WHO_NAME = { C: 'Cédric', I: 'Issa', duo: 'Le duo' };

/* Graphique d'évolution : un point par score, une ligne par joueur,
   la ligne pointillée suit le record. « Mieux » est toujours en haut. */
function evoChart(vals, g, big = false) {
  if (vals.length < 2) return `<div class="empty small"><p>Il faut au moins deux scores pour tracer l’évolution.</p></div>`;
  const w = 640, h = big ? 280 : 150, padL = big ? 64 : 8, padR = 12, padT = 14, padB = big ? 26 : 8;
  const vs = vals.map(x => x.v);
  let min = Math.min(...vs), max = Math.max(...vs);
  if (min === max) { min -= 1; max += 1; }
  const span = max - min, lo = min - span * 0.08, hi = max + span * 0.08;
  const up = g.direction === 'high';
  // Les deux scores d'un même duel partagent la même abscisse.
  const slotOf = new Map();
  vals.forEach(x => { const k = `${x.date}|${x.created_at}`; if (!slotOf.has(k)) slotOf.set(k, slotOf.size); });
  const slots = Math.max(slotOf.size - 1, 1);
  const X = i => padL + slotOf.get(`${vals[i].date}|${vals[i].created_at}`) / slots * (w - padL - padR);
  const Y = v => { const t = (v - lo) / (hi - lo); return padT + (up ? 1 - t : t) * (h - padT - padB); };
  const who = [...new Set(vals.map(x => x.who))];
  let best = null;
  const step = vals.map((x, i) => { if (best == null || better(g.direction, x.v, best)) best = x.v; return `${X(i).toFixed(1)},${Y(best).toFixed(1)}`; }).join(' ');
  const series = who.map(p => {
    const pts = vals.map((x, i) => (x.who === p ? [X(i), Y(x.v), x] : null)).filter(Boolean);
    return `${pts.length > 1 ? `<polyline class="line" style="stroke:${WHO_COLOR[p]}" points="${pts.map(q => `${q[0].toFixed(1)},${q[1].toFixed(1)}`).join(' ')}"/>` : ''}
      ${pts.map(q => `<circle cx="${q[0].toFixed(1)}" cy="${q[1].toFixed(1)}" r="${big ? 5 : 3.5}" style="fill:${WHO_COLOR[p]}"><title>${esc(WHO_NAME[p])} · ${esc(dShort(q[2].date))} · ${esc(fmtVal(q[2].v, g).replace(/<[^>]+>/g, ''))}</title></circle>`).join('')}`;
  }).join('');
  const ticks = big ? [lo + (hi - lo) * 0.1, (lo + hi) / 2, hi - (hi - lo) * 0.1] : [];
  const tickLabel = v => (g.direction === 'time' ? fmtTime(v) : nf.format(Math.round(v)));
  return `<svg class="chart" viewBox="0 0 ${w} ${h}" role="img" aria-label="Évolution des scores sur ${esc(g.name)}">
    ${ticks.map(t => `<line class="grid-line" x1="${padL}" x2="${w - padR}" y1="${Y(t)}" y2="${Y(t)}"/><text x="${padL - 6}" y="${Y(t) + 3}" text-anchor="end">${esc(tickLabel(t))}</text>`).join('')}
    <polyline class="record-step" points="${step}"/>
    ${series}
    ${big ? `<text x="${padL}" y="${h - 6}">${esc(dShort(vals[0].date))}</text><text x="${w - padR}" y="${h - 6}" text-anchor="end">${esc(dShort(vals[vals.length - 1].date))}</text>` : ''}
  </svg>
  <div class="legend">${who.map(p => `<span><i style="background:${WHO_COLOR[p]}"></i>${WHO_NAME[p]}</span>`).join('')}<span><i class="dash"></i>Record</span>${big ? `<span>↑ ${g.direction === 'high' ? 'plus haut' : g.direction === 'time' ? 'plus rapide' : 'plus bas'} = mieux</span>` : ''}</div>`;
}

function personalBests(vals, g) {
  const pb = {};
  vals.forEach(x => { if (!pb[x.who] || better(g.direction, x.v, pb[x.who].v)) pb[x.who] = x; });
  return pb;
}

function viewRecords(M) {
  const head = `<div class="page-head"><div><p class="kicker">Le tableau d’honneur</p><h1>Les records</h1><p class="lead">Vos meilleurs scores sur chaque jeu, et comment ils ont évolué.</p></div><button class="btn btn-red" data-action="add">+ Résultat</button></div>`;
  const list = M.games.map(g => ({ g, vals: gameValues(M, g), rec: M.records.get(g.id) })).filter(x => x.vals.length);
  if (!list.length) return head + '<div class="empty"><h3>Aucun record</h3><p>Les records apparaissent dès qu’un score est saisi : duel au score, session coop ou défi solo.</p><button class="btn btn-ink" data-action="add">+ Résultat</button></div>';
  if (!recGame || !list.some(x => x.g.id === recGame)) recGame = list.slice().sort((a, b) => b.vals[b.vals.length - 1].created_at.localeCompare(a.vals[a.vals.length - 1].created_at))[0].g.id;
  const sel = list.find(x => x.g.id === recGame);
  const { g, vals, rec } = sel;
  const pb = personalBests(vals, g);
  const held = { C: 0, I: 0 };
  list.forEach(x => { if (x.rec.best && x.rec.best.who !== 'duo') held[x.rec.best.who]++; });
  const first = vals[0];
  const gain = rec.best && first ? Math.abs(rec.best.v - first.v) : 0;
  const pbBox = p => (pb[p] ? `<div><div class="label">Perso · ${WHO_NAME[p]}</div><div class="value" style="color:${WHO_COLOR[p]}">${fmtVal(pb[p].v, g)}</div><div class="sub">${esc(dShort(pb[p].date))}</div></div>` : '');
  const history = [];
  vals.forEach(x => { if (!history.length || better(g.direction, x.v, history[history.length - 1].v)) history.push(x); });
  history.reverse();
  return head + `
  <div class="strip" style="border-top:var(--rule)">
    <div><div class="label">Records détenus</div><div class="value"><span class="c">${held.C}</span> / <span class="i">${held.I}</span></div><div class="sub">Cédric / Issa</div></div>
    <div><div class="label">Jeux avec un record</div><div class="value">${list.length}</div><div class="sub">${plural(list.reduce((n, x) => n + x.vals.length, 0), 'score enregistré', 'scores enregistrés')}</div></div>
    <div><div class="label">Records battus</div><div class="value">${list.reduce((n, x) => n + x.rec.broken.length, 0)}</div><div class="sub">tous jeux confondus</div></div>
  </div>
  <div class="chips" style="margin-top:20px">${list.map(x => `<button class="chip" data-rec="${x.g.id}" aria-pressed="${x.g.id === recGame}">${esc(x.g.name)}</button>`).join('')}</div>
  <section class="box rec-detail">
    <div class="box-head"><h3 style="font-size:40px">${esc(g.name)}</h3><span>${typeTag(g)} <span class="tag">${esc(dirLabel(g))}</span></span></div>
    <div class="rec-top">
      <div><div class="label">Record</div><div class="rec-big" style="color:${WHO_COLOR[rec.best.who]}">${fmtVal(rec.best.v, g)}</div><div class="sub">${pName(rec.best.who)} · ${esc(dLabel(rec.best.date))}</div></div>
      ${pbBox('C')}${pbBox('I')}
      <div><div class="label">Progression</div><div class="value">${g.direction === 'time' ? fmtTime(gain) : nf.format(gain)}</div><div class="sub">depuis le premier score · ${plural(rec.broken.length, 'record battu', 'records battus')}</div></div>
    </div>
    ${evoChart(vals, g, true)}
    <div class="box-head" style="margin-top:18px"><h3 style="font-size:24px">Historique du record</h3></div>
    <div class="rows">${history.map((x, i) => `<div class="row"><div><div class="row-title">${pName(x.who)}${i === 0 ? ' <span class="tag tag-fill">actuel</span>' : ''}</div><div class="row-meta">${esc(dLabel(x.date))}</div></div><div class="row-value" style="color:${WHO_COLOR[x.who]}">${fmtVal(x.v, g)}</div></div>`).join('')}</div>
  </section>
  <div class="section-title"><h2>Tous les jeux</h2><span class="tag">${list.length}</span></div>
  <div class="grid grid-3">${list.map(x => {
    const p = personalBests(x.vals, x.g);
    return `<button class="box rec-card${x.g.id === recGame ? ' is-on' : ''}" data-rec="${x.g.id}" type="button">
      <div class="box-head"><h3>${esc(x.g.name)}</h3>${typeTag(x.g)}</div>
      <div class="gc-record" style="border-top:0;padding-top:0"><div><div class="label">Record · ${WHO_NAME[x.rec.best.who]}</div><div class="big" style="color:${WHO_COLOR[x.rec.best.who]}">${fmtVal(x.rec.best.v, x.g)}</div></div>
      ${x.g.type !== 'coop' ? `<div style="text-align:right"><div class="label">Perso</div><div class="row-meta"><span class="c">${p.C ? fmtVal(p.C.v, x.g) : '—'}</span> · <span class="i">${p.I ? fmtVal(p.I.v, x.g) : '—'}</span></div></div>` : ''}</div>
      ${evoChart(x.vals, x.g, false)}
    </button>`;
  }).join('')}</div>`;
}

/* ---------- Vue : Jeux ---------- */
function gameCard(g) {
  const rec = M.records.get(g.id);
  const url = safeUrl(g.url);
  let body = '';
  if (g.type === 'duel') {
    const list = M.matches.filter(m => m.gameId === g.id);
    const T = tally(list), n = list.length || 1;
    const sk = seasonKey(today());
    const E = elo(list.filter(m => seasonKey(m.date) === sk));
    body = `<div class="gc-split"><span class="s-c" style="width:${T.C / n * 100}%"></span><span class="s-d" style="width:${T.D / n * 100}%"></span><span class="s-i" style="width:${T.I / n * 100}%"></span></div>
      <div class="gc-legend"><span class="c">Cédric ${T.C}</span><span>${T.D} nul${T.D > 1 ? 's' : ''}</span><span class="i">${T.I} Issa</span></div>
      <div class="gc-record"><div><div class="label">ELO saison</div><div class="big"><span class="c">${E.r.C}</span> <span style="font-size:22px">/</span> <span class="i">${E.r.I}</span></div></div>
      ${g.format === 'score' && rec.best ? `<div style="text-align:right"><div class="label">Record · ${PL[rec.best.who].name}</div><div class="big">${fmtVal(rec.best.v, g)}</div></div>` : `<div style="text-align:right"><div class="label">Duels</div><div class="big">${list.length}</div></div>`}</div>
      ${g.format === 'score' ? spark(rec.progression) : ''}`;
  } else if (g.type === 'coop') {
    const list = M.coop.filter(r => r.gameId === g.id);
    body = `<div class="gc-record"><div><div class="label">Record du duo</div><div class="big">${rec.best ? fmtVal(rec.best.v, g) : '—'}</div></div><div style="text-align:right"><div class="label">Sessions</div><div class="big">${list.length}</div></div></div>${spark(rec.progression, 'coop')}`;
  } else {
    const chs = M.challenges.filter(c => c.gameId === g.id);
    const open = chs.filter(c => M.chState.get(c.id).status === 'open').length;
    body = `<div class="gc-record"><div><div class="label">Record${rec.best ? ` · ${PL[rec.best.who].name}` : ''}</div><div class="big">${rec.best ? fmtVal(rec.best.v, g) : '—'}</div></div><div style="text-align:right"><div class="label">Défis</div><div class="big">${chs.length}${open ? ` <span style="font-size:18px">(${open} en cours)</span>` : ''}</div></div></div>${spark(rec.progression)}`;
  }
  return `<article class="box game-card">
    <div class="gc-top"><div>${typeTag(g)} <span class="tag">${esc(g.type === 'duel' ? formatLabel(g) : dirLabel(g))}</span><h3>${esc(g.name)}</h3></div></div>
    ${url ? `<a class="gc-link" href="${esc(url)}" target="_blank" rel="noopener noreferrer">Ouvrir le jeu ↗</a>` : ''}
    ${body}
    <div class="gc-actions">
      <button class="btn btn-small btn-ink" data-action="entry" data-id="${g.id}">${g.type === 'solo' ? '+ Défi / tentative' : g.type === 'coop' ? '+ Session' : '+ Résultat'}</button>
      <button class="link-btn" data-action="edit" data-id="${g.id}">Modifier</button>
      <button class="link-btn danger" data-action="del" data-id="${g.id}">Supprimer</button>
    </div>
  </article>`;
}

function viewJeux(M) {
  const head = `<div class="page-head"><div><p class="kicker">La carte du tournoi</p><h1>Les jeux</h1><p class="lead">Chaque jeu a sa fiche : duel, coop ou défi solo, et sa règle de record.</p></div><button class="btn btn-red" data-action="new-game">+ Nouveau jeu</button></div>`;
  if (!M.games.length) return head + '<div class="empty"><h3>Aucun jeu</h3><p>Ajoutez un jeu web, un jeu de console, une partie de cartes… n’importe quoi où l’un peut humilier l’autre.</p><button class="btn btn-ink" data-action="new-game">+ Créer un jeu</button></div>';
  const groups = [['duel', 'Duels'], ['coop', 'Coop'], ['solo', 'Défis solo']];
  return head + groups.map(([t, label]) => {
    const list = M.games.filter(g => g.type === t);
    if (!list.length) return '';
    return `<div class="section-title"><h2>${label}</h2><span class="tag">${list.length}</span></div><div class="grid grid-3">${list.map(gameCard).join('')}</div>`;
  }).join('');
}

/* ---------- Vue : Défis ---------- */
function viewDefis(M) {
  const head = `<div class="page-head"><div><p class="kicker">Avis de recherche</p><h1>Les défis</h1><p class="lead">Un score à battre, une deadline. Chacun joue de son côté, l’app tranche.</p></div><button class="btn btn-red" data-action="new-challenge">+ Lancer un défi</button></div>`;
  if (!M.challenges.length) return head + '<div class="empty"><h3>Aucun défi</h3><p>Posez un score sur un jeu solo (2048, un jeu de réflexes, un chrono…) et donnez une deadline à l’autre pour le battre.</p><button class="btn btn-ink" data-action="new-challenge">+ Lancer un défi</button></div>';
  const open = M.challenges.filter(c => M.chState.get(c.id).status === 'open').sort((a, b) => a.deadline.localeCompare(b.deadline));
  const done = M.challenges.filter(c => M.chState.get(c.id).status !== 'open').slice().reverse();
  return head
    + `<div class="section-title"><h2>En cours</h2><span class="tag">${open.length}</span></div>`
    + (open.length ? `<div class="grid grid-3">${open.map(c => wantedCard(c)).join('')}</div>` : '<div class="empty small"><p>Aucun défi en cours.</p></div>')
    + (done.length ? `<div class="section-title"><h2>Terminés</h2><span class="tag">${done.length}</span></div><div class="grid grid-3">${done.map(c => wantedCard(c)).join('')}</div>` : '');
}

/* ---------- Vue : Coop ---------- */
function viewCoop(M) {
  const head = `<div class="page-head"><div><p class="kicker">Même équipe, pour une fois</p><h1>Records coop</h1><p class="lead">Les jeux où vous jouez ensemble pour battre un record commun.</p></div><button class="btn btn-red" data-action="new-coop">+ Session coop</button></div>`;
  const games = M.games.filter(g => g.type === 'coop');
  if (!games.length) return head + '<div class="empty"><h3>Aucun jeu coop</h3><p>Créez un jeu de type « Coop » : vague maximale, chrono en duo, score d’équipe…</p><button class="btn btn-ink" data-action="new-game" data-type="coop">+ Créer un jeu coop</button></div>';
  return head + `<div class="grid grid-2">${games.map(g => {
    const rec = M.records.get(g.id);
    const runs = M.coop.filter(r => r.gameId === g.id).slice().reverse();
    return `<section class="box">
      <div class="box-head"><h3>${esc(g.name)}</h3><span class="tag tag-coop">${esc(dirLabel(g))}</span></div>
      <div class="gc-record" style="border-top:0;padding-top:0"><div><div class="label">Record du duo</div><div class="big" style="font-size:56px">${rec.best ? fmtVal(rec.best.v, g) : '—'}</div>${rec.best ? `<div class="row-meta">${esc(dLabel(rec.best.date))}</div>` : ''}</div><button class="btn btn-small btn-ink" data-action="entry" data-id="${g.id}">+ Session</button></div>
      ${spark(rec.progression, 'coop')}
      <div class="rows" style="margin-top:10px">${runs.length ? runs.slice(0, 8).map(r => `<div class="row"><div><div class="row-title">${fmtVal(r.score, g)}${rec.best && rec.best.src === r.id ? ' <span class="tag tag-coop">record</span>' : ''}</div><div class="row-meta">${esc(dLabel(r.date))}</div></div><div class="row-actions" style="grid-column:auto;justify-content:flex-end"><button class="link-btn" data-action="edit" data-id="${r.id}">Modifier</button><button class="link-btn danger" data-action="del" data-id="${r.id}">Supprimer</button></div>${r.comment ? `<div class="row-sub">« ${esc(r.comment)} »</div>` : ''}</div>`).join('') : '<p class="muted">Aucune session.</p>'}</div>
    </section>`;
  }).join('')}</div>`;
}

/* ---------- Vue : Historique ---------- */
function viewHistorique(M) {
  const rows = [];
  M.matches.forEach(m => rows.push({ type: 'duel', x: m }));
  M.coop.forEach(r => rows.push({ type: 'coop', x: r }));
  M.challenges.forEach(c => rows.push({ type: 'defi', x: c }));
  M.attempts.forEach(a => rows.push({ type: 'defi', x: a }));
  rows.sort((a, b) => byTime(b.x, a.x));
  const list = rows.filter(r => histFilter === 'all' || r.type === histFilter);
  const chip = (id, label) => `<button class="chip" data-filter="${id}" aria-pressed="${histFilter === id}">${label}</button>`;
  const head = `<div class="page-head"><div><p class="kicker">Le journal du duel</p><h1>Historique</h1><p class="lead">Tout ce qui a été saisi. Une erreur ? Modifiez ou supprimez.</p></div><button class="btn btn-red" data-action="add">+ Résultat</button></div>
    <div class="chips">${chip('all', 'Tout')}${chip('duel', 'Duels')}${chip('coop', 'Coop')}${chip('defi', 'Défis')}</div>`;
  if (!list.length) return head + '<div class="empty"><h3>Rien ici</h3><p>Aucune entrée pour ce filtre.</p></div>';
  return head + `<section class="box"><div class="rows">${list.map(({ x }) => histRow(x)).join('')}</div></section>`;
}

function histRow(x) {
  let title = '', value = '', meta = '';
  if (x.kind === 'match') {
    const g = M.gameById.get(x.gameId);
    title = `${esc(g.name)} ${typeTag(g)}`;
    value = `<span class="${x.winner === 'D' ? '' : PL[x.winner].cls}">${matchScoreLabel(x, g)}</span>`;
    meta = x.winner === 'D' ? 'Match nul' : `Victoire ${pName(x.winner)}`;
  } else if (x.kind === 'coop') {
    const g = M.gameById.get(x.gameId);
    title = `${esc(g.name)} ${typeTag(g)}`;
    value = fmtVal(x.score, g);
    meta = 'Session du duo';
  } else if (x.kind === 'challenge') {
    const g = M.gameById.get(x.gameId), st = M.chState.get(x.id);
    title = `Défi · ${esc(g.name)} ${typeTag(g)}`;
    value = fmtVal(x.target, g);
    meta = `${pName(x.from)} défie ${pName(st.to)} · avant le ${esc(dShort(x.deadline))} · ${st.status === 'won' ? 'réussi' : st.status === 'failed' ? 'raté' : 'en cours'}`;
  } else {
    const ch = M.chById.get(x.challengeId), g = M.gameById.get(ch.gameId);
    title = `Tentative · ${esc(g.name)} ${typeTag(g)}`;
    value = fmtVal(x.score, g);
    meta = `${pName(other(ch.from))} · cible ${fmtVal(ch.target, g)}`;
  }
  return `<div class="row"><div><div class="row-title">${title}</div><div class="row-meta">${esc(dLabel(x.date))} · ${meta}</div></div><div class="row-value">${value}</div>
    ${x.comment ? `<div class="row-sub">« ${esc(x.comment)} »</div>` : ''}
    <div class="row-actions"><button class="link-btn" data-action="edit" data-id="${x.id}">Modifier</button><button class="link-btn danger" data-action="del" data-id="${x.id}">Supprimer</button></div></div>`;
}

/* ---------- Vue : Saisons & trophées ---------- */
function viewSaisons(M) {
  const T = computeTrophies(M);
  const seasons = seasonsList(M);
  const col = p => `<section class="box trophy-col"><h3 class="${PL[p].cls}">${PL[p].name}</h3><div class="trophies">${TROPHIES.map(t => {
    const n = T[p][t.id];
    return `<div class="trophy ${n ? `on-${PL[p].cls}` : 'locked'}"><span class="t-icon">${esc(t.icon)}</span><span class="t-name">${esc(t.name)}${n > 1 ? ` ×${n}` : ''}</span><span class="t-desc">${esc(t.desc)}</span></div>`;
  }).join('')}</div></section>`;
  return `<div class="page-head"><div><p class="kicker">Saisons de 3 mois</p><h1>Saisons et trophées</h1><p class="lead">L’ELO et le bilan repartent de zéro à chaque saison. Les records et les trophées restent à vie.</p></div></div>
    <div class="trophy-cols">${col('C')}${col('I')}</div>
    <div class="section-title"><h2>Palmarès des saisons</h2><span class="tag">${seasons.length}</span></div>
    <section class="box"><div class="rows">${seasons.map(s => `<div class="season-row">
      <div><h3>${esc(s.name)}${s.current ? ' <span class="tag tag-fill">en cours</span>' : ''}</h3>
      <div class="row-meta">${esc(dShort(s.start))} → ${esc(dLabel(s.end))} · ${plural(s.list.length, 'duel')} · bilan <span class="c">${s.T.C}</span>–${s.T.D}–<span class="i">${s.T.I}</span> · ELO <span class="c">${s.E.r.C}</span> / <span class="i">${s.E.r.I}</span></div></div>
      <div>${s.champion ? (s.champion === 'D' ? '<span class="champ">Égalité</span>' : `<span class="champ ${PL[s.champion].cls}">${s.finished ? 'Champion' : 'En tête'} · ${PL[s.champion].name}</span>`) : '<span class="row-meta">aucun duel</span>'}</div>
    </div>`).join('')}</div></section>`;
}

/* ---------- Vue : Fil ---------- */
function viewFil(M, feed, seen) {
  return `<div class="page-head"><div><p class="kicker">Ce qui s’est passé</p><h1>Le fil</h1><p class="lead">Résultats, records, séries, défis, et le chambrage qui va avec.</p></div></div>
    <section class="box">${feedItems(feed, seen)}</section>`;
}

/* ============================================================
   Feuilles de saisie
   ============================================================ */
let lastFocus = null;

function openSheet(html, onSubmit, onMount) {
  const sheet = $('#sheet');
  if (sheet.hidden) lastFocus = document.activeElement;
  $('#sheetBody').innerHTML = html;
  sheet.hidden = false;
  document.body.style.overflow = 'hidden';
  const form = $('#sheetBody form');
  if (form && onSubmit) {
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const err = $('.form-error', form);
      err.textContent = '';
      const btn = $('button[type="submit"]', form);
      btn.disabled = true;
      try {
        const msg = await onSubmit(new FormData(form), form);
        if (msg) { err.textContent = msg; btn.disabled = false; }
      } catch (ex) {
        console.error(ex);
        err.textContent = `Enregistrement impossible : ${ex.message || ex}`;
        btn.disabled = false;
      }
    });
    form.addEventListener('input', () => { $('.form-error', form).textContent = ''; });
  }
  if (onMount) onMount($('#sheetBody'));
  setTimeout(() => { const f = $('#sheetBody [autofocus]') || $('#sheetBody input, #sheetBody button.pick'); if (f) f.focus(); }, 30);
}
function closeSheet() {
  const sheet = $('#sheet');
  if (sheet.hidden) return;
  sheet.hidden = true;
  document.body.style.overflow = '';
  $('#sheetBody').innerHTML = '';
  if (lastFocus && lastFocus.isConnected && lastFocus.focus) lastFocus.focus();
}

const seg = (name, options, value, cls = '') => `<div class="seg ${cls}" role="radiogroup">${options.map(([v, label]) => `<label><input type="radio" name="${name}" value="${v}"${String(v) === String(value) ? ' checked' : ''}><span>${label}</span></label>`).join('')}</div>`;
const actions = (label, back) => `<p class="form-error" role="alert"></p><div class="form-actions">${back ? `<button type="button" class="btn" data-action="${back}">Retour</button>` : '<button type="button" class="btn" data-close>Annuler</button>'}<button type="submit" class="btn btn-red">${label}</button></div>`;
const dateField = (v, label = 'Date') => `<label class="field"><span>${label}</span><input name="date" type="date" value="${esc(v || today())}" required></label>`;
const commentField = v => `<label class="field"><span>Commentaire / excuse <span class="hint">(facultatif)</span></span><textarea name="comment" maxlength="280" placeholder="J’avais le soleil dans les yeux.">${esc(v || '')}</textarea></label>`;
const valuePlaceholder = g => (g.direction === 'time' ? '1:23,45' : '0');
const valueMode = g => (g.direction === 'time' ? 'text' : 'decimal');

function recentGames() {
  const lastUse = new Map();
  const touch = (id, ts) => { if (!lastUse.has(id) || lastUse.get(id) < ts) lastUse.set(id, ts); };
  M.matches.forEach(m => touch(m.gameId, m.created_at));
  M.coop.forEach(r => touch(r.gameId, r.created_at));
  M.challenges.forEach(c => touch(c.gameId, c.created_at));
  M.attempts.forEach(a => touch(M.chById.get(a.challengeId).gameId, a.created_at));
  return M.games.slice().sort((a, b) => (lastUse.get(b.id) || b.created_at).localeCompare(lastUse.get(a.id) || a.created_at));
}

function openAdd() {
  M = buildModel();
  const games = recentGames();
  openSheet(`<p class="kicker">Nouveau résultat</p><h2>Sur quel jeu ?</h2>
    <div class="pick-list">
      ${games.map(g => `<button class="pick" type="button" data-action="entry" data-id="${g.id}"><span><strong>${esc(g.name)}</strong><small>${g.type === 'duel' ? `Duel · ${formatLabel(g)}` : g.type === 'coop' ? 'Coop · record du duo' : 'Défi solo'}</small></span>${typeTag(g)}</button>`).join('')}
      <button class="pick dashed" type="button" data-action="new-game"><span><strong>+ Nouveau jeu</strong><small>Duel, coop ou défi solo</small></span></button>
    </div>`);
}

function openEntry(g) {
  if (g.type === 'duel') return openMatchForm(g);
  if (g.type === 'coop') return openCoopForm(g);
  const open = M.challenges.filter(c => c.gameId === g.id && M.chState.get(c.id).status === 'open');
  if (!open.length) return openChallengeForm(g);
  openSheet(`<p class="kicker">${esc(g.name)}</p><h2>Défi ou tentative ?</h2><div class="pick-list">
    ${open.map(c => `<button class="pick" type="button" data-action="attempt" data-id="${c.id}"><span><strong>Tentative de ${PL[other(c.from)].name}</strong><small>Battre ${fmtVal(c.target, g)} avant le ${esc(dShort(c.deadline))}</small></span><span class="tag tag-${PL[other(c.from)].cls}">${PL[other(c.from)].short}</span></button>`).join('')}
    <button class="pick dashed" type="button" data-action="new-challenge" data-game="${g.id}"><span><strong>+ Lancer un nouveau défi</strong><small>Poser un score à battre</small></span></button>
  </div>`);
}

/* ---------- Jeu ---------- */
function openGameForm(g, opts = {}) {
  const editing = !!g;
  const v = g || { type: opts.type || 'duel', format: 'score', direction: 'high', unit: '' };
  const used = editing && (M.matches.some(m => m.gameId === g.id) || M.coop.some(r => r.gameId === g.id) || M.challenges.some(c => c.gameId === g.id));
  openSheet(`<p class="kicker">${editing ? 'Modifier la fiche' : 'Nouvelle fiche'}</p><h2>${editing ? esc(g.name) : 'Nouveau jeu'}</h2>
    <form class="form" novalidate>
      <label class="field"><span>Nom du jeu</span><input name="name" value="${esc(v.name || '')}" maxlength="60" placeholder="GeoGuessr" autocomplete="off" required${editing ? '' : ' autofocus'}></label>
      <label class="field"><span>Lien <span class="hint">(facultatif)</span></span><input name="url" type="url" value="${esc(v.url || '')}" placeholder="https://…" inputmode="url"></label>
      <fieldset class="field"><legend>Type</legend>${seg('type', [['duel', 'Duel'], ['coop', 'Coop'], ['solo', 'Défi solo']], v.type)}${used ? '<span class="hint">Le type et le format ne peuvent plus changer : des résultats existent déjà.</span>' : ''}</fieldset>
      <fieldset class="field" data-show="duel"><legend>Format du duel</legend>${seg('format', [['score', 'Score'], ['result', 'Victoire / défaite'], ['rounds', 'Manches']], v.format)}</fieldset>
      <fieldset class="field" data-show="dir"><legend>Le meilleur score, c’est…</legend>${seg('direction', [['high', 'Le plus haut'], ['low', 'Le plus bas'], ['time', 'Chrono']], v.direction)}</fieldset>
      <label class="field" data-show="unit"><span>Unité <span class="hint">(facultatif : pts, km, vagues…)</span></span><input name="unit" value="${esc(v.unit || '')}" maxlength="16" placeholder="pts"></label>
      ${actions(editing ? 'Enregistrer' : 'Créer le jeu', !editing && opts.fromAdd ? 'add' : '')}
    </form>`, async fd => {
    const name = String(fd.get('name') || '').trim();
    if (!name) return 'Donnez un nom au jeu.';
    if (M.games.some(x => x.name.toLowerCase() === name.toLowerCase() && (!g || x.id !== g.id))) return 'Ce jeu existe déjà.';
    const url = String(fd.get('url') || '').trim();
    if (url && !safeUrl(url)) return 'Le lien doit commencer par http:// ou https://';
    const type = used ? g.type : fd.get('type');
    const format = type === 'duel' ? (used ? g.format : fd.get('format')) : null;
    const direction = type === 'duel' && format !== 'score' ? 'high' : fd.get('direction');
    const data = { name, url, type, format, direction, unit: direction === 'time' ? '' : String(fd.get('unit') || '').trim() };
    if (editing) { await db.update(g.id, data); toast('Fiche mise à jour'); closeSheet(); render(); return; }
    const row = await db.add('game', data);
    render();
    toast(`${name} ajouté`);
    openEntry(M.gameById.get(row.id));
  }, root => {
    const form = $('form', root);
    const sync = () => {
      const type = $('input[name="type"]:checked', form).value;
      const format = $('input[name="format"]:checked', form).value;
      const dir = $('input[name="direction"]:checked', form).value;
      $('[data-show="duel"]', form).hidden = type !== 'duel';
      $('[data-show="dir"]', form).hidden = type === 'duel' && format !== 'score';
      $('[data-show="unit"]', form).hidden = dir === 'time' || (type === 'duel' && format !== 'score');
    };
    if (used) $$('input[name="type"], input[name="format"]', form).forEach(i => { i.disabled = true; });
    form.addEventListener('change', sync);
    sync();
  });
}

/* ---------- Duel ---------- */
function openMatchForm(g, m) {
  const editing = !!m;
  const v = m || {};
  let fields = '';
  if (g.format === 'result') {
    fields = `<fieldset class="field"><legend>Qui a gagné ?</legend>${seg('result', [['C', 'Cédric'], ['D', 'Nul'], ['I', 'Issa']], v.result || '', 'players')}</fieldset>`;
  } else if (g.format === 'rounds') {
    fields = `<div class="two"><label class="field c"><span>Manches Cédric</span><input class="big" name="c" type="number" min="0" step="1" inputmode="numeric" value="${esc(v.c ?? '')}" placeholder="0" required autofocus></label><label class="field i"><span>Manches Issa</span><input class="big" name="i" type="number" min="0" step="1" inputmode="numeric" value="${esc(v.i ?? '')}" placeholder="0" required></label></div>
      <fieldset class="field"><legend>Format</legend>${seg('bestOf', [['', 'Libre'], ['1', 'BO1'], ['3', 'BO3'], ['5', 'BO5'], ['7', 'BO7']], m ? (m.bestOf ?? '') : '3')}</fieldset>`;
  } else {
    fields = `<div class="two"><label class="field c"><span>${g.direction === 'time' ? 'Temps' : 'Score'} Cédric</span><input class="big" name="c" inputmode="${valueMode(g)}" value="${esc(valInput(v.c, g))}" placeholder="${valuePlaceholder(g)}" autocomplete="off" required autofocus></label><label class="field i"><span>${g.direction === 'time' ? 'Temps' : 'Score'} Issa</span><input class="big" name="i" inputmode="${valueMode(g)}" value="${esc(valInput(v.i, g))}" placeholder="${valuePlaceholder(g)}" autocomplete="off" required></label></div>
      <p class="note">${esc(dirLabel(g))}${g.unit ? ` · en ${esc(g.unit)}` : ''}${g.direction === 'time' ? ' · format 1:23,45 ou 83,45' : ''}</p>`;
  }
  openSheet(`<p class="kicker">${editing ? 'Modifier le duel' : 'Duel'}</p><h2>${esc(g.name)}</h2>
    <form class="form" novalidate>${fields}${dateField(v.date)}${commentField(v.comment)}${actions(editing ? 'Enregistrer' : 'Valider le résultat', editing ? '' : 'add')}</form>`, async fd => {
    const data = { gameId: g.id, date: fd.get('date') || today(), comment: String(fd.get('comment') || '').trim() };
    if (g.format === 'result') {
      const r = fd.get('result');
      if (!r) return 'Choisissez le gagnant (ou nul).';
      data.result = r;
    } else if (g.format === 'rounds') {
      const c = Number(fd.get('c')), i = Number(fd.get('i'));
      if (!Number.isInteger(c) || !Number.isInteger(i) || c < 0 || i < 0 || fd.get('c') === '' || fd.get('i') === '') return 'Entrez le nombre de manches gagnées par chacun.';
      const bo = fd.get('bestOf');
      if (bo && (Math.max(c, i) > Math.ceil(Number(bo) / 2) || c + i > Number(bo))) return `En BO${bo}, il faut ${Math.ceil(Number(bo) / 2)} manches pour gagner et ${bo} au maximum au total.`;
      data.c = c; data.i = i; data.bestOf = bo ? Number(bo) : null;
    } else {
      const c = parseVal(fd.get('c'), g), i = parseVal(fd.get('i'), g);
      if (!Number.isFinite(c) || !Number.isFinite(i)) return g.direction === 'time' ? 'Entrez les deux temps (ex. 1:23,45).' : 'Entrez les deux scores.';
      data.c = c; data.i = i;
    }
    await save(editing ? m.id : null, 'match', data);
  });
}

/* ---------- Coop ---------- */
function openCoopForm(g, r) {
  const editing = !!r;
  const v = r || {};
  const rec = M.records.get(g.id);
  openSheet(`<p class="kicker">${editing ? 'Modifier la session' : 'Session coop'}</p><h2>${esc(g.name)}</h2>
    <form class="form" novalidate>
      <label class="field"><span>${g.direction === 'time' ? 'Temps du duo' : 'Score du duo'}</span><input class="big" name="score" inputmode="${valueMode(g)}" value="${esc(valInput(v.score, g))}" placeholder="${valuePlaceholder(g)}" autocomplete="off" required autofocus></label>
      <p class="note">Record actuel : ${rec.best ? fmtVal(rec.best.v, g) : 'aucun'} · ${esc(dirLabel(g))}</p>
      ${dateField(v.date)}${commentField(v.comment)}${actions(editing ? 'Enregistrer' : 'Valider la session', editing ? '' : 'add')}
    </form>`, async fd => {
    const score = parseVal(fd.get('score'), g);
    if (!Number.isFinite(score)) return 'Entrez le score de la session.';
    await save(editing ? r.id : null, 'coop', { gameId: g.id, score, date: fd.get('date') || today(), comment: String(fd.get('comment') || '').trim() });
  });
}

/* ---------- Défi ---------- */
function openChallengeForm(g, ch) {
  const solos = M.games.filter(x => x.type === 'solo');
  if (!g && !solos.length) {
    openSheet(`<p class="kicker">Défi</p><h2>Il faut un jeu solo</h2><p>Un défi se joue sur un jeu de type « Défi solo » : chacun joue de son côté et poste son score.</p><div class="form-actions"><button class="btn" data-close>Annuler</button><button class="btn btn-red" data-action="new-game" data-type="solo">+ Créer un jeu solo</button></div>`);
    return;
  }
  const editing = !!ch;
  const v = ch || { from: 'C', deadline: addDays(today(), 7) };
  const current = g || solos[0];
  openSheet(`<p class="kicker">${editing ? 'Modifier le défi' : 'Avis de recherche'}</p><h2>${editing ? 'Modifier le défi' : 'Lancer un défi'}</h2>
    <form class="form" novalidate>
      ${g ? `<input type="hidden" name="gameId" value="${g.id}"><p class="note" style="margin:0"><strong>${esc(g.name)}</strong> · ${esc(dirLabel(g))}</p>` : `<label class="field"><span>Jeu</span><select name="gameId">${solos.map(x => `<option value="${x.id}"${x.id === current.id ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>`}
      <fieldset class="field"><legend>Qui lance le défi ?</legend>${seg('from', [['C', 'Cédric'], ['I', 'Issa']], v.from, 'players')}<span class="hint" data-to></span></fieldset>
      <label class="field"><span data-target-label>Score à battre</span><input class="big" name="target" inputmode="${valueMode(current)}" value="${esc(valInput(v.target, current))}" placeholder="${valuePlaceholder(current)}" autocomplete="off" required autofocus></label>
      <label class="field"><span>Deadline</span><input name="deadline" type="date" value="${esc(v.deadline)}" required></label>
      ${commentField(v.comment)}
      ${actions(editing ? 'Enregistrer' : 'Lancer le défi', '')}
    </form>`, async fd => {
    const game = M.gameById.get(fd.get('gameId'));
    if (!game) return 'Choisissez un jeu.';
    const target = parseVal(fd.get('target'), game);
    if (!Number.isFinite(target)) return 'Entrez le score à battre.';
    const deadline = fd.get('deadline');
    if (!deadline) return 'Choisissez une deadline.';
    const date = editing ? ch.date : today();
    if (deadline < date) return 'La deadline doit être après la date du défi.';
    await save(editing ? ch.id : null, 'challenge', { gameId: game.id, from: fd.get('from'), target, deadline, date, comment: String(fd.get('comment') || '').trim() });
  }, root => {
    const form = $('form', root);
    const sync = () => {
      const from = $('input[name="from"]:checked', form).value;
      const game = M.gameById.get(form.gameId.value);
      $('[data-to]', form).textContent = `${PL[other(from)].name} devra battre ce score.`;
      $('[data-target-label]', form).textContent = game && game.direction === 'time' ? 'Temps à battre' : 'Score à battre';
    };
    form.addEventListener('change', sync);
    sync();
  });
}

function openAttemptForm(ch, a) {
  const g = M.gameById.get(ch.gameId), to = other(ch.from);
  const editing = !!a;
  const v = a || {};
  openSheet(`<p class="kicker">${editing ? 'Modifier la tentative' : `Tentative de ${PL[to].name}`}</p><h2>${esc(g.name)}</h2>
    <form class="form" novalidate>
      <p class="note" style="margin:0">À battre : <strong>${fmtVal(ch.target, g)}</strong> · ${esc(dirLabel(g))} · avant le ${esc(dShort(ch.deadline))}</p>
      <label class="field ${PL[to].cls}"><span>${g.direction === 'time' ? 'Temps' : 'Score'} de ${PL[to].name}</span><input class="big" name="score" inputmode="${valueMode(g)}" value="${esc(valInput(v.score, g))}" placeholder="${valuePlaceholder(g)}" autocomplete="off" required autofocus></label>
      ${dateField(v.date)}
      ${actions(editing ? 'Enregistrer' : 'Poster la tentative', '')}
    </form>`, async fd => {
    const score = parseVal(fd.get('score'), g);
    if (!Number.isFinite(score)) return 'Entrez le score de la tentative.';
    await save(editing ? a.id : null, 'attempt', { challengeId: ch.id, score, date: fd.get('date') || today() });
  });
}

/* ---------- Enregistrement + effets ---------- */
async function save(id, kind, data) {
  const before = buildModel();
  const row = id ? await db.update(id, data) : await db.add(kind, data);
  closeSheet();
  render();
  if (id) { toast('Modifié'); return; }
  const after = M;
  const gameId = kind === 'attempt' ? after.chById.get(data.challengeId).gameId : data.gameId;
  const g = after.gameById.get(gameId);
  const recB = before.records.get(gameId), recA = after.records.get(gameId);
  const newRecord = recB && recB.best && recA.best && recA.best.src === row.id && recB.best.src !== row.id;
  if (kind === 'match') {
    const m = after.matches.find(x => x.id === row.id);
    if (newRecord) stamp('RECORD', recA.best.who, `${PL[recA.best.who].name} · ${g.name}`);
    else if (m.winner === 'D') stamp('NUL', null, g.name);
    else stamp('K.O.', m.winner, `victoire ${PL[m.winner].name}`);
  } else if (kind === 'coop') {
    if (newRecord) stamp('RECORD', 'duo', g.name); else toast('Session enregistrée');
  } else if (kind === 'challenge') {
    stamp('DÉFI', data.from, `${PL[other(data.from)].name} doit battre ${fmtVal(data.target, g).replace(/<[^>]+>/g, '')}`);
  } else if (kind === 'attempt') {
    const st = after.chState.get(data.challengeId);
    if (st.beat && st.beat.id === row.id) stamp('RÉUSSI', st.to, `${PL[st.to].name} bat le défi`);
    else if (newRecord) stamp('RECORD', st.to, g.name);
    else toast('Tentative enregistrée. Toujours pas.');
  }
}

async function removeItem(id) {
  const x = items.find(r => r.id === id);
  if (!x) return;
  const d = x.data || {};
  let label = 'cette entrée';
  let ids = [id];
  if (x.kind === 'game') {
    const chIds = M.challenges.filter(c => c.gameId === id).map(c => c.id);
    const linked = items.filter(r => (['match', 'coop', 'challenge'].includes(r.kind) && r.data.gameId === id) || (r.kind === 'attempt' && chIds.includes(r.data.challengeId))).map(r => r.id);
    ids = ids.concat(linked);
    label = `le jeu « ${d.name} »${linked.length ? ` et ses ${linked.length} résultat${linked.length > 1 ? 's' : ''}` : ''}`;
  } else if (x.kind === 'challenge') {
    const linked = items.filter(r => r.kind === 'attempt' && r.data.challengeId === id).map(r => r.id);
    ids = ids.concat(linked);
    label = `ce défi${linked.length ? ` et ses ${linked.length} tentative${linked.length > 1 ? 's' : ''}` : ''}`;
  } else if (x.kind === 'match') label = 'ce duel';
  else if (x.kind === 'coop') label = 'cette session coop';
  else if (x.kind === 'attempt') label = 'cette tentative';
  if (!window.confirm(`Supprimer ${label} ? C’est définitif.`)) return;
  try {
    await db.remove(ids);
    render();
    toast('Supprimé');
  } catch (e) {
    console.error(e);
    toast(`Suppression impossible : ${e.message || e}`, 'error');
  }
}

function editItem(id) {
  const x = items.find(r => r.id === id);
  if (!x) return;
  const f = flat(x);
  if (x.kind === 'game') return openGameForm(M.gameById.get(id));
  if (x.kind === 'match') return openMatchForm(M.gameById.get(f.gameId), f);
  if (x.kind === 'coop') return openCoopForm(M.gameById.get(f.gameId), f);
  if (x.kind === 'challenge') return openChallengeForm(M.gameById.get(f.gameId), f);
  if (x.kind === 'attempt') return openAttemptForm(M.chById.get(f.challengeId), f);
}

/* ---------- Toasts & tampons ---------- */
function toast(msg, kind = '') {
  const t = document.createElement('div');
  t.className = `toast ${kind}`;
  t.textContent = msg;
  $('#toasts').appendChild(t);
  setTimeout(() => t.remove(), 2600);
}
function stamp(text, who, sub) {
  if (reduceMotion()) { toast(`${text} · ${sub}`); return; }
  const s = document.createElement('div');
  s.className = `stamp ${who ? (who === 'duo' ? 'duo' : PL[who].cls) : ''}`;
  s.setAttribute('aria-hidden', 'true');
  s.innerHTML = `${esc(text)}<small>${esc(sub)}</small>`;
  document.body.appendChild(s);
  setTimeout(() => s.remove(), 1150);
  toast(`${text} · ${sub}`);
}

/* ============================================================
   Événements
   ============================================================ */
document.addEventListener('click', e => {
  const close = e.target.closest('[data-close]');
  if (close || e.target.id === 'sheet') { closeSheet(); return; }
  const f = e.target.closest('[data-filter]');
  if (f) { histFilter = f.dataset.filter; render(); return; }
  const rc = e.target.closest('[data-rec]');
  if (rc) {
    recGame = rc.dataset.rec; render();
    const d = $('.rec-detail'); if (d && rc.classList.contains('rec-card')) d.scrollIntoView({ behavior: reduceMotion() ? 'auto' : 'smooth', block: 'start' });
    return;
  }
  const el = e.target.closest('[data-action]');
  if (!el) return;
  const a = el.dataset.action, id = el.dataset.id;
  M = M || buildModel();
  switch (a) {
    case 'add': openAdd(); break;
    case 'new-game': openGameForm(null, { type: el.dataset.type, fromAdd: !$('#sheet').hidden }); break;
    case 'entry': { const g = M.gameById.get(id); if (g) openEntry(g); break; }
    case 'new-challenge': openChallengeForm(el.dataset.game ? M.gameById.get(el.dataset.game) : null); break;
    case 'new-coop': {
      const coops = M.games.filter(g => g.type === 'coop');
      if (coops.length === 1) openCoopForm(coops[0]);
      else if (!coops.length) openGameForm(null, { type: 'coop' });
      else openSheet(`<p class="kicker">Session coop</p><h2>Sur quel jeu ?</h2><div class="pick-list">${coops.map(g => `<button class="pick" type="button" data-action="entry" data-id="${g.id}"><span><strong>${esc(g.name)}</strong><small>${esc(dirLabel(g))}</small></span>${typeTag(g)}</button>`).join('')}</div>`);
      break;
    }
    case 'attempt': { const ch = M.chById.get(id); if (ch) openAttemptForm(ch); break; }
    case 'edit': editItem(id); break;
    case 'del': removeItem(id); break;
    case 'migrate':
      db.migrateLocal().then(n => { localStorage.setItem(MIGRATED_KEY, '1'); render(); toast(`${plural(n, 'entrée envoyée', 'entrées envoyées')} vers Supabase`); })
        .catch(err => toast(`Envoi impossible : ${err.message || err}`, 'error'));
      break;
    case 'skip-migrate': localStorage.setItem(MIGRATED_KEY, '1'); render(); break;
  }
});

document.addEventListener('keydown', e => {
  if (e.key === 'Escape') closeSheet();
  if (e.key === 'Tab' && !$('#sheet').hidden) {
    const f = $$('#sheet button, #sheet input:not([disabled]), #sheet select, #sheet textarea, #sheet a[href]').filter(x => x.offsetParent !== null);
    if (!f.length) return;
    const first = f[0], last = f[f.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }
});

function readRoute() {
  const r = location.hash.replace('#', '');
  route = ROUTES.includes(r) ? r : 'affiche';
}
window.addEventListener('hashchange', () => {
  readRoute();
  closeSheet();
  render();
  window.scrollTo({ top: 0, behavior: reduceMotion() ? 'auto' : 'smooth' });
});

// Les défis expirent à minuit : on rafraîchit de temps en temps.
setInterval(scheduleRender, 60000);

(async function start() {
  readRoute();
  if (!lastSeen()) localStorage.setItem(SEEN_KEY, new Date().toISOString());
  await db.init();
  render();
  if (legacyImported) toast(`${plural(legacyImported, 'partie reprise', 'parties reprises')} de l’ancienne version`);
})();
