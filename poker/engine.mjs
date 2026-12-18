// Silnik Texas Hold'em No-Limit (cash game, wirtualne żetony).
// Czysta logika bez zależności: działa w Node, Deno (Supabase Edge Functions) i w przeglądarce.
// Serwer trzyma pełny stan stołu, a graczom wysyła tylko viewFor(): bez talii i cudzych kart.

export const RANKS = '23456789TJQKA';
export const SUITS = 'cdhs';
export const HAND_NAMES = ['Wysoka karta', 'Para', 'Dwie pary', 'Trójka', 'Strit', 'Kolor', 'Full', 'Kareta', 'Poker'];

const ok = (extra) => ({ ok: true, ...extra });
const err = (error) => ({ ok: false, error });

// ---------- talia ----------
export function newDeck() {
  const d = [];
  for (const s of SUITS) for (const r of RANKS) d.push(r + s);
  return d;
}
/** Losowa liczba całkowita 0..n-1 bez skrzywienia (kryptograficzny generator). */
export function cryptoRnd(n) {
  const max = Math.floor(0x100000000 / n) * n, buf = new Uint32Array(1);
  for (;;) { globalThis.crypto.getRandomValues(buf); if (buf[0] < max) return buf[0] % n; }
}
export function shuffle(deck, rnd = cryptoRnd) {
  const d = [...deck];
  for (let i = d.length - 1; i > 0; i--) { const j = rnd(i + 1); [d[i], d[j]] = [d[j], d[i]]; }
  return d;
}

// ---------- ocena układu (najlepsze 5 z 5-7 kart) ----------
function straightHigh(set) { // najwyższa karta strita albo 0; as może być jedynką (A-2-3-4-5)
  for (let h = 14; h >= 5; h--) {
    let all = true;
    for (let k = 0; k < 5; k++) { const r = h - k === 1 ? 14 : h - k; if (!set.has(r)) { all = false; break; } }
    if (all) return h;
  }
  return 0;
}
export function evaluate(cards) {
  const count = new Array(15).fill(0), bySuit = { c: [], d: [], h: [], s: [] };
  for (const c of cards) { const r = RANKS.indexOf(c[0]) + 2; count[r]++; bySuit[c[1]].push(r); }
  const desc = []; // rangi od najwyższej, z powtórzeniami
  for (let r = 14; r >= 2; r--) for (let k = 0; k < count[r]; k++) desc.push(r);
  const ofCount = (n) => { const o = []; for (let r = 14; r >= 2; r--) if (count[r] === n) o.push(r); return o; };
  const quads = ofCount(4), trips = ofCount(3), pairs = ofCount(2);
  const kick = (skip, n) => desc.filter((r) => !skip.includes(r)).slice(0, n);
  let cat, tb;
  const flush = Object.values(bySuit).find((a) => a.length >= 5);
  const sf = flush ? straightHigh(new Set(flush)) : 0;
  const st = straightHigh(new Set(desc));
  if (sf) { cat = 8; tb = [sf]; }
  else if (quads.length) { cat = 7; tb = [quads[0], ...kick([quads[0]], 1)]; }
  else if (trips.length && (trips.length > 1 || pairs.length)) { cat = 6; tb = [trips[0], Math.max(trips[1] || 0, pairs[0] || 0)]; }
  else if (flush) { cat = 5; tb = [...flush].sort((a, b) => b - a).slice(0, 5); }
  else if (st) { cat = 4; tb = [st]; }
  else if (trips.length) { cat = 3; tb = [trips[0], ...kick([trips[0]], 2)]; }
  else if (pairs.length >= 2) { cat = 2; tb = [pairs[0], pairs[1], ...kick([pairs[0], pairs[1]], 1)]; }
  else if (pairs.length) { cat = 1; tb = [pairs[0], ...kick([pairs[0]], 3)]; }
  else { cat = 0; tb = desc.slice(0, 5); }
  let score = cat;
  for (let i = 0; i < 5; i++) score = score * 15 + (tb[i] || 0);
  return { cat, tb, score, name: cat === 8 && tb[0] === 14 ? 'Poker królewski' : HAND_NAMES[cat] };
}

