import { useMemo, useRef } from 'react';
import { Plus } from 'lucide-react';
import { store, useStore } from '@/lib/store-hooks.js';
import { money } from '@/lib/format.js';
import { accountOptions, categoryOptions, accLabel } from '@/lib/options.js';
import { accountBalances, filterTxs, groupByDate, toBase } from '@logic/calc.js';
import { todayStr, addMonths, monthRange, monthLabel, fmtDate } from '@logic/dates.js';
import { cn } from '@/lib/cn.js';
import { TX_KINDS } from '@logic/model.js';
import { openTxForm } from '@/forms/index.js';
import { PageHeader } from '@/components/page-header.jsx';
import { Button } from '@/components/ui/button.jsx';
import { Select } from '@/components/ui/select.jsx';
import { EmptyState } from '@/components/ui/empty-state.jsx';
import { MonthNav } from '@/components/overview/month-nav.jsx';
import { StatTile, StatGrid } from '@/components/overview/stat-tile.jsx';
import { DayGroup } from '@/components/overview/day-group.jsx';
import { FilterSearch } from '@/components/overview/filter-search.jsx';
import { useFilters } from '@/components/overview/use-filters.js';
import { useFirstRender } from '@/components/overview/reveal.jsx';

// Bộ lọc giữ nguyên khi chuyển màn hình rồi quay lại.
const F = { month: todayStr().slice(0, 7), all: false, accountId: '', categoryId: '', kind: '', q: '' };

const kindOptions = [{ value: '', label: 'Mọi loại' }, ...Object.entries(TX_KINDS).map(([value, label]) => ({ value, label }))];

export default function Transactions({ params = {} }) {
  const ver = useStore();
  const first = useFirstRender();
  const [, set] = useFilters(F);
  // #/tx?account=<id> (bấm vào tên tài khoản): lọc theo tài khoản đó, mọi thời gian — áp dụng một lần mỗi khi tham số đổi.
  const applied = useRef(undefined);
  if (params.account !== undefined && applied.current !== params.account) {
    applied.current = params.account;
    F.accountId = params.account;
    F.all = true;
  }
  const rates = store.settings().rates;

  // Đang xem một tài khoản: Thu / Chi tính bằng tiền của tài khoản đó (không quy ra đồng) và hiện số dư.
  const acct = F.accountId ? store.byId('accounts', F.accountId) : null;
  const cur = acct ? acct.currency : 'VND';
  const fmtTile = (v, o = {}) => money(v, cur, { compact: cur === 'VND', ...o });

  const { items, inc, exp, groups } = useMemo(() => {
    const range = F.all ? {} : monthRange(F.month);
    const list = filterTxs(store.all('txs'), { ...range, accountId: F.accountId, categoryId: F.categoryId, kind: F.kind, q: F.q });
    let i = 0;
    let e = 0;
    for (const t of list) {
      const v = acct ? (t.currency === acct.currency ? Number(t.amount) || 0 : 0) : toBase(t.amount, t.currency, rates) ?? 0;
      if (t.kind === 'income') i += v;
      else if (t.kind === 'expense') e += v;
    }
    return { items: list, inc: i, exp: e, groups: groupByDate(list, rates) };
  }, [ver, F.month, F.all, F.accountId, F.categoryId, F.kind, F.q]); // eslint-disable-line react-hooks/exhaustive-deps

  // Số dư của tài khoản đang lọc: hiện tại (mọi giao dịch) và cuối tháng đang xem nếu tháng đó đã qua.
  const bal = useMemo(() => {
    if (!acct) return null;
    const accounts = store.all('accounts');
    const txs = store.all('txs');
    const now = accountBalances(accounts, txs).get(acct.id) || 0;
    let end = null;
    if (!F.all) {
      const { to } = monthRange(F.month);
      if (to < todayStr()) end = accountBalances(accounts, txs.filter((t) => t.date <= to)).get(acct.id) || 0;
    }
    return { now, end };
  }, [ver, F.accountId, F.month, F.all]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="grid grid-cols-1 gap-4">
      <PageHeader title="Giao dịch" actions={<Button onClick={() => openTxForm()}><Plus className="size-4" />Thêm</Button>} />

      <MonthNav month={F.month} all={F.all} onPrev={() => set({ month: addMonths(F.month, -1) })} onNext={() => set({ month: addMonths(F.month, 1) })} onAll={(all) => set({ all })} />

      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        <div className="col-span-2 lg:col-span-1"><FilterSearch value={F.q} onChange={(q) => set({ q })} /></div>
        <Select aria-label="Tài khoản" options={[{ value: '', label: 'Mọi tài khoản' }, ...accountOptions({ includeArchived: true, held: true })]} value={F.accountId} onChange={(v) => set({ accountId: v })} />
        <Select aria-label="Danh mục" options={categoryOptions(null, 'Mọi danh mục')} value={F.categoryId} onChange={(v) => set({ categoryId: v })} />
        <div className="col-span-2 lg:col-span-1"><Select aria-label="Loại giao dịch" options={kindOptions} value={F.kind} onChange={(v) => set({ kind: v })} /></div>
      </div>

      {acct && bal ? (
        <div data-testid="acct-balance" className="flex flex-wrap items-end justify-between gap-x-4 gap-y-1.5 rounded-2xl border bg-card px-4 py-3.5 sm:px-5">
          <div className="min-w-0">
            <div className="text-xs font-medium text-muted-foreground">{`Số dư hiện tại · ${fmtDate(todayStr())}`}</div>
            <div className="truncate text-[15px] font-semibold">{`${accLabel(acct)} · ${acct.currency}`}</div>
          </div>
          <div className="ml-auto text-right">
            <div className={cn('tnum text-2xl font-extrabold leading-tight tracking-tight', bal.now < 0 && 'text-expense')}>{money(bal.now, acct.currency)}</div>
            {bal.end != null ? <div className="tnum text-xs text-muted-foreground">{`Cuối ${monthLabel(F.month).toLowerCase()}: ${money(bal.end, acct.currency)}`}</div> : null}
          </div>
        </div>
      ) : null}

      <StatGrid>
        <StatTile label="Thu" tone="pos">{fmtTile(inc)}</StatTile>
        <StatTile label="Chi" tone="neg">{fmtTile(exp)}</StatTile>
        <StatTile label="Chênh" tone={inc - exp >= 0 ? 'pos' : 'neg'}>{fmtTile(inc - exp, { sign: true })}</StatTile>
      </StatGrid>

      {!items.length ? (
        <EmptyState>Không có giao dịch nào khớp bộ lọc.</EmptyState>
      ) : (
        <div className="grid grid-cols-1 gap-3">
          {groups.map((g, i) => <DayGroup key={g.date} group={g} index={i} animated={first && i < 6} onOpen={(t) => openTxForm({ tx: t })} />)}
        </div>
      )}
    </div>
  );
}
