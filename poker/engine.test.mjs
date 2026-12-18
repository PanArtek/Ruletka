// Testy silnika: node --test poker/
import test from 'node:test';
import assert from 'node:assert/strict';
import { newDeck, shuffle, evaluate, createTable, sit, startHand, act, legal, viewFor, chips, rebuy, leave, timeout, seatOf } from './engine.mjs';

const ev = (s) => evaluate(s.split(' '));
/** Talia ułożona: karty w kolejności brania (najpierw po jednej dla każdego gracza, dwa razy, potem stół). */
const stacked = (inOrder) => { const first = inOrder.split(' '); const rest = newDeck().filter((c) => !first.includes(c)); return [...rest, ...first.reverse()]; };
function table(stacks, cfg) {
  const t = createTable(cfg);
  stacks.forEach((st, i) => { sit(t, { id: 'p' + i, name: 'G' + i }); t.seats[i].stack = st; });
  return t;
}
const must = (r) => { assert.equal(r.ok, true, r.error); return r; };

test('układy: kategorie i remisy', () => {
  assert.equal(ev('As Ks Qs Js Ts').name, 'Poker królewski');
  assert.equal(ev('5h 4h 3h 2h Ah').cat, 8);
  assert.deepEqual(ev('5h 4h 3h 2h Ah').tb, [5]);
  assert.equal(ev('9c 9d 9h 9s 2c Kd Ad').cat, 7);
  assert.deepEqual(ev('9c 9d 9h 9s 2c Kd Ad').tb, [9, 14]);
  assert.equal(ev('Kc Kd Kh 2s 2c 7d 7h').cat, 6);
  assert.deepEqual(ev('Kc Kd Kh 2s 2c 7d 7h').tb, [13, 7]);
  assert.deepEqual(ev('Kc Kd Kh 7s 7c 7d 2h').tb, [13, 7], 'dwie trójki dają fulla na wyższej');
  assert.equal(ev('2s 9s Ks 4s 7s As 3d').cat, 5);
  assert.deepEqual(ev('2s 9s Ks 4s 7s As 3d').tb, [14, 13, 9, 7, 4], 'kolor: pięć najwyższych z sześciu');
  assert.equal(ev('Ah 2c 3d 4s 5h Kd Qc').cat, 4);
  assert.deepEqual(ev('Ah 2c 3d 4s 5h Kd Qc').tb, [5], 'as jako jedynka');
  assert.deepEqual(ev('9h Tc Jd Qs Kh Ad 2c').tb, [14]);
  assert.equal(ev('7h 7c 7d Qs 2h Kd 3c').cat, 3);
  assert.deepEqual(ev('Ah Ac 9d 9s 4h 4d Kc').tb, [14, 9, 13], 'trzy pary: dwie najwyższe i kicker');
  assert.equal(ev('Ah Ac 9d 8s 4h 3d Kc').cat, 1);
  assert.equal(ev('Ah Qc 9d 8s 4h 3d Kc').cat, 0);
  assert.ok(ev('Ah Ac Kd 8s 4h').score > ev('As Ad Qd 8c 4d').score, 'kicker rozstrzyga');
  assert.equal(ev('Ah Ac Kd 8s 4h').score, ev('As Ad Kc 8c 4d').score, 'kolory kart nie mają rangi');
  assert.ok(ev('2c 2d 2h 3s 3c').score > ev('Ac Kc Qc Jc 9c').score, 'full bije kolor');
  assert.ok(ev('6c 5d 4h 3s 2c').score > ev('5c 4d 3h 2s Ac').score, 'strit do szóstki bije strita do piątki');
});

test('układy: liczby wszystkich 2 598 960 pięciokartowych rąk zgadzają się z tablicami', () => {
  const d = newDeck(), n = new Array(9).fill(0);
  for (let a = 0; a < 48; a++) for (let b = a + 1; b < 49; b++) for (let c = b + 1; c < 50; c++) for (let e = c + 1; e < 51; e++) for (let f = e + 1; f < 52; f++) n[evaluate([d[a], d[b], d[c], d[e], d[f]]).cat]++;
  assert.deepEqual(n, [1302540, 1098240, 123552, 54912, 10200, 5108, 3744, 624, 40]);
});

test('ocena 7 kart = najlepsza piątka z 21 możliwych (losowe 20 000 rąk)', () => {
  let seed = 12345; const rnd = (k) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % k; };
  for (let i = 0; i < 20000; i++) {
    const c = shuffle(newDeck(), rnd).slice(0, 7); let best = 0;
    for (let a = 0; a < 7; a++) for (let b = a + 1; b < 7; b++) best = Math.max(best, evaluate(c.filter((_, k) => k !== a && k !== b)).score);
    assert.equal(evaluate(c).score, best, c.join(' '));
  }
});

