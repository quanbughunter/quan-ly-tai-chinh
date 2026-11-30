import { useState } from 'react';
import { Check, Trash2 } from 'lucide-react';
import { store } from '@/lib/store-hooks.js';
import { todayStr } from '@logic/dates.js';
import { fmtMoney } from '@logic/money.js';
import { accountBalances } from '@logic/calc.js';
import { SELL_FROM, sellUsdt, sellProblem, buildSellDoc } from '@logic/sell.js';
import { openDialog, useDialog, confirmBox } from '@/lib/dialogs.jsx';
import { toast } from '@/lib/toast.js';
import { errMsg } from '@/lib/format.js';
import { lsGet, lsSet } from '@/lib/storage.js';
import { accountOptions, accById, holderName } from '@/lib/options.js';
import { Modal } from '@/components/ui/modal.jsx';
import { Button } from '@/components/ui/button.jsx';
import { Field, FieldRow } from '@/components/ui/field.jsx';
import { Input } from '@/components/ui/input.jsx';
import { MoneyInput, readAmount } from '@/components/ui/money-input.jsx';
import { SelectWithAdd, InfoNote } from '@/components/forms/pickers.jsx';
import { openAccountForm } from './account-form.jsx';

// Bán USDT: USDT ra khỏi ví (Bybit…), tiền vào thẻ của mình hoặc thẻ người khác giữ hộ (người đó nợ mình thêm).
// Lưu là giao dịch chuyển / đổi tiền (web/js/sell.js), không tính vào thu chi.
// Cách nhập: tỉ giá + số tiền đã nhận → số USDT cần bán tự chia ra (người mua hay chuyển rúp trước). Ô USDT vẫn sửa tay được.

const LAST_WALLET = 'qltc:sellWallet';
const LAST_TO = 'qltc:sellTo';
const rateKey = (cur) => `qltc:sellRate:${cur}`;

const isWallet = (a) => a && a.currency === SELL_FROM && !a.holderId && !a.archived;
const canReceive = (a) => a && a.currency !== SELL_FROM && !a.archived;

function pickWallet() {
  const last = accById(lsGet(LAST_WALLET));
  if (isWallet(last)) return last.id;
  return (store.all('accounts').find(isWallet) || {}).id || '';
}

function pickTo() {
  // Không tự chọn tài khoản người khác giữ hộ: phải chọn tay để khỏi ghi nhầm vào nợ của người khác.
  const last = accById(lsGet(LAST_TO));
  if (canReceive(last) && !last.holderId) return last.id;
  const own = store.all('accounts').filter((a) => canReceive(a) && !a.holderId);
  return (own.find((a) => a.currency === 'RUB') || own[0] || {}).id || '';
}

