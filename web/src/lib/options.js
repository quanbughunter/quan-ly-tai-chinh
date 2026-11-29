// Danh sách lựa chọn cho các ô chọn (tài khoản, danh mục, người) — dạng [{ value, label }].
import { store } from '@logic/store.js';

/** Tên người giữ hộ của một tài khoản (holderId), '' nếu là tài khoản của mình. */
export const holderName = (a) => (a && a.holderId ? (store.byId('parties', a.holderId) || {}).name || '?' : '');

/** Tên hiển thị của tài khoản: tài khoản người khác giữ hộ kèm tên người, ví dụ "Sber (Anh Nam)". */
export const accLabel = (a) => (!a ? '' : a.holderId ? `${a.name} (${holderName(a)})` : a.name);

/**
 * Danh sách tài khoản để chọn. Mặc định chỉ tài khoản của mình; `held: true` thêm tài khoản người khác giữ hộ
 * (xếp sau, ghi rõ tên người) — chỉ dùng ở khoản thu / chi / chuyển và bộ lọc.
 */
export function accountOptions({ none = null, includeArchived = false, only, held = false } = {}) {
  const ok = (a) => (includeArchived || !a.archived) && (!only || only(a));
  const byOrder = (a, b) => (a.order ?? 0) - (b.order ?? 0) || a.name.localeCompare(b.name, 'vi');
  const all = store.all('accounts');
  const mine = all.filter((a) => !a.holderId && ok(a)).sort(byOrder);
  const opts = mine.map((a) => ({ value: a.id, label: `${a.name} · ${a.currency}` }));
  if (held) {
    const others = all.filter((a) => a.holderId && ok(a))
      .sort((a, b) => holderName(a).localeCompare(holderName(b), 'vi') || byOrder(a, b));
    for (const a of others) opts.push({ value: a.id, label: `${a.name} · ${a.currency} — ${holderName(a)} giữ hộ` });
  }
  return none ? [{ value: '', label: none }, ...opts] : opts;
}

export function categoryOptions(type, none = '— Không phân loại —') {
  const list = store.all('categories').filter((c) => !type || c.type === type)
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.name.localeCompare(b.name, 'vi'));
  return [{ value: '', label: none }, ...list.map((c) => ({ value: c.id, label: `${c.icon || ''} ${c.name}`.trim() }))];
}

export function partyOptions(roles, none = '— Chọn người —') {
  const list = store.all('parties').filter((p) => !roles || roles.includes(p.role || 'person'))
    .sort((a, b) => a.name.localeCompare(b.name, 'vi'));
  return [{ value: '', label: none }, ...list.map((p) => ({ value: p.id, label: p.name }))];
}

export { CURRENCIES } from '@logic/money.js';
import { CURRENCIES } from '@logic/money.js';
export const currencyOptions = CURRENCIES.map((c) => ({ value: c, label: c }));

export const catById = (id) => store.byId('categories', id);
export const accById = (id) => store.byId('accounts', id);
export const partyById = (id) => store.byId('parties', id);
