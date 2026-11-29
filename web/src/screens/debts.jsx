import { useMemo, useState } from 'react';
import { ArrowDownLeft, ArrowDownRight, ArrowUpLeft, ArrowUpRight, ChevronLeft, HandCoins, Landmark, Pencil, Plus, Share2, UserPlus } from 'lucide-react';
import { store, useStore } from '@/lib/store-hooks.js';
import { money } from '@/lib/format.js';
import { accountBalances, debtBalances, debtRows, lastDebtDates } from '@logic/calc.js';
import { fmtDate, daysBetween, todayStr } from '@logic/dates.js';
import { roundTo } from '@logic/money.js';
import { openTxForm, openPartyForm, openShareStatement, openAccountForm } from '@/forms/index.js';
import { PageHeader } from '@/components/page-header.jsx';
import { Button } from '@/components/ui/button.jsx';
import { Card, Section } from '@/components/ui/card.jsx';
import { CheckRow } from '@/components/ui/checkbox.jsx';
import { EmptyState } from '@/components/ui/empty-state.jsx';
import { CurrencyChips } from '@/components/currency-chips.jsx';
import { RowList } from '@/components/row.jsx';
import { TxRow } from '@/components/tx-row.jsx';
import { LinkRow } from '@/components/overview/link-row.jsx';
import { Avatar } from '@/components/overview/avatar.jsx';
import { Reveal, useFirstRender } from '@/components/overview/reveal.jsx';

let showSettled = false; // giữ nguyên khi chuyển màn hình rồi quay lại

export default function Debts({ params = {} }) {
  return params.id ? <PartyDetail id={params.id} /> : <DebtList />;
}

function DebtList() {
  const ver = useStore();
  const first = useFirstRender();
  const [, force] = useState(0);

  const { rows, owedToMe, iOwe } = useMemo(() => {
    const txs = store.all('txs');
    const accounts = store.all('accounts');
    const debts = debtBalances(txs, accounts);
    const last = lastDebtDates(txs, accounts);
    const parties = store.all('parties').filter((p) => (p.role || 'person') === 'person' || p.role === 'family' || debts.has(p.id));
    const list = parties.map((p) => ({ p, o: debts.get(p.id) || {}, d: last.get(p.id) }))
      .filter((x) => showSettled || Object.values(x.o).some((v) => Math.abs(v) > 1e-9))
      .sort((a, b) => (b.d || '').localeCompare(a.d || ''));
    // Tổng theo tiền tệ
    const owed = {};
    const owe = {};
    for (const o of debts.values()) {
      for (const [c, v] of Object.entries(o)) {
        if (v > 0) owed[c] = roundTo((owed[c] || 0) + v, 6);
        else if (v < 0) owe[c] = roundTo((owe[c] || 0) - v, 6);
      }
    }
    return { rows: list, owedToMe: owed, iOwe: owe };
  }, [ver, showSettled]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="grid grid-cols-1 gap-4">
      <PageHeader
        title="Vay nợ"
        actions={(
          <>
            <Button variant="outline" onClick={() => openPartyForm()}><UserPlus className="size-4" />Người mới</Button>
            <Button onClick={() => openTxForm({ group: 'debt', kind: 'lend' })}><Plus className="size-4" />Khoản vay nợ</Button>
          </>
        )}
      />

      <Reveal enabled={first} index={0}>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Card className="p-4">
            <div className="flex items-center gap-2 text-[13px] font-semibold text-muted-foreground"><span className="grid size-6 place-content-center rounded-lg bg-income/12 text-income"><ArrowDownLeft className="size-3.5" /></span>Người khác nợ mình</div>
            <div className="mt-2.5 flex flex-wrap gap-1.5"><CurrencyChips values={owedToMe} /></div>
          </Card>
          <Card className="p-4">
            <div className="flex items-center gap-2 text-[13px] font-semibold text-muted-foreground"><span className="grid size-6 place-content-center rounded-lg bg-expense/12 text-expense"><ArrowUpRight className="size-3.5" /></span>Mình nợ người khác</div>
            <div className="mt-2.5 flex flex-wrap gap-1.5"><CurrencyChips values={iOwe} /></div>
          </Card>
        </div>
      </Reveal>

      {!rows.length ? (
        <EmptyState icon={HandCoins}>Chưa có khoản vay nợ nào đang mở.</EmptyState>
      ) : (
        <Reveal enabled={first} index={1}>
          <Card className="overflow-hidden">
            <RowList>
              {rows.map(({ p, o, d }) => {
                const age = d ? daysBetween(d, todayStr()) : null;
                return (
                  <LinkRow
                    key={p.id}
                    href={`#/debts/${p.id}`}
                    icon={<Avatar name={p.name} />}
                    title={p.name}
                    sub={d ? `Gần nhất ${fmtDate(d)}${age > 30 ? ` · ${age} ngày trước` : ''}` : 'Chưa có giao dịch'}
                    right={<CurrencyChips values={o} signed />}
                  />
                );
              })}
            </RowList>
          </Card>
        </Reveal>
      )}

      <div className="flex justify-center">
        <CheckRow checked={showSettled} onChange={(v) => { showSettled = v; force((x) => x + 1); }}>Hiện cả người đã tất toán</CheckRow>
      </div>
    </div>
  );
}

const ACTIONS = [
  { kind: 'lend', label: 'Cho vay thêm', icon: ArrowUpRight },
  { kind: 'repay_in', label: 'Nhận trả', icon: ArrowDownLeft },
  { kind: 'borrow', label: 'Đi vay', icon: ArrowDownRight },
  { kind: 'repay_out', label: 'Trả nợ', icon: ArrowUpLeft },
];

