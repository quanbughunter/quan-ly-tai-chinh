import test from 'node:test';
import assert from 'node:assert/strict';
import { sellReceived, sellUsdt, sellProblem, buildSellDoc, isSell, SELL_SUB } from '../web/js/sell.js';
import { accountBalances, debtBalances, periodStats, overview } from '../web/js/calc.js';

// Bán USDT trên Bybit, tiền rúp vào thẻ mình hoặc thẻ người khác (giữ hộ). Số liệu tự đặt.
const accounts = [
  { id: 'bybit', name: 'Bybit', kind: 'crypto', currency: 'USDT', opening: 1_000 },
  { id: 'alpha', name: 'Alpha', kind: 'card', currency: 'RUB' },
  { id: 'mb', name: 'MB', kind: 'bank', currency: 'VND' },
  { id: 'ozon', name: 'Ozon', kind: 'bank', currency: 'RUB', holderId: 'pHien' },
];
const by = Object.fromEntries(accounts.map((a) => [a.id, a]));

test('số tiền nhận = USDT × tỉ giá, làm tròn theo tiền nhận', () => {
  assert.equal(sellReceived(500, 81.35, 'RUB'), 40_675);
  assert.equal(sellReceived(123.45, 80.123, 'RUB'), 9_891.18);
  assert.equal(sellReceived(100, 26_543.6, 'VND'), 2_654_360);
  assert.ok(Number.isNaN(sellReceived(0, 80, 'RUB')));
  assert.ok(Number.isNaN(sellReceived(10, 0, 'RUB')));
});

test('thiếu hoặc sai thông tin thì báo rõ', () => {
  const ok = { wallet: by.bybit, usdt: 10, rate: 80, to: by.alpha };
  assert.equal(sellProblem(ok), '');
  assert.match(sellProblem({ ...ok, wallet: null }), /ví USDT/);
  assert.match(sellProblem({ ...ok, wallet: by.alpha }), /USDT/);
  assert.match(sellProblem({ ...ok, usdt: 0 }), /số USDT/);
  assert.match(sellProblem({ ...ok, rate: '' }), /tỉ giá/);
  assert.match(sellProblem({ ...ok, to: null }), /nhận tiền/);
  assert.match(sellProblem({ ...ok, to: { id: 'u2', currency: 'USDT' } }), /không phải USDT/);
});

test('bản ghi: chuyển / đổi tiền từ ví sang tài khoản nhận, có tỉ giá', () => {
  const d = buildSellDoc({ date: '2026-11-30', wallet: by.bybit, usdt: 500, rate: 81.35, to: by.alpha, note: ' P2P ' });
  assert.deepEqual(d, {
    kind: 'transfer', sub: SELL_SUB, date: '2026-11-30', accountId: 'bybit', amount: 500, currency: 'USDT',
    toAccountId: 'alpha', toAmount: 40_675, rate: 81.35, note: 'P2P',
  });
  assert.equal(isSell(d), true);
  assert.equal(isSell({ kind: 'transfer' }), false);
  const e = buildSellDoc({ id: 'x', ts: 5, date: '2026-11-30', wallet: by.bybit, usdt: 1, rate: 80, to: by.alpha });
  assert.equal(e.id, 'x');
  assert.equal(e.ts, 5);
});

test('bán vào thẻ mình: ví giảm USDT, thẻ tăng rúp, không tính vào thu chi', () => {
  const txs = [buildSellDoc({ date: '2026-11-30', wallet: by.bybit, usdt: 500, rate: 81.35, to: by.alpha })];
  const b = accountBalances(accounts, txs);
  assert.equal(b.get('bybit'), 500);
  assert.equal(b.get('alpha'), 40_675);
  const s = periodStats(txs, { from: '2026-11-01', to: '2026-11-30' }, { RUB: 300, USDT: 26_500 });
  assert.equal(s.income, 0);
  assert.equal(s.expense, 0);
});

test('bán vào thẻ anh Hiển (giữ hộ): anh Hiển nợ mình thêm đúng số rúp, không cộng vào tiền của mình', () => {
  const txs = [buildSellDoc({ date: '2026-11-30', wallet: by.bybit, usdt: 200, rate: 80, to: by.ozon })];
  assert.deepEqual(debtBalances(txs, accounts).get('pHien'), { RUB: 16_000 });
  const ov = overview({ accounts, txs, rates: { RUB: 300, USDT: 26_500 } });
  assert.deepEqual(ov.receivable, { RUB: 16_000 });
  assert.equal(ov.cash.USDT, 800);
  assert.equal(ov.cash.RUB, 0);
});

test('bán lấy đồng vào thẻ MB cũng được', () => {
  const txs = [buildSellDoc({ date: '2026-11-30', wallet: by.bybit, usdt: 100, rate: 26_500, to: by.mb })];
  assert.equal(accountBalances(accounts, txs).get('mb'), 2_650_000);
});

test('nhập tỉ giá + số rúp đã nhận → tự chia ra số USDT cần bán (người mua chuyển rúp trước)', () => {
  assert.equal(sellUsdt(40_675, 81.35), 500);
  assert.equal(sellUsdt(10_000, 81.35), 122.93);
  assert.equal(sellUsdt(2_650_000, 26_500), 100);
  assert.ok(Number.isNaN(sellUsdt(0, 80)));
  assert.ok(Number.isNaN(sellUsdt(8_000, '')));
});

test('lưu theo số rúp thật đã nhận, không tính lại từ USDT đã làm tròn', () => {
  // 10.000 ₽ ÷ 81,35 = 122,926… → 122,93 USDT; 122,93 × 81,35 = 10.000,36 ₽ nhưng phải giữ đúng 10.000 ₽
  const d = buildSellDoc({ date: '2026-11-30', wallet: by.bybit, usdt: 122.93, rate: 81.35, received: 10_000, to: by.alpha });
  assert.equal(d.amount, 122.93);
  assert.equal(d.toAmount, 10_000);
  assert.equal(d.rate, 81.35);
  assert.match(sellProblem({ wallet: by.bybit, usdt: 1, rate: 80, received: 0, to: by.alpha }), /số tiền đã nhận/);
  assert.equal(sellProblem({ wallet: by.bybit, usdt: 1, rate: 80, received: 80, to: by.alpha }), '');
});
