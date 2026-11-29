import test from 'node:test';
import assert from 'node:assert/strict';
import { debtRows, debtBalances, lastDebtDates, overview, accountBalances, periodStats, heldMap, isHeld } from '../web/js/calc.js';
import { buildStatement, summarize, encodeStatement, decodeStatement } from '../web/js/statement.js';
import { partyUsage, planPartyDelete } from '../web/js/partydel.js';
import { isReceivingAccount, pickScholarshipAccountId } from '../web/js/scholarship.js';
import { pickProfitAccountId } from '../web/js/deals.js';

// Tài khoản người khác giữ hộ: khách chuyển rúp vào Sber của anh Nam → anh Nam nợ mình thêm. Mọi số ở đây là số tự đặt.
const accounts = [
  { id: 'my', name: 'Thẻ PSPB', currency: 'RUB', kind: 'card' },
  { id: 'vnd', name: 'Thẻ MB', currency: 'VND', kind: 'bank' },
  { id: 'nam', name: 'Sber', currency: 'RUB', kind: 'bank', holderId: 'pNam' },
  { id: 'hien', name: 'Tinkoff', currency: 'RUB', kind: 'bank', holderId: 'pHien' },
];
const rates = { RUB: 300 };

test('heldMap / isHeld: chỉ tài khoản có holderId', () => {
  assert.equal(isHeld(accounts[2]), true);
  assert.equal(isHeld(accounts[0]), false);
  assert.deepEqual([...heldMap(accounts).keys()], ['nam', 'hien']);
});

test('khoản thu vào tài khoản người khác giữ hộ = người đó nợ mình thêm; khoản chi từ đó = bớt nợ', () => {
  const txs = [
    { id: 'a', kind: 'income', amount: 10_000, currency: 'RUB', accountId: 'nam', date: '2026-11-01' },
    { id: 'b', kind: 'income', amount: 5_000, currency: 'RUB', accountId: 'nam', date: '2026-11-03' },
    { id: 'c', kind: 'expense', amount: 4_000, currency: 'RUB', accountId: 'nam', date: '2026-11-05' },
  ];
  assert.deepEqual(debtBalances(txs, accounts).get('pNam'), { RUB: 11_000 });
  // không truyền accounts thì như cũ (không biết tài khoản nào giữ hộ)
  assert.equal(debtBalances(txs).has('pNam'), false);
  const rows = debtRows(txs, accounts);
  assert.deepEqual(rows.map((r) => [r.kind, r.amount, r.currency, r.partyId]), [
    ['held_in', 10_000, 'RUB', 'pNam'], ['held_in', 5_000, 'RUB', 'pNam'], ['held_out', -4_000, 'RUB', 'pNam'],
  ]);
});

test('chi nhiều hơn số đang giữ → thành mình nợ người đó', () => {
  const txs = [
    { kind: 'income', amount: 3_000, currency: 'RUB', accountId: 'hien', date: '2026-11-01' },
    { kind: 'expense', amount: 8_000, currency: 'RUB', accountId: 'hien', date: '2026-11-02' },
  ];
  assert.deepEqual(debtBalances(txs, accounts).get('pHien'), { RUB: -5_000 });
});

test('cộng chung với vay nợ thường của cùng người, tách theo tiền tệ', () => {
  const txs = [
    { kind: 'lend', amount: 2_000_000, currency: 'VND', accountId: 'vnd', partyId: 'pNam', date: '2026-10-01' },
    { kind: 'repay_in', amount: 1_000, currency: 'RUB', accountId: 'my', partyId: 'pNam', date: '2026-10-02' },
    { kind: 'income', amount: 10_000, currency: 'RUB', accountId: 'nam', date: '2026-11-01' },
  ];
  assert.deepEqual(debtBalances(txs, accounts).get('pNam'), { VND: 2_000_000, RUB: 9_000 });
});

test('chuyển tiền: từ thẻ mình sang tài khoản giữ hộ = +, người giữ chuyển lại cho mình = −', () => {
  const txs = [
    { kind: 'transfer', amount: 7_000, currency: 'RUB', accountId: 'my', toAccountId: 'nam', date: '2026-11-01' },
    { kind: 'transfer', amount: 2_500, currency: 'RUB', accountId: 'nam', toAccountId: 'my', date: '2026-11-02' },
  ];
  assert.deepEqual(debtBalances(txs, accounts).get('pNam'), { RUB: 4_500 });
  assert.equal(accountBalances(accounts, txs).get('my'), -4_500);
});

test('tổng quan: tiền người khác giữ hộ không tính vào tiền của mình mà vào khoản người khác nợ — không tính hai lần', () => {
  const txs = [
    { kind: 'income', amount: 10_000, currency: 'RUB', accountId: 'nam', date: '2026-11-01' },
    { kind: 'income', amount: 1_000, currency: 'RUB', accountId: 'my', date: '2026-11-01' },
  ];
  const ov = overview({ accounts, txs, rates });
  assert.deepEqual(ov.cash, { RUB: 1_000, VND: 0 });
  assert.deepEqual(ov.receivable, { RUB: 10_000 });
  assert.equal(ov.base.net, 11_000 * 300);
  assert.equal(ov.balances.get('nam'), 10_000); // số dư tài khoản giữ hộ vẫn xem được
});