test('heads-up: button stawia małą ciemną i zaczyna, po flopie zaczyna duża ciemna', () => {
  const t = table([1000, 1000]);
  must(startHand(t));
  const h = t.hand;
  assert.equal(h.sbSeat, t.button); assert.notEqual(h.bbSeat, t.button);
  assert.equal(h.toAct, h.sbSeat);
  must(act(t, t.seats[h.sbSeat].id, { type: 'call' }));
  assert.equal(h.toAct, h.bbSeat, 'duża ciemna ma opcję');
  must(act(t, t.seats[h.bbSeat].id, { type: 'check' }));
  assert.equal(h.stage, 'flop'); assert.equal(h.board.length, 3); assert.equal(h.toAct, h.bbSeat);
});

test('trzech graczy: kolejność, minimalne przebicie, wygrana bez pokazywania kart', () => {
  const t = table([1000, 1000, 1000]);
  must(startHand(t)); const h = t.hand; // button 0, SB 1, BB 2, pierwszy mówi 0
  assert.deepEqual([t.button, h.sbSeat, h.bbSeat, h.toAct], [0, 1, 2, 0]);
  assert.equal(act(t, 'p1', { type: 'call' }).ok, false, 'nie w swojej kolejce');
  assert.equal(act(t, 'p0', { type: 'check' }).ok, false, 'nie można czekać przed ciemną');
  assert.equal(act(t, 'p0', { type: 'raise', amount: 15 }).ok, false, 'za małe przebicie');
  assert.deepEqual(legal(t, 'p0'), { fold: true, check: false, call: 10, canRaise: true, minTo: 20, maxTo: 1000 });
  must(act(t, 'p0', { type: 'raise', amount: 30 }));
  assert.equal(legal(t, 'p1').minTo, 50, 'po przebiciu o 20 kolejne musi być co najmniej o 20');
  must(act(t, 'p1', { type: 'fold' })); must(act(t, 'p2', { type: 'fold' }));
  assert.equal(h.stage, 'done'); assert.equal(h.result.showdown, false);
  assert.deepEqual(h.result.returned, [{ seat: 0, amount: 20 }]);
  assert.deepEqual([t.seats[0].stack, t.seats[1].stack, t.seats[2].stack], [1015, 995, 990]);
  assert.equal(viewFor(t, 'p1').hand.players[0].cards, null, 'zwycięzca bez sprawdzenia nie pokazuje kart');
});

test('pule boczne: trzech all-in o różnych stosach', () => {
  // p0 100 (najlepsza ręka), p1 300 (druga), p2 1000 (najgorsza). Button 0, SB 1, BB 2.
  const t = table([100, 300, 1000]);
  // kolejność rozdawania: SB(1), BB(2), BTN(0), potem drugi raz; stół: 2c 7d 9h 3s 4c
  must(startHand(t, { deck: stacked('Kc Qc Ac Kd Qd Ad 2c 7d 9h 3s 4c') }));
  assert.deepEqual(t.hand.p[0].cards, ['Ac', 'Ad']);
  must(act(t, 'p0', { type: 'allin' }));
  must(act(t, 'p1', { type: 'allin' }));
  must(act(t, 'p2', { type: 'call' }));
  const r = t.hand.result;
  assert.equal(t.hand.stage, 'done'); assert.equal(r.showdown, true);
  assert.deepEqual(r.pots.map((p) => [p.amount, p.winners]), [[300, [0]], [400, [1]]]);
  assert.deepEqual([t.seats[0].stack, t.seats[1].stack, t.seats[2].stack], [300, 400, 700]);
  assert.equal(chips(t), 1400);
});

