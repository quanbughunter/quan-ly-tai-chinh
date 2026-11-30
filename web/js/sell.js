// Bán USDT (ví Bybit…) lấy rúp / đồng về thẻ của mình hoặc thẻ của người khác (tài khoản người khác giữ hộ).
//
// Ghi là một giao dịch chuyển / đổi tiền (kind 'transfer', sub 'sell_usdt'): USDT ra khỏi ví, tiền vào tài khoản nhận
// theo tỉ giá bán. Vì là đổi tiền nên KHÔNG tính vào thu / chi trong kỳ. Tiền vào tài khoản người khác giữ hộ
// thì người đó nợ mình thêm (calc.debtRows lo phần này, không cần gì riêng ở đây).

import { CUR_INFO, roundTo } from './money.js';

export const SELL_SUB = 'sell_usdt';
export const SELL_FROM = 'USDT';

/** Giao dịch bán USDT không? */
export const isSell = (t) => !!t && t.kind === 'transfer' && t.sub === SELL_SUB;

/**
 * Số USDT cần bán = số tiền đã nhận ÷ tỉ giá, làm tròn 2 số lẻ. Hay dùng nhất: người mua chuyển rúp trước,
 * mình biết số rúp và tỉ giá, rồi mới bắn USDT.
 */
export function sellUsdt(received, rate) {
  const g = Number(received);
  const r = Number(rate);
  if (!(g > 0) || !(r > 0)) return NaN;
  return roundTo(g / r, CUR_INFO[SELL_FROM].dec);
}

/** Số tiền nhận được = số USDT × tỉ giá, làm tròn theo tiền tệ nhận (₽ 2 số lẻ, ₫ không lẻ). */
export function sellReceived(usdt, rate, cur) {
  const u = Number(usdt);
  const r = Number(rate);
  if (!(u > 0) || !(r > 0)) return NaN;
  const dec = (CUR_INFO[cur] || { dec: 2 }).dec;
  return roundTo(u * r, dec);
}

/**
 * Kiểm tra đủ thông tin chưa; trả câu báo lỗi (tiếng Việt) hoặc '' nếu ổn.
 * @param {{ wallet?: object, usdt: number, rate: number, received?: number, to?: object }} o
 */
export function sellProblem({ wallet, usdt, rate, received, to }) {
  if (!wallet) return 'Chọn ví USDT để bán.';
  if (wallet.currency !== SELL_FROM) return 'Ví bán phải là tài khoản USDT.';
  if (!(Number(rate) > 0)) return 'Nhập tỉ giá bán.';
  if (received !== undefined && !(Number(received) > 0)) return 'Nhập số tiền đã nhận.';
  if (!(Number(usdt) > 0)) return 'Nhập số USDT bán.';
  if (!to) return 'Chọn tài khoản nhận tiền.';
  if (to.currency === SELL_FROM) return 'Tài khoản nhận phải là tài khoản rúp / đồng, không phải USDT.';
  if (to.id === wallet.id) return 'Tài khoản nhận phải khác ví bán.';
  return '';
}

/**
 * Bản ghi giao dịch để lưu (giữ id / ts khi sửa). Có `received` (số tiền thật đã nhận) thì lấy đúng số đó,
 * không tính lại từ USDT × tỉ giá (tránh lệch vài kopek do làm tròn USDT).
 */
export function buildSellDoc({ id, ts, date, wallet, usdt, rate, received, to, note = '' }) {
  const dec = (CUR_INFO[to.currency] || { dec: 2 }).dec;
  const doc = {
    kind: 'transfer', sub: SELL_SUB, date,
    accountId: wallet.id, amount: roundTo(Number(usdt), CUR_INFO[SELL_FROM].dec), currency: SELL_FROM,
    toAccountId: to.id, toAmount: Number(received) > 0 ? roundTo(Number(received), dec) : sellReceived(usdt, rate, to.currency), rate: Number(rate),
    note: String(note || '').trim(),
  };
  if (id) doc.id = id;
  if (ts) doc.ts = ts;
  return doc;
}
