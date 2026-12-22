import { useEffect, useMemo, useRef, useState } from 'react';
import { db, getMeta } from './db';
import { RemotePanel, type Scope } from './RemotePanel';
import { loadSettings } from './sync';
import { buildReportFile, canShareType, downloadFile, isIOS, shareFiles, tryPrint } from './printReport';
import { buildPdf, renderPages, type Report } from './reportPages';
import { loadSales, type ListedSale } from './salesData';
import type { Product, SaleItem, SummaryData } from './types';
import { dayKey, formatDateTime, formatTime, yen } from './util';

type Props = { onBack: () => void };
type Mode = 'day' | 'month';

/** 場所の絞り込み：ALL はすべての場所、'' は場所が未設定の取引 */
const ALL = '__all__';

function range(mode: Mode, base: Date) {
  const start =
    mode === 'day'
      ? new Date(base.getFullYear(), base.getMonth(), base.getDate())
      : new Date(base.getFullYear(), base.getMonth(), 1);
  const end =
    mode === 'day'
      ? new Date(base.getFullYear(), base.getMonth(), base.getDate() + 1)
      : new Date(base.getFullYear(), base.getMonth() + 1, 1);
  return { start, end };
}

/** 商品マスタから消えていて、カテゴリが分からない商品をまとめる行 */
const UNKNOWN_CATEGORY = '不明（削除した商品）';

/**
 * 明細のカテゴリを調べる関数を作る。売上にはカテゴリを記録していないので、今の商品マスタの区分を使う。
 * IDで見つからないとき（商品を登録し直した場合など）は品名で探す。金額入力の「その他」は商品IDがない。
 */
function categoryFinder(products: Product[]) {
  const byId = new Map(products.map((p) => [p.id, p.category]));
  const byName = new Map(products.map((p) => [p.name, p.category]));
  return (i: SaleItem) => (i.productId ? byId.get(i.productId) ?? byName.get(i.name) ?? UNKNOWN_CATEGORY : 'その他');
}

/** 取引の一覧から集計する（取消した取引は除く）。products は表示順に並んだ商品マスタ */
function summarize(all: ListedSale[], products: Product[]): SummaryData {
  const sales = all.filter((s) => !s.voided);
  const map = new Map<string, SummaryData['items'][number]>();
  const devices = new Map<string, { device: string; count: number; total: number }>();
  const locations = new Map<string, { location: string; count: number; total: number }>();
  const categoryOf = categoryFinder(products);
  // レジのタブと同じ並び（商品マスタの表示順）にして、マスタにないカテゴリは後ろに付ける
  const categories = new Map<string, SummaryData['categories'][number]>();
  for (const { category } of products) categories.set(category, { category, qty: 0, amount: 0, cashAmount: 0, paypayAmount: 0 });
  let cash = 0;
  let paypay = 0;
  for (const s of sales) {
    if (s.method === 'cash') cash += s.total;
    else paypay += s.total;
    const dev = s.remote ? s.device || '他の端末' : `${s.device}（この端末）`;
    const d = devices.get(dev) ?? { device: dev, count: 0, total: 0 };
    d.count++;
    d.total += s.total;
    devices.set(dev, d);
    const loc = s.location || '';
    const l = locations.get(loc) ?? { location: loc, count: 0, total: 0 };
    l.count++;
    l.total += s.total;
    locations.set(loc, l);
    for (const i of s.items) {
      const row = map.get(i.name) ?? { name: i.name, qty: 0, amount: 0, cashAmount: 0, paypayAmount: 0, paypayQty: 0 };
      row.qty += i.qty;
      row.amount += i.subtotal;
      if (s.method === 'cash') row.cashAmount += i.subtotal;
      else {
        row.paypayAmount += i.subtotal;
        row.paypayQty += i.qty;
      }
      map.set(i.name, row);
      const category = categoryOf(i);
      const c = categories.get(category) ?? { category, qty: 0, amount: 0, cashAmount: 0, paypayAmount: 0 };
      c.qty += i.qty;
      c.amount += i.subtotal;
      if (s.method === 'cash') c.cashAmount += i.subtotal;
      else c.paypayAmount += i.subtotal;
      categories.set(category, c);
    }
  }
  const paypaySales = sales
    .filter((s) => s.method === 'paypay')
    .map((s) => ({
      id: s.id,
      createdAt: s.createdAt,
      total: s.total,
      device: s.remote ? s.device : 'この端末',
      location: s.location ?? '',
      items: s.items.map((i) => `${i.name}×${i.qty}`).join('、'),
    }));
  return {
    count: sales.length,
    cash,
    paypay,
    paypayCount: paypaySales.length,
    items: [...map.values()].sort((a, b) => b.amount - a.amount),
    categories: [...categories.values()].filter((c) => c.qty > 0),
    paypaySales,
    devices: [...devices.values()].sort((a, b) => b.total - a.total),
    locations: [...locations.values()].sort((a, b) => b.total - a.total),
  };
}