// ---------- stół ----------
export function createTable(cfg = {}) {
  const c = { sb: 5, bb: 10, maxSeats: 9, buyIn: 1000, ...cfg };
  return { v: 1, cfg: c, seats: new Array(c.maxSeats).fill(null), button: -1, handNo: 0, hand: null };
}
export const seatOf = (t, id) => t.seats.findIndex((s) => s && s.id === id);
const handLive = (t) => !!t.hand && t.hand.stage !== 'done';
/** Wszystkie żetony w grze: stosy plus to, co leży w puli trwającego rozdania. Musi być stałe. */
export function chips(t) {
  let n = 0;
  for (const s of t.seats) if (s) n += s.stack;
  if (handLive(t)) for (const k of t.hand.order) n += t.hand.p[k].total;
  return n;
}
export function sit(t, { id, name, seat }) {
  const cur = seatOf(t, id);
  if (cur >= 0) { t.seats[cur].name = name || t.seats[cur].name; t.seats[cur].left = false; t.seats[cur].sitOut = false; return ok({ seat: cur }); }
  const i = Number.isInteger(seat) && seat >= 0 && seat < t.seats.length && !t.seats[seat] ? seat : t.seats.findIndex((s) => !s);
  if (i < 0) return err('Stół jest pełny');
  t.seats[i] = { id, name: String(name || 'Gracz').slice(0, 14), stack: t.cfg.buyIn, rebuys: 0, sitOut: false, left: false };
  return ok({ seat: i });
}
export function setSitOut(t, id, v) {
  const s = seatOf(t, id); if (s < 0) return err('Nie siedzisz przy stole');
  t.seats[s].sitOut = !!v; return ok();
}
/** Dolewka: tylko z pustym stosem i poza rozdaniem, w którym gracz jeszcze gra. */
export function rebuy(t, id) {
  const s = seatOf(t, id); if (s < 0) return err('Nie siedzisz przy stole');
  if (t.seats[s].stack > 0) return err('Dolewka tylko przy pustym stosie');
  if (handLive(t) && t.hand.p[s] && !t.hand.p[s].folded) return err('Poczekaj do końca rozdania');
  t.seats[s].stack = t.cfg.buyIn; t.seats[s].rebuys++;
  return ok();
}
/** Gracz wstaje: jeśli jest w rozdaniu, pasuje. Miejsce zwalnia się przed następnym rozdaniem. */
export function leave(t, id) {
  const s = seatOf(t, id); if (s < 0) return ok();
  t.seats[s].left = true; t.seats[s].sitOut = true;
  if (handLive(t) && t.hand.p[s] && !t.hand.p[s].folded) {
    if (t.hand.toAct === s) return act(t, id, { type: 'fold' });
    t.hand.p[s].folded = true; progress(t);
  } else if (!handLive(t)) t.seats[s] = null;
  return ok();
}

// ---------- rozdanie ----------
function commit(t, s, amount) {
  const p = t.hand.p[s], seat = t.seats[s], a = Math.min(amount, seat.stack);
  seat.stack -= a; p.bet += a; p.total += a;
  if (seat.stack === 0) p.allIn = true;
  return a;
}
/** opts.deck: gotowa talia (karty brane od końca), tylko do testów. opts.rnd: własny generator. */
export function startHand(t, opts = {}) {
  if (handLive(t)) return err('Rozdanie jeszcze trwa');
  t.seats.forEach((s, i) => { if (s && s.left) t.seats[i] = null; });
  const n = t.seats.length, elig = (i) => !!t.seats[i] && t.seats[i].stack > 0 && !t.seats[i].sitOut;
  if (t.seats.filter((_, i) => elig(i)).length < 2) return err('Potrzeba co najmniej 2 graczy z żetonami');
  let b = t.button;
  do { b = (b + 1 + n) % n; } while (!elig(b));
  t.button = b;
  const order = []; // zgodnie z ruchem wskazówek zegara, zaczynając od gracza za buttonem
  for (let i = 1; i <= n; i++) { const s = (b + i) % n; if (elig(s)) order.push(s); }
  const hu = order.length === 2; // heads-up: button stawia małą ciemną i zaczyna przed flopem
  const sbSeat = hu ? b : order[0], bbSeat = hu ? order[0] : order[1];
  const h = t.hand = {
    no: ++t.handNo, stage: 'preflop', deck: opts.deck ? [...opts.deck] : shuffle(newDeck(), opts.rnd), board: [],
    order, p: {}, start: {}, sbSeat, bbSeat, currentBet: t.cfg.bb, minRaise: t.cfg.bb, toAct: null, cursor: bbSeat, result: null,
  };
  for (const s of order) { h.p[s] = { cards: [], bet: 0, total: 0, folded: false, allIn: false, actedAt: null }; h.start[s] = t.seats[s].stack; }
  for (let r = 0; r < 2; r++) for (const s of order) h.p[s].cards.push(h.deck.pop());
  commit(t, sbSeat, t.cfg.sb); commit(t, bbSeat, t.cfg.bb);
  progress(t);
  return ok();
}

