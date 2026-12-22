/**
 * 売上報告書を画像（JPEG）と PDF にする。
 *
 * オフラインで動かすため、外部のライブラリやフォントは使わない。A4 の canvas に端末のフォントで描き、
 * PDF はそのページ画像を並べただけのものを自分で組み立てる（文字の埋め込みが要らず、どの端末でも同じ見た目になる）。
 * 共有画面はボタンを押した直後でないと開けない端末があるので、待ち時間の入らない同期処理で作る。
 */

export type ReportColumn = { label: string; num?: boolean; /** 列の幅の割合 */ width: number };
export type ReportTable = { title?: string; columns: ReportColumn[]; rows: string[][]; foot?: string[]; empty?: string };
export type Report = {
  title: string;
  info: [string, string][];
  metrics: [string, string][];
  tables: ReportTable[];
};

// A4 を 150dpi で描く
const W = 1240;
const H = 1754;
const MARGIN = 80;
const BOTTOM = H - 90;
const INNER = W - MARGIN * 2;
const PAD = 12;
const LINE = 30;
const FONT = 'system-ui, -apple-system, "Hiragino Sans", "Noto Sans JP", "Noto Sans CJK JP", sans-serif';

/** 幅に収まるように文字を折り返す（日本語なので1文字ずつ区切る） */
function wrap(ctx: CanvasRenderingContext2D, text: string, width: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const ch of text) {
    // 「、」が行の先頭に来ないよう、はみ出しても前の行に付ける
    if (ch === '\n' || (line && ch !== '、' && ctx.measureText(line + ch).width > width)) {
      lines.push(line);
      line = ch === '\n' ? '' : ch;
    } else line += ch;
  }
  lines.push(line);
  return lines;
}

