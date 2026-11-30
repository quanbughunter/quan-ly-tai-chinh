import { useState } from 'react';
import { Check, Trash2 } from 'lucide-react';
import { store } from '@/lib/store-hooks.js';
import { ACCOUNT_KINDS } from '@logic/model.js';
import { openDialog, useDialog, confirmBox } from '@/lib/dialogs.jsx';
import { toast } from '@/lib/toast.js';
import { errMsg } from '@/lib/format.js';
import { currencyOptions, partyOptions, partyById } from '@/lib/options.js';
import { Modal } from '@/components/ui/modal.jsx';
import { Button } from '@/components/ui/button.jsx';
import { Field, FieldRow } from '@/components/ui/field.jsx';
import { Input } from '@/components/ui/input.jsx';
import { Select } from '@/components/ui/select.jsx';
import { CheckRow } from '@/components/ui/checkbox.jsx';
import { MoneyInput, readAmount } from '@/components/ui/money-input.jsx';
import { Segmented } from '@/components/ui/segmented.jsx';
import { SelectWithAdd, InfoNote } from '@/components/forms/pickers.jsx';
import { openPartyForm } from './party-form.jsx';

const OWNERS = [
  { value: 'me', label: 'Của tôi' },
  { value: 'other', label: 'Người khác giữ hộ' },
];

/**
 * Thêm / sửa tài khoản. Tài khoản "người khác giữ hộ" (holderId): tài khoản ngân hàng của người khác mà tiền của
 * mình đôi khi chuyển vào (ví dụ khách đổi tiền chuyển vào Sber của anh Nam). Tiền vào = người đó nợ mình thêm.
 * @param {{ allowHeld?: boolean, holderId?: string, currency?: string, kind?: string }} opts  allowHeld: cho chọn "Người khác giữ hộ"; holderId: chọn sẵn người giữ; currency / kind: chọn sẵn tiền tệ / loại
 */
