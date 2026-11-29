/* 疼痛指數紀錄 App
 * 純 JavaScript，不需要 jQuery。資料存在這台電腦的瀏覽器（localStorage）。
 * 純函式放在上半部，方便用 Node 測試；畫面的部分只在瀏覽器裡執行。
 */
const STORAGE_KEY = 'Hurt_Score_records';
const LEVELS = [1, 2, 3, 4, 5];
const LEVEL_NAME = { 1: '沒感覺', 2: '不舒服', 3: '一點點痛', 4: '痛', 5: '非常痛' };

/* ---------- 純函式 ---------- */

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

// 痛度平均（只算有選的，X 不算）
function averageLevel(list) {
  const nums = list.map(e => e.level).filter(v => typeof v === 'number');
  if (nums.length === 0) return null;
  return nums.reduce((a, b) => a + b, 0) / nums.length;
}

function formatRecordText(record) {
  let text = `紀錄編號: ${record.recordNumber}\r\n時間間隔: ${record.interval} 秒\r\n時間\t\t痛度\r\n`;
  record.recordList.forEach(e => { text += `${e.time}\t\t${e.level}\r\n`; });
  return text;
}

function csvCell(value) {
  return '"' + String(value).replace(/"/g, '""') + '"';
}

function formatRecordCsv(record) {
  const rows = [['時間', '痛度']].concat(record.recordList.map(e => [e.time, e.level]));
  return rows.map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

// 檢查一筆紀錄的格式；回傳整理過的紀錄，或 null
function normalizeRecord(key, raw) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.recordList)) return null;
  const number = String(raw.recordNumber ?? key).trim();
  if (!number) return null;
  const list = [];
  for (const e of raw.recordList) {
    if (!e || typeof e.time !== 'string') return null;
    const lv = Number(e.level);
    const level = LEVELS.includes(lv) ? lv : 'X';
    list.push({ time: e.time, level });
  }
  return {
    recordNumber: number,
    interval: Number(raw.interval) || 0,
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : '',
    recordList: list,
  };
}

// 合併備份：已存在的編號不覆蓋，只加入新的
function mergeRecords(current, incoming) {
  const merged = { ...current };
  let added = 0, skipped = 0, invalid = 0;
  for (const key of Object.keys(incoming || {})) {
    const rec = normalizeRecord(key, incoming[key]);
    if (!rec) { invalid++; continue; }
    if (merged[rec.recordNumber]) { skipped++; continue; }
    merged[rec.recordNumber] = rec;
    added++;
  }
  return { merged, added, skipped, invalid };
}

if (typeof module !== 'undefined') {
  module.exports = { averageLevel, formatRecordText, formatRecordCsv, normalizeRecord, mergeRecords, escapeHtml };
}

/* ---------- 瀏覽器部分 ---------- */