test('khoản thu / chi qua tài khoản giữ hộ vẫn tính vào thu chi trong kỳ như mọi khoản khác', () => {
  const txs = [
    { kind: 'income', amount: 10_000, currency: 'RUB', accountId: 'nam', date: '2026-11-01' },
    { kind: 'expense', amount: 4_000, currency: 'RUB', accountId: 'nam', date: '2026-11-02' },
  ];
  const s = periodStats(txs, { from: '2026-11-01', to: '2026-11-30' }, rates);
  assert.equal(s.income, 3_000_000);
  assert.equal(s.expense, 1_200_000);
});

test('ngày gần nhất của người giữ hộ tính cả giao dịch qua tài khoản đó', () => {
  const txs = [
    { kind: 'lend', amount: 1, currency: 'VND', partyId: 'pNam', date: '2026-10-01' },
    { kind: 'income', amount: 10_000, currency: 'RUB', accountId: 'nam', date: '2026-11-20' },
  ];
  assert.equal(lastDebtDates(txs, accounts).get('pNam'), '2026-11-20');
  assert.equal(lastDebtDates(txs).get('pNam'), '2026-10-01');
});

test('bảng công nợ gửi đi có dòng "nhận hộ" / "chuyển hộ" kèm tên tài khoản, mở lại được từ link', async () => {
  const txs = [
    { kind: 'lend', amount: 500, currency: 'RUB', accountId: 'my', partyId: 'pNam', date: '2026-10-30', ts: 1, note: 'Cho mượn' },
    { kind: 'income', amount: 10_000, currency: 'RUB', accountId: 'nam', date: '2026-11-01', ts: 2, note: 'Khách A' },
    { kind: 'expense', amount: 4_000, currency: 'RUB', accountId: 'nam', date: '2026-11-02', ts: 3, note: '' },
  ];
  const st = buildStatement({ txs, accounts, partyId: 'pNam', owner: 'Tôi', party: 'Anh Nam', asOf: '2026-11-29' });
  assert.deepEqual(st.c[0].r, [
    ['2026-10-30', 'lend', 500, 'Cho mượn'],
    ['2026-11-01', 'held_in', 10_000, 'Sber — Khách A'],
    ['2026-11-02', 'held_out', 4_000, 'Sber'],
  ]);
  assert.deepEqual(summarize(st), [{ cur: 'RUB', open: 0, up: 10_500, down: 4_000, balance: 6_500, count: 3 }]);
  const back = await decodeStatement(await encodeStatement(st));
  assert.deepEqual(back.c[0].r, st.c[0].r);
  // "từ ngày": phần trước gộp thành số dư đầu kỳ, có cả tiền giữ hộ
  const st2 = buildStatement({ txs, accounts, partyId: 'pNam', from: '2026-11-02' });
  assert.equal(st2.c[0].o, 10_500);
  assert.equal(st2.c[0].r.length, 1);
});

test('xóa người: xóa luôn tài khoản người đó giữ hộ và các giao dịch qua tài khoản đó', () => {
  const txs = [
    { id: 'x1', kind: 'income', amount: 10_000, currency: 'RUB', accountId: 'nam', date: '2026-11-01' },
    { id: 'x2', kind: 'transfer', amount: 1_000, currency: 'RUB', accountId: 'my', toAccountId: 'nam', date: '2026-11-02' },
    { id: 'x3', kind: 'lend', amount: 5, currency: 'VND', partyId: 'pNam', date: '2026-11-03' },
    { id: 'x4', kind: 'income', amount: 7, currency: 'RUB', accountId: 'my', date: '2026-11-03' },
  ];
  const u = partyUsage('pNam', { txs, accounts });
  assert.deepEqual(u.txs.map((t) => t.id), ['x1', 'x2', 'x3']);
  assert.deepEqual(u.heldAccounts.map((a) => a.id), ['nam']);
  assert.deepEqual(u.balance, { RUB: 11_000, VND: 5 });
  const plan = planPartyDelete('pNam', { txs, accounts });
  assert.deepEqual(plan.accountIds, ['nam']);
  assert.deepEqual(plan.txIds, ['x1', 'x2', 'x3']);
  // người chỉ có tài khoản giữ hộ, chưa có giao dịch, vẫn tính là "đang dùng"
  assert.equal(partyUsage('pHien', { txs: [], accounts }).used, true);
});

test('tài khoản giữ hộ không bao giờ được chọn làm thẻ nhận học bổng hay thẻ nhận lãi đổi tiền', () => {
  assert.equal(isReceivingAccount(accounts[2]), false);
  assert.equal(isReceivingAccount(accounts[0]), true);
  assert.equal(pickScholarshipAccountId([accounts[2], accounts[0]]), 'my');
  assert.equal(pickScholarshipAccountId([accounts[2]]), '');
  assert.equal(pickProfitAccountId([accounts[2], { id: 'v2', name: 'MB', currency: 'VND', holderId: 'pNam' }]), '');
  assert.equal(pickProfitAccountId(accounts), 'vnd');
});

