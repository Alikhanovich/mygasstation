// Ishga tushirish: node test.mjs
// index.html ichidagi <script id="sim"> blokini brauzersiz sinaydi.
import { readFileSync } from 'node:fs';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import assert from 'node:assert/strict';

const html = readFileSync(new URL('./index.html', import.meta.url), 'utf8');
const code = html.match(/<script id="sim">([\s\S]*?)<\/script>/)[1];
const { CONFIG, LAYOUT, LANE, FUEL_IDS, STAFF_IDS, BUILD_IDS, GOAL_IDS, GameState, Economy, Events, Quests, Goals, Simulation } =
  new Function(code + ';return {CONFIG,LAYOUT,LANE,FUEL_IDS,STAFF_IDS,BUILD_IDS,GOAL_IDS,GameState,Economy,Events,Quests,Goals,Simulation}')();
const DT = CONFIG.MIN_PER_REAL_SEC / CONFIG.SIM_HZ;
const step = S => { if (S.pending) Simulation.resolve(S, 0); Simulation.update(S, DT); Simulation.events.length = 0; };
const until = (S, ok, max = 2e5) => { while (!ok(S)) { step(S); assert(max-- > 0, 'cheksiz kutish'); } };
const endDay = S => until(S, S => S.phase !== 'play');
const rich = seed => { // hammasi qurilgan, baklar to'la
  const S = GameState.create(seed); S.xp = 5000; S.balance = 1e10; for (let i = 0; i < 5; i++) Economy.buyPump(S);
  for (const b of BUILD_IDS) while (!Economy.buildUp(S, b)); for (const f of FUEL_IDS) while (!Economy.upgradeTank(S, f)); for (const r of STAFF_IDS) while (!Economy.hire(S, r));
  for (const f of FUEL_IDS) S.tanks[f].level = S.tanks[f].capacity; S.reputation = 95; return S;
};

/* Avto-o'yinchi: har 2 soatda buyurtma beradi va eng arzon qurilishni oladi. */
function play(seed, days, { ratio = 1, disc = 0, invest = true } = {}) {
  const S = GameState.create(seed); let full = 0, sum = 0;
  for (let d = 1; d <= days; d++) {
    let next = 480; for (const f of FUEL_IDS) Economy.setPrice(S, f, Economy.normPrice(S, f) * ratio); S.discount = disc;
    while (S.phase === 'play') {
      if (S.clock.minutes < 1440 && S.clock.minutes >= next) {
        next += 120; const keep = 3e6 + S.pumps.length * 1.5e6;
        if (!S.staff.supplier) for (const f of FUEL_IDS) { const n = Math.floor(Math.min(S.tanks[f].capacity * .5 - S.tanks[f].level - Economy.incoming(S, f), (S.balance - Economy.fixed(S)) / Economy.unitCost(S, f)) / 100) * 100; if (n > 0) assert.equal(Economy.orderFuel(S, f, n), null); }
        for (let go = invest; go;) {
          go = false;
          for (const r of STAFF_IDS) if (S.balance > keep + 2e6 && (r !== 'operator' || S.staff.operator < S.pumps.length - 1) && (r !== 'supplier' || d > 2) && !Economy.hire(S, r)) go = true;
          const opt = [['p', Economy.why.pump(S), Economy.pumpCost(S)], ...BUILD_IDS.map(b => [b, Economy.why.build(S, b), Economy.buildCost(S, b)])].filter(o => !o[1]).sort((a, b) => a[2] - b[2])[0];
          if (opt && S.balance > opt[2] + keep) { opt[0] === 'p' ? Economy.buyPump(S) : Economy.buildUp(S, opt[0]); go = true; }
        }
        if (!full && S.pumps.length === 6 && BUILD_IDS.every(b => S.build[b] === CONFIG.BUILD[b].cost.length)) full = d;
      }
      step(S);
    }
    sum += S.history.at(-1).trade / 1e6;
    if (S.phase === 'over') return { sum, over: true, full, days: S.history }; Simulation.nextDay(S);
  }
  return { sum, over: false, full, days: S.history };
}