function PartyDetail({ id }) {
  const ver = useStore();
  const first = useFirstRender();
  const p = store.byId('parties', id);

  const { withRun, run, held } = useMemo(() => {
    const txs = store.all('txs');
    const accounts = store.all('accounts');
    // Vay nợ + tiền vào / ra tài khoản người này giữ hộ (calc.debtRows)
    const list = debtRows(txs, accounts).filter((r) => r.partyId === id)
      .sort((a, b) => (a.t.date === b.t.date ? (a.t.ts || 0) - (b.t.ts || 0) : a.t.date < b.t.date ? -1 : 1));
    const acc = {};
    const out = list.map((r) => {
      acc[r.currency] = roundTo((acc[r.currency] || 0) + r.amount, 6);
      return { ...r, run: { ...acc } };
    });
    const bal = accountBalances(accounts, txs);
    const mine = accounts.filter((a) => a.holderId === id).map((a) => ({ a, bal: bal.get(a.id) || 0 }));
    return { withRun: out, run: acc, held: mine };
  }, [ver, id]);

  const back = <Button asChild variant="ghost" size="sm" className="-ml-2 mb-1 text-muted-foreground"><a href="#/debts"><ChevronLeft className="size-4" />Quay lại</a></Button>;

  if (!p) {
    return (
      <div className="grid grid-cols-1 gap-4">
        <PageHeader title="Vay nợ" />
        <EmptyState icon={HandCoins} action={<Button asChild variant="outline"><a href="#/debts"><ChevronLeft className="size-4" />Quay lại</a></Button>}>Không tìm thấy người này.</EmptyState>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-4">
      <PageHeader
        title={p.name}
        back={back}
        actions={(
          <>
            <Button variant="outline" disabled={!withRun.length} onClick={() => openShareStatement(id)}><Share2 className="size-4" />Gửi bảng nợ</Button>
            <Button variant="outline" onClick={() => openPartyForm(p, { onDeleted: () => { location.hash = '#/debts'; } })}><Pencil className="size-4" />Sửa</Button>
          </>
        )}
      />

      <Reveal enabled={first} index={0}>
        <Section title="Số dư hiện tại">
          <div className="flex flex-wrap gap-2 [&_[data-slot=badge]]:px-3.5 [&_[data-slot=badge]]:py-1 [&_[data-slot=badge]]:text-base [&_[data-slot=badge]]:font-extrabold"><CurrencyChips values={run} signed /></div>
          <p className="mt-2.5 text-[13px] text-muted-foreground">Dương: người này nợ mình. Âm: mình nợ người này. Tính riêng từng tiền tệ.</p>
          <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
            {ACTIONS.map(({ kind, label, icon: Icon }) => (
              <Button key={kind} variant="outline" onClick={() => openTxForm({ group: 'debt', kind, partyId: id })}><Icon className="size-4" />{label}</Button>
            ))}
          </div>
          <div className="mt-4 grid gap-2 rounded-2xl bg-muted/60 p-3.5" data-testid="held-box">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[13px] font-semibold">Tài khoản {p.name} giữ hộ</span>
              <Button size="sm" variant="ghost" onClick={() => openAccountForm(null, { holderId: id })}><Plus className="size-3.5" />Thêm</Button>
            </div>
            {held.length ? (
              <div className="flex flex-wrap gap-1.5">
                {held.map(({ a, bal }) => (
                  <button key={a.id} type="button" onClick={() => openAccountForm(a)} className="tnum inline-flex items-center gap-1.5 rounded-full border bg-card px-3 py-1 text-[13px] font-semibold hover:bg-muted">
                    <Landmark className="size-3.5 text-muted-foreground" />{a.name}<span className="text-muted-foreground">{money(bal, a.currency)}</span>
                  </button>
                ))}
              </div>
            ) : null}
            <p className="text-xs text-muted-foreground">
              {held.length
                ? 'Khoản thu vào các tài khoản này = người này nợ bạn thêm; khoản chi = bớt nợ. Khi người này trả nợ, cho vay hay nhận tiền qua các tài khoản này, chọn tài khoản ở ô “… chuyển từ tài khoản” trong form Vay nợ: số dư tài khoản và số nợ cùng khớp.'
                : 'Khi khách chuyển tiền của bạn vào tài khoản của người này, hoặc người này trả nợ từ tài khoản riêng, thêm tài khoản đó ở đây để ghi cho khớp.'}
            </p>
          </div>
        </Section>
      </Reveal>

      {!withRun.length ? (
        <EmptyState>Chưa có giao dịch với người này.</EmptyState>
      ) : (
        <Reveal enabled={first} index={1}>
          <Section title="Lịch sử" flush>
            <RowList>
              {[...withRun].reverse().map(({ t, run: r, currency, amount, kind }, i) => (
                <div key={`${t.id}-${kind}-${i}`}>
                  <TxRow tx={t} showDate onClick={() => openTxForm({ tx: t })} />
                  <div className="tnum -mt-1.5 pb-2.5 pl-[4.5rem] pr-4 text-xs text-muted-foreground sm:pl-[4.75rem]">
                    {kind === 'held_in' || kind === 'held_out' ? `${kind === 'held_in' ? 'Nhận hộ' : 'Chuyển hộ'} ${money(amount, currency, { sign: true })} · ` : ''}
                    {`Số dư sau: ${money(r[currency], currency, { sign: true })}`}
                  </div>
                </div>
              ))}
            </RowList>
          </Section>
        </Reveal>
      )}
    </div>
  );
}