function AccountForm({ account: a, onSaved, allowHeld = false, holderId: presetHolder = '', currency: presetCurrency = '', kind: presetKind = '' }) {
  const { close } = useDialog();
  const used = a ? store.all('txs').some((t) => t.accountId === a.id || t.toAccountId === a.id || t.partyAccountId === a.id) : false;
  const [st, setSt] = useState(() => {
    const held = a ? !!a.holderId : !!presetHolder;
    return {
      owner: held ? 'other' : 'me', holderId: a ? a.holderId || '' : presetHolder,
      name: a ? a.name : '', kind: a ? a.kind : presetKind || 'bank', currency: a ? a.currency : presetCurrency || (held ? 'RUB' : 'VND'),
      networth: a ? a.networth !== false : true, archived: a ? !!a.archived : false,
      opening: a && a.opening ? String(a.opening) : '',
    };
  });
  const patch = (p) => setSt((s) => ({ ...s, ...p }));
  const isOther = st.owner === 'other';
  // Đổi chủ tài khoản khi đã có giao dịch sẽ làm sai công nợ / số dư cũ → chỉ cho đổi khi chưa dùng.
  const showOwner = !!(a ? a.holderId || allowHeld : allowHeld || presetHolder);
  const holder = partyById(st.holderId);

  async function onSave() {
    if (isOther && !holder) return toast('Chọn người đang giữ tài khoản này.', 'error');
    if (!st.name.trim()) return toast('Nhập tên tài khoản.', 'error');
    const op = readAmount(st.opening, st.currency);
    try {
      const d = await store.put('accounts', {
        ...(a || {}), name: st.name.trim(), kind: st.kind, currency: st.currency,
        // Tài khoản giữ hộ: không có số dư đầu kỳ (số đầu kỳ ghi bằng "Cộng nợ" trong Vay nợ cho rõ ràng).
        opening: isOther || Number.isNaN(op) ? 0 : op, networth: isOther ? true : st.networth, archived: st.archived,
        holderId: isOther ? st.holderId : '',
      });
      close();
      toast('Đã lưu tài khoản.', 'ok');
      if (onSaved) onSaved(d);
    } catch (e) { toast(errMsg(e), 'error'); }
  }

  async function onDelete() {
    if (!(await confirmBox(`Xóa tài khoản “${a.name}”?`, { okLabel: 'Xóa', danger: true }))) return;
    try { await store.del('accounts', a.id); close(); toast('Đã xóa tài khoản.', 'ok'); } catch (e) { toast(errMsg(e), 'error'); }
  }

  return (
    <Modal
      title={a ? 'Sửa tài khoản' : isOther ? 'Thêm tài khoản người khác' : 'Thêm tài khoản'}
      onSubmit={onSave}
      footer={(
        <>
          {a && !used ? <Button variant="ghost" className="mr-auto text-destructive hover:bg-destructive/10 hover:text-destructive" onClick={onDelete}><Trash2 />Xóa</Button> : null}
          <Button variant="ghost" onClick={close}>Hủy</Button>
          <Button type="submit"><Check />Lưu</Button>
        </>
      )}
    >
      <div className="grid gap-4">
        {showOwner ? (
          <Field label="Chủ tài khoản" hint={used ? 'Đã có giao dịch nên không đổi được chủ tài khoản.' : null}>
            <Segmented options={OWNERS} value={st.owner} onChange={(v) => !used && patch({ owner: v, currency: a ? st.currency : v === 'other' ? 'RUB' : 'VND' })} aria-label="Chủ tài khoản" />
          </Field>
        ) : null}
        {isOther ? (
          <>
            <Field label="Người giữ tài khoản">
              <SelectWithAdd
                options={partyOptions()}
                value={st.holderId}
                onChange={(v) => patch({ holderId: v })}
                placeholder="Chọn người"
                addLabel="Người mới"
                disabled={used}
                onAdd={() => { if (!used) openPartyForm({ onSaved: (p) => patch({ holderId: p.id }) }); }}
              />
            </Field>
            <InfoNote tone="primary">
              {`Khoản thu vào tài khoản này = ${holder ? holder.name : 'người đó'} nợ bạn thêm; khoản chi từ đây = bớt nợ. Trong Vay nợ (trả nợ, cho vay…) chọn được tài khoản này làm đầu bên kia. Số dư không tính vào tiền của bạn.`}
            </InfoNote>
          </>
        ) : null}
        <Field label="Tên tài khoản">
          <Input value={st.name} placeholder={isOther ? 'Ví dụ: Sber, Tinkoff…' : 'Ví dụ: Thẻ MB, Gazprom…'} onChange={(e) => patch({ name: e.target.value })} />
        </Field>
        <FieldRow>
          <Field label="Loại">
            <Select options={Object.entries(ACCOUNT_KINDS).map(([value, label]) => ({ value, label }))} value={st.kind} onChange={(v) => patch({ kind: v })} />
          </Field>
          <Field label="Tiền tệ" hint={used ? 'Đã có giao dịch nên không đổi được tiền tệ.' : null}>
            <Select options={currencyOptions} value={st.currency} onChange={(v) => patch({ currency: v })} disabled={used} />
          </Field>
        </FieldRow>
        {!isOther ? (
          <Field label="Số dư đầu kỳ" hint="Số dư ghi nhận trước giao dịch đầu tiên. Số dư hiện tại luôn được tính từ đây + giao dịch.">
            <MoneyInput value={st.opening} onChange={(v) => patch({ opening: v })} currency={st.currency} />
          </Field>
        ) : null}
        <div className="grid gap-3 rounded-2xl bg-muted/60 p-3.5">
          {!isOther ? <CheckRow checked={st.networth} onChange={(v) => patch({ networth: v })}>Tính vào tổng tài sản</CheckRow> : null}
          <CheckRow checked={st.archived} onChange={(v) => patch({ archived: v })}>Ẩn (lưu trữ) tài khoản này</CheckRow>
        </div>
      </div>
    </Modal>
  );
}

export function openAccountForm(account = null, { onSaved, allowHeld = false, holderId = '', currency = '', kind = '' } = {}) {
  return openDialog(() => <AccountForm account={account} onSaved={onSaved} allowHeld={allowHeld} holderId={holderId} currency={currency} kind={kind} />);
}
