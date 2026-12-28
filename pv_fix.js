/* 音声の桁落ち対策・オフライン対応・全履歴CSV出力(index.html の後読み) */
'use strict';

/* 1. 音声の数値解析:全体を解釈できない場合は保存せず、聞き直す */
function parseSpeechNumber(text) {
  let t = String(text).normalize('NFKC').replace(/[\s,、。!?]/g, '')
    .replace(/(メガオーム|メグオーム|メガ|MΩ|ボルト|V|です)+$/i, '');
  // 一言だけの同音異義語は数字として扱う
  const homophones = {荷:2,煮:2,似:2,山:3,酸:3,産:3,市:4,死:4,詩:4,氏:4,碁:5,語:5,後:5,蜂:8,鉢:8,区:9,句:9,苦:9};
  if (Object.hasOwn(homophones, t)) return String(homophones[t]);
  const single = parseSingleDigitSpeech(t);
  if (single !== null) return single;
  let sign = '';
  if (/^(-|マイナス)/.test(t)) { sign = '-'; t = t.replace(/^(-|マイナス)/, ''); }
  t = t.replace(/[ァ-ヶ]/g, c => String.fromCharCode(c.charCodeAt(0) - 0x60));
  t = t.replace(/とんで|飛んで/g, '');
  const words = [['びゃく|ぴゃく|ひゃく','百'],['ぜん|せん','千'],['まん','万'],['じゅう|じゅっ','十'],
    ['きゅう','九'],['よん','四'],['なな|しち','七'],['はち|はっ','八'],['ろく|ろっ','六'],
    ['いち|いっ','一'],['さん','三'],['に','二'],['ご','五'],['ぜろ|れい|まる|丸','零']];
  for (const [from, to] of words) t = t.replace(new RegExp(from, 'g'), to);
  const kanji = {零:0,〇:0,一:1,二:2,三:3,四:4,五:5,六:6,七:7,八:8,九:9};
  t = t.replace(/[零〇一二三四五六七八九]/g, c => kanji[c]);

  const tokens = t.match(/\d+(?:\.\d+)?|[十百千万]/g);
  if (!tokens || tokens.join('') !== t) return null;
  let total = 0, section = 0, num = null;
  for (const k of tokens) {
    if (/\d/.test(k)) {
      if (num !== null) return null;
      num = Number(k);
    } else if (k === '万') {
      total += (section + (num ?? 0) || 1) * 10000; section = 0; num = null;
    } else {
      section += (num ?? 1) * {十:10,百:100,千:1000}[k]; num = null;
    }
  }
  return sign + String(Math.round((total + section + (num ?? 0)) * 1e6) / 1e6);
}

const baseAcceptedSpeech = acceptedSpeech;
acceptedSpeech = async function (text, generation) {
  if (!voiceActive || generation !== voiceGeneration) return;
  if (/^(戻る|もどる|戻って|やり直し)[。\s]*$/.test(text.trim())) return baseAcceptedSpeech(text, generation);
  const n = parseSpeechNumber(text);
  if (n === null) {
    setStatus('数値を認識できません: ' + text + '。もう一度話してください。');
    voiceTimer = setTimeout(() => listen(generation), 550);
    return;
  }
  // 「500」+「3」が連結した可能性がある値は保存しない
  const m = n.match(/^-?([1-9])00([1-9]\d?)$/);
  if (m && !/まる|マル|丸|〇|千|せん|とんで|飛んで/.test(text)) {
    const alt = Number(m[1]) * 100 + Number(m[2]);
    setStatus(n + ' と認識しました。' + alt + ' なら1桁ずつ(例:ご・まる・さん)、' + n + ' なら手入力してください。');
    voiceTimer = setTimeout(() => listen(generation), 1500);
    return;
  }
  return baseAcceptedSpeech(n, generation);
};

