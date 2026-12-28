/* 前回確定結果CSV出力: index.html の既存処理は変更しません */
(() => {
  'use strict';
  const card = document.getElementById('previousCard');
  const info = document.getElementById('previousInfo');
  if (!card || !info || document.getElementById('previousCsvBtn')) return;

  const button = document.createElement('button');
  button.type = 'button';
  button.id = 'previousCsvBtn';
  button.className = 'secondary';
  button.textContent = '⬇ 前回確定結果をCSV出力';
  button.style.margin = '10px 0';
  info.insertAdjacentElement('afterend', button);

  // 既存の index.html で定義された previous を同じページから参照。
  function currentRecord() {
    try {
      if (typeof previous !== 'undefined' && previous &&
          Array.isArray(previous.rows) && previous.rows.length === 12) {
        return previous;
      }
    } catch (_) {}
    return null;
  }

  const updateButton = () => {
    button.disabled = !currentRecord();
    button.title = button.disabled
      ? '確定済みの前回点検結果がありません'
      : '表示中の前回確定結果12端子分をCSV出力';
  };
  new MutationObserver(updateButton).observe(info, {
    subtree: true, childList: true, characterData: true
  });
  updateButton();

  function field(value, textOnly = false) {
    let s = value === null || value === undefined ? '' : String(value);
    // 備考などの自由記述が表計算ソフトで数式として実行されるのを抑制。
    if (textOnly && /^[\s]*[=+@－＝＋＠-]/u.test(s)) s = "'" + s;
    return '"' + s.replace(/"/g, '""') + '"';
  }

  button.addEventListener('click', () => {
    const record = currentRecord();
    if (!record) {
      alert('この接続箱には前回確定した点検結果がありません。');
      updateButton();
      return;
    }
    //const box = typeof currentBox !== 'undefined' ? currentBox : '';
    const box =record.box;
    const head = ['記録ID', '点検日時', '接続箱', 'No',
                   '電圧(V)', 'P(MΩ)', 'N(MΩ)', '備考'];
    const lines = [head.map(v => field(v, true)).join(',')];
    for (const r of record.rows) {
      const values = [record.id || '', record.date || '', box,
                      r.port, r.voltage, r.pValue, r.nValue, r.remark || ''];
      lines.push(values.map((v, i) => field(v, i === 0 || i === 1 || i === 7)).join(','));
    }
    // UTF-8 BOM + CRLF: 日本語Excel利用を想定。
    const csv = '\ufeff' + lines.join('\r\n') + '\r\n';
    const blob = new Blob([csv], {type: 'text/csv;charset=utf-8'});
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const date = String(record.date || '').replace(/\D/g, '').slice(0, 14);
    a.download = 'PV点検結果_箱' + String(box).padStart(3, '0') +
                 '_' + (date || '前回') + '.csv';
    a.href = url;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  });
})();
