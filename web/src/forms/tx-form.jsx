import { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Check, Trash2 } from 'lucide-react';
import { store, useStore } from '@/lib/store-hooks.js';
import { TX_KINDS } from '@logic/model.js';
import { todayStr, monthLabel } from '@logic/dates.js';
import { fmtNum, fmtMoney, impliedRate } from '@logic/money.js';
import { newDebt, planOf, buildQuickDocs } from '@logic/quicksave.js';
import {
  SCHOLARSHIP_NAME, isScholarshipCategory, isReceivingAccount, defaultScholarshipAccountId, resolveScholarshipInput,
  validateScholarshipEntry, saveScholarshipEntry, scholarshipClash,
} from '@logic/scholarship.js';
import { openDialog, useDialog, confirmBox } from '@/lib/dialogs.jsx';
import { toast } from '@/lib/toast.js';
import { errMsg } from '@/lib/format.js';
import { lsGet, lsSet } from '@/lib/storage.js';
import { accountOptions, categoryOptions, partyOptions, currencyOptions, accById, partyById, holderName } from '@/lib/options.js';
import { Modal } from '@/components/ui/modal.jsx';
import { Button } from '@/components/ui/button.jsx';
import { Field, FieldRow } from '@/components/ui/field.jsx';
import { Input } from '@/components/ui/input.jsx';
import { Select } from '@/components/ui/select.jsx';
import { Segmented } from '@/components/ui/segmented.jsx';
import { MoneyInput, readAmount } from '@/components/ui/money-input.jsx';
import { SelectWithAdd, InfoNote } from '@/components/forms/pickers.jsx';
import { ShareDebt } from '@/components/forms/quick-item.jsx';
import { ScholarshipSync } from '@/components/forms/scholarship-sync.jsx';
import { SHARE_ME_KEY, SHARE_PEOPLE_KEY } from '@/components/forms/quick-helpers.js';
import { DEBT_KINDS, NO_ACCOUNT_LABEL, NO_ACCOUNT_NOTE } from './constants.js';
import { openAccountForm } from './account-form.jsx';
import { openPartyForm } from './party-form.jsx';
import { openDealTxNotice, openScholarshipTxNotice } from './notices.jsx';
import { openSellForm } from './sell-form.jsx';
import { isSell } from '@logic/sell.js';

const GROUPS = [
  { value: 'expense', label: 'Chi' },
  { value: 'income', label: 'Thu' },
  { value: 'transfer', label: 'Chuyển / đổi' },
  { value: 'debt', label: 'Vay nợ' },
  { value: 'adjust', label: 'Điều chỉnh' },
];
const groupOf = (kind) => (DEBT_KINDS.includes(kind) ? 'debt' : kind || 'expense');
const str = (v) => (v == null ? '' : String(v));
const nameOf = (id) => (partyById(id) || {}).name || '?';
/** Đổi tiền tệ thì các phần nhập tay của người chia nợ không còn đúng đơn vị → bỏ, chia đều lại. */
const resetShares = (debt) => ({ ...debt, manual: {}, bad: {}, text: {} });

/** Loại giao dịch được chọn tài khoản người khác giữ hộ (thu, chi, chuyển). Vay nợ / điều chỉnh thì không. */
const HELD_GROUPS = ['expense', 'income', 'transfer'];

function defaultAccountId(init, t) {
  const last = lsGet('qltc:lastAccount');
  // Không tự chọn sẵn tài khoản người khác giữ hộ: phải chọn tay để khỏi ghi nhầm tiền của mình vào nợ của người khác.
  const lastOk = last && accById(last) && !accById(last).holderId;
  const pick = init.accountId || (t && t.accountId) || (lastOk ? last : '') || (accountOptions()[0] || {}).value || '';
  return accById(pick) ? pick : '';
}