/* 2. 未接続・圏外でも入力と箱の移動を可能にする */
const baseControls = controls;
controls = function () {
  baseControls();
  const locked = busy || voiceActive;
  for (const id of ['prevBoxBtn','nextBoxBtn','boxSelect','jumpBtn','saveBtn','phaseVBtn','phasePNBtn','prevStepBtn','valInput'])
    $(id).disabled = locked;
  for (const el of document.querySelectorAll('.remark-cell-input, .port-btn')) el.disabled = locked;
  micBtn.disabled = !recognition || (!voiceActive && busy);
};

loadBox = async function (boxNo, resetStep = false) {
  if (busy || voiceActive) return;
  const box = Math.min(MAX_BOX, Math.max(1, Math.trunc(Number(boxNo) || 1)));
  const remember = () => {
    currentBox = box;
    try { localStorage.setItem(LAST_BOX_KEY, String(box)); } catch (e) { console.warn(e); }
    if (resetStep) stepIndex = 0;
  };
  const snapshot = () => offlineSnapshots[box]?.map(r => ({...r}));
  const clearPrevious = () => {
    previous = null; previousRow = 0; selectedHistoryRow = 0; boxHistory = [];
    updateHistorySelect(); renderPrevious();
  };
  const showLocal = () => {
    remember();
    rowsCache = snapshot() || emptyRows();
    savedRecordSignature = null;
    clearPrevious();
    setStatus('接続箱 ' + box + '：端末内で入力中(前回結果は表示できません)');
  };
  busy = true; controls();
  clearPrevious();
  try {
    if (!token || !navigator.onLine) { showLocal(); return; }
    const start = rowNum(box, 1);
    const values = await readRef(a1('A' + start + ':G' + rowNum(box, PORTS)));
    const rows = emptyRows();
    for (let i = 0; i < PORTS; i++) {
      const c = values[i] || [];
      const filled = v => v !== '' && v !== null && v !== undefined;
      if ((filled(c[0]) || filled(c[1])) && (Number(c[0]) !== box || Number(c[1]) !== i + 1))
        throw Error('データ行 ' + (start + i) + ' が別の接続箱/端子番号です。');
      rows[i] = {port:i + 1, voltage:c[2] ?? '', pValue:c[3] ?? '', nValue:c[4] ?? '', updatedAt:c[5] ?? '', remark:c[6] ?? ''};
    }
    remember();
    if (pendingEdits.some(e => e.box === box) && snapshot()) rowsCache = snapshot();
    else { rowsCache = rows; snapshotBox(box); }
    await loadPrevious(box);
    savedRecordSignature = previous && signature(previous.rows) === signature(rowsCache) ? signature(rowsCache) : null;
    setStatus('接続箱 ' + box + ' 準備完了');
    $('recordStatus').textContent = '';
  } catch (e) {
    if (e instanceof TypeError) showLocal(); else reportError(e);
  } finally { busy = false; render(); }
};

/* 3. 同期:競合は飛ばして継続。「同期する」を押した時だけ上書き確認 */
syncPending = async function (manual = false) {
  if (syncing || busy || voiceActive || !token || !navigator.onLine || !pendingEdits.length) return;
  syncing = true; updateSyncStatus();
  let skipped = 0;
  try {
    for (const e of [...pendingEdits]) {
      const r = rowNum(e.box, e.port);
      const data = (await readRef(a1('A' + r + ':G' + r)))[0] || [];
      if ((data[0] ?? '') !== '' && Number(data[0]) !== e.box) throw Error('接続箱番号の競合：同期停止');
      if ((data[1] ?? '') !== '' && Number(data[1]) !== e.port) throw Error('端子番号の競合：同期停止');
      const sent = e.value;
      const remote = String(data[fieldIndex[e.field]] ?? '');
      if (remote !== String(e.original ?? '') && remote !== String(sent)) {
        const item = {voltage:'電圧', pValue:'P', nValue:'N', remark:'備考'}[e.field];
        if (!(manual === true && confirm('箱' + e.box + ' No.' + e.port + ' ' + item + ' が競合しています。\nシート: ' + remote + '\n端末: ' + sent + '\n端末の値で上書きしますか？'))) {
          skipped++; continue;
        }
      }
      if (remote !== String(sent)) {
        await updateRanges([
          {range:a1('A' + r + ':B' + r), values:[[e.box, e.port]]},
          {range:a1(fieldColumn[e.field] + r), values:[[sent]]},
          {range:a1('F' + r), values:[[new Date().toLocaleString('ja-JP', {timeZone:'Asia/Tokyo'})]]}
        ]);
      }
      if (e.value === sent) pendingEdits.splice(pendingEdits.indexOf(e), 1);
      else e.original = sent;
      persistOffline();
    }
    setStatus(skipped ? '競合が' + skipped + '件あります。「同期する」を押して確認してください。' : '同期しました。未送信 ' + pendingEdits.length + '件');
  } catch (err) { setStatus('同期保留: ' + (err.message || err)); console.warn(err); }
  finally { syncing = false; updateSyncStatus(); controls(); }
};