// ── Vay nợ qua tài khoản của người kia (partyAccountId) ─────────────────────
const acc2 = [
  { id: 'alpha', name: 'Alpha', currency: 'RUB', kind: 'card' },
  { id: 'ozon', name: 'Ozon', currency: 'RUB', kind: 'bank', holderId: 'pHien' },
  { id: 'sberNam', name: 'Sber', currency: 'RUB', kind: 'bank', holderId: 'pNam' },
];
const debtOf = (txs, p = 'pHien') => (debtBalances(txs, acc2).get(p) || {}).RUB || 0;

test('anh Hiển trả nợ từ Ozon vào Alpha: Alpha +, Ozon −, nợ giảm đúng một lần', () => {
  const txs = [
    { kind: 'lend', amount: 5_000, currency: 'RUB', accountId: 'alpha', partyId: 'pHien', date: '2026-11-01' },
    { kind: 'repay_in', amount: 5_000, currency: 'RUB', accountId: 'alpha', partyId: 'pHien', partyAccountId: 'ozon', date: '2026-11-05' },
  ];
  const bal = accountBalances(acc2, txs);
  assert.equal(bal.get('alpha'), 0);
  assert.equal(bal.get('ozon'), -5_000);
  assert.equal(debtOf(txs), 0);
});

test('cả 4 loại vay nợ có tài khoản người kia: tiền hai đầu ngược chiều, nợ theo đúng dấu', () => {
  const one = (kind) => [{ kind, amount: 1_000, currency: 'RUB', accountId: 'alpha', partyId: 'pHien', partyAccountId: 'ozon', date: '2026-11-01' }];
  const cases = { lend: [-1_000, 1_000, 1_000], repay_out: [-1_000, 1_000, 1_000], repay_in: [1_000, -1_000, -1_000], borrow: [1_000, -1_000, -1_000] };
  for (const [kind, [alpha, ozon, debt]] of Object.entries(cases)) {
    const b = accountBalances(acc2, one(kind));
    assert.deepEqual([b.get('alpha'), b.get('ozon'), debtOf(one(kind))], [alpha, ozon, debt], kind);
  }
});

test('khách chuyển vào Ozon rồi anh Hiển chuyển lại về Alpha (ghi là Nhận trả): về 0, không trừ hai lần', () => {
  const txs = [
    { kind: 'income', amount: 10_000, currency: 'RUB', accountId: 'ozon', date: '2026-11-01' },
    { kind: 'repay_in', amount: 10_000, currency: 'RUB', accountId: 'alpha', partyId: 'pHien', partyAccountId: 'ozon', date: '2026-11-02' },
  ];
  assert.equal(debtOf(txs), 0);
  const b = accountBalances(acc2, txs);
  assert.equal(b.get('ozon'), 0);
  assert.equal(b.get('alpha'), 10_000);
  // ghi bằng Chuyển / đổi tiền thì cũng ra đúng như vậy
  const viaTransfer = [txs[0], { kind: 'transfer', amount: 10_000, currency: 'RUB', accountId: 'ozon', toAccountId: 'alpha', date: '2026-11-02' }];
  assert.equal(debtOf(viaTransfer), 0);
});

test('tài khoản người kia không thuộc người trong khoản nợ thì vẫn tính như tài khoản giữ hộ thường', () => {
  const txs = [{ kind: 'repay_in', amount: 2_000, currency: 'RUB', accountId: 'alpha', partyId: 'pHien', partyAccountId: 'sberNam', date: '2026-11-01' }];
  assert.equal(debtOf(txs, 'pHien'), -2_000);
  assert.equal(debtOf(txs, 'pNam'), -2_000); // tiền ra từ tài khoản anh Nam giữ
});

test('bảng gửi đi: dòng trả nợ ghi kèm tên tài khoản người kia; lọc theo tài khoản thấy giao dịch đó', async () => {
  const { filterTxs } = await import('../web/js/calc.js');
  const txs = [{ id: 'r1', kind: 'repay_in', amount: 3_000, currency: 'RUB', accountId: 'alpha', partyId: 'pHien', partyAccountId: 'ozon', date: '2026-11-03', ts: 1, note: 'đợt 1' }];
  const st = buildStatement({ txs, accounts: acc2, partyId: 'pHien' });
  assert.deepEqual(st.c[0].r, [['2026-11-03', 'repay_in', 3_000, 'Ozon — đợt 1']]);
  assert.deepEqual(filterTxs(txs, { accountId: 'ozon' }).map((t) => t.id), ['r1']);
  const u = partyUsage('pHien', { txs, accounts: acc2 });
  assert.deepEqual(u.balance, { RUB: -3_000 });
});