function initialState(init, t, defAcc) {
  return {
    group: t ? groupOf(t.kind) : init.group || (init.kind ? groupOf(init.kind) : 'expense'),
    debtKind: t && DEBT_KINDS.includes(t.kind) ? t.kind : (DEBT_KINDS.includes(init.kind) ? init.kind : 'lend'),
    date: t ? t.date : init.date || todayStr(),
    accountId: t ? (accById(t.accountId) ? t.accountId : '') : defAcc,
    toAccountId: t ? t.toAccountId || '' : '',
    amount: t ? str(t.amount) : '',
    toAmount: t ? str(t.toAmount) : '',
    // Tiền tệ của khoản: theo tài khoản; Vay nợ chọn riêng; khoản Chi/Thu không gắn tài khoản cũng chọn riêng.
    currency: t ? t.currency : (accById(defAcc) || {}).currency || 'VND',
    accountAmount: t ? str(t.accountAmount) : '',
    partyId: t ? t.partyId || '' : init.partyId || '',
    // Vay nợ: tài khoản của chính người đó ở đầu bên kia (ví dụ anh Hiển trả từ Ozon của anh ấy). Không bắt buộc.
    partyAccountId: t ? t.partyAccountId || '' : init.partyAccountId || '',
    categoryId: t ? t.categoryId || '' : '',
    note: t ? t.note || '' : '',
    // Chia khoản chi cho người trong Vay nợ (chỉ khi thêm mới khoản chi).
    debt: { ...newDebt({ includeMe: lsGet(SHARE_ME_KEY) !== '0' }), text: {} },
    // Khoản thu danh mục «Học bổng» ghi vào mục Học bổng MIIGAiK. Sửa khoản thu cũ ở thẻ không phải ₽ thì mặc định tắt để vẫn lưu được.
    sch: { on: t ? isReceivingAccount(accById(t.accountId)) : true, month: '', availableDate: '' },
  };
}

/** Vay nợ có tài khoản người kia: tiền đi từ đâu sang đâu và nợ đổi thế nào (đổi đúng một lần). */
function mirrorNote(kind, name, mine, theirs, amt, cur) {
  const v = amt > 0 ? fmtMoney(amt, cur) : 'số tiền';
  const inflow = kind === 'repay_in' || kind === 'borrow';
  const flow = inflow
    ? `${theirs} −${v} → ${mine ? `${mine} +${v}` : 'bạn nhận'}`
    : `${mine ? `${mine} −${v}` : 'bạn chuyển'} → ${theirs} +${v}`;
  const debt = {
    lend: `${name} nợ bạn thêm ${v}`,
    repay_in: `${name} bớt nợ bạn ${v}`,
    borrow: `bạn nợ ${name} thêm ${v}`,
    repay_out: `bạn bớt nợ ${name} ${v}`,
  }[kind];
  return `${flow}. ${debt.charAt(0).toUpperCase()}${debt.slice(1)}.`;
}

/** Dòng giải thích khi chọn tài khoản người khác giữ hộ. */
function heldNote(group, who, toWho) {
  if (group === 'income') return `Tài khoản ${who} giữ hộ: khoản thu này cộng vào số ${who} nợ bạn (trong Vay nợ).`;
  if (group === 'expense') return `Tài khoản ${who} giữ hộ: khoản chi này trừ vào số ${who} nợ bạn (chi nhiều hơn số đang giữ thì thành bạn nợ ${who}).`;
  if (who && toWho) return `Từ tài khoản ${who} giữ hộ sang tài khoản ${toWho} giữ hộ: ${who} bớt nợ, ${toWho} nợ thêm.`;
  if (who) return `${who} chuyển tiền đang giữ hộ sang tài khoản của bạn: số ${who} nợ bạn giảm đi.`;
  return `Chuyển vào tài khoản ${toWho} giữ hộ: số ${toWho} nợ bạn tăng thêm.`;
}