function nextAfter(h, from, pred) {
  const i = h.order.indexOf(from), n = h.order.length;
  for (let k = 1; k <= n; k++) { const s = h.order[(i + k + n) % n]; if (pred(s)) return s; }
  return null;
}
/** Ustala, kto ma ruch, albo zamyka rundę licytacji, wykłada karty i kończy rozdanie. */
function progress(t) {
  const h = t.hand, P = h.p;
  h.toAct = null;
  for (;;) {
    const live = h.order.filter((s) => !P[s].folded);
    if (live.length === 1) return finish(t, false);
    const can = live.filter((s) => !P[s].allIn);
    // ruch ma ten, kto musi dołożyć, albo jeszcze się nie wypowiedział (gdy jest z kim licytować)
    const pending = (s) => !P[s].folded && !P[s].allIn && (P[s].bet < h.currentBet || (P[s].actedAt == null && can.length > 1));
    const nxt = nextAfter(h, h.cursor, pending);
    if (nxt != null) { h.toAct = nxt; return; }
    for (const s of h.order) { P[s].bet = 0; P[s].actedAt = null; }
    h.currentBet = 0; h.minRaise = t.cfg.bb; h.cursor = t.button;
    if (h.stage === 'river') return finish(t, true);
    if (h.stage === 'preflop') { h.board.push(h.deck.pop(), h.deck.pop(), h.deck.pop()); h.stage = 'flop'; }
    else { h.board.push(h.deck.pop()); h.stage = h.stage === 'flop' ? 'turn' : 'river'; }
  }
}

/** Co wolno graczowi, który ma ruch (do przycisków w aplikacji). */
export function legal(t, id) {
  const h = t.hand, s = seatOf(t, id);
  if (!handLive(t) || s < 0 || h.toAct !== s) return null;
  const p = h.p[s], stack = t.seats[s].stack, toCall = Math.max(0, h.currentBet - p.bet);
  const canRaise = (p.actedAt == null || h.currentBet - p.actedAt >= h.minRaise) && stack > toCall;
  const maxTo = p.bet + stack;
  return { fold: true, check: toCall === 0, call: Math.min(toCall, stack), canRaise, minTo: canRaise ? Math.min(h.currentBet + h.minRaise, maxTo) : null, maxTo: canRaise ? maxTo : null };
}

/** Ruch gracza. a.type: fold | check | call | raise (a.amount = łączna stawka w tej rundzie, "przebijam do") | allin. */
export function act(t, id, a) {
  const h = t.hand;
  if (!handLive(t)) return err('Nie ma teraz rozdania');
  const s = seatOf(t, id);
  if (s < 0 || h.toAct !== s) return err('Nie twoja kolej');
  const p = h.p[s], seat = t.seats[s], toCall = Math.max(0, h.currentBet - p.bet);
  switch (a && a.type) {
    case 'fold': p.folded = true; break;
    case 'check': if (toCall > 0) return err('Nie możesz czekać, jest zakład do sprawdzenia'); break;
    case 'call': if (toCall > 0) commit(t, s, toCall); break;
    case 'bet': case 'raise': case 'allin': {
      const to = a.type === 'allin' ? p.bet + seat.stack : Math.floor(Number(a.amount));
      if (!Number.isFinite(to)) return err('Podaj kwotę');
      const put = to - p.bet;
      if (put <= 0 || put > seat.stack) return err('Zła kwota');
      const allIn = put === seat.stack;
      if (to <= h.currentBet) { // wejście za wszystko za mniej niż sprawdzenie
        if (!allIn) return err('Przebicie musi być wyższe niż obecny zakład');
        commit(t, s, put); break;
      }
      if (!(p.actedAt == null || h.currentBet - p.actedAt >= h.minRaise)) return err('W tej rundzie możesz już tylko sprawdzić albo spasować');
      const inc = to - h.currentBet;
      if (inc < h.minRaise && !allIn) return err(`Minimalne przebicie: do ${h.currentBet + h.minRaise}`);
      commit(t, s, put);
      if (inc >= h.minRaise) h.minRaise = inc; // niepełne przebicie all-in nie otwiera licytacji na nowo
      h.currentBet = to;
      break;
    }
    default: return err('Nieznany ruch');
  }
  p.actedAt = h.currentBet; h.cursor = s;
  progress(t);
  return ok();
}
/** Gdy graczowi skończył się czas: czeka, jeśli może, inaczej pasuje. */
export function timeout(t) {
  if (!handLive(t) || t.hand.toAct == null) return err('Nikt nie ma ruchu');
  const s = t.hand.toAct, id = t.seats[s].id;
  return act(t, id, { type: t.hand.p[s].bet >= t.hand.currentBet ? 'check' : 'fold' });
}