/** 報告書を描いて、ページごとの JPEG を返す */
export function renderPages(report: Report): Uint8Array[] {
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  const pages: Uint8Array[] = [];
  let y = 0;

  const font = (size: number, bold = false) => {
    ctx.font = `${bold ? 700 : 400} ${size}px ${FONT}`;
  };
  const begin = () => {
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#000';
    ctx.strokeStyle = '#000';
    ctx.lineWidth = 1.5;
    ctx.textBaseline = 'middle';
    y = MARGIN;
  };
  const finish = () => {
    font(18);
    ctx.textAlign = 'center';
    ctx.fillText(`${report.title}　${pages.length + 1}ページ`, W / 2, H - 45);
    const bin = atob(canvas.toDataURL('image/jpeg', 0.9).split(',')[1]);
    pages.push(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
  };
  const nextPage = () => {
    finish();
    begin();
  };
  const fill = (color: string, x: number, top: number, w: number, h: number) => {
    ctx.fillStyle = color;
    ctx.fillRect(x, top, w, h);
    ctx.fillStyle = '#000';
  };

  const drawHead = () => {
    font(40, true);
    ctx.textAlign = 'center';
    ctx.fillText(report.title, W / 2, y + 24);
    y += 70;
    ctx.textAlign = 'left';
    for (const [label, value] of report.info) {
      font(21);
      const lines = wrap(ctx, value, INNER - 200 - PAD * 2);
      const h = lines.length * LINE + 12;
      fill('#eee', MARGIN, y, 200, h);
      ctx.strokeRect(MARGIN, y, 200, h);
      ctx.strokeRect(MARGIN + 200, y, INNER - 200, h);
      lines.forEach((l, n) => ctx.fillText(l, MARGIN + 200 + PAD, y + 6 + LINE * (n + 0.5)));
      font(21, true);
      ctx.fillText(label, MARGIN + PAD, y + h / 2);
      y += h;
    }
    y += 16;
    font(18);
    ['確認者', '報告者'].forEach((l, n) => {
      const x = W - MARGIN - 150 * (n + 1) - 14 * n;
      ctx.strokeRect(x, y, 150, 105);
      ctx.fillText(l, x + 10, y + 18);
    });
    y += 125;
    const w = (INNER - 14 * (report.metrics.length - 1)) / report.metrics.length;
    report.metrics.forEach(([label, value], n) => {
      const x = MARGIN + (w + 14) * n;
      ctx.strokeRect(x, y, w, 96);
      font(20);
      ctx.fillText(label, x + 16, y + 26);
      font(34, true);
      ctx.fillText(value, x + 16, y + 66);
    });
    y += 96;
  };

  const drawTable = (t: ReportTable) => {
    const sum = t.columns.reduce((n, c) => n + c.width, 0);
    const widths = t.columns.map((c) => (c.width / sum) * INNER);
    const measure = (cells: string[], bold: boolean) => {
      font(21, bold);
      return cells.map((c, i) => wrap(ctx, c, widths[i] - PAD * 2));
    };
    const height = (cells: string[][]) => Math.max(...cells.map((c) => c.length)) * LINE + 10;
    const drawRow = (cells: string[][], bold: boolean, bg?: string) => {
      const h = height(cells);
      if (bg) fill(bg, MARGIN, y, INNER, h);
      font(21, bold);
      let x = MARGIN;
      cells.forEach((lines, i) => {
        const num = t.columns[i].num;
        ctx.textAlign = num ? 'right' : 'left';
        lines.forEach((l, n) => ctx.fillText(l, num ? x + widths[i] - PAD : x + PAD, y + 5 + LINE * (n + 0.5)));
        x += widths[i];
      });
      ctx.strokeRect(MARGIN, y, INNER, h);
      y += h;
    };
    const head = () => drawRow(measure(t.columns.map((c) => c.label), true), true, '#eee');

    // 見出しだけがページの下に残らないように、見出し・列名・1行分の余裕がなければ次のページへ
    if (y + 170 > BOTTOM) nextPage();
    else y += 28;
    if (t.title) {
      fill('#000', MARGIN, y, 6, 32);
      font(25, true);
      ctx.textAlign = 'left';
      ctx.fillText(t.title, MARGIN + 18, y + 17);
      y += 44;
    }
    if (t.rows.length === 0) {
      font(21);
      ctx.textAlign = 'left';
      ctx.fillText(t.empty ?? '', MARGIN + PAD, y + 18);
      y += 36;
      return;
    }
    head();
    const body = (cells: string[], bold: boolean, bg?: string) => {
      const lines = measure(cells, bold);
      if (y + height(lines) > BOTTOM) {
        nextPage();
        head();
      }
      drawRow(lines, bold, bg);
    };
    for (const r of t.rows) body(r, false);
    if (t.foot) body(t.foot, true, '#eee');
  };

  begin();
  drawHead();
  report.tables.forEach(drawTable);
  finish();
  // iOS は使い終わった canvas のメモリをなかなか手放さないので、小さくしておく
  canvas.width = canvas.height = 0;
  return pages;
}

/** ページの JPEG を並べて PDF にする */
export function buildPdf(pages: Uint8Array[]): Blob {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  const offsets: number[] = [];
  let size = 0;
  const put = (d: string | Uint8Array) => {
    const b = typeof d === 'string' ? enc.encode(d) : d;
    parts.push(b);
    size += b.length;
  };
  const obj = (id: number, dict: string, stream?: Uint8Array) => {
    offsets[id] = size;
    put(`${id} 0 obj\n${dict}\n`);
    if (stream) {
      put('stream\n');
      put(stream);
      put('\nendstream\n');
    }
    put('endobj\n');
  };
  put('%PDF-1.4\n');
  put(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a])); // バイナリを含む印
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}] >>`);
  const content = enc.encode('q 595.28 0 0 841.89 0 0 cm /Im0 Do Q');
  pages.forEach((jpeg, i) => {
    const id = 3 + i * 3;
    obj(
      id,
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] /Resources << /XObject << /Im0 ${id + 2} 0 R >> >> /Contents ${id + 1} 0 R >>`,
    );
    obj(id + 1, `<< /Length ${content.length} >>`, content);
    obj(
      id + 2,
      `<< /Type /XObject /Subtype /Image /Width ${W} /Height ${H} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>`,
      jpeg,
    );
  });
  const xref = size;
  const count = 3 + pages.length * 3;
  put(`xref\n0 ${count}\n0000000000 65535 f \n`);
  for (let i = 1; i < count; i++) put(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  put(`trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(parts, { type: 'application/pdf' });
}