/** PayPay で売れた品目（金額の多い順） */
const paypayItemsOf = (data: SummaryData) =>
  data.items.filter((i) => i.paypayQty > 0).sort((a, b) => b.paypayAmount - a.paypayAmount);

/** 取引の日時。月ごとの表示では日付も付ける */
function saleTime(iso: string, mode: Mode) {
  const d = new Date(iso);
  return mode === 'day' ? formatTime(iso) : `${d.getMonth() + 1}/${d.getDate()} ${formatTime(iso)}`;
}

/** PDF・画像にする報告書の中身。印刷したときと同じ項目を同じ順に並べる */
function buildReport(
  data: SummaryData,
  info: Report['info'],
  { mode, showDevices, showLocations }: { mode: Mode; showDevices: boolean; showLocations: boolean },
): Report {
  const num = (label: string, width = 2) => ({ label, num: true, width });
  const split = [num('個数', 1.6), num('金額'), num('うち現金'), num('うちPayPay')];
  const count = (n: number) => `${n}個`;
  const tables: Report['tables'] = [];
  if (data.categories.length > 0) {
    tables.push({
      title: 'カテゴリごとの売上',
      columns: [{ label: 'カテゴリ', width: 4 }, ...split],
      rows: data.categories.map((c) => [c.category, count(c.qty), yen(c.amount), yen(c.cashAmount), yen(c.paypayAmount)]),
    });
  }
  if (showLocations && data.locations?.length) {
    tables.push({
      title: '販売場所ごとの売上',
      columns: [{ label: '販売場所', width: 6 }, num('件数'), num('金額')],
      rows: data.locations.map((l) => [l.location || '場所なし', `${l.count}件`, yen(l.total)]),
    });
  }
  if (showDevices && data.devices?.length) {
    tables.push({
      title: '端末ごとの売上',
      columns: [{ label: '端末', width: 6 }, num('件数'), num('金額')],
      rows: data.devices.map((d) => [d.device, `${d.count}件`, yen(d.total)]),
    });
  }
  tables.push({
    title: '何が何個売れたか',
    columns: [{ label: '品名', width: 4 }, ...split],
    rows: data.items.map((i) => [i.name, count(i.qty), yen(i.amount), yen(i.cashAmount), yen(i.paypayAmount)]),
    foot: ['合計', count(data.items.reduce((n, i) => n + i.qty, 0)), yen(data.cash + data.paypay), yen(data.cash), yen(data.paypay)],
    empty: 'この期間の売上はありません',
  });
  const paypayItems = paypayItemsOf(data);
  tables.push({
    title: 'PayPay売上の内訳',
    columns: [{ label: '品名', width: 6 }, num('個数'), num('金額')],
    rows: paypayItems.map((i) => [i.name, count(i.paypayQty), yen(i.paypayAmount)]),
    foot: ['PayPay合計', count(paypayItems.reduce((n, i) => n + i.paypayQty, 0)), yen(data.paypay)],
    empty: 'この期間のPayPay売上はありません',
  });
  if (data.paypaySales.length > 0) {
    tables.push({
      columns: [{ label: '日時', width: 3 }, num('金額'), { label: '内容', width: 6 }],
      rows: data.paypaySales.map((s) => [
        [saleTime(s.createdAt, mode), s.device, s.location].filter(Boolean).join('\n'),
        yen(s.total),
        s.items,
      ]),
    });
  }
  return {
    title: '売上報告',
    info,
    metrics: [
      [`売上合計（${data.count}件）`, yen(data.cash + data.paypay)],
      ['現金', yen(data.cash)],
      [`PayPay（${data.paypayCount}件）`, yen(data.paypay)],
    ],
    tables,
  };
}