if (!isMainThread) parentPort.postMessage(play(workerData.seed, workerData.days, workerData.opt));
else {
  const T = {
    "ijara yo'q: xodim va kreditsiz kunlik xarajat nol"() {
      const S = GameState.create(1); assert.equal(Economy.fixed(S), 0); S.balance = 1e9; Economy.buyPump(S); assert.equal(Economy.fixed(S), 0); assert(!('RENT_BASE' in CONFIG));
      Economy.hire(S, 'supplier'); assert.equal(Economy.fixed(S), CONFIG.STAFF.supplier.salary);
    },
    "kolonka, joy va yo'laklar bittadan mashinaga, bak manfiy emas, tiqilib qolmaydi"() {
      for (const seed of [5, 6]) {
        const S = rich(seed); S.staff.supplier = 0; let over = 0, pairs = 0; const seen = new Set();
        while (S.phase === 'play') {
          step(S); const uniq = (n, a) => assert.equal(new Set(a).size, a.length, n);
          for (const c of S.cars) seen.add(c.state);
          uniq('kolonka', S.cars.filter(c => c.state === 'TO_PUMP' || c.state === 'FUELING').map(c => c.pumpId)); uniq("yo'lak", S.cars.filter(c => c.bay !== undefined).map(c => c.bay));
          uniq('joy', S.cars.filter(c => (c.to === 'shop' || c.to === 'cafe') && c.spot >= 0).map(c => c.to + c.spot));
          assert(S.cars.length <= CONFIG.CAP_CARS); for (const f of FUEL_IDS) assert(S.tanks[f].level >= 0); assert(S.reputation >= 0 && S.reputation <= 100);
          for (let i = 0; i < S.cars.length; i++) for (let j = 0; j < i; j++) { const a = S.cars[i], b = S.cars[j]; pairs++; if (Math.hypot(a.x - b.x, a.y - b.y) < 1.8) over++; }
        }
        assert(S.stats.served > 150, 'xizmat ' + S.stats.served); assert(S.stats.nshop && S.stats.ncafe && S.stats.nwash);
        for (const s of ['PARKED', 'BACKING', 'WASH_Q', 'WASHING', 'LEAVING']) assert(seen.has(s), s);
        assert(over / pairs < .004, `ustma-ust ${(over / pairs * 100).toFixed(2)}%`);
      }
    },
    "mashinalar ustma-ust chiqmaydi va o'zaro kutib qotib qolmaydi"() {
      const L = 2.25, W = .86, hit = (a, b) => [a.a, a.a + Math.PI / 2, b.a, b.a + Math.PI / 2].every(t => {
        const c = Math.cos(t), s = Math.sin(t), r = o => L * Math.abs(Math.cos(o.a - t)) + W * Math.abs(Math.sin(o.a - t));
        return Math.abs((b.x - a.x) * c + (b.y - a.y) * s) < r(a) + r(b);
      });
      for (const [seed, pumps] of [[5, 6], [7, 6], [1, 1], [9, 1], [3, 3]]) {
        const S = rich(seed); S.pumps.length = pumps;
        while (S.phase === 'play') {
          step(S); for (const f of FUEL_IDS) S.tanks[f].level = S.tanks[f].capacity;
          S.cars.forEach((a, i) => { assert(a.wait < 120, `${a.state} ${a.wait.toFixed(0)} daqiqa kutdi`); for (let j = 0; j < i; j++) assert(!hit(a, S.cars[j]), `${a.state} va ${S.cars[j].state} ustma-ust`); });
        }
      }
    },
    "yo'lda sababsiz probka yo'q: oldi bo'sh mashina to'xtab turmaydi, bo'sh kolonka navbatni kutdirmaydi"() {
      for (const seed of [5, 6]) {
        const S = rich(seed); S.staff.supplier = 0; const still = new Map(); let idle = 0, worst = 0, worstIdle = 0;
        while (S.phase === 'play' && S.clock.minutes < 1439) {
          step(S); let ahead = Infinity, slot = 0; const line = S.cars.filter(c => c.state === 'ENTER' || c.state === 'QUEUE');
          for (const c of line) {
            // navbatdan chiqayotgan, lekin hali yo'lda turgan mashina ham oldinda hisoblanadi
            const out = Math.min(Infinity, ...S.cars.filter(o => (o.state === 'TO_PUMP' || o.state === 'LEAVE') && o.x < c.x && Math.hypot(o.x - c.x, o.y - c.y) < 9).map(o => c.s + Math.hypot(o.x - c.x, o.y - c.y)));
            const room = Math.min(LANE.len - slot++ * LAYOUT.SLOT, ahead - LAYOUT.SLOT, out - LAYOUT.SLOT) - c.s; ahead = c.s;
            const t = room > 2 && c.v < .3 ? (still.get(c.id) || 0) + DT : 0; still.set(c.id, t); worst = Math.max(worst, t);
          }
          idle = line[0]?.state === 'QUEUE' && S.pumps.some(p => !p.busy && !p.downUntil) ? idle + DT : 0; worstIdle = Math.max(worstIdle, idle);
        }
        assert(worst < 1, `yo'lda ${worst.toFixed(1)} daqiqa sababsiz turdi`); assert(worstIdle < 10, `bo'sh kolonka ${worstIdle.toFixed(1)} daqiqa kutdi`);
      }
    },
    "bo'sh bak: faqat yo'qotilgan, qisman to'lov"() {
      const S = GameState.create(3); until(S, S => S.cars.some(c => c.state === 'FUELING' && c.served > 1));
      const c = S.cars.find(c => c.state === 'FUELING'), rep = S.reputation, bal = S.balance; S.tanks[c.fuel].level = 0; step(S);
      assert.equal(S.stats.lost, 1); assert.equal(S.stats.served, 0); assert.equal(c.state, 'LEAVE'); assert(S.balance > bal); assert(Math.abs(rep - S.reputation - 1) < 1e-9);
    },
    'bir xil seed har tezlikda bir xil natija'() {
      const run = speed => { const S = rich(11); let acc = 0; while (S.phase === 'play') { acc += 1 / 60 * speed; let n = 0; while (acc >= 1 / 60 - 1e-12 && n < 24) { step(S); acc -= 1 / 60; n++; } } return JSON.stringify([S.history, S.balance, S.tanks]); };
      assert.equal(run(1), run(4));
    },
    'narxni normallashtirish bozor narxiga qaytaradi'() {
      const S = GameState.create(1); Object.assign(S.market, { ai92: 1.1, ai95: .9, ai98: 1, diesel: 1.04 }); Economy.setPrice(S, 'ai92', 14000); Economy.normalize(S);
      for (const f of FUEL_IDS) { assert(Math.abs(Simulation.priceRatio(S, f) - 1) < .006, f); assert(Math.abs(Simulation.attr(S, f) - 1) < .02); } assert.equal(S.tanks.ai92.price, 9900);
    },
    "chegirma: narx tushadi, oqim oshadi, ertasi kuni o'chadi"() {
      const S = GameState.create(1), a = Simulation.carsPerHour(S); Economy.setDiscount(S, .1); assert.equal(Economy.salePrice(S, 'ai92'), 8100); assert(Simulation.carsPerHour(S) > a * 1.4);
      Economy.setDiscount(S, .1); assert.equal(S.discount, 0); Economy.setDiscount(S, .05); endDay(S); Simulation.nextDay(S); assert.equal(S.discount, 0); assert.equal(S.tanks.ai92.price, 9000);
    },
    "ta'minotchi bakni o'zi to'ldiradi, oylikka pul qoldiradi"() {
      const S = GameState.create(9); S.balance = 60e6; Economy.hire(S, 'supplier'); S.supplyTarget = .95; for (let i = 0; i < 3; i++) { endDay(S); assert(FUEL_IDS.every(f => S.tanks[f].level > 0)); Simulation.nextDay(S); }
      const P = GameState.create(9); P.balance = 60e6; Economy.hire(P, 'supplier'); P.balance = 3e6; for (const f of FUEL_IDS) P.tanks[f].level = 0; Economy.autoSupply(P); assert(P.balance >= Economy.fixed(P)); assert(P.deliveries.length); assert.equal(P.deliveries[0].unit, CONFIG.FUELS[P.deliveries[0].fuel].cost * .97);
    },
    "tannarx o'rtacha narxdan hisoblanadi"() {
      const S = GameState.create(1), t = S.tanks.ai92; t.level = 100; t.avg = 7000; S.deliveries.push({ fuel: 'ai92', liters: 300, unit: 6000, day: 1, minutes: 480 }); Simulation.receive(S); assert.equal(t.level, 400); assert.equal(t.avg, 6250);
    },
    'qulflar, chegaralar va xodim shartlari'() {
      const S = GameState.create(1); S.balance = 0; assert.equal(Economy.orderFuel(S, 'ai92', 100), 'money'); assert.equal(Economy.buyPump(S), 'money'); S.balance = 1e10;
      assert.equal(Economy.buildUp(S, 'shop'), 'L2'); assert.equal(Economy.startAd(S, 'radio'), 'L2'); assert.equal(Economy.hire(S, 'seller'), 'need_shop'); assert.equal(Economy.hire(S, 'washer'), 'need_wash');
      assert.equal(Economy.buyPump(S), null); assert.equal(Economy.buyPump(S), 'L2'); assert.equal(Economy.orderFuel(S, 'ai92', 1e5), 'full'); assert.equal(Economy.orderFuel(S, 'ai92', -5), 'full');
      S.xp = 5000; assert.equal(Economy.buildUp(S, 'shop'), null); assert.equal(Economy.hire(S, 'seller'), null); assert.equal(Economy.hire(S, 'seller'), 'max'); Economy.hire(S, 'operator'); Economy.hire(S, 'operator'); assert.equal(Economy.hire(S, 'operator'), 'nopump');
      assert.equal(Economy.startAd(S, 'radio'), null); assert.equal(Economy.startAd(S, 'internet'), 'adon'); assert.equal(Economy.fire(S, 'seller'), null); assert.equal(Economy.fire(S, 'seller'), 'none');
      assert.equal(Economy.takeLoan(S, 5e6), null); assert.equal(Economy.takeLoan(S, 5e6), null); assert.equal(Economy.takeLoan(S, 1e6), 'limit'); assert.equal(Economy.repay(S, 5e6), null); assert.equal(S.loan.principal, 5e6);
      Economy.setPrice(S, 'ai92', 1); assert.equal(S.tanks.ai92.price, 6300); Economy.setPrice(S, 'ai92', 1e9); assert.equal(S.tanks.ai92.price, 15300);
    },
    'hodisalar: har tanlov ishlaydi, tanlovgacha vaqt turadi'() {
      for (const id in Events) for (let i = 0; i < Events[id].pick.length; i++) {
        const S = rich(7); if (id === 'branch') assert.equal(Economy.growBranch(S, 0), null); S.nextEvent = { id, at: 500 }; while (!S.pending) Simulation.update(S, DT); Simulation.events.length = 0; const m = S.clock.minutes; Simulation.update(S, DT); assert.equal(S.clock.minutes, m, id);
        Simulation.resolve(S, i); assert.equal(S.pending, null); if (id === 'breakdown' && i === 1) { const p = S.pumps.find(p => p.downUntil); assert(p); until(S, () => !p.downUntil); assert(S.clock.minutes >= m + 239); }
        endDay(S); assert(Number.isFinite(S.balance)); assert.equal(S.phase, 'summary');
      }
    },
    'vazifa mukofoti bir marta, daraja ochiladi'() {
      const S = GameState.create(2); S.quests = [{ type: 'serve', goal: 1, reward: 1e6, done: false }]; until(S, S => S.stats.served === 2); assert.equal(S.stats.bonus, 1e6); assert.equal(S.xp, 2 + CONFIG.QUEST_XP);
      Economy.addXP(S, 300); assert.equal(Economy.level(S), 3); assert.equal(S.stats.bonus, 1e6 + 5e6);
      const N = GameState.create(2); N.quests = [{ type: 'fewlost', goal: 500, reward: 1e6, done: false }]; until(N, S => S.stats.served > 25); assert(!N.quests[0].done); endDay(N); assert(N.quests[0].done);
    },
    'saqlash va yuklash'() {
      const S = rich(4); until(S, S => S.cars.some(c => c.state === 'FUELING')); Economy.orderFuel(S, 'ai92', 100); Economy.takeLoan(S, 1e6); Economy.startAd(S, 'internet'); S.discount = .1; S.weather = 'rain'; Economy.growBranch(S, 0); Economy.growBranch(S, 1); S.branches[1].off = 2; S.total.served = 777; S.goals.liters = 4; S.nextEvent = { id: 'festival', at: 900 }; S.pumps[2].downUntil = 700;
      const L = GameState.fromSave(GameState.toSave(S)); assert(L.pumps.every(p => !p.busy)); assert.equal(L.cars.length, 0);
      for (const k of ['balance', 'tanks', 'market', 'deliveries', 'loan', 'stats', 'clock', 'seed', 'staff', 'build', 'xp', 'ad', 'discount', 'nextEvent', 'weather', 'wasRain', 'branches', 'total', 'goals']) assert.deepEqual(L[k], S[k], k); assert.equal(L.pumps[2].downUntil, 700); assert.equal(L.quests.length, 3); endDay(L);
      const E = GameState.create(4); E.balance = 5e7; Economy.hire(E, 'supplier'); endDay(E); const M = GameState.fromSave(GameState.toSave(E)); assert.equal(M.balance, E.balance); assert.equal(M.clock.day, 2); assert.equal(M.clock.minutes, 480); assert.equal(M.stats.served, 0); assert.equal(E.phase, 'summary');
    },
    "eski (ijarali) o'yin saqlovi o'qiladi, buzilgani null"() {
      const t = f => ({ level: 500, capacity: CONFIG.FUELS[f].capacity, upgrades: 0, price: CONFIG.FUELS[f].sell });
      const old = { version: 1, savedAt: 1, seed: 5, day: 6, minutes: 700, speed: 2, balance: 2e7, reputation: 80, negativeDays: 0, pumpCount: 3, tanks: Object.fromEntries(FUEL_IDS.map(f => [f, t(f)])), deliveries: [{ fuel: 'ai92', liters: 100, day: 6, minutes: 730 }], staff: [{ id: 0, pumpId: 0 }, { id: 1, pumpId: 1 }], loan: { principal: 1e6 }, stats: { served: 9, lost: 1, revenue: 1e6, cogs: 8e5, restockSpend: 0, investSpend: 0, repStart: 75 }, history: [{ day: 1, served: 40, lost: 2, netProfit: 1e6, reputation: 72 }], achieved: false, settings: { sound: true, tutorialDone: true } };
      const S = GameState.fromSave(JSON.stringify(old)); assert.equal(S.pumps.length, 3); assert.equal(S.balance, 2e7); assert.equal(S.staff.operator, 2); assert.equal(S.stats.served, 9); endDay(S); assert.equal(S.phase, 'summary');
      const good = JSON.parse(GameState.toSave(GameState.create(1)));
      for (const bad of ['', '{', 'null', '[]', '{"version":3}', '{"version":2}', '{"version":1}', ...[{ balance: 'x' }, { tanks: {} }, { balance: null }, { market: null }, { quests: 5 }, { down: [] }, { staff: null }].map(x => JSON.stringify({ ...good, ...x }))]) assert.equal(GameState.fromSave(bad), null, bad);
      const L = GameState.fromSave(JSON.stringify({ ...good, down: Array(99).fill(0), reputation: 500, build: { shop: 99, cafe: -4, wash: 1 }, staff: { operator: 99, supplier: 9, seller: 9, washer: 9 } })); assert.equal(L.pumps.length, 6); assert.equal(L.reputation, 100); assert.deepEqual(L.build, { shop: 3, cafe: 0, wash: 1 }); assert.deepEqual(L.staff, { operator: 6, supplier: 1, seller: 1, washer: 1 });
    },
    'sof foyda va balans mos'() {
      const S = rich(2); S.staff.supplier = 0; Economy.growBranch(S, 0); Economy.takeLoan(S, 5e6); const b = S.balance - S.stats.bonus; endDay(S); const s = S.summary;
      assert(Math.abs(s.trade - (s.revenue - s.cogs + s.shop + s.cafe + s.wash + s.branch + s.bonus - s.fees - s.ads - s.salary - s.interest)) < 1e-2); assert(s.branch > 0); assert.equal(s.interest, 75000);
      assert(Math.abs(S.balance - (b + s.revenue + s.shop + s.cafe + s.wash + s.branch + s.bonus - s.fees - s.salary - s.interest)) < 1e-2);
    },
    "ertalabki pul + sof foyda + kredit = balans, hamma xarid ayriladi"() {
      const S = GameState.create(8); S.xp = 5000; S.balance = 9e8; const start = S.balance;
      Economy.buyPump(S); Economy.upgradeTank(S, 'ai92'); Economy.buildUp(S, 'shop'); Economy.growBranch(S, 0); Economy.hire(S, 'supplier'); Economy.startAd(S, 'internet'); Economy.orderFuel(S, 'ai95', 100); Economy.takeLoan(S, 5e6); Economy.repay(S, 1e6); Economy.fee(S, 3e5);
      endDay(S); const s = S.summary; assert(s.invest > 0 && s.hire > 0 && s.fuel > 0 && s.ads > 0);
      assert(Math.abs(s.start - start) < 1, `${s.start} ${start}`); assert(Math.abs(start + s.profit + 4e6 - S.balance) < 1); assert(s.profit < s.trade);
    },
    "daraja cheksiz: jadvaldan keyin ham o'sadi, har biri ko'proq tajriba so'raydi va mukofot beradi"() {
      const S = GameState.create(1), X = CONFIG.LEVEL_XP; for (let l = 1; l <= X.length; l++) assert.equal(Economy.xpFor(l), X[l - 1]);
      for (let l = 2; l < 40; l++) assert(Economy.xpFor(l + 1) - Economy.xpFor(l) >= Economy.xpFor(l) - Economy.xpFor(l - 1), 'daraja ' + l);
      S.xp = Economy.xpFor(20) - 1; assert.equal(Economy.level(S), 19); const b = S.balance; Economy.addXP(S, 1); assert.equal(Economy.level(S), 20); assert.equal(S.balance - b, CONFIG.LEVEL_BONUS * 20); assert(Economy.perk(S) > 1.2);
    },
    "filiallar: daraja va pul shart, tartib bilan ochiladi, kuniga daromad beradi, obro'ga bog'liq"() {
      const S = GameState.create(1); S.balance = 1e12; assert.equal(Economy.growBranch(S, 0), 'L5'); S.xp = 5000; S.balance = 1; assert.equal(Economy.growBranch(S, 0), 'money'); S.balance = 1e12; assert.equal(Economy.growBranch(S, 1), 'prev');
      const c0 = Economy.branchCost(S, 0); assert.equal(Economy.growBranch(S, 0), null); assert.equal(S.balance, 1e12 - c0 + CONFIG.GOAL_REWARD); assert(Economy.branchCost(S, 1) > c0); // birinchi filial yutuq mukofotini ham beradi
      S.balance = 1e18; let last = 0; for (let i = 0; i < 30; i++) { const c = Economy.branchCost(S, 0); assert(c > last); last = c; Economy.growBranch(S, 0); } assert.equal(S.branches[0].level, 31); S.balance = 1e12; // kengaytirish tugamaydi
      S.reputation = 90; const hi = Economy.branchIncome(S, 0); S.reputation = 30; assert(Economy.branchIncome(S, 0) < hi * .6); endDay(S); assert(S.summary.branch > 0); Simulation.nextDay(S); S.branches[0].off = 2; assert.equal(Economy.branchIncome(S, 0), 0); endDay(S); assert.equal(S.summary.branch, 0); Simulation.nextDay(S); assert.equal(S.branches[0].off, 1);
      for (let i = 1; i < CONFIG.BRANCH.count; i++) assert.equal(Economy.growBranch(S, i), null); assert.equal(S.branches.length, CONFIG.BRANCH.count);
    },
    "yutuqlar: har bosqich bir marta to'lanadi, keyingisi kattaroq, kun almashsa ikki marta sanalmaydi"() {
      const S = GameState.create(3); S.quests = []; until(S, S => S.stats.served >= 5); S.total.served = 95; const b = S.stats.bonus; Goals.check(S); assert.equal(S.goals.served, 1); assert.equal(S.stats.bonus - b, CONFIG.GOAL_REWARD); Goals.check(S); assert.equal(S.stats.bonus - b, CONFIG.GOAL_REWARD); assert(Goals.goal('served', 1) > Goals.goal('served', 0));
      const v = Goals.value(S, 'served'); assert.equal(v, S.total.served + S.stats.served); endDay(S); const served = S.stats.served; assert.equal(S.total.served, 95 + served); assert.equal(Goals.value(S, 'served'), 95 + served); Simulation.nextDay(S); assert.equal(Goals.value(S, 'served'), 95 + served); assert.equal(S.total.days, 1);
      for (const id of GOAL_IDS) assert(Number.isFinite(Goals.value(S, id)), id);
    },
    "ob-havo: hammasi uchraydi, yomg'irda kafe to'ladi va moyka bo'shaydi, ertasiga moyka gavjum"() {
      const S = rich(5), n = { clear: 0, cloud: 0, rain: 0 }; for (let i = 0; i < 600; i++) { Simulation.rollWeather(S); n[S.weather]++; } assert(n.clear > n.cloud && n.cloud > n.rain * .9 && n.rain > 80, JSON.stringify(n));
      const share = (w, was, b) => { S.weather = w; S.wasRain = was; return Simulation.share(S, b); }; assert(share('rain', false, 'cafe') > share('clear', false, 'cafe') * 1.4); assert(share('rain', false, 'wash') < share('clear', false, 'wash') * .5); assert(share('clear', true, 'wash') > share('clear', false, 'wash') * 1.4);
      S.weather = 'clear'; const a = Simulation.carsPerHour(S); S.weather = 'rain'; assert(Simulation.carsPerHour(S) < a); for (const w of ['clear', 'cloud', 'rain']) for (const was of [true, false]) assert(share(w, was, 'wash') + share(w, was, 'cafe') < .8); // do'konga qolgani boradi
    },
    "yangi maydonlarsiz saqlov (oldingi versiya) o'qiladi, buzuq qiymatlar tuzatiladi"() {
      const S = rich(6); endDay(S); Simulation.nextDay(S); const o = JSON.parse(GameState.toSave(S)); for (const k of ['weather', 'wasRain', 'branches', 'total', 'goals']) delete o[k]; delete o.stats.branch;
      const L = GameState.fromSave(JSON.stringify(o)); assert(L); assert.equal(L.weather, 'clear'); assert.deepEqual(L.branches, []); assert.equal(L.total.served, S.history[0].served); assert.equal(L.stats.branch, 0); assert.equal(L.balance, S.balance); endDay(L); assert(Number.isFinite(L.balance));
      const B = GameState.fromSave(JSON.stringify({ ...o, weather: 'qor', branches: Array(50).fill({ level: 3, off: -4, k: 99 }), total: { served: 5 }, goals: { served: 2, begona: 9 } })); assert.equal(B.weather, 'clear'); assert.equal(B.branches.length, CONFIG.BRANCH.count); assert.deepEqual(B.branches[0], { level: 3, off: 0, k: 1.5 }); assert.equal(B.total.liters, 0); assert.equal(B.goals.served, 2); assert(!('begona' in B.goals));
    },
    "24:00: navbat jarimasiz ketadi; 3 kun manfiy balans = o'yin tugadi"() {
      const S = GameState.create(8); until(S, S => S.clock.minutes > 1080 && S.cars.some(c => c.state === 'QUEUE')); S.clock.minutes = 1440 - DT / 2; const lost = S.stats.lost; endDay(S); assert.equal(S.stats.lost, lost); assert.equal(S.history.length, 1); step(S); assert.equal(S.history.length, 1);
      const N = GameState.create(2), ph = []; for (let i = 0; i < 3; i++) { N.balance = -1e9; endDay(N); ph.push(N.phase); Simulation.nextDay(N); } assert.deepEqual(ph, ['summary', 'summary', 'over']);
    },
  };
  // mantiq sinovlari va balans o'yinlari bir vaqtda ketadi
  const DAYS = 26, V = { base: {}, disc10: { disc: .1 }, cheap: { ratio: .9 }, dear: { ratio: 1.15 }, gouge: { ratio: 1.3 }, lazy: { invest: false } };
  const jobs = Object.entries(V).flatMap(([n, opt]) => [1, 2, 3, 4].map(k => ({ n, data: { seed: k * 7919 + 1, days: DAYS, opt } }))), R = Object.fromEntries(Object.keys(V).map(n => [n, []]));
  const lane = async () => { for (let j; (j = jobs.shift());) R[j.n].push(await new Promise((res, rej) => new Worker(new URL(import.meta.url), { workerData: j.data }).on('message', res).on('error', rej))); }, runs = Promise.all([1, 2, 3, 4].map(lane)); // ko'pi bilan 4 ta ishchi: xotira kam kompyuterda ham ishlaydi
  let bad = 0; const say = (ok, n) => { if (!ok) bad++; console.log(ok ? 'OK  ' : 'XATO', n); };
  for (const [n, f] of Object.entries(T)) try { f(); say(true, n); } catch (e) { say(false, n + '\n     ' + e.message); }
  await runs; const avg = n => R[n].reduce((s, x) => s + x.sum, 0) / R[n].length, day = (d, k) => R.base.reduce((s, x) => s + x.days[d - 1][k], 0) / 4;
  for (const d of [1, 2, 3, 5, 10, 15, 20, 26]) console.log(`     ${d}-kun: mijoz ${day(d, 'served').toFixed(0)}, yo'qotilgan ${day(d, 'lost').toFixed(0)}, foyda ${(day(d, 'trade') / 1e6).toFixed(1)} mln, obro' ${day(d, 'reputation').toFixed(0)}`);
  const full = R.base.map(x => x.full); say(full.every(f => f >= 14 && f <= 26), `hammasi qurilgan kun: ${full}`); say(R.base.every(x => !x.over), "bozor narxida bankrotlik yo'q");
  say(avg('base') > avg('cheap') && avg('base') > avg('dear') && avg('base') > avg('gouge') * 5, `bozor narxi eng foydali: ${avg('base').toFixed(0)} mln > 0.9x ${avg('cheap').toFixed(0)}, 1.15x ${avg('dear').toFixed(0)}, 1.3x ${avg('gouge').toFixed(0)}`);
  say(avg('disc10') > avg('base') * .7 && avg('disc10') < avg('base') * 1.15, `doimiy −10% chegirma: ${avg('disc10').toFixed(0)} mln`); say(avg('lazy') < avg('base') * .5, `hech narsa qurmaslik: ${avg('lazy').toFixed(0)} mln`);
  console.log(bad ? `\n${bad} ta xato` : "\nHammasi o'tdi"); process.exit(bad ? 1 : 0);
}
