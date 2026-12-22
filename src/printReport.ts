/**
 * 集計画面の印刷まわり。
 *
 * ホーム画面に追加したアプリ（PWA）や一部のスマホ・タブレットでは window.print() を呼んでも
 * 何も起きないことがある。そこで印刷を試して、印刷画面が開いた気配（beforeprint など）が
 * 無ければ「印刷できなかった」と判断し、報告書をファイルとして共有・保存できるようにする。
 */

/** 印刷を試す。印刷画面が開かなかったと判断したら onFail を呼ぶ */
export function tryPrint(onFail: () => void, waitMs = 1500) {
  if (typeof window.print !== 'function') {
    onFail();
    return;
  }
  let opened = false;
  const mark = () => {
    opened = true;
  };
  // 印刷画面が開くと、たいてい beforeprint / afterprint が来るか、画面が隠れる・フォーカスが外れる
  const onVisibility = () => {
    if (document.visibilityState === 'hidden') mark();
  };
  window.addEventListener('beforeprint', mark);
  window.addEventListener('afterprint', mark);
  window.addEventListener('blur', mark);
  document.addEventListener('visibilitychange', onVisibility);
  const cleanup = () => {
    window.removeEventListener('beforeprint', mark);
    window.removeEventListener('afterprint', mark);
    window.removeEventListener('blur', mark);
    document.removeEventListener('visibilitychange', onVisibility);
  };
  try {
    window.print();
  } catch {
    cleanup();
    onFail();
    return;
  }
  // パソコンの Chrome などは印刷画面を閉じるまで print() から戻らないので、ここで opened は true
  if (opened) {
    cleanup();
    return;
  }
  window.setTimeout(() => {
    cleanup();
    if (!opened) onFail();
  }, waitMs);
}

/** 画面に読み込まれている CSS を集める。@media print の中身は常に効くように外に出す */
function collectCss(): string {
  const base: string[] = [];
  const print: string[] = [];
  for (const sheet of Array.from(document.styleSheets)) {
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      continue; // 別のサイトの CSS は読めないので飛ばす
    }
    for (const rule of Array.from(rules)) {
      if (rule instanceof CSSMediaRule && /\bprint\b/.test(rule.media.mediaText)) {
        for (const inner of Array.from(rule.cssRules)) print.push(inner.cssText);
      } else {
        base.push(rule.cssText);
      }
    }
  }
  return [...base, ...print].join('\n');
}

/** 集計画面（el）の中身から、印刷したときと同じ見た目の HTML ファイルを作る */
export function buildReportFile(el: HTMLElement, fileName: string, title: string): File {
  const html = `<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title.replace(/[<&]/g, '')}</title>
<style>
${collectCss()}
body { padding: 12px; }
</style>
</head>
<body>
<div class="page">${el.innerHTML}</div>
</body>
</html>`;
  return new File([html], fileName, { type: 'text/html' });
}

/** iPhone・iPad か（iPad の Safari は Mac と名乗るので、タッチ操作の有無で見分ける） */
export function isIOS(): boolean {
  return /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
}

/** その種類のファイルを共有できる端末か（中身は判定に関係しないので空のファイルで調べる） */
export function canShareType(name: string, type: string): boolean {
  return typeof navigator.canShare === 'function' && navigator.canShare({ files: [new File(['x'], name, { type })] });
}

/**
 * 共有シートで送る。title や text を付けると、LINE などでファイルでなく文字だけが送られることがあるので付けない。
 */
export async function shareFiles(files: File[]): Promise<'shared' | 'canceled' | 'failed'> {
  try {
    await navigator.share({ files });
    return 'shared';
  } catch (e) {
    return (e as Error).name === 'AbortError' ? 'canceled' : 'failed';
  }
}

/** ファイルとして保存（ダウンロード）する */
export function downloadFile(file: File) {
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
