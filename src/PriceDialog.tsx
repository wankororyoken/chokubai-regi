import { useState } from 'react';
import { Keypad } from './Keypad';
import { yen } from './util';

type Props = {
  title: string;
  hint?: string;
  initial: number | null;
  presets: number[];
  confirmLabel: string;
  /** 指定すると商品名の入力欄を出す（「その他」用）。値はその初期値 */
  nameInitial?: string;
  onConfirm: (price: number, name: string) => void;
  onCancel: () => void;
};

/** 時価の商品・単価の変更・「その他」の金額入力で使う画面 */
export function PriceDialog({ title, hint, initial, presets, confirmLabel, nameInitial, onConfirm, onCancel }: Props) {
  const [value, setValue] = useState(initial ? String(initial) : '');
  const [error, setError] = useState('');
  const [name, setName] = useState(nameInitial ?? '');
  const price = Number(value || 0);

  const confirm = () => {
    if (price <= 0) {
      setError('金額を入れてください');
      return;
    }
    onConfirm(price, name.trim() || nameInitial || '');
  };

  return (
    <div className="overlay" onClick={onCancel}>
      <div className="dialog" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={title}>
        <h2 className="dialog-title">{title}</h2>
        {hint && <p className="muted small">{hint}</p>}
        {nameInitial !== undefined && (
          <>
            <p className="label">商品名</p>
            <input
              className="name-input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              onFocus={(e) => e.target.select()}
              placeholder={nameInitial}
            />
          </>
        )}
        {presets.length > 0 && (
          <>
            <p className="label">よく使う価格</p>
            <div className="presets">
              {presets.map((p) => (
                <button
                  key={p}
                  type="button"
                  className={`btn preset ${price === p ? 'selected' : ''}`}
                  onClick={() => {
                    setValue(String(p));
                    setError('');
                  }}
                >
                  {yen(p)}
                </button>
              ))}
            </div>
          </>
        )}
        <p className="label">{presets.length > 0 ? 'それ以外は数字で入力' : '金額を数字で入力'}</p>
        <div className="input-box">{value ? yen(price) : <span className="placeholder">0円</span>}</div>
        {error && <p className="error">{error}</p>}
        <Keypad
          value={value}
          onChange={(v) => {
            setValue(v);
            setError('');
          }}
        />
        <div className="dialog-actions">
          <button type="button" className="btn btn-sub" onClick={onCancel}>
            やめる
          </button>
          <button type="button" className="btn btn-go" onClick={confirm}>
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