if (typeof document !== 'undefined') {
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

  function loadAll() {
    try { return JSON.parse(localStorage.getItem(STORAGE_KEY)) || {}; } catch (_) { return {}; }
  }
  function saveAll(records) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(records));
  }

  function download(filename, text, type) {
    const blob = new Blob(['﻿' + text], { type: type + ';charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg; t.hidden = false;
    clearTimeout(toast._id);
    toast._id = setTimeout(() => { t.hidden = true; }, 2600);
  }

  /* 畫面切換 */
  function showView(name) {
    $$('.view').forEach(v => v.classList.toggle('active', v.id === 'view-' + name));
    if (name === 'list') renderList();
    window.scrollTo(0, 0);
  }

  /* 建立新檔 */
  $('#form-new').addEventListener('submit', e => {
    e.preventDefault();
    const number = $('#in-number').value.trim();
    const interval = Number($('#in-interval').value);
    const msg = $('#new-msg');
    if (!number) { msg.textContent = '請輸入編號。'; return; }
    if (!Number.isInteger(interval) || interval < 1 || interval > 3600) { msg.textContent = '時間間隔請輸入 1 到 3600 的整數秒。'; return; }
    if (loadAll()[number]) { msg.textContent = `編號「${number}」已經有紀錄了，請換一個編號。`; return; }
    msg.textContent = '';
    startSession(number, interval);
  });

  /* 紀錄中 */
  let session = null;
  let tickId = null;

  function startSession(number, interval) {
    session = { number, interval, list: [], level: null, first: true, createdAt: new Date().toISOString(), deadline: Date.now() + interval * 1000 };
    $('#rec-number').textContent = `編號：${number}`;
    $('#rec-alert').hidden = true;
    setLevel(null);
    updateCount();
    showView('rec');
    clearInterval(tickId);
    tickId = setInterval(tick, 200);
  }

  function tick() {
    const now = Date.now();
    if (now >= session.deadline) slotEnd(now);
    const left = Math.max(0, Math.ceil((session.deadline - Date.now()) / 1000));
    $('#countdown').textContent = left;
  }

  // 一個時間段結束：第一次只是開始提醒，不記錄（跟原本的規則一樣）
  function slotEnd(now) {
    if (!session.first) {
      session.list.push({ time: new Date().toLocaleString('zh-TW'), level: session.level ?? 'X' });
      persist();
      toast(`已記錄：${session.level ? session.level + '　' + LEVEL_NAME[session.level] : '未選擇（記為 X）'}`);
    }
    session.first = false;
    session.deadline += session.interval * 1000;
    if (session.deadline <= now) session.deadline = now + session.interval * 1000;   // 電腦睡眠太久就不要一次補很多筆
    setLevel(null);
    beep();
    flashAlert();
    updateCount();
  }

  function setLevel(level) {
    if (session) session.level = level;
    $$('#pain-grid button').forEach(b => {
      const on = Number(b.dataset.level) === level;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    $('#rec-level').textContent = level ? `${level}　${LEVEL_NAME[level]}` : '未選（會記為 X）';
  }

  function updateCount() {
    $('#rec-count').textContent = `已記錄 ${session ? session.list.length : 0} 筆`;
  }

  function persist() {
    const records = loadAll();
    records[session.number] = { recordNumber: session.number, interval: session.interval, createdAt: session.createdAt, recordList: session.list };
    saveAll(records);
    updateCount();
  }

  function flashAlert() {
    const a = $('#rec-alert');
    a.hidden = false;
    clearTimeout(flashAlert._id);
    flashAlert._id = setTimeout(() => { a.hidden = true; }, 1200);
  }

  let alertSound = null;
  function beep() {
    try {
      alertSound = alertSound || new Audio('alert_sound.mp3');
      alertSound.currentTime = 0;
      const p = alertSound.play();
      if (p && p.catch) p.catch(() => {});
      setTimeout(() => { alertSound.pause(); alertSound.currentTime = 0; }, 500);
    } catch (_) { /* 沒有聲音也沒關係 */ }
  }

  $$('#pain-grid button').forEach(b => {
    b.addEventListener('click', () => { if (session) setLevel(Number(b.dataset.level)); });
  });

  function endSession() {
    clearInterval(tickId);
    persist();
    const count = session.list.length;
    session = null;
    return count;
  }

  $('#btn-stop').addEventListener('click', () => {
    if (!session) return;
    const count = endSession();
    toast(`已儲存，共 ${count} 筆。`);
    showView('home');
  });

  /* 查看紀錄 */
  function renderList() {
    const records = loadAll();
    const keys = Object.keys(records);
    const box = $('#list');
    if (keys.length === 0) {
      box.innerHTML = '<p class="empty">目前還沒有紀錄。</p>';
      return;
    }
    box.innerHTML = keys.map(key => {
      const r = normalizeRecord(key, records[key]);
      if (!r) return '';
      const avg = averageLevel(r.recordList);
      const rows = r.recordList.map(e => `<tr><td>${escapeHtml(e.time)}</td><td class="lv">${escapeHtml(e.level)}</td></tr>`).join('');
      return `
        <article class="card record" data-key="${encodeURIComponent(key)}">
          <header class="record-head">
            <button class="record-title" type="button" aria-expanded="false">
              <span class="rn">${escapeHtml(r.recordNumber)}</span>
              <span class="meta">${r.recordList.length} 筆　間隔 ${escapeHtml(r.interval)} 秒${avg === null ? '' : '　平均 ' + avg.toFixed(1)}</span>
            </button>
            <div class="record-actions">
              <button type="button" class="btn small" data-act="txt">下載 TXT</button>
              <button type="button" class="btn small" data-act="csv">下載 CSV</button>
              <button type="button" class="btn small danger" data-act="del">刪除</button>
            </div>
          </header>
          <div class="record-body" hidden>
            ${r.recordList.length ? `<div class="table-wrap"><table><thead><tr><th>時間</th><th>痛度</th></tr></thead><tbody>${rows}</tbody></table></div>` : '<p class="empty">還沒有資料。</p>'}
          </div>
        </article>`;
    }).join('');
  }

  $('#list').addEventListener('click', e => {
    const card = e.target.closest('.record');
    if (!card) return;
    const key = decodeURIComponent(card.dataset.key);
    const records = loadAll();
    const r = normalizeRecord(key, records[key]);
    if (!r) return;
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'txt') return download(`紀錄編號_${r.recordNumber}.txt`, formatRecordText(r), 'text/plain');
    if (act === 'csv') return download(`紀錄編號_${r.recordNumber}.csv`, formatRecordCsv(r), 'text/csv');
    if (act === 'del') {
      if (!confirm(`確定要刪除編號「${r.recordNumber}」的紀錄嗎？刪掉就找不回來了。`)) return;
      delete records[key];
      saveAll(records);
      toast('紀錄已刪除。');
      return renderList();
    }
    if (e.target.closest('.record-title')) {
      const body = card.querySelector('.record-body');
      const btn = card.querySelector('.record-title');
      body.hidden = !body.hidden;
      btn.setAttribute('aria-expanded', String(!body.hidden));
    }
  });

  /* 備份：匯出 / 匯入 */
  $('#btn-export').addEventListener('click', () => {
    const records = loadAll();
    const date = new Date().toISOString().slice(0, 10);
    download(`疼痛指數備份_${date}.json`, JSON.stringify(records, null, 2), 'application/json');
    toast(`已匯出 ${Object.keys(records).length} 筆紀錄。`);
  });

  $('#file-import').addEventListener('change', async e => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const incoming = JSON.parse(await file.text());
      const { merged, added, skipped, invalid } = mergeRecords(loadAll(), incoming);
      saveAll(merged);
      toast(`匯入完成：新增 ${added} 筆、略過重複 ${skipped} 筆${invalid ? '、格式錯誤 ' + invalid + ' 筆' : ''}。`);
      if ($('#view-list').classList.contains('active')) renderList();
    } catch (_) {
      toast('這個檔案不是正確的備份檔。');
    }
  });

  /* 導覽按鈕 */
  document.addEventListener('click', e => {
    const go = e.target.closest('[data-go]');
    if (!go) return;
    if (session && go.dataset.go !== 'rec') {
      if (!confirm('還在紀錄中，離開的話會先儲存目前的資料並結束紀錄。要離開嗎？')) return;
      endSession();
    }
    showView(go.dataset.go);
  });

  window.addEventListener('beforeunload', () => { if (session) persist(); });

  // 直接開 index.html#list 會進到紀錄頁
  showView(location.hash === '#list' ? 'list' : 'home');
}