function SellForm({ tx: t, init = {} }) {
  const { close } = useDialog();
  const [st, setSt] = useState(() => {
    const toId = t ? t.toAccountId : init.toAccountId || pickTo();
    const toCur = (accById(toId) || {}).currency || 'RUB';
    return {
      date: t ? t.date : init.date || todayStr(),
      walletId: t ? t.accountId : init.walletId || pickWallet(),
      usdt: t ? String(t.amount) : '',
      received: t && t.toAmount != null ? String(t.toAmount) : '',
      rate: t ? String(t.rate || (t.amount ? Math.round((t.toAmount / t.amount) * 1e4) / 1e4 : '')) : lsGet(rateKey(toCur)) || '',
      toId,
      note: t ? t.note || '' : '',
    };
  });
  const patch = (p) => setSt((s) => ({ ...s, ...p }));

  const wallet = accById(st.walletId);
  const to = accById(st.toId);
  const toCur = to ? to.currency : 'RUB';
  const usdt = readAmount(st.usdt, SELL_FROM);
  const rate = readAmount(st.rate, toCur);
  const got = readAmount(st.received, toCur);
  const balances = accountBalances(store.all('accounts'), store.all('txs'));
  // Số đang có trong ví (khi sửa thì cộng lại phần của chính lệnh này).
  const inWallet = wallet ? (balances.get(wallet.id) || 0) + (t && t.accountId === wallet.id ? Number(t.amount) || 0 : 0) : 0;
  const who = to && to.holderId ? holderName(to) : '';
  const unit = toCur === 'VND' ? '₫' : toCur === 'RUB' ? '₽' : toCur;

  /** Tỉ giá hoặc số tiền nhận đổi → điền lại số USDT = tiền nhận ÷ tỉ giá (ô USDT vẫn sửa tay được sau đó). */
  const withUsdt = (s, cur) => {
    const u = sellUsdt(readAmount(s.received, cur), readAmount(s.rate, cur));
    return Number.isNaN(u) ? s : { ...s, usdt: String(u).replace('.', ',') };
  };
  const onRate = (v) => setSt((s) => withUsdt({ ...s, rate: v }, toCur));
  const onReceived = (v) => setSt((s) => withUsdt({ ...s, received: v }, toCur));

  function setTo(id) {
    const a = accById(id);
    // Đổi sang tiền tệ khác (₽ ↔ ₫) thì tỉ giá cũ không còn đúng: điền tỉ giá lần trước của tiền tệ đó.
    setSt((s) => {
      const before = (accById(s.toId) || {}).currency;
      if (!(a && before && a.currency !== before)) return { ...s, toId: id };
      return withUsdt({ ...s, toId: id, rate: lsGet(rateKey(a.currency)) || '' }, a.currency);
    });
  }

  async function onSave() {
    const problem = sellProblem({ wallet, usdt, rate, received: got, to });
    if (problem) return toast(problem, 'error');
    const doc = buildSellDoc({ id: t && t.id, ts: t && t.ts, date: st.date || todayStr(), wallet, usdt, rate, received: got, to, note: st.note });
    try {
      await store.put('txs', doc);
      lsSet(LAST_WALLET, wallet.id);
      if (!to.holderId) lsSet(LAST_TO, to.id);
      lsSet(rateKey(to.currency), String(rate));
      close();
      toast(`${t ? 'Đã sửa' : 'Đã ghi'} bán ${fmtMoney(usdt, SELL_FROM)}: +${fmtMoney(doc.toAmount, to.currency)} vào ${to.name}${who ? ` (${who})` : ''}.`, 'ok');
    } catch (e) { toast(errMsg(e), 'error'); }
    return null;
  }

  async function onDelete() {
    if (!(await confirmBox('Xóa lệnh bán USDT này? Số dư ví và tài khoản nhận sẽ được tính lại.', { okLabel: 'Xóa', danger: true }))) return;
    try { await store.del('txs', t.id); close(); toast('Đã xóa.', 'ok'); } catch (e) { toast(errMsg(e), 'error'); }
  }

  return (
    <Modal
      title={t ? 'Sửa lệnh bán USDT' : 'Bán USDT'}
      onSubmit={onSave}
      footer={(
        <>
          {t ? <Button variant="ghost" className="mr-auto text-destructive hover:bg-destructive/10 hover:text-destructive" onClick={onDelete}><Trash2 />Xóa</Button> : null}
          <Button variant="ghost" onClick={close}>Hủy</Button>
          <Button type="submit"><Check />Lưu</Button>
        </>
      )}
    >
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4" data-testid="sell-form">
        <FieldRow>
          <Field label="Ngày"><Input type="date" value={st.date} onChange={(e) => patch({ date: e.target.value })} /></Field>
          <Field label="Bán từ ví USDT" hint={wallet ? `Ví đang có ${fmtMoney(inWallet, SELL_FROM)}` : 'Ví Bybit: thêm tài khoản loại Crypto, tiền tệ USDT.'}>
            <SelectWithAdd
              options={accountOptions({ only: (a) => a.currency === SELL_FROM })}
              value={st.walletId}
              onChange={(v) => patch({ walletId: v })}
              placeholder="Chọn ví"
              addLabel="Ví USDT mới"
              onAdd={() => openAccountForm(null, { currency: SELL_FROM, kind: 'crypto', onSaved: (d) => patch({ walletId: d.id }) })}
            />
          </Field>
        </FieldRow>

        <FieldRow>
          <Field label={`Tỉ giá bán (${unit} / USDT)`}>
            <MoneyInput value={st.rate} onChange={onRate} currency={toCur} />
          </Field>
          <Field label={`Số ${unit} đã nhận`}>
            <MoneyInput value={st.received} onChange={onReceived} currency={toCur} />
          </Field>
        </FieldRow>

        <Field label="Tiền vào tài khoản" hint="Thẻ của bạn, hoặc thẻ của người khác (người đó nợ bạn thêm số tiền này).">
          <SelectWithAdd
            options={accountOptions({ held: true, only: (a) => a.currency !== SELL_FROM })}
            value={st.toId}
            onChange={setTo}
            placeholder="Chọn tài khoản nhận"
            addLabel="Tài khoản mới"
            onAdd={() => openAccountForm(null, { allowHeld: true, currency: 'RUB', onSaved: (d) => setTo(d.id) })}
          />
        </Field>

        <Field label="Số USDT cần bán" hint={`Tự tính = số ${unit} đã nhận ÷ tỉ giá. Sửa tay được nếu bạn bắn số USDT khác.`}>
          <MoneyInput value={st.usdt} onChange={(v) => patch({ usdt: v })} currency={SELL_FROM} />
        </Field>

        <div className="grid gap-1 rounded-2xl bg-muted/60 p-3.5" data-testid="sell-summary">
          <span className="text-xs font-semibold text-muted-foreground">Cần bắn cho người mua</span>
          <strong className="tnum text-xl">{Number.isNaN(usdt) ? '—' : fmtMoney(usdt, SELL_FROM)}</strong>
          {wallet && to && !Number.isNaN(got) && !Number.isNaN(usdt) ? (
            <span className="tnum text-[13px] text-muted-foreground">
              {`${wallet.name} −${fmtMoney(usdt, SELL_FROM)} · ${to.name}${who ? ` (${who})` : ''} +${fmtMoney(got, toCur)}`}
            </span>
          ) : null}
        </div>

        {who ? (
          <div data-testid="held-note">
            <InfoNote tone="primary">{`Tiền vào tài khoản ${who} giữ hộ: ${who} nợ bạn thêm ${Number.isNaN(got) ? 'số tiền này' : fmtMoney(got, toCur)} (xem trong Vay nợ).`}</InfoNote>
          </div>
        ) : null}
        {wallet && usdt > inWallet + 1e-9 ? (
          <p className="rounded-xl bg-warning/15 px-3 py-2 text-xs font-medium text-warning-foreground">{`Bán nhiều hơn số USDT đang có trong ví (${fmtMoney(inWallet, SELL_FROM)}). Vẫn lưu được nếu ví thật có thêm USDT chưa ghi.`}</p>
        ) : null}

        <Field label="Ghi chú">
          <Input value={st.note} placeholder="Ví dụ: P2P, người mua…" onChange={(e) => patch({ note: e.target.value })} />
        </Field>
        <p className="text-xs text-muted-foreground">Bán USDT là đổi tiền nên không tính vào thu chi trong tháng; chỉ số dư ví và tài khoản nhận thay đổi.</p>
      </div>
    </Modal>
  );
}

/** init: { tx?, walletId?, toAccountId?, date? } */
export function openSellForm(init = {}) {
  return openDialog(() => <SellForm tx={init.tx || null} init={init} />);
}