export function SummaryScreen({ onBack }: Props) {
  const [scope, setScope] = useState<Scope>('all');
  const [mode, setMode] = useState<Mode>('day');
  const [base, setBase] = useState(() => new Date());
  const [sales, setSales] = useState<ListedSale[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [place, setPlace] = useState<string>(ALL);

  const { start, end } = range(mode, base);
  const startKey = start.toISOString();

  const [deviceName, setDeviceName] = useState('');
  const [pulledAt, setPulledAt] = useState<string | null>(null);
  const load = async () => {
    setProducts(await db.products.orderBy('order').toArray());
    setSales(await loadSales(start, end, scope === 'all'));
    setPulledAt(await getMeta<string | null>('remotePulledAt', null));
  };
  useEffect(() => {
    loadSettings().then((st) => setDeviceName(st.deviceName));
  }, []);
  useEffect(() => {
    load();
    // 期間（startKey）と表示する端末が変わったら読み直す
  }, [scope, mode, startKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // この期間に売った場所の一覧（絞り込みの選択肢）
  const places = useMemo(() => [...new Set(sales.filter((s) => !s.voided).map((s) => s.location || ''))], [sales]);
  const currentPlace = place === ALL || places.includes(place) ? place : ALL;
  const data = useMemo(
    () => summarize(currentPlace === ALL ? sales : sales.filter((s) => (s.location || '') === currentPlace), products),
    [sales, products, currentPlace],
  );

  const now = new Date();
  const isCurrent =
    mode === 'day'
      ? dayKey(base) === dayKey(now)
      : base.getFullYear() === now.getFullYear() && base.getMonth() === now.getMonth();
  const shift = (n: number) =>
    setBase(
      mode === 'day'
        ? new Date(base.getFullYear(), base.getMonth(), base.getDate() + n)
        : new Date(base.getFullYear(), base.getMonth() + n, 1),
    );
  const label =
    mode === 'day'
      ? `${base.getMonth() + 1}月${base.getDate()}日${isCurrent ? '（今日）' : ''}`
      : `${base.getFullYear()}年${base.getMonth() + 1}月${isCurrent ? '（今月）' : ''}`;

  // 印刷できなかったときに出す案内（報告書ファイルを共有・保存できる）
  const pageRef = useRef<HTMLDivElement>(null);
  const [printFailed, setPrintFailed] = useState(false);
  const [fileMsg, setFileMsg] = useState('');
  // ファイル名に日本語を使うと保存時に名前が消える端末があるので英数字だけにする
  const period =
    mode === 'day' ? dayKey(base) : `${base.getFullYear()}-${String(base.getMonth() + 1).padStart(2, '0')}`;
  const fileName = `uriage-${period}`;
  const periodLabel = mode === 'day' ? `${base.getFullYear()}年${label.replace('（今日）', '')}` : label.replace('（今月）', '');
  const placeLabel = currentPlace === ALL ? 'すべての場所' : currentPlace || '場所なし';
  const scopeLabel = scope === 'all' ? '全端末' : `この端末（${deviceName}）だけ`;
  const pulledLabel = pulledAt ? `${formatDateTime(pulledAt)} に取得した内容` : '未取得（この端末の売上のみ）';

  const drawPages = () => {
    const info: Report['info'] = [
      ['期間', periodLabel],
      ['販売場所', placeLabel],
      ['対象', scopeLabel],
      ['出力日時', formatDateTime(new Date().toISOString())],
    ];
    if (scope === 'all') info.push(['他の端末の売上', pulledLabel]);
    return renderPages(buildReport(data, info, { mode, showDevices: scope === 'all', showLocations: currentPlace === ALL }));
  };
  // ボタンを押してから作ると、件数の多い月では時間がかかって共有画面を開けない端末があるので、案内を出した直後に作っておく
  const pagesRef = useRef<Uint8Array[] | null>(null);
  const reportPages = () => (pagesRef.current ??= drawPages());
  useEffect(() => {
    pagesRef.current = null;
    if (!printFailed) return;
    const timer = window.setTimeout(reportPages, 100);
    return () => window.clearTimeout(timer);
  }, [printFailed, data]); // eslint-disable-line react-hooks/exhaustive-deps
  const pdfFile = () => new File([buildPdf(reportPages())], `${fileName}.pdf`, { type: 'application/pdf' });
  const imageFiles = () =>
    reportPages().map((p, i, all) => new File([p], `${fileName}${all.length > 1 ? `-${i + 1}` : ''}.jpg`, { type: 'image/jpeg' }));

  const print = () => {
    setFileMsg('');
    tryPrint(() => setPrintFailed(true));
  };
  const share = async (files: File[]) => {
    setFileMsg('');
    const result = await shareFiles(files);
    if (result === 'shared') setPrintFailed(false);
    if (result === 'failed') setFileMsg('共有できませんでした。PDFのボタンを試してください。');
  };
  const savePdf = () => {
    downloadFile(pdfFile());
    setFileMsg(
      isIOS()
        ? 'PDFを作りました。開いたPDFの共有ボタンから、送信・印刷・保存ができます。'
        : 'PDFを保存しました。ダウンロードしたファイルを開いて、印刷や送信をしてください。',
    );
  };
  const saveHtml = () => {
    const where = currentPlace === ALL ? '' : ` ${placeLabel}`;
    downloadFile(buildReportFile(pageRef.current!, `${fileName}.html`, `売上報告 ${period}${where}`));
    setFileMsg('保存しました。ダウンロードしたファイルを開いて、ブラウザのメニューから印刷してください。');
  };
  const canSharePdf = printFailed && canShareType('a.pdf', 'application/pdf');
  const canShareImage = printFailed && canShareType('a.jpg', 'image/jpeg');

  return (
    <>
    <div className="page" ref={pageRef}>
      <div className="page-head">
        <button type="button" className="btn btn-sub" onClick={onBack}>
          ← レジに戻る
        </button>
        <h1>集計</h1>
        <button type="button" className="btn btn-sub" onClick={print}>
          🖨 印刷
        </button>
      </div>

      {/* 印刷したときだけ出る見出し（事務への報告用） */}
      <div className="print-only print-head">
        <h1>売上報告</h1>
        <table className="print-info">
          <tbody>
            <tr>
              <th>期間</th>
              <td>{periodLabel}</td>
              <th>販売場所</th>
              <td>{placeLabel}</td>
            </tr>
            <tr>
              <th>対象</th>
              <td>{scopeLabel}</td>
              <th>出力日時</th>
              <td>{formatDateTime(new Date().toISOString())}</td>
            </tr>
            {scope === 'all' && (
              <tr>
                <th>他の端末の売上</th>
                <td colSpan={3}>{pulledLabel}</td>
              </tr>
            )}
          </tbody>
        </table>
        <div className="print-sign">
          <span>報告者</span>
          <span>確認者</span>
        </div>
      </div>

      <RemotePanel scope={scope} onScope={setScope} start={start} end={end} onFetched={load} />

      <div className="mode-switch" role="tablist" aria-label="期間">
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'day'}
          className={`btn tab ${mode === 'day' ? 'on' : ''}`}
          onClick={() => {
            setMode('day');
            setBase(new Date());
          }}
        >
          日ごと
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'month'}
          className={`btn tab ${mode === 'month' ? 'on' : ''}`}
          onClick={() => {
            setMode('month');
            setBase(new Date());
          }}
        >
          月ごと
        </button>
      </div>

      <div className="day-nav">
        <button type="button" className="btn btn-sub" onClick={() => shift(-1)}>
          ◀ {mode === 'day' ? '前の日' : '前の月'}
        </button>
        <strong>{label}</strong>
        <button type="button" className="btn btn-sub" onClick={() => shift(1)} disabled={isCurrent}>
          {mode === 'day' ? '次の日' : '次の月'} ▶
        </button>
      </div>

      {places.length > 0 && (
        <div className="place-filter">
          <span className="label">販売場所</span>
          <div className="choice-row">
            <button
              type="button"
              className={`btn choice ${currentPlace === ALL ? 'selected' : ''}`}
              onClick={() => setPlace(ALL)}
            >
              すべての場所
            </button>
            {places.map((p) => (
              <button
                key={p || '(none)'}
                type="button"
                className={`btn choice ${currentPlace === p ? 'selected' : ''}`}
                onClick={() => setPlace(p)}
              >
                {p || '場所なし'}
              </button>
            ))}
          </div>
        </div>
      )}

      <p className="muted small">取消した取引は含みません。「🖨 印刷」では、今表示している期間・販売場所・端末の内容を印刷します。</p>
      <SummaryView data={data} mode={mode} showDevices={scope === 'all'} showLocations={currentPlace === ALL} />
    </div>

    {printFailed && (
      <div className="overlay" onClick={() => setPrintFailed(false)}>
        <div className="dialog" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="印刷できませんでした">
          <h2 className="dialog-title">この画面からは印刷できませんでした</h2>
          <p className="muted small">
            ホーム画面に追加したアプリや一部のスマホ・タブレットでは、印刷ボタンが使えないことがあります。
            {isIOS()
              ? '画像かPDFにして送るか、PDFを開いて印刷してください。PDFは、開いた画面の共有ボタンからLINE・メール・印刷・ファイルへの保存ができます。'
              : '画像やPDFで送るか、PDFを保存してから印刷してください。'}
          </p>
          <div className="print-fallback">
            {canShareImage && (
              <button type="button" className="btn btn-go" onClick={() => share(imageFiles())}>
                🖼 画像で共有（LINEなど）
              </button>
            )}
            {/* iPhone・iPad では、PDF を直接共有するとメニューに LINE が出ない（実機で確認）。
                保存しようとすると PDF が開き、そこの共有メニューには LINE もメールも印刷も出るので、ボタンはそちらの1つだけにする */}
            {isIOS() ? (
              <button type="button" className={`btn ${canShareImage ? 'btn-sub' : 'btn-go'}`} onClick={savePdf}>
                📄 PDFを開く（共有・印刷・保存）
              </button>
            ) : (
              <>
                {canSharePdf && (
                  <button type="button" className={`btn ${canShareImage ? 'btn-sub' : 'btn-go'}`} onClick={() => share([pdfFile()])}>
                    📤 PDFで共有
                  </button>
                )}
                <button type="button" className={`btn ${canShareImage || canSharePdf ? 'btn-sub' : 'btn-go'}`} onClick={savePdf}>
                  ⬇ PDFを端末に保存
                </button>
              </>
            )}
            <button type="button" className="btn btn-sub" onClick={saveHtml}>
              ⬇ HTMLファイルを保存
            </button>
            <button type="button" className="btn btn-sub" onClick={() => setPrintFailed(false)}>
              閉じる
            </button>
          </div>
          {fileMsg && <p className="small">{fileMsg}</p>}
          <p className="muted small">
            パソコンやブラウザ（Chrome・Safari）でこのアプリを開くと、印刷ボタンから直接印刷できます。
          </p>
        </div>
      </div>
    )}
    </>
  );
}

function SummaryView({
  data,
  mode,
  showDevices,
  showLocations,
}: {
  data: SummaryData;
  mode: Mode;
  showDevices: boolean;
  showLocations: boolean;
}) {
  const maxAmount = Math.max(1, ...data.items.map((i) => i.amount));
  const paypayItems = paypayItemsOf(data);

  return (
    <>
      <div className="summary">
        <div className="metric">
          <span className="muted small">売上合計（{data.count}件）</span>
          <strong>{yen(data.cash + data.paypay)}</strong>
        </div>
        <div className="metric">
          <span className="muted small">現金</span>
          <strong>{yen(data.cash)}</strong>
        </div>
        <div className="metric metric-paypay">
          <span className="muted small">PayPay（{data.paypayCount}件）</span>
          <strong>{yen(data.paypay)}</strong>
        </div>
      </div>

      {data.categories.length > 0 && (
        <>
          <h2 className="section-title">カテゴリごとの売上</h2>
          <table className="sum-table">
            <thead>
              <tr>
                <th>カテゴリ</th>
                <th className="num">個数</th>
                <th className="num">金額</th>
                <th className="num col-split">うち現金</th>
                <th className="num col-split">うちPayPay</th>
              </tr>
            </thead>
            <tbody>
              {data.categories.map((c) => (
                <tr key={c.category}>
                  <td className="strong">{c.category}</td>
                  <td className="num">{c.qty}個</td>
                  <td className="num strong">{yen(c.amount)}</td>
                  <td className="num col-split">{yen(c.cashAmount)}</td>
                  <td className="num col-split">{yen(c.paypayAmount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      {showLocations && data.locations && data.locations.length > 0 && (
        <>
          <h2 className="section-title">販売場所ごとの売上</h2>
          <table className="sum-table">
            <thead>
              <tr>
                <th>販売場所</th>
                <th className="num">件数</th>
                <th className="num">金額</th>
              </tr>
            </thead>
            <tbody>
              {data.locations.map((l) => (
                <tr key={l.location || '(none)'}>
                  <td className="strong">{l.location || '場所なし'}</td>
                  <td className="num">{l.count}件</td>
                  <td className="num strong">{yen(l.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      {showDevices && data.devices && data.devices.length > 0 && (
        <>
          <h2 className="section-title">端末ごとの売上</h2>
          <table className="sum-table">
            <thead>
              <tr>
                <th>端末</th>
                <th className="num">件数</th>
                <th className="num">金額</th>
              </tr>
            </thead>
            <tbody>
              {data.devices.map((d) => (
                <tr key={d.device}>
                  <td className="strong">{d.device}</td>
                  <td className="num">{d.count}件</td>
                  <td className="num strong">{yen(d.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      <h2 className="section-title">何が何個売れたか</h2>
      {data.items.length === 0 ? (
        <p className="empty">この期間の売上はありません</p>
      ) : (
        <table className="sum-table">
          <thead>
            <tr>
              <th>品名</th>
              <th className="num">個数</th>
              <th className="num">金額</th>
              <th className="num col-split">うち現金</th>
              <th className="num col-split">うちPayPay</th>
            </tr>
          </thead>
          <tbody>
            {data.items.map((i) => (
              <tr key={i.name}>
                <td>
                  <span className="item-name">{i.name}</span>
                  <span className="bar" style={{ width: `${(i.amount / maxAmount) * 100}%` }} />
                </td>
                <td className="num strong">{i.qty}個</td>
                <td className="num strong">{yen(i.amount)}</td>
                <td className="num col-split">{yen(i.cashAmount)}</td>
                <td className="num col-split">{yen(i.paypayAmount)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td>合計</td>
              <td className="num">{data.items.reduce((n, i) => n + i.qty, 0)}個</td>
              <td className="num">{yen(data.cash + data.paypay)}</td>
              <td className="num col-split">{yen(data.cash)}</td>
              <td className="num col-split">{yen(data.paypay)}</td>
            </tr>
          </tfoot>
        </table>
      )}

      <h2 className="section-title">PayPay売上の内訳</h2>
      <p className="muted small">PayPayの入金明細と照らし合わせるときに使います（日時・金額が明細と対応します）。</p>
      {data.paypaySales.length === 0 ? (
        <p className="empty">この期間のPayPay売上はありません</p>
      ) : (
        <div className="paypay-grid">
          <table className="sum-table">
            <thead>
              <tr>
                <th>品名</th>
                <th className="num">個数</th>
                <th className="num">金額</th>
              </tr>
            </thead>
            <tbody>
              {paypayItems.map((i) => (
                <tr key={i.name}>
                  <td>{i.name}</td>
                  <td className="num strong">{i.paypayQty}個</td>
                  <td className="num strong">{yen(i.paypayAmount)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td>PayPay合計</td>
                <td className="num">{paypayItems.reduce((n, i) => n + i.paypayQty, 0)}個</td>
                <td className="num">{yen(data.paypay)}</td>
              </tr>
            </tfoot>
          </table>

          <table className="sum-table">
            <thead>
              <tr>
                <th>日時</th>
                <th className="num">金額</th>
                <th>内容</th>
              </tr>
            </thead>
            <tbody>
              {data.paypaySales.map((s) => (
                <tr key={s.id}>
                  <td className="strong nowrap">
                    {saleTime(s.createdAt, mode)}
                    {s.device && <span className="device-name">{s.device}</span>}
                    {s.location && <span className="device-name">{s.location}</span>}
                  </td>
                  <td className="num strong">{yen(s.total)}</td>
                  <td className="muted">{s.items}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