test('niepełne przebicie all-in nie otwiera licytacji, dwa takie z rzędu już tak', () => {
  let t = table([1000, 1000, 150, 1000]); // button 0, SB 1, BB 2, pierwszy mówi 3
  must(startHand(t));
  must(act(t, 'p3', { type: 'raise', amount: 100 }));
  must(act(t, 'p0', { type: 'fold' })); must(act(t, 'p1', { type: 'fold' }));
  must(act(t, 'p2', { type: 'allin' })); // do 150: przebicie o 50, za mało na pełne
  assert.equal(t.hand.toAct, 3);
  assert.equal(legal(t, 'p3').canRaise, false);
  assert.equal(act(t, 'p3', { type: 'raise', amount: 400 }).ok, false);
  must(act(t, 'p3', { type: 'call' }));
  assert.equal(t.hand.stage, 'done'); assert.equal(chips(t), 3150);

  t = table([1000, 150, 200, 1000]); // SB 1 ma 150, BB 2 ma 200
  must(startHand(t));
  must(act(t, 'p3', { type: 'raise', amount: 100 }));
  must(act(t, 'p0', { type: 'fold' }));
  must(act(t, 'p1', { type: 'allin' })); // do 150
  must(act(t, 'p2', { type: 'allin' })); // do 200: razem pełne przebicie o 100
  assert.equal(legal(t, 'p3').canRaise, true);
});

test('duża ciemna za mniej niż ciemna: nadwyżka wraca', () => {
  const t = table([1000, 6]); // heads-up: button 0 = SB, p1 = BB z 6 żetonami
  must(startHand(t));
  must(act(t, 'p0', { type: 'call' }));
  assert.equal(t.hand.stage, 'done');
  assert.deepEqual(t.hand.result.returned, [{ seat: 0, amount: 4 }]);
  assert.equal(chips(t), 1006);
});

test('mała ciemna pasuje przeciw dużej ciemnej za 1 żeton: traci tylko 1', () => {
  const t = table([1000, 1]); // heads-up: p0 button i SB (5), p1 BB wchodzi za 1
  must(startHand(t));
  must(act(t, 'p0', { type: 'fold' }));
  assert.deepEqual(t.hand.result.returned, [{ seat: 0, amount: 4 }]);
  assert.deepEqual([t.seats[0].stack, t.seats[1].stack], [999, 2]);
});

test('podział puli i nieparzysty żeton', () => {
  const t = table([1000, 1000, 1000]); // SB 1 pasuje i zostawia 5: pula 25 na dwóch
  must(startHand(t, { deck: stacked('2c Ah Ad 2d 3d 3h Ks Kd Qc Js 9h') })); // p2 i p0 mają A-3 różnych kolorów
  must(act(t, 'p0', { type: 'call' })); must(act(t, 'p1', { type: 'fold' })); must(act(t, 'p2', { type: 'check' }));
  for (let i = 0; i < 3; i++) { must(act(t, 'p2', { type: 'check' })); must(act(t, 'p0', { type: 'check' })); }
  const r = t.hand.result;
  assert.deepEqual(r.pots[0].winners, [2, 0]);
  assert.deepEqual([t.seats[0].stack, t.seats[1].stack, t.seats[2].stack], [1002, 995, 1003], 'nieparzysty żeton dla pierwszego za buttonem');
});

test('widok gracza nie zdradza talii ani cudzych kart', () => {
  const t = table([1000, 1000, 1000]); must(startHand(t));
  const v = viewFor(t, 'p1'), txt = JSON.stringify(v);
  assert.equal(v.hand.deck, undefined);
  assert.deepEqual(v.hand.players[1].cards, t.hand.p[1].cards);
  for (const s of [0, 2]) { assert.equal(v.hand.players[s].cards, null); for (const c of t.hand.p[s].cards) assert.ok(!txt.includes(`"${c}"`), 'przeciek karty ' + c); }
  for (const c of t.hand.deck) assert.ok(!txt.includes(`"${c}"`), 'przeciek talii');
});

test('dolewka, wstanie od stołu, limit czasu', () => {
  const t = table([1000, 1000, 1000]); must(startHand(t));
  assert.equal(rebuy(t, 'p0').ok, false, 'dolewka tylko przy pustym stosie');
  must(timeout(t)); assert.equal(t.hand.p[0].folded, true, 'po czasie pas, gdy trzeba dołożyć');
  must(leave(t, 'p2')); // BB wstaje nie w swojej kolejce: pasuje, SB wygrywa
  assert.equal(t.hand.stage, 'done'); assert.equal(t.seats[1].stack, 1010);
  must(startHand(t)); assert.equal(seatOf(t, 'p2'), -1, 'miejsce zwolnione przed kolejnym rozdaniem');
  t.seats[0].stack = 0; assert.equal(rebuy(t, 'p0').ok, false, 'nie w trakcie rozdania, w którym gra');
});

