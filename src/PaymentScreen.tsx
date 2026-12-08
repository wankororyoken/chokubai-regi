import { useState } from 'react';
import { Keypad } from './Keypad';
import { COMPACT_QUERY, useMediaQuery } from './useMediaQuery';
import type { PayMethod } from './types';
import { yen } from './util';

type Props = {
  total: number;
  initialMethod: PayMethod;
  initialReceived: number | null;
  /** 履歴の取引を修正しているとき true */
  editing: boolean;
  onBack: () => void;
  onComplete: (method: PayMethod, received: number) => void;
};

const bills = [1000, 2000, 5000, 10000];

export function PaymentScreen({ total, initialMethod, initialReceived, editing, onBack, onComplete }: Props) {
  const [method, setMethod] = useState<PayMethod>(initialMethod);
  /**
   * 受け取った金額 ＝ 押したお札の合計 ＋ テンキーで打った数字。
   * 例：「1,000円」を押してから 5 0 と打つと 1,050円。お札を続けて押すと足し算になる（5,000円＋1,000円）。
   */
  const [billsAdded, setBillsAdded] = useState<number[]>([]);
  const [typed, setTyped] = useState(initialReceived ? String(initialReceived) : '');
  const billTotal = billsAdded.reduce((a, b) => a + b, 0);
  const entered = billsAdded.length > 0 || typed !== '';
  const receivedNum = billTotal + Number(typed || 0);
  const compact = useMediaQuery(COMPACT_QUERY);
  const change = receivedNum - total;
  // 何も入れずに完了したときは「ちょうど受け取った」扱い
  const short = method === 'cash' && entered && change < 0;

  let completeLabel = editing ? '修正を保存する' : '会計を完了する';
  if (method === 'cash' && !entered) completeLabel = `ちょうど（${yen(total)}）で${editing ? '保存する' : '完了する'}`;
  else if (method === 'cash' && change < 0) completeLabel = `あと ${yen(-change)} 足りません`;
  else if (method === 'paypay') completeLabel = editing ? '修正を保存する' : 'PayPayの支払いを確認した';

  const clearAll = () => {
    setBillsAdded([]);
    setTyped('');
  };
  // 1字消す：打った数字を1字消す。数字がなければ、最後に押したお札を取り消す
  const backspace = () => {
    if (typed) setTyped((t) => t.slice(0, -1));
    else setBillsAdded((list) => list.slice(0, -1));
  };

  return (
    <div className="payment">
      <section className="pay-left">
        <p className="label">{editing ? '修正後のお会計' : 'お会計'}</p>
        <p className="pay-total">{yen(total)}</p>

        <p className="label">1. 支払い方法を選ぶ</p>
        <div className="methods">
          <button
            type="button"
            className={`btn method ${method === 'cash' ? 'selected' : ''}`}
            onClick={() => setMethod('cash')}
          >
            {method === 'cash' ? '✔ ' : ''}現金
          </button>
          <button
            type="button"
            className={`btn method ${method === 'paypay' ? 'selected' : ''}`}
            onClick={() => setMethod('paypay')}
          >
            {method === 'paypay' ? '✔ ' : ''}PayPay
          </button>
        </div>

        {method === 'cash' ? (
          <>
            <div className="pay-amounts">
            <div>
            <p className="label">受け取った金額</p>
            <div className="input-box input-active">
              {entered ? yen(receivedNum) : <span className="placeholder">{compact ? '下で入力 ↓' : '右で入力 →'}</span>}
              <span className="caret" />
            </div>
            {billsAdded.length > 0 && typed !== '' && (
              <p className="received-breakdown">
                {billsAdded.map((b) => yen(b)).join('＋')}＋{yen(Number(typed))}
              </p>
            )}
            </div>
            {!entered ? (
              <div className="change-box neutral">
                <span>おつり</span>
                <span className="change-num exact-hint">ちょうど</span>
              </div>
            ) : change >= 0 ? (
              <div className="change-box ok">
                <span>おつり</span>
                <span className="change-num">{yen(change)}</span>
              </div>
            ) : (
              <div className="change-box ng">
                <span>足りません</span>
                <span className="change-num">あと {yen(-change)}</span>
              </div>
            )}
            </div>
          </>
        ) : (
          <div className="paypay-note">
            お客様のPayPay画面で
            <br />
            <strong>{yen(total)}</strong> の支払い完了を
            <br />
            確認してから下のボタンを押してください
          </div>
        )}

      </section>

      {method === 'cash' && (
        <section className="pay-right">
          <p className="label">2. 受け取った金額を入れる</p>
          <p className="muted small quick-hint">ちょうどの時は、何も入れずに下の青いボタンを押します</p>
          <div className="quick">
            {bills.map((b) => (
              <button key={b} type="button" className="btn quick-btn" onClick={() => setBillsAdded((list) => [...list, b])}>
                {yen(b)}
              </button>
            ))}
          </div>
          <p className="muted small">お札は押すたびに足されます。小銭は続けて数字で（1,000円 → 5 0 で 1,050円）</p>
          <Keypad value={typed} onChange={setTyped} onBackspace={backspace} onClear={clearAll} />
        </section>
      )}

      {/* 大きい画面では左の列の下、スマホでは画面の一番下に固定 */}
      <div className="pay-actions">
        <button
          type="button"
          className="btn btn-go btn-big"
          disabled={short}
          onClick={() => onComplete(method, method === 'cash' && entered ? receivedNum : total)}
        >
          {completeLabel}
        </button>
        <button type="button" className="btn btn-sub btn-back" onClick={onBack}>
          ← 戻る
        </button>
      </div>
    </div>
  );
}