const baseRender = render;
render = function () { baseRender(); controls(); };

{
  const oldSync = $('syncBtn'), newSync = oldSync.cloneNode(true);
  oldSync.replaceWith(newSync);
  newSync.addEventListener('click', () => syncPending(true));
}
/* 未接続でも音声ボタンを使えるようにする */
micBtn.addEventListener('click', e => {
  if (token || voiceActive || busy || !recognition) return;
  e.stopImmediatePropagation();
  voiceActive = true; voiceGeneration++; keepScreenAwake();
  voiceEndStep = stepIndex < 12 ? 12 : 36;
  micBtn.textContent = '⏹ 停止'; micBtn.classList.add('recording');
  controls(); announceNext(voiceGeneration);
}, true);

/* 4. 全履歴の一括CSV出力 */
{
  const btn = document.createElement('button');
  btn.type = 'button'; btn.className = 'secondary';
  btn.textContent = '⬇ 全履歴を一括CSV出力';
  btn.style.marginTop = '10px';
  $('recordStatus').after(btn);
  const cell = (v, text) => {
    let s = String(v ?? '');
    if (text && /^\s*[=+@＝＋＠\-－]/.test(s)) s = "'" + s;
    return '"' + s.replace(/"/g, '""') + '"';
  };
  btn.addEventListener('click', async () => {
    if (!token) { alert('先にGoogleに接続してください。'); return; }
    btn.disabled = true;
    try {
      const rows = (await readRef(historyRef('A2:' + columnName(HIST_COLUMNS))))
        .filter(h => h[0]).sort((a, b) => Number(a[2]) - Number(b[2]));
      if (!rows.length) { alert('履歴がありません。'); return; }
      const lines = [['記録ID','点検日時','接続箱','No','電圧(V)','P(MΩ)','N(MΩ)','備考'].map(v => cell(v)).join(',')];
      for (const h of rows) for (let i = 0; i < PORTS; i++)
        lines.push([cell(h[0], true), cell(h[1], true), cell(h[2]), cell(i + 1),
          cell(h[3 + i]), cell(h[3 + PORTS + i]), cell(h[3 + PORTS * 2 + i]), cell(h[3 + PORTS * 3 + i], true)].join(','));
      const url = URL.createObjectURL(new Blob(['\ufeff' + lines.join('\r\n') + '\r\n'], {type:'text/csv;charset=utf-8'}));
      const a = document.createElement('a');
      a.href = url;
      a.download = 'PV点検結果_全履歴_' + new Date().toLocaleDateString('sv-SE') + '.csv';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch (e) { reportError(e); }
    finally { btn.disabled = false; }
  });
}

if (offlineSnapshots[currentBox]) rowsCache = offlineSnapshots[currentBox].map(r => ({...r}));
render();
setStatus('未接続でも入力できます。同期にはGoogleへの接続が必要です。');

/* 5. 認識候補を複数受け取り、数値として読めるものを優先 */
if (recognition) {
  recognition.maxAlternatives = 5;
  recognition.onresult = e => {
    if (!voiceActive) return;
    const list = Array.from(e.results[e.resultIndex], a => normalizeSpeech(a.transcript));
    const usable = t => {
      const n = parseSpeechNumber(t);
      return n !== null && (/千|せん|とんで|飛んで/.test(t) || !/^-?[1-9]00[1-9]\d?$/.test(n));
    };
    voiceText = /^(戻る|もどる|戻って|やり直し)/.test(list[0]) ? list[0] : (list.find(usable) ?? list[0]);
  };
}

/* 6. 絶縁抵抗の判定:0.4MΩ以上が良 */
{
  const LIMIT = 0.4;
  const bad = v => hasValue(v) && Number(v) < LIMIT;
  const mark = (bodyId, rows) => {
    [...$(bodyId).rows].forEach((tr, i) => {
      for (const [col, field] of [[2, 'pValue'], [3, 'nValue']]) {
        const ng = rows && bad(rows[i]?.[field]);
        tr.cells[col].style.background = ng ? '#cf222e' : '';
        tr.cells[col].style.color = ng ? '#fff' : '';
      }
    });
  };
  const baseRenderJudge = render;
  render = function () { baseRenderJudge(); mark('tableBody', rowsCache); };
  const basePrevious = renderPrevious;
  renderPrevious = function () { basePrevious(); mark('previousBody', previous?.rows); };

  let audio = null;
  document.addEventListener('pointerdown', () => {
    try { audio ||= new AudioContext(); audio.resume(); } catch (e) { console.warn(e); }
  });
  const beep = () => {
    navigator.vibrate?.([200, 100, 200]);
    if (!audio) return;
    const osc = audio.createOscillator();
    osc.frequency.value = 880;
    osc.connect(audio.destination);
    osc.start();
    osc.stop(audio.currentTime + 0.5);
  };
  const baseSave = saveCurrent;
  saveCurrent = async function (raw, focusAfter) {
    const step = current();
    const ok = await baseSave(raw, focusAfter);
    if (ok && step.field !== 'voltage' && bad(String(raw).trim())) {
      beep();
      setStatus('⚠ 不良：' + step.label + ' = ' + raw + 'MΩ(基準 0.4MΩ以上)');
    }
    return ok;
  };
  render();
  renderPrevious();
}

/* 7. 接続箱のGPS位置:登録・案内・近い順 */
{
  const KEY = 'pv-gps-v1-' + CONFIG.SPREADSHEET_ID, SHEET = 'PV箱位置';
  let spots = {}, working = false;
  try { spots = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch (e) { console.warn(e); }
  const save = () => localStorage.setItem(KEY, JSON.stringify(spots));
  const ref = r => sheetRef(SHEET, r);

  const card = document.createElement('section');
  card.className = 'card';
  card.innerHTML = '<details><summary class="section-head" style="margin:0;cursor:pointer;min-height:32px">接続箱の位置</summary><div class="utility-row" style="margin-top:10px"></div><div class="note"></div><div class="utility-row"></div></details>';
  const [bar, list] = card.querySelectorAll('.utility-row');
  const info = card.querySelector('.note');
  $('boxSelect').closest('section').after(card);
  const button = (parent, text, onClick) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'secondary small'; b.textContent = text;
    b.addEventListener('click', onClick);
    parent.appendChild(b);
  };
  const show = () => {
    const s = spots[currentBox];
    info.textContent = '箱' + currentBox + '：' + (s ? (s.acc === '地図指定' ? '登録済み(地図指定)' : '登録済み(誤差 約' + s.acc + 'm)') : '未登録') +
      '／全体 ' + Object.keys(spots).length + ' / ' + MAX_BOX;
  };
  const locate = done => {
    info.textContent = '現在地を取得中...';
    if (!navigator.geolocation) { info.textContent = 'この端末では位置情報を使えません。'; return; }
    navigator.geolocation.getCurrentPosition(done,
      e => { info.textContent = '位置を取得できません: ' + e.message; },
      {enableHighAccuracy:true, timeout:20000, maximumAge:0});
  };
  const guide = box => {
    const s = spots[box];
    if (!s) { alert('箱' + box + 'の位置は未登録です。'); return; }
    window.open('https://www.google.com/maps/dir/?api=1&travelmode=walking&destination=' + s.lat + ',' + s.lng, '_blank');
  };

  async function syncGps() {
    if (working || busy || voiceActive || !token || !navigator.onLine) return;
    working = true;
    try {
      const meta = await api('?fields=sheets(properties(title))');
      const existed = meta.sheets.some(s => s.properties.title === SHEET);
      if (!existed) {
        await api(':batchUpdate', 'POST', {requests:[{addSheet:{properties:{title:SHEET, gridProperties:{rowCount:MAX_BOX + 1, columnCount:5}}}}]});
        await updateRanges([{range:ref('A1:E1'), values:[['接続箱','緯度','経度','誤差(m)','登録日時']]}]);
      }
      const dirty = Object.entries(spots).filter(([, s]) => s.dirty);
      if (dirty.length) {
        await updateRanges(dirty.map(([box, s]) => ({
          range:ref('A' + (Number(box) + 1) + ':E' + (Number(box) + 1)),
          values:[[Number(box), s.lat, s.lng, s.acc, s.date]]
        })));
        for (const [box, s] of dirty) if (spots[box] === s) delete s.dirty;
      }
      // シートを正とし、シートで消した位置は端末からも消す(未送信分は残す)
      const remote = {};
      for (const r of await readRef(ref('A2:E' + (MAX_BOX + 1))))
        if (r[0] && r[1] !== '' && r[1] !== undefined && r[2] !== '' && r[2] !== undefined)
          remote[Number(r[0])] = {lat:r[1], lng:r[2], acc:r[3], date:r[4]};
      if (existed) for (const box of Object.keys(spots))
        if (!remote[box] && !spots[box].dirty) delete spots[box];
      for (const [box, v] of Object.entries(remote))
        if (!spots[box]?.dirty) spots[box] = v;
      save(); show();
    } catch (e) { console.warn(e); info.textContent = '位置の同期保留: ' + e.message; }
    finally { working = false; }
  }

  button(bar, '📍 この箱の位置を登録', () => {
    const box = currentBox;
    if (spots[box] && !confirm('箱' + box + 'の位置を上書きしますか？')) return;
    locate(p => {
      const acc = Math.round(p.coords.accuracy);
      if (acc > 20 && !confirm('誤差が約' + acc + 'mあります。登録しますか？')) { show(); return; }
      spots[box] = {lat:p.coords.latitude, lng:p.coords.longitude, acc, dirty:true,
        date:new Date().toLocaleString('ja-JP', {timeZone:'Asia/Tokyo'})};
      save(); show(); syncGps();
    });
  });
  // 座標「34.123456, 135.123456」か、座標を含むGoogleマップのURL
  const parseSpot = text => {
    let t = text.normalize('NFKC');
    try { t = decodeURIComponent(t); } catch (e) { console.warn(e); }
    const n = '(-?\\d{1,3}\\.\\d+)';
    const m = t.match(new RegExp('!3d' + n + '!4d' + n)) ||
      t.match(new RegExp('(?:[?&](?:q|query|destination)=|/search/|/place/)' + n + ',[\\s+]*' + n)) ||
      t.match(new RegExp('^\\s*\\(?' + n + '\\s*,\\s*' + n + '\\)?\\s*$')) ||
      t.match(new RegExp('@' + n + ',' + n));
    if (!m) return null;
    const lat = Number(m[1]), lng = Number(m[2]);
    return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? {lat, lng} : null;
  };
  button(bar, '🗺 地図の座標で登録', () => {
    const box = currentBox;
    const text = prompt('箱' + box + 'の座標かGoogleマップのURLを貼り付けてください');
    if (!text) return;
    const at = parseSpot(text);
    if (!at) { alert('座標を読み取れません。地図を長押しして表示される座標をコピーしてください。'); return; }
    if (!confirm('箱' + box + 'に ' + at.lat + ', ' + at.lng + ' を登録しますか？' + (spots[box] ? '(上書き)' : ''))) return;
    spots[box] = {...at, acc:'地図指定', dirty:true, date:new Date().toLocaleString('ja-JP', {timeZone:'Asia/Tokyo'})};
    save(); show(); syncGps();
  });
  button(bar, '⬇ 地図用CSV出力', async () => {
    await syncGps();
    const rows = Object.entries(spots).sort((a, b) => Number(a[0]) - Number(b[0]));
    if (!rows.length) { alert('登録された位置がありません。'); return; }
    const csv = ['名前,緯度,経度', ...rows.map(([box, v]) => '箱' + box + ',' + Number(v.lat) + ',' + Number(v.lng))].join('\r\n');
    const url = URL.createObjectURL(new Blob(['\ufeff' + csv], {type:'text/csv;charset=utf-8'}));
    const a = document.createElement('a');
    a.href = url; a.download = 'PV接続箱の位置.csv';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  });
  button(bar, '🧭 この箱へ案内', () => guide(currentBox));
  button(bar, '近い箱を表示', () => locate(p => {
    const rad = Math.PI / 180, {latitude:lat, longitude:lng} = p.coords;
    const near = Object.entries(spots).map(([box, s]) => ({box:Number(box),
      d:6371000 * Math.hypot((s.lat - lat) * rad, (s.lng - lng) * rad * Math.cos(lat * rad))}))
      .sort((a, b) => a.d - b.d).slice(0, 5);
    list.replaceChildren();
    for (const n of near) {
      button(list, '箱' + n.box + ' (約' + Math.round(n.d) + 'm)を開く', () => loadBox(n.box, true));
      button(list, '案内', () => guide(n.box));
    }
    show();
  }));

  const baseRenderGps = render;
  render = function () { baseRenderGps(); show(); };
  setInterval(syncGps, 30000);
  window.addEventListener('online', syncGps);
  show();
}

/* 8. 進捗一覧:未測定・入力中・記録済み・要確認 */
{
  const KEY = 'pv-progress-since';
  const card = document.createElement('section');
  card.className = 'card';
  card.innerHTML = '<details><summary class="section-head" style="margin:0;cursor:pointer;min-height:32px">進捗一覧</summary>' +
    '<div class="utility-row" style="margin-top:10px"><label>点検開始日 <input type="date" style="min-height:42px"></label>' +
    '<button type="button" class="secondary small">更新</button></div><div class="note">「更新」を押してください。</div><div></div></details>';
  $('recordBtn').closest('section').before(card);
  const details = card.querySelector('details'), since = card.querySelector('input'),
    update = card.querySelector('button'), note = card.querySelector('.note'), grid = details.lastElementChild;
  since.value = localStorage.getItem(KEY) || '';
  const filled = v => v !== '' && v !== null && v !== undefined;
  const ng = v => filled(v) && Number(v) < 0.4;

  // シートの日付型(通し番号)と、年が後ろの文字列にも対応
  const dateOf = v => {
    if (typeof v === 'number') {
      const u = new Date(Math.round((v - 25569) * 86400000));
      return new Date(u.getUTCFullYear(), u.getUTCMonth(), u.getUTCDate(), u.getUTCHours(), u.getUTCMinutes()).getTime();
    }
    const t = String(v ?? '').normalize('NFKC').trim();
    const m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
    return m ? new Date(Number(m[3]), m[1] - 1, Number(m[2])).getTime() : historyDateValue(t);
  };
  const opened = new Set();
  async function refresh() {
    if (!token || !navigator.onLine) { note.textContent = '更新にはGoogleへの接続が必要です。'; return; }
    update.disabled = true; note.textContent = '集計中...';
    try {
      const work = await readRef(a1('A2:E' + ROWS_REQUIRED));
      const history = await readRef(historyRef('A2:' + columnName(HIST_COLUMNS)));
      const from = since.value ? historyDateValue(since.value) : null;
      const latest = {};
      let older = 0, unknown = 0;
      for (const h of history) {
        if (!h[0]) continue;
        const d = dateOf(h[1]);
        if (from !== null && d === null) { unknown++; continue; }
        if (from !== null && d < from) { older++; continue; }
        if (!latest[h[2]] || d >= latest[h[2]].d) latest[h[2]] = {d, h};
      }
      const done = [];
      const states = Array.from({length:MAX_BOX}, (_, i) => {
        const box = i + 1;
        const rows = work.slice(i * PORTS, box * PORTS);
        const local = pendingEdits.some(e => e.box === box) ? offlineSnapshots[box] || [] : [];
        const values = [...rows.flatMap(r => r.slice(2, 5)), ...local.flatMap(r => [r.voltage, r.pValue, r.nValue])];
        const workBad = rows.some(r => ng(r[3]) || ng(r[4])) || local.some(r => ng(r.pValue) || ng(r.nValue));
        const hist = latest[box]?.h;
        const histBad = hist && hist.slice(3 + PORTS, 3 + PORTS * 3).some(ng);
        const busyBox = values.some(filled);
        done[i] = !busyBox && !!hist;
        if (workBad || (!busyBox && histBad)) return 3;
        if (busyBox) return 1;
        return hist ? 2 : 0;
      });
      const kinds = [['未測定','#fff','#1f2328'], ['入力中','#ffd33d','#1f2328'], ['記録済み','#1a7f37','#fff'], ['要確認','#cf222e','#fff']];
      note.textContent = kinds.map((k, i) => k[0] + ' ' + states.filter(s => s === i).length).join('／') + '（黄=入力中、緑=記録済み、赤=要確認）' +
        '／履歴 ' + history.filter(h => h[0]).length + '件（開始日より前 ' + older + '、日付不明 ' + unknown + '）';
      grid.replaceChildren();
      let area = '', row;
      states.forEach((s, i) => {
        const box = i + 1;
        if (getBoxArea(box) !== area) {
          area = getBoxArea(box);
          const name = area;
          const idx = states.map((_, j) => j).filter(j => getBoxArea(j + 1) === name);
          const count = k => idx.filter(j => states[j] === k).length;
          const group = document.createElement('details');
          group.open = opened.has(name);
          group.addEventListener('toggle', () => group.open ? opened.add(name) : opened.delete(name));
          const head = document.createElement('summary');
          head.style.cssText = 'cursor:pointer;font-weight:800;font-size:18px;padding:10px 0';
          head.textContent = 'エリア' + name + '　' + idx.filter(j => done[j]).length + '/' + idx.length +
            (count(1) ? '　入力中' + count(1) : '') + (count(3) ? '　要確認' + count(3) : '');
          row = document.createElement('div'); row.className = 'ports-grid';
          group.append(head, row);
          grid.appendChild(group);
        }
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'port-btn';
        b.textContent = box + (s === 3 ? '!' : '');
        b.style.background = kinds[s][1]; b.style.color = kinds[s][2];
        b.setAttribute('aria-label', '箱' + box + ' ' + kinds[s][0]);
        b.addEventListener('click', async () => {
          await loadBox(box, true);
          details.open = false;
          $('boxSelect').scrollIntoView({behavior:'smooth'});
        });
        row.appendChild(b);
      });
    } catch (e) { console.warn(e); note.textContent = '集計できません: ' + e.message; }
    finally { update.disabled = false; }
  }
  update.addEventListener('click', refresh);
  since.addEventListener('change', () => { localStorage.setItem(KEY, since.value); refresh(); });
  details.addEventListener('toggle', () => { if (details.open) refresh(); });
}