test('gra losowa: 30 000 rozdań, żetony się zgadzają, nic się nie zacina', () => {
  let seed = 987654321; const rnd = (k) => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return seed % k; };
  let hands = 0, showdowns = 0, sidePots = 0, rejected = 0;
  for (let g = 0; hands < 30000; g++) {
    const n = 2 + rnd(8), t = createTable();
    for (let i = 0; i < n; i++) { sit(t, { id: 'p' + i, name: 'G' + i }); t.seats[i].stack = 1 + rnd(rnd(4) ? 400 : 3000); }
    let total = chips(t);
    for (let k = 0; k < 60; k++) {
      for (const s of t.seats) if (s && s.stack === 0) { // bankrut: dolewka, wstaje albo siedzi bez żetonów
        const r = rnd(4); if (r === 0) leave(t, s.id); else if (r === 1) { must(rebuy(t, s.id)); total += t.cfg.buyIn; }
      }
      if (!startHand(t, { rnd }).ok) break;
      hands++;
      const h = t.hand; let steps = 0;
      while (h.stage !== 'done') {
        assert.ok(++steps < 400, 'rozdanie się zapętliło');
        const s = h.toAct, p = h.p[s], id = t.seats[s].id, L = legal(t, id);
        assert.ok(p && !p.folded && !p.allIn && L, 'ruch ma gracz, który może grać');
        const before = JSON.stringify(t);
        // czasem celowo zły ruch: stan nie może się zmienić
        if (rnd(6) === 0) {
          const bad = [{ type: 'raise', amount: p.bet }, { type: 'raise', amount: L.maxTo == null ? 1e9 : L.maxTo + 1 }, { type: 'raise', amount: NaN }, { type: 'dance' }, ...(L.check ? [] : [{ type: 'check' }])][rnd(L.check ? 4 : 5)];
          const wrongId = 'p' + ((s + 1) % n);
          const r1 = act(t, id, bad), r2 = seatOf(t, wrongId) >= 0 ? act(t, wrongId, { type: 'fold' }) : { ok: false };
          assert.ok(!r1.ok && !r2.ok, 'zły ruch przyjęty: ' + JSON.stringify(bad)); assert.equal(JSON.stringify(t), before); rejected++;
        }
        const roll = rnd(10); let a;
        if (roll < 1) a = { type: 'fold' };
        else if (roll < 6 || !L.canRaise) a = L.check ? { type: 'check' } : { type: 'call' };
        else if (roll < 7) a = { type: 'allin' };
        else a = { type: 'raise', amount: L.minTo + rnd(Math.max(1, L.maxTo - L.minTo + 1)) };
        must(act(t, id, a));
        assert.equal(chips(t), total, 'żetony przed końcem rozdania');
        for (const q of t.seats) if (q) assert.ok(q.stack >= 0 && Number.isInteger(q.stack));
        if (h.stage !== 'done') for (const o of h.order) if (o !== h.toAct) { const vv = viewFor(t, t.seats[h.toAct].id); assert.equal(vv.hand.players[o].cards, null); }
      }
      assert.equal(chips(t), total, 'żetony po rozdaniu');
      const r = h.result; if (r.showdown) showdowns++; if (r.pots.length > 1) sidePots++;
      assert.equal(h.board.length === 5 || !r.showdown, true, 'sprawdzenie tylko przy pełnym stole');
      assert.equal(Object.values(r.nets).reduce((x, y) => x + y, 0), 0, 'wygrane i przegrane sumują się do zera');
      for (const pot of r.pots) {
        assert.ok(pot.winners.length > 0 && pot.winners.every((w) => pot.elig.includes(w)));
        if (r.showdown) { const sc = (s) => evaluate([...h.p[s].cards, ...h.board]).score; const best = Math.max(...pot.elig.map(sc)); assert.ok(pot.winners.every((w) => sc(w) === best) && pot.elig.every((e) => sc(e) < best || pot.winners.includes(e))); }
      }
      for (const s of h.order) {
        const cap = h.order.reduce((x, o) => x + (o === s ? 0 : Math.min(h.start[o], h.start[s])), 0);
        assert.ok(r.nets[s] <= cap, `gracz wygrał więcej, niż mógł pokryć: ${JSON.stringify({ s, net: r.nets[s], cap, start: h.start, nets: r.nets, pots: r.pots, totals: Object.fromEntries(h.order.map((o) => [o, [h.p[o].total, h.p[o].folded]])), returned: r.returned })}`);
        assert.ok(r.nets[s] >= -h.start[s]);
      }
    }
  }
  console.log(`  rozdań: ${hands}, ze sprawdzeniem: ${showdowns}, z pulami bocznymi: ${sidePots}, odrzuconych złych ruchów: ${rejected}`);
  assert.ok(hands >= 30000 && sidePots > 3000 && showdowns > 10000);
});