function finish(t, showdown) {
  const h = t.hand, P = h.p;
  const live = h.order.filter((s) => !P[s].folded);
  const returned = [];
  const giveBack = (s, amount) => { P[s].total -= amount; t.seats[s].stack += amount; returned.push({ seat: s, amount }); };
  // 1) zwrot tej części zakładu, której nikt nie sprawdził
  const top = live.reduce((a, b) => (P[b].total > P[a].total ? b : a));
  const second = Math.max(0, ...h.order.filter((s) => s !== top).map((s) => P[s].total));
  if (P[top].total > second) giveBack(top, P[top].total - second);
  // 2) spasowany włożył więcej, niż ktokolwiek z grających mógł pokryć (wszyscy są all-in, np. mała ciemna
  //    przeciw dużej ciemnej za 1 żeton): nadwyżka wraca. Jeśli ktoś mógł jeszcze dołożyć, żetony przepadają do puli.
  const maxLive = Math.max(...live.map((s) => P[s].total));
  if (live.every((s) => P[s].allIn)) for (const s of h.order) if (P[s].folded && P[s].total > maxLive) giveBack(s, P[s].total - maxLive);
  // pula główna i pule boczne: kolejne progi wkładów graczy, którzy zostali w grze
  const levels = [...new Set(live.map((s) => P[s].total))].sort((a, b) => a - b);
  const pots = []; let prev = 0, used = 0;
  for (const L of levels) {
    let amount = 0;
    for (const s of h.order) amount += Math.max(0, Math.min(P[s].total, L) - prev);
    if (amount > 0) { pots.push({ amount, elig: live.filter((s) => P[s].total >= L), winners: [] }); used += amount; }
    prev = L;
  }
  const all = h.order.reduce((n, s) => n + P[s].total, 0);
  if (all > used) pots[pots.length - 1].amount += all - used; // przepadłe żetony spasowanych ponad najwyższy próg
  const hands = {};
  if (showdown) for (const s of live) hands[s] = evaluate([...P[s].cards, ...h.board]);
  for (const pot of pots) {
    const best = showdown ? Math.max(...pot.elig.map((s) => hands[s].score)) : 0;
    pot.winners = showdown ? pot.elig.filter((s) => hands[s].score === best) : [live[0]];
    const share = Math.floor(pot.amount / pot.winners.length), rem = pot.amount - share * pot.winners.length;
    // nieparzyste żetony dostają kolejni zwycięzcy na lewo od buttona
    pot.winners.forEach((s, i) => { t.seats[s].stack += share + (i < rem ? 1 : 0); });
  }
  const nets = {};
  for (const s of h.order) nets[s] = t.seats[s].stack - h.start[s];
  h.result = { showdown, pots, returned, nets, hands: showdown ? Object.fromEntries(live.map((s) => [s, { name: hands[s].name, cards: P[s].cards }])) : {} };
  h.stage = 'done'; h.toAct = null;
}

/** Widok dla jednego gracza: bez talii, cudze karty tylko po wyłożeniu na koniec rozdania. */
export function viewFor(t, id) {
  const me = seatOf(t, id), h = t.hand;
  const v = {
    cfg: t.cfg, handNo: t.handNo, button: t.button, me,
    seats: t.seats.map((s) => s && { id: s.id, name: s.name, stack: s.stack, rebuys: s.rebuys, sitOut: s.sitOut }),
    hand: null, legal: legal(t, id),
  };
  if (h) {
    const shown = h.stage === 'done' && h.result.showdown;
    v.hand = {
      no: h.no, stage: h.stage, board: [...h.board], toAct: h.toAct, currentBet: h.currentBet, minRaise: h.minRaise,
      sbSeat: h.sbSeat, bbSeat: h.bbSeat, pot: h.order.reduce((n, s) => n + h.p[s].total, 0), result: h.result,
      players: Object.fromEntries(h.order.map((s) => [s, {
        bet: h.p[s].bet, total: h.p[s].total, folded: h.p[s].folded, allIn: h.p[s].allIn,
        cards: s === me || (shown && !h.p[s].folded) ? [...h.p[s].cards] : null,
      }])),
    };
  }
  return v;
}