function TxForm({ init }) {
  useStore();
  const { close } = useDialog();
  const t = init.tx || null;
  const [defAcc] = useState(() => defaultAccountId(init, t));
  const [st, setSt] = useState(() => initialState(init, t, defAcc));
  const patch = (p) => setSt((s) => ({ ...s, ...p }));

  const { group } = st;
  const isDebt = group === 'debt';
  const kind = isDebt ? st.debtKind : group;
  const a = accById(st.accountId);
  const to = accById(st.toAccountId);
  const canNone = group === 'expense' || group === 'income' || isDebt;
  const noAcc = !a && (group === 'expense' || group === 'income');
  const cur = isDebt ? st.currency : a ? a.currency : st.currency;
  const cross = isDebt && !!a && a.currency !== cur; // khoản nợ khác tiền tệ với tài khoản
  const outflow = st.debtKind === 'lend' || st.debtKind === 'repay_out';
  // Tài khoản của người kia (người đó giữ, cùng tiền tệ với khoản nợ). Không còn khớp người / tiền tệ thì bỏ qua.
  const partyName = isDebt && st.partyId ? nameOf(st.partyId) : '';
  const pa = accById(st.partyAccountId);
  const paOk = !!(isDebt && pa && pa.holderId === st.partyId && pa.currency === cur);
  const paOptions = isDebt && st.partyId
    ? [{ value: '', label: '— Không ghi —' }, ...store.all('accounts')
      .filter((x) => x.holderId === st.partyId && !x.archived && x.currency === cur)
      .sort((x, y) => x.name.localeCompare(y.name, 'vi'))
      .map((x) => ({ value: x.id, label: `${x.name} · ${x.currency}` }))]
    : [];
  const canShare = !t && group === 'expense';
  const shareOn = canShare && st.debt.mode !== 'none';
  // Trừ nợ, hoặc cộng nợ mà không tính phần của mình: không còn khoản chi nào để phân loại.
  const hideCat = shareOn && (st.debt.mode === 'sub' || !st.debt.includeMe);
  // Khoản thu chọn danh mục «Học bổng»: đồng bộ sang mục Học bổng MIIGAiK (tháng + ngày có + ngày nhận), không tạo khoản thu rời.
  const isSch = group === 'income' && isScholarshipCategory(st.categoryId);
  const schOn = isSch && st.sch.on;
  const schInput = resolveScholarshipInput(st.sch, st.date);
  const schProblem = schOn
    ? validateScholarshipEntry({ ...schInput, amount: readAmount(st.amount, cur) || 1, accountId: st.accountId }, store.all('accounts')) || scholarshipClash(schInput.month, t ? t.id : '')
    : '';

  const heldOk = HELD_GROUPS.includes(group);
  const heldWho = a && a.holderId ? holderName(a) : '';
  const toHeldWho = group === 'transfer' && to && to.holderId ? holderName(to) : '';

  const setGroup = (v) => setSt((s) => {
    const n = { ...s, group: v };
    if ((v === 'transfer' || v === 'adjust') && !s.accountId) n.accountId = defAcc;
    // Vay nợ / điều chỉnh không dùng tài khoản người khác giữ hộ → về tài khoản mặc định của mình.
    if (!HELD_GROUPS.includes(v) && (accById(n.accountId) || {}).holderId) {
      const own = accById(defAcc) && !accById(defAcc).holderId ? defAcc : '';
      n.accountId = own;
      if (accById(own)) n.currency = accById(own).currency;
    }
    const acc = accById(n.accountId);
    if (v === 'debt' && acc) n.currency = acc.currency; // mặc định: khoản nợ cùng tiền tệ với tài khoản
    return n;
  });
  const setAccount = (v) => setSt((s) => {
    const acc = accById(v);
    const next = acc ? acc.currency : s.currency;
    return { ...s, accountId: v, currency: next, debt: next === s.currency ? s.debt : resetShares(s.debt) };
  });
  const patchDebt = (p) => setSt((s) => ({ ...s, debt: { ...s.debt, ...p } }));
  const patchSch = (p) => setSt((s) => ({ ...s, sch: { ...s.sch, ...p } }));
  // Chọn «Học bổng» mà tài khoản chưa phải thẻ ₽ → chuyển sang thẻ ₽ nhận học bổng (nếu có) để khỏi nhập sai tiền tệ.
  const setCategory = (v) => setSt((s) => {
    const n = { ...s, categoryId: v };
    if (s.group === 'income' && isScholarshipCategory(v) && !isReceivingAccount(accById(s.accountId))) {
      const acc = accById(defaultScholarshipAccountId());
      if (acc) { n.accountId = acc.id; n.currency = acc.currency; }
    }
    return n;
  });

  const amtLabel = group === 'adjust' ? 'Số tiền điều chỉnh (+ hoặc −)' : cross ? 'Số tiền ghi nợ' : 'Số tiền';
  const amtNum = readAmount(st.amount, cur);

  let rateText = '';
  if (cross) rateText = impliedRate(amtNum, cur, readAmount(st.accountAmount, a.currency), a.currency);
  let transferRate = '';
  const toCross = group === 'transfer' && to && a && to.currency !== a.currency;
  if (toCross) {
    const x = amtNum;
    const y = readAmount(st.toAmount, to.currency);
    if (x > 0 && y > 0) transferRate = y / x < 1 ? `Tỷ giá ngầm: 1 ${to.currency} = ${fmtNum(x / y, 2)} ${a.currency}` : `Tỷ giá ngầm: 1 ${a.currency} = ${fmtNum(y / x, 2)} ${to.currency}`;
  }

  async function onSave() {
    const amount = amtNum;
    const debtCur = isDebt ? st.currency : null;
    if (kind === 'adjust') { if (!amount) return toast('Nhập số tiền điều chỉnh khác 0.', 'error'); } else if (!(amount > 0)) return toast('Nhập số tiền lớn hơn 0.', 'error');
    if (!st.date) return toast('Chọn ngày.', 'error');
    if (!isDebt && !canNone && !a) return toast('Chọn tài khoản.', 'error');
    if (isDebt && !st.partyId) return toast('Chọn người liên quan đến khoản vay nợ.', 'error');
    if (shareOn) return onSaveShared(amount);
    if (schOn) return onSaveScholarship(amount);
    const doc = {
      id: t ? t.id : undefined, ts: t ? t.ts : undefined,
      date: st.date, kind, amount, currency: debtCur || (a ? a.currency : st.currency),
      accountId: a ? a.id : '', note: st.note.trim(),
    };
    if (debtCur && a && a.currency !== debtCur) {
      const aa = readAmount(st.accountAmount, a.currency);
      if (!(aa > 0)) return toast(`Nhập số tiền ${outflow ? 'trừ khỏi' : 'cộng vào'} tài khoản (${a.currency}).`, 'error');
      doc.accountAmount = aa;
    }
    if (group === 'expense' || group === 'income') doc.categoryId = st.categoryId || '';
    if (isDebt) doc.partyId = st.partyId;
    if (isDebt && paOk) doc.partyAccountId = pa.id;
    if (group === 'transfer') {
      if (!to) return toast('Chọn tài khoản nhận.', 'error');
      if (to.id === a.id) return toast('Tài khoản nhận phải khác tài khoản gửi.', 'error');
      doc.toAccountId = to.id;
      if (to.currency !== a.currency) {
        const ta = readAmount(st.toAmount, to.currency);
        if (!(ta > 0)) return toast(`Nhập số tiền nhận được (${to.currency}).`, 'error');
        doc.toAmount = ta;
      }
    }
    try {
      await store.put('txs', doc);
      if (a && !a.holderId) lsSet('qltc:lastAccount', a.id);
      close();
      toast(t ? 'Đã cập nhật giao dịch.' : 'Đã lưu giao dịch.', 'ok');
    } catch (e) { toast(errMsg(e), 'error'); }
  }

  // Thu + danh mục Học bổng: ghi vào mục Học bổng MIIGAiK (tháng mới hoặc cập nhật tháng đã có) cùng khoản thu ₽ vào thẻ.
  // Đang sửa một khoản thu cũ thì khoản đó được chuyển thành giao dịch của tháng (không tạo thêm → không bị tính hai lần).
  async function onSaveScholarship(amount) {
    if (schProblem) return toast(schProblem, 'error');
    try {
      const { item, updated } = await saveScholarshipEntry(
        { ...schInput, amount, accountId: st.accountId, note: st.note.trim() },
        { adoptTxId: t ? t.id : '' },
      );
      close();
      toast(`${updated ? 'Đã cập nhật' : 'Đã thêm'} ${monthLabel(item.month).toLowerCase()} ở mục ${SCHOLARSHIP_NAME}: +${fmtMoney(amount, cur)} vào ${a ? a.name : 'thẻ'}.`, 'ok');
    } catch (e) { toast(errMsg(e), 'error'); }
  }

  // Chi + Cộng nợ / Trừ nợ: ghi nhiều giao dịch cùng lúc (giống Nhập nhanh).
  async function onSaveShared(amount) {
    const item = { kind: 'expense', amount, currency: cur, note: st.note.trim(), categoryId: st.categoryId || '', debt: st.debt };
    const plan = planOf(item);
    if (!plan.ok) return toast(plan.error || 'Cách chia chưa hợp lệ.', 'error');
    const { docs } = buildQuickDocs({ items: [item], account: a || null, date: st.date, nameOf });
    try {
      await store.putMany('txs', docs);
      if (a) lsSet('qltc:lastAccount', a.id);
      lsSet(SHARE_PEOPLE_KEY, JSON.stringify(st.debt.partyIds));
      close();
      toast(`Đã lưu ${docs.length} giao dịch (gắn với Vay nợ).`, 'ok');
    } catch (e) { toast(errMsg(e), 'error'); }
  }

  async function onDelete() {
    if (!(await confirmBox('Xóa giao dịch này? Số dư sẽ được tính lại.', { okLabel: 'Xóa', danger: true }))) return;
    try { await store.del('txs', t.id); close(); toast('Đã xóa.', 'ok'); } catch (e) { toast(errMsg(e), 'error'); }
  }

  const footer = (
    <>
      {t ? <Button variant="ghost" className="mr-auto text-destructive hover:bg-destructive/10 hover:text-destructive" onClick={onDelete}><Trash2 />Xóa</Button> : null}
      <Button variant="ghost" onClick={close}>Hủy</Button>
      <Button type="submit"><Check />Lưu</Button>
    </>
  );

  return (
    <Modal title={t ? 'Sửa giao dịch' : 'Thêm giao dịch'} onSubmit={onSave} footer={footer}>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <Segmented options={GROUPS} value={group} onChange={setGroup} aria-label="Loại giao dịch" className="[&_button]:px-2 [&_button]:text-[12.5px] sm:[&_button]:px-3 sm:[&_button]:text-[13px]" />

        {group === 'income' && !t ? (
          <button type="button" data-testid="tx-sell" onClick={() => { close(); openSellForm(); }} className="-mt-1 flex items-center justify-between gap-3 rounded-2xl border border-dashed px-3.5 py-2.5 text-left text-[13px] hover:bg-muted">
            <span><strong className="font-semibold">Bán USDT?</strong> <span className="text-muted-foreground">Lấy USDT từ ví, tiền vào thẻ của bạn hoặc của người khác.</span></span>
            <span className="shrink-0 font-semibold text-primary">Mở →</span>
          </button>
        ) : null}

        {isDebt ? (
          <>
            <Field label="Loại">
              <Select options={DEBT_KINDS.map((k) => ({ value: k, label: TX_KINDS[k] }))} value={st.debtKind} onChange={(v) => patch({ debtKind: v })} />
            </Field>
            <Field label="Người">
              <SelectWithAdd options={partyOptions()} value={st.partyId} onChange={(v) => patch({ partyId: v })} addLabel="Người mới" onAdd={() => openPartyForm({ onSaved: (p) => patch({ partyId: p.id }) })} />
            </Field>
          </>
        ) : null}

        <FieldRow>
          <Field label={schOn ? 'Ngày thực nhận' : 'Ngày'}><Input type="date" value={st.date} onChange={(e) => patch({ date: e.target.value })} /></Field>
          <Field label={group === 'transfer' ? 'Từ tài khoản' : isDebt ? (outflow ? 'Tài khoản của bạn (chuyển đi)' : 'Tài khoản của bạn (nhận tiền)') : 'Tài khoản'}>
            <SelectWithAdd
              options={accountOptions({ none: canNone ? NO_ACCOUNT_LABEL : null, held: heldOk })}
              value={st.accountId}
              onChange={setAccount}
              placeholder="Chọn tài khoản"
              addLabel="Tài khoản mới"
              onAdd={() => openAccountForm(null, { allowHeld: heldOk, onSaved: (d) => setAccount(d.id) })}
            />
          </Field>
        </FieldRow>

        {heldWho || toHeldWho ? (
          <div className="-mt-2" data-testid="held-note">
            <InfoNote tone="primary">{heldNote(group, heldWho, toHeldWho)}</InfoNote>
          </div>
        ) : null}

        <AnimatePresence initial={false}>
          {noAcc ? (
            <motion.div key="noacc" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} className="-mt-2 overflow-hidden">
              <InfoNote tone="primary">{NO_ACCOUNT_NOTE}</InfoNote>
            </motion.div>
          ) : null}
        </AnimatePresence>

        {group === 'transfer' ? (
          <Field label="Sang tài khoản">
            <SelectWithAdd
              options={accountOptions({ none: '— Chọn —', held: true })}
              value={st.toAccountId}
              onChange={(v) => patch({ toAccountId: v })}
              addLabel="Tài khoản mới"
              onAdd={() => openAccountForm(null, { allowHeld: true, onSaved: (d) => patch({ toAccountId: d.id }) })}
            />
          </Field>
        ) : null}

        {isDebt || noAcc ? (
          <Field
            label={isDebt ? 'Tiền tệ khoản nợ' : 'Tiền tệ'}
            hint={isDebt && a && a.currency !== cur ? `Khác tiền tệ của tài khoản (${a.currency}) — nhập thêm số tiền thực ra / vào tài khoản bên dưới.` : null}
          >
            <Select options={currencyOptions} value={st.currency} onChange={(v) => setSt((s) => ({ ...s, currency: v, debt: v === s.currency ? s.debt : resetShares(s.debt) }))} />
          </Field>
        ) : null}

        {isDebt && st.partyId ? (
          <div className="grid gap-1.5" data-testid="party-account">
            <Field label={outflow ? `Vào tài khoản của ${partyName}` : `${partyName} chuyển từ tài khoản`}>
              <SelectWithAdd
                options={paOptions}
                value={paOk ? st.partyAccountId : ''}
                onChange={(v) => patch({ partyAccountId: v })}
                placeholder="— Không ghi —"
                addLabel={`Tài khoản mới của ${partyName}`}
                onAdd={() => openAccountForm(null, { holderId: st.partyId, currency: cur, onSaved: (d) => patch({ partyAccountId: d.id }) })}
              />
            </Field>
            <InfoNote tone={paOk ? 'primary' : 'muted'}>
              {paOk
                ? mirrorNote(st.debtKind, partyName, a ? a.name : '', pa.name, amtNum, cur)
                : `Không bắt buộc. Chọn tài khoản ${partyName} dùng để ${outflow ? 'nhận' : 'chuyển'} thì số dư tài khoản đó cũng đổi theo (danh sách chỉ có tài khoản ${cur}).`}
            </InfoNote>
          </div>
        ) : null}

        <Field label={`${amtLabel}${cur && (a || isDebt || noAcc) ? ` (${cur})` : ''}`} hint="Gõ được: 25k, 1,5tr, 5tr2, 3tr+500k, 45k*3, 450k/3 — hoặc bấm nút máy tính bên phải ô.">
          <MoneyInput value={st.amount} onChange={(v) => patch({ amount: v })} currency={cur} />
        </Field>

        {cross ? (
          <div className="grid gap-1.5">
            <Field label={`${outflow ? 'Trừ khỏi' : 'Cộng vào'} ${a.name} (${a.currency})`} hint="Số tiền thực tế đi ra / đi vào tài khoản này.">
              <MoneyInput value={st.accountAmount} onChange={(v) => patch({ accountAmount: v })} currency={a.currency} />
            </Field>
            {rateText ? <p className="tnum text-xs text-muted-foreground">Tỷ giá ngầm: {rateText}</p> : null}
          </div>
        ) : null}

        {toCross ? (
          <div className="grid gap-1.5">
            <Field label={`Số nhận được (${to.currency})`}>
              <MoneyInput value={st.toAmount} onChange={(v) => patch({ toAmount: v })} currency={to.currency} />
            </Field>
            {transferRate ? <p className="tnum text-xs text-muted-foreground">{transferRate}</p> : null}
          </div>
        ) : null}

        {(group === 'expense' || group === 'income') && !hideCat ? (
          <Field label="Danh mục">
            <Select options={categoryOptions(group)} value={st.categoryId} onChange={setCategory} />
          </Field>
        ) : null}

        {isSch ? <ScholarshipSync sch={st.sch} onChange={patchSch} receivedDate={st.date} problem={schProblem} /> : null}

        <Field label="Ghi chú">
          <Input value={st.note} placeholder="Ví dụ: ăn trưa, tiền nhà…" onChange={(e) => patch({ note: e.target.value })} />
        </Field>

        {canShare ? (
          <div className="grid grid-cols-[minmax(0,1fr)] gap-2.5 rounded-2xl border bg-card p-3" data-testid="tx-share">
            <ShareDebt item={{ amount: amtNum, currency: cur, debt: st.debt }} patchDebt={patchDebt} />
          </div>
        ) : null}
      </div>
    </Modal>
  );
}

/** init: { tx?, group?, kind?, partyId?, accountId?, date? } */
export function openTxForm(init = {}) {
  const t = init.tx || null;
  if (t && t.dealId) return openDealTxNotice(t);
  if (t && t.scholarshipId) return openScholarshipTxNotice(t);
  if (isSell(t)) return openSellForm({ tx: t }); // lệnh bán USDT có form riêng
  if (!store.all('accounts').length && (init.group === 'transfer' || init.group === 'adjust')) {
    // Chuyển / điều chỉnh cần tài khoản: mở form tạo tài khoản ngay, lưu xong quay lại form giao dịch.
    toast('Chưa có tài khoản nào — tạo tài khoản đầu tiên nhé.');
    openAccountForm(null, { onSaved: () => openTxForm(init) });
    return null;
  }
  return openDialog(() => <TxForm init={init} />);
}
