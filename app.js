// 単語帳 — 画面の動きとSupabaseとのやりとり
(() => {
'use strict';

/* ---------- 小道具 ---------- */
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const norm = s => String(s || '').normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();
const detect = s => /\p{Script=Hangul}/u.test(s) ? 'ko' : /\p{Script=Han}/u.test(s) ? 'zh' : '';
const LNAME = {ko: '韓国語', zh: '中国語'};
const okLang = l => (l === 'ko' || l === 'zh') ? l : 'ko';
const canSpeak = 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window;
const wide = matchMedia('(min-width:900px)');
const q = $('#q');

/* ---------- 状態 ---------- */
const cfg = window.TANGO_CONFIG || {};
const sb = (cfg.supabaseUrl && cfg.supabaseKey && window.supabase)
  ? window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseKey, {auth: {persistSession: true, autoRefreshToken: true, detectSessionInUrl: true}})
  : null;

let user = null, channel = null, words = new Map(), loaded = false;
let lang = 'all', tab = 'look', newLang = 'ko', editLang = 'ko', editId = null;
let counted = '', cur = null, shown = false;
let authMode = 'login'; // login | signup | reset | newpass
const pending = new Set();

/* ---------- 通知・状態表示 ---------- */
let toastT;
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, 2600);
}
function errMsg(e) {
  const code = e && (e.code || e.status);
  const m = String((e && e.message) || '');
  if (code === '23505') return 'その単語はすでに登録されています';
  if (code === '42501') return 'データベースの権限が足りません（Supabase の設定を確認してください）';
  if (code === '42P01' || code === 'PGRST205') return 'データベースに words テーブルがありません（schema.sql を実行してください）';
  if (!navigator.onLine || /Failed to fetch|NetworkError|Load failed/i.test(m)) return 'ネットに接続できません。電波を確認してください';
  if (/JWT|token/i.test(m)) return 'ログインの有効期限が切れました。ログインし直してください';
  console.error('tangocho:', e);
  return '保存に失敗しました。もう一度試してください' + (code ? `（${code}）` : '');
}
function setStatus(msg) { const el = $('#status'); el.textContent = msg || ''; el.hidden = !msg; }
function ago(t) {
  if (!t) return '';
  const d = (Date.now() - t) / 1000;
  if (d < 60) return 'たった今';
  if (d < 3600) return Math.floor(d / 60) + '分前';
  if (d < 86400) return Math.floor(d / 3600) + '時間前';
  if (d < 86400 * 30) return Math.floor(d / 86400) + '日前';
  const x = new Date(t); return `${x.getFullYear()}/${x.getMonth() + 1}/${x.getDate()}`;
}
let speakingBtn = null;
function speak(text, l, btn) {
  if (!canSpeak || !text) return;
  try {
    speechSynthesis.cancel();
    if (speakingBtn) speakingBtn.classList.remove('on');
    const u = new SpeechSynthesisUtterance(text);
    u.lang = l === 'zh' ? 'zh-CN' : 'ko-KR';
    const v = speechSynthesis.getVoices().find(v => v.lang && v.lang.replace('_', '-').startsWith(u.lang.slice(0, 2)));
    if (v) u.voice = v;
    u.rate = 0.9;
    if (btn) { // 再生中はボタンの色を変える
      speakingBtn = btn; btn.classList.add('on');
      u.onend = u.onerror = () => { btn.classList.remove('on'); if (speakingBtn === btn) speakingBtn = null; };
    }
    speechSynthesis.speak(u);
  } catch (e) { toast('発音を再生できませんでした'); }
}
// Naver韓国語辞書の検索結果ページ
const naverUrl = w => 'https://korean.dict.naver.com/kojadict/#/search?query=' + encodeURIComponent(String(w || '').trim());
const DICT_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2z"/><path d="M4 21V5"/><path d="M9 8h6M9 12h4"/></svg>';
const SPK_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5 6 9H3v6h3l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.5 5.5a9 9 0 0 1 0 13"/></svg>';
const all = () => [...words.values()];
const pool = () => all().filter(w => lang === 'all' || okLang(w.lang) === lang);
const findWord = s => { const n = norm(s); return n ? all().find(w => norm(w.word) === n) : null; };
function setPressed(box, l) { box.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.l === l))); }

/* ---------- データ（Supabase） ---------- */
const fromRow = r => ({
  id: r.id, word: r.word, lang: okLang(r.lang), reading: r.reading || '', meaning: r.meaning || '', note: r.note || '',
  lookups: r.lookups || 0, ok: r.ok || 0, ng: r.ng || 0, mastered: !!r.mastered, level: r.level || 0,
  lastReview: Date.parse(r.last_review) || 0,
  created: Date.parse(r.created_at) || 0, lastLookup: Date.parse(r.last_lookup) || 0
});
const cacheKey = () => user ? 'tangocho.words.' + user.id : '';
function saveCache() { try { if (user) localStorage.setItem(cacheKey(), JSON.stringify(all())); } catch (e) { /* 容量不足などは無視 */ } }
function loadCache() {
  try { const a = JSON.parse(localStorage.getItem(cacheKey()) || '[]'); if (Array.isArray(a)) words = new Map(a.map(w => [w.id, w])); } catch (e) { words = new Map(); }
}
function clearCache() { try { Object.keys(localStorage).filter(k => k.startsWith('tangocho.words.')).forEach(k => localStorage.removeItem(k)); } catch (e) {} }

let fetching = null;
function fetchAll() {
  if (!sb || !user) return Promise.resolve();
  if (fetching) return fetching;
  fetching = (async () => {
    try {
      const rows = [];
      for (let from = 0; ; from += 1000) {
        const {data, error} = await sb.from('words').select('*').order('created_at').range(from, from + 999);
        if (error) throw error;
        rows.push(...data);
        if (data.length < 1000) break;
      }
      words = new Map(rows.map(r => [r.id, fromRow(r)]));
      loaded = true; saveCache(); setStatus(''); renderAll();
    } catch (e) {
      setStatus(navigator.onLine ? 'データを読み込めませんでした。表示は前回の控えです' : 'オフラインです。表示は前回の控えで、変更は保存できません');
      if (!loaded) { loaded = words.size > 0; renderAll(); }
    } finally { fetching = null; }
  })();
  return fetching;
}
function subscribe() {
  if (channel) sb.removeChannel(channel);
  channel = sb.channel('words-' + user.id)
    .on('postgres_changes', {event: '*', schema: 'public', table: 'words'}, p => {
      if (p.eventType === 'DELETE') { if (p.old && p.old.id) words.delete(p.old.id); }
      else if (p.new && p.new.id && p.new.user_id === user.id) words.set(p.new.id, fromRow(p.new));
      saveCache(); renderAll();
    })
    .subscribe(status => { if (status === 'SUBSCRIBED') fetchAll(); });
}
async function run(id, fn) {
  if (!sb || (id && pending.has(id))) return false;
  if (id) pending.add(id);
  try { await fn(); return true; }
  catch (e) { toast(errMsg(e)); return false; }
  finally { if (id) pending.delete(id); }
}
function applyRow(r) { if (r && r.id) { words.set(r.id, fromRow(r)); saveCache(); renderAll(); } }
const addWord = w => run(null, async () => {
  const {data, error} = await sb.from('words').insert(w).select().single();
  if (error) throw error; applyRow(data);
});
const patchWord = (id, patch) => run(id, async () => {
  const {data, error} = await sb.from('words').update(patch).eq('id', id).select().single();
  if (error) throw error; applyRow(data);
});
const bump = (id, delta) => run(id, async () => {
  const {data, error} = await sb.rpc('bump_lookup', {word_id: id, delta});
  if (error) throw error;
  const w = words.get(id);
  // 調べた＝忘れていた合図なので、覚え度を0に戻し「覚えた」も外す（DB側の bump_lookup も同じ処理）
  if (w && typeof data === 'number') { words.set(id, delta > 0 ? {...w, lookups: data, lastLookup: Date.now(), level: 0, mastered: false} : {...w, lookups: data}); saveCache(); renderAll(); }
});
const gradeWord = (id, correct) => run(id, async () => {
  const {error} = await sb.rpc('grade_word', {word_id: id, correct});
  if (error) throw error;
  const w = words.get(id);
  if (w) { words.set(id, {...w, ok: w.ok + (correct ? 1 : 0), ng: w.ng + (correct ? 0 : 1), level: correct ? Math.min(5, (w.level | 0) + 1) : 0, lastReview: Date.now()}); saveCache(); }
});
const removeWord = id => run(id, async () => {
  const {error} = await sb.from('words').delete().eq('id', id);
  if (error) throw error; words.delete(id); saveCache(); renderAll();
});

/* ---------- ログイン ---------- */
function authErr(e) {
  const m = String((e && e.message) || '');
  if (/Invalid login credentials/i.test(m)) return 'メールアドレスかパスワードが違います';
  if (/Email not confirmed/i.test(m)) return '確認メールのリンクを開いてからログインしてください';
  if (/already registered|already exists/i.test(m)) return 'このメールアドレスはすでに登録されています。ログインしてください';
  if (/Password should be|at least/i.test(m)) return 'パスワードは6文字以上にしてください';
  if (/Signups not allowed|signup.*disabled/i.test(m)) return '新規登録は受け付けていません';
  if (/rate limit|too many/i.test(m)) return '試行が多すぎます。少し時間をおいてください';
  if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return 'ネットに接続できません';
  return 'うまくいきませんでした（' + m + '）';
}
function setAuthMode(m) {
  authMode = m;
  const t = {login: 'ログイン', signup: 'アカウントを作る', reset: 'パスワードの再設定', newpass: '新しいパスワード'}[m];
  $('#aTitle').textContent = t;
  $('#aSubmit').textContent = {login: 'ログイン', signup: '登録する', reset: '再設定メールを送る', newpass: 'パスワードを変更'}[m];
  $('#aMode').textContent = m === 'login' ? 'アカウントを作る' : 'ログインに戻る';
  $('#aMode').hidden = m === 'newpass';
  $('#aForgot').hidden = m !== 'login';
  $('#aEmail').hidden = $('#aEmailL').hidden = m === 'newpass';
  $('#aEmail').required = m !== 'newpass';
  $('#aPass').hidden = $('#aPassL').hidden = m === 'reset';
  $('#aPass').required = m !== 'reset';
  $('#aPass').autocomplete = m === 'login' ? 'current-password' : 'new-password';
  $('#aLead').textContent = {
    login: 'PCとiPhoneで同じアカウントにログインすると、同じ単語帳が使えます。',
    signup: '最初の1回だけ。登録後に届く確認メールのリンクを開いてから、ログインしてください。',
    reset: '登録したメールアドレスに、パスワード再設定用のリンクを送ります。',
    newpass: '新しいパスワードを入力してください。'
  }[m];
  $('#aErr').hidden = $('#aInfo').hidden = true;
}
$('#aMode').addEventListener('click', () => setAuthMode(authMode === 'login' ? 'signup' : 'login'));
$('#aForgot').addEventListener('click', () => setAuthMode('reset'));
$('#authForm').addEventListener('submit', async e => {
  e.preventDefault();
  if (!sb) return;
  const email = $('#aEmail').value.trim(), password = $('#aPass').value;
  const btn = $('#aSubmit'), err = $('#aErr'), info = $('#aInfo');
  err.hidden = info.hidden = true; btn.disabled = true;
  try {
    if (authMode === 'login') {
      const {error} = await sb.auth.signInWithPassword({email, password});
      if (error) throw error;
    } else if (authMode === 'signup') {
      const {data, error} = await sb.auth.signUp({email, password, options: {emailRedirectTo: location.origin}});
      if (error) throw error;
      if (!data.session) { setAuthMode('login'); $('#aEmail').value = email; info.textContent = '確認メールを送りました。メール内のリンクを開いてから、ここでログインしてください。'; info.hidden = false; }
    } else if (authMode === 'reset') {
      const {error} = await sb.auth.resetPasswordForEmail(email, {redirectTo: location.origin});
      if (error) throw error;
      info.textContent = '再設定用のメールを送りました。メール内のリンクを開いてください。'; info.hidden = false;
    } else if (authMode === 'newpass') {
      const {error} = await sb.auth.updateUser({password});
      if (error) throw error;
      toast('パスワードを変更しました'); showApp();
    }
  } catch (ex) { err.textContent = authErr(ex); err.hidden = false; }
  finally { btn.disabled = false; }
});

function showAuth() {
  $('#auth').hidden = false; $('#app').hidden = true; $('#langSeg').hidden = true; $('#acctBtn').hidden = true;
}
function showApp() {
  $('#auth').hidden = true; $('#app').hidden = false; $('#langSeg').hidden = false; $('#acctBtn').hidden = false;
  renderAll();
}
function handleSession(event, session) {
  if (event === 'PASSWORD_RECOVERY') { showAuth(); setAuthMode('newpass'); return; }
  const u = session && session.user;
  if (!u) {
    if (channel) { sb.removeChannel(channel); channel = null; }
    user = null; words = new Map(); loaded = false; cur = null; round = null;
    showAuth(); if (authMode === 'newpass') setAuthMode('login');
    return;
  }
  if (authMode === 'newpass') return;
  if (user && user.id === u.id) return;
  user = u; loaded = false;
  loadCache(); loaded = words.size > 0;
  $('#acctEmail').textContent = u.email || '';
  showApp();
  setStatus(words.size ? '' : '読み込み中…');
  fetchAll(); subscribe();
}

$('#acctBtn').addEventListener('click', () => $('#acct').showModal());
$('#acctClose').addEventListener('click', () => $('#acct').close());
$('#acct').addEventListener('click', e => { if (e.target === $('#acct')) $('#acct').close(); });
$('#logout').addEventListener('click', async () => {
  clearCache(); $('#acct').close();
  try { await sb.auth.signOut(); } catch (e) { /* オフラインでも画面は戻す */ }
  handleSession('SIGNED_OUT', null);
});

/* ---------- タブ・言語 ---------- */
function setTab(t) {
  tab = t; document.body.dataset.tab = t;
  document.querySelectorAll('nav.tabs button').forEach(b => { if (b.dataset.t === t) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
  if (t === 'study' && !round) startRound();
  if (t === 'look' && !wide.matches) q.focus({preventScroll: true});
}
document.querySelectorAll('nav.tabs button').forEach(b => b.addEventListener('click', () => { setTab(b.dataset.t); scrollTo(0, 0); }));
$('#langSeg').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  lang = b.dataset.l; setPressed($('#langSeg'), lang);
  try { localStorage.setItem('tangocho.lang', lang); } catch (x) {}
  if (lang !== 'all' && !q.value.trim()) { newLang = lang; setPressed($('#nLang'), newLang); }
  round = null; cur = null; renderAll(); if (tab === 'study') startRound();
});

/* ---------- 調べる ---------- */
function renderLook() {
  const nq = norm(q.value);
  const hit = $('#hit'), newf = $('#newf'), sugg = $('#sugg'), home = $('#home');
  if (!nq) { hit.hidden = newf.hidden = sugg.hidden = true; home.hidden = false; renderHome(); return; }
  home.hidden = true;
  const ex = findWord(q.value);
  if (ex) { showHit(ex); newf.hidden = true; }
  else {
    hit.hidden = true; newf.hidden = false;
    $('#nTitle').textContent = `「${q.value.trim()}」はまだ登録されていません`;
  }
  const part = all().filter(w => w !== ex && (norm(w.word).includes(nq) || norm(w.reading).includes(nq) || norm(w.meaning).includes(nq)))
    .sort((a, b) => (b.lookups || 0) - (a.lookups || 0)).slice(0, 8);
  sugg.hidden = !part.length;
  $('#suggList').innerHTML = part.map(w => `<button type="button" data-w="${esc(w.word)}"><b lang="${esc(okLang(w.lang))}">${esc(w.word)}</b><span>${esc(w.meaning)}</span></button>`).join('');
}
function showHit(w) {
  $('#hit').hidden = false;
  $('#hTag').textContent = LNAME[okLang(w.lang)] + (w.mastered ? '・覚えた' : '');
  const hw = $('#hWord'); hw.textContent = w.word; hw.lang = okLang(w.lang);
  $('#hRead').textContent = w.reading || ''; $('#hRead').hidden = !w.reading;
  $('#hMean').textContent = w.meaning || '（意味が未入力です。「編集」から追加できます）';
  $('#hNote').textContent = w.note || ''; $('#hNote').hidden = !w.note;
  $('#hCount').textContent = w.lookups || 0;
  $('#hWhen').textContent = w.lastLookup ? `前回調べたのは ${ago(w.lastLookup)}` : '';
  $('#hSpeak').hidden = !canSpeak;
  const hn = $('#hNaver'); hn.hidden = okLang(w.lang) !== 'ko'; if (!hn.hidden) hn.href = naverUrl(w.word);
  const done = counted === norm(w.word);
  const b = $('#hBump'); b.disabled = done; b.textContent = done ? '記録しました ✓' : '調べた ＋1';
}
async function bumpCurrent() {
  const w = findWord(q.value); if (!w || counted === norm(w.word)) return;
  counted = norm(w.word); renderLook();
  const ok = await bump(w.id, 1);
  if (!ok) { counted = ''; renderLook(); return; }
  const st = $('#hStamp'); st.classList.remove('pop'); void st.offsetWidth; st.classList.add('pop');
  toast(`「${w.word}」${words.get(w.id) ? words.get(w.id).lookups : ''}回目`);
}
/* ---------- 読みの自動入力（韓国語） ---------- */
let readManual = false; // 読みを自分で書き換えたら、自動入力で上書きしない
function readHint(w, r, manual) {
  const url = naverUrl(w);
  const head = manual ? `規則での計算結果: ${esc(r.text)}` : '発音の規則から自動入力しました（長音 ː は付きません）';
  return head + r.notes.map(n => `<br><span class="warn">※ ${esc(n)}</span>`).join('') +
    `<br><a href="${esc(url)}" target="_blank" rel="noopener">Naver韓国語辞書で確認 ↗</a>`;
}
function autoRead() {
  const w = $('#nWord').value.trim(), h = $('#nReadHint');
  if (newLang !== 'ko' || !/[가-힣]/.test(w) || !window.koPron) {
    if (!readManual) $('#nRead').value = '';
    h.hidden = true; return;
  }
  const r = window.koPron(w);
  if (!readManual) $('#nRead').value = r.text;
  h.innerHTML = readHint(w, r, readManual); h.hidden = false;
}
$('#nRead').addEventListener('input', () => { readManual = $('#nRead').value.trim() !== ''; });

q.addEventListener('input', () => {
  const v = q.value.trim();
  counted = '';
  if (!v) readManual = false; // 検索欄を空にしたら、次の単語はまた自動で入れる
  $('#nWord').value = v;
  const d = detect(v); if (d) { newLang = d; setPressed($('#nLang'), d); }
  autoRead();
  renderLook();
});
q.addEventListener('keydown', e => {
  if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229) return;
  e.preventDefault();
  if (!q.value.trim()) return;
  if (findWord(q.value)) bumpCurrent(); else $('#nMean').focus();
});
$('#hBump').addEventListener('click', bumpCurrent);
$('#hSpeak').addEventListener('click', () => { const w = findWord(q.value); if (w) speak(w.word, w.lang); });
$('#hEdit').addEventListener('click', () => { const w = findWord(q.value); if (w) openSheet(w.id); });
function pickWord(e) {
  const b = e.target.closest('button[data-w]'); if (!b) return;
  q.value = b.dataset.w; q.dispatchEvent(new Event('input')); q.focus();
}
$('#suggList').addEventListener('click', pickWord);
$('#home').addEventListener('click', pickWord);
$('#nLang').addEventListener('click', e => { const b = e.target.closest('button'); if (b) { newLang = b.dataset.l; setPressed($('#nLang'), newLang); autoRead(); } });
$('#nWord').addEventListener('input', () => { const d = detect($('#nWord').value); if (d) { newLang = d; setPressed($('#nLang'), d); } autoRead(); });
$('#nMean').addEventListener('keydown', e => {
  if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); $('#newf').requestSubmit(); }
});
$('#newf').addEventListener('submit', async e => {
  e.preventDefault();
  const word = $('#nWord').value.trim().normalize('NFC');
  if (!word) { $('#nWord').focus(); return; }
  if (findWord(word)) { q.value = word; q.dispatchEvent(new Event('input')); toast('すでに登録されています'); return; }
  const btn = $('#nSave'); btn.disabled = true;
  const ok = await addWord({word, lang: newLang, meaning: $('#nMean').value.trim(), reading: $('#nRead').value.trim(), note: $('#nNote').value.trim()});
  btn.disabled = false;
  if (ok) {
    toast(`「${word}」を登録しました`);
    $('#newf').reset(); setPressed($('#nLang'), newLang); q.value = ''; counted = '';
    readManual = false; $('#nReadHint').hidden = true;
    renderLook(); q.focus();
  }
});

function renderHome() {
  const P = pool(), el = $('#home');
  if (!loaded && !P.length) { el.innerHTML = ''; return; }
  if (!P.length) {
    el.innerHTML = `<div class="card"><h3 style="color:var(--ink);font-size:18px;margin:0 0 8px">${lang === 'all' ? 'まだ単語がありません' : esc(LNAME[lang]) + 'の単語はまだありません'}</h3>
      <p class="mute" style="margin:0">外国語の文章でわからない単語が出たら、上の欄に入力してください。<br>未登録なら意味を書いて登録、登録済みなら Enter で「調べた回数」が1つ増えます。何度も調べる単語ほど学習で多く出ます。</p></div>`;
    return;
  }
  const top = P.filter(w => (w.lookups || 0) > 1).sort((a, b) => b.lookups - a.lookups).slice(0, 6);
  const max = top.length ? top[0].lookups : 1;
  const rec = P.slice().sort((a, b) => (b.lastLookup || 0) - (a.lastLookup || 0)).slice(0, 8);
  const sumL = P.reduce((s, w) => s + (w.lookups || 0), 0);
  el.innerHTML = `
    <div class="sum"><div><b>${P.length}</b>登録した単語</div><div><b>${sumL}</b>調べた回数の合計</div><div><b>${P.filter(w => w.mastered).length}</b>覚えた</div></div>
    ${top.length ? `<h3>何度も調べている単語</h3><div class="bars">${top.map(w => `
      <button type="button" class="bar" data-w="${esc(w.word)}"><span class="bw" lang="${esc(okLang(w.lang))}">${esc(w.word)}</span><span class="bt"><span style="width:${Math.max(8, w.lookups / max * 100)}%"></span></span><b>${w.lookups}回</b></button>`).join('')}</div>` : ''}
    <h3>最近調べた単語</h3><div class="chips">${rec.map(w => `<button type="button" data-w="${esc(w.word)}"><b lang="${esc(okLang(w.lang))}">${esc(w.word)}</b><span>${esc(w.meaning)}</span></button>`).join('')}</div>`;
}

/* ---------- 一覧 ---------- */
function sorted(list) {
  const f = {
    lookups: (a, b) => (b.lookups || 0) - (a.lookups || 0) || (b.lastLookup || 0) - (a.lastLookup || 0),
    last: (a, b) => (b.lastLookup || 0) - (a.lastLookup || 0),
    created: (a, b) => (b.created || 0) - (a.created || 0),
    abc: (a, b) => String(a.word).localeCompare(String(b.word), okLang(a.lang))
  }[$('#sortBy').value];
  return list.slice().sort(f);
}
function listed() {
  const f = norm($('#lf').value);
  return sorted(pool().filter(w => !f || norm(w.word).includes(f) || norm(w.reading).includes(f) || norm(w.meaning).includes(f) || norm(w.note).includes(f)));
}
function renderList() {
  const P = pool(), L = listed();
  $('#sum').innerHTML = loaded || P.length ? `<div><b>${P.length}</b>単語</div><div><b>${P.reduce((s, w) => s + (w.lookups || 0), 0)}</b>調べた回数</div><div><b>${P.filter(w => w.mastered).length}</b>覚えた</div>` : '';
  $('#rows').innerHTML = L.length ? L.map(w => `
    <div class="row${w.mastered ? ' done' : ''}">
      <button class="rmain" data-id="${esc(w.id)}">
        <span class="rw" lang="${esc(okLang(w.lang))}">${esc(w.word)}</span>
        <span class="rm">${w.reading ? `<small>${esc(w.reading)}</small>` : ''}${w.meaning ? esc(w.meaning) : '<i>意味未入力</i>'}</span>
        <span class="badge${(w.lookups || 0) >= 3 ? ' hot' : ''}">${w.lookups || 0}<small>回</small></span>
      </button>
      <div class="racts">
        ${okLang(w.lang) === 'ko' ? `<a class="spk" href="${esc(naverUrl(w.word))}" target="_blank" rel="noopener" aria-label="${esc(w.word)} をNaver辞書で開く" title="Naver辞書で開く">${DICT_ICON}</a>` : ''}
        ${canSpeak ? `<button class="spk" data-id="${esc(w.id)}" aria-label="${esc(w.word)} の発音を再生" title="発音を再生">${SPK_ICON}</button>` : ''}
      </div>
    </div>`).join('') : `<p class="empty">${loaded ? (P.length ? '見つかりません' : 'まだ単語がありません。「調べる」から登録してください') : '読み込み中…'}</p>`;
}
$('#rows').addEventListener('click', e => {
  const s = e.target.closest('button.spk');
  if (s) { const w = words.get(s.dataset.id); if (w) speak(w.word, w.lang, s); return; }
  const b = e.target.closest('.rmain'); if (b) openSheet(b.dataset.id);
});
$('#lf').addEventListener('input', renderList);
$('#sortBy').addEventListener('change', renderList);
$('#copyTsv').addEventListener('click', async () => {
  const clean = s => String(s || '').replace(/[\t\r\n]+/g, ' ');
  const rows = [['単語', '言語', '読み', '意味', 'メモ', '調べた回数', '覚えた'].join('\t')]
    .concat(sorted(pool()).map(w => [w.word, LNAME[okLang(w.lang)], w.reading, w.meaning, w.note, w.lookups || 0, w.mastered ? '○' : ''].map(clean).join('\t')));
  try { await navigator.clipboard.writeText(rows.join('\n')); toast(`${rows.length - 1}語をコピーしました`); }
  catch (e) { toast('コピーできませんでした'); }
});

/* ---------- 編集 ---------- */
const sheet = $('#sheet');
let delArm = 0;
function openSheet(id) {
  const w = words.get(id); if (!w) return;
  editId = id; editLang = okLang(w.lang);
  $('#eWord').value = w.word || ''; $('#eMean').value = w.meaning || ''; $('#eRead').value = w.reading || ''; $('#eNote').value = w.note || '';
  $('#eMast').checked = !!w.mastered; setPressed($('#eLang'), editLang);
  $('#eSpeak').hidden = !canSpeak; $('#eReadHint').hidden = true;
  const en = $('#eNaver'); en.hidden = editLang !== 'ko'; if (!en.hidden) en.href = naverUrl(w.word); disarm(); sheetCount();
  if (!sheet.open) sheet.showModal();
}
function sheetCount() {
  const w = words.get(editId);
  if (!w) { if (sheet.open) sheet.close(); return; }
  $('#eCount').textContent = w.lookups || 0;
  $('#eStat').textContent = `登録 ${ago(w.created)}・学習で わかった ${w.ok || 0} ／ まだ ${w.ng || 0}`;
}
function disarm() { clearTimeout(delArm); delArm = 0; const b = $('#eDel'); b.classList.remove('warn'); b.textContent = '削除'; }
function eNaverSync() { const en = $('#eNaver'), w = $('#eWord').value.trim(); en.hidden = editLang !== 'ko' || !w; if (!en.hidden) en.href = naverUrl(w); }
$('#eLang').addEventListener('click', e => { const b = e.target.closest('button'); if (b) { editLang = b.dataset.l; setPressed($('#eLang'), editLang); eNaverSync(); } });
$('#eWord').addEventListener('input', eNaverSync);
$('#eMinus').addEventListener('click', () => { const w = words.get(editId); if (w && w.lookups > 0) bump(editId, -1); });
$('#ePlus').addEventListener('click', () => { if (words.get(editId)) bump(editId, 1); });
$('#eSpeak').addEventListener('click', () => speak($('#eWord').value.trim(), editLang));
$('#eAuto').addEventListener('click', () => {
  const w = $('#eWord').value.trim(), h = $('#eReadHint');
  if (editLang !== 'ko' || !/[가-힣]/.test(w) || !window.koPron) { toast('自動入力できるのは韓国語の単語だけです'); return; }
  const r = window.koPron(w);
  $('#eRead').value = r.text; h.innerHTML = readHint(w, r, false); h.hidden = false;
});
$('#eClose').addEventListener('click', () => sheet.close());
sheet.addEventListener('click', e => { if (e.target === sheet) sheet.close(); });
sheet.addEventListener('close', () => { editId = null; disarm(); });
$('#ef').addEventListener('submit', async e => {
  e.preventDefault();
  const word = $('#eWord').value.trim().normalize('NFC');
  if (!word || !editId) return;
  const dup = findWord(word); if (dup && dup.id !== editId) { toast('同じ単語がすでに登録されています'); return; }
  const ok = await patchWord(editId, {word, lang: editLang, meaning: $('#eMean').value.trim(), reading: $('#eRead').value.trim(), note: $('#eNote').value.trim(), mastered: $('#eMast').checked});
  if (ok) { toast('保存しました'); sheet.close(); }
});
$('#eDel').addEventListener('click', async () => {
  const b = $('#eDel');
  if (!delArm) { delArm = setTimeout(disarm, 4000); b.classList.add('warn'); b.textContent = 'もう一度押すと削除'; return; }
  const id = editId, w = words.get(id); disarm();
  if (await removeWord(id)) { toast(`「${w ? w.word : ''}」を削除しました`); if (sheet.open) sheet.close(); }
});

/* ---------- 学習 ---------- */
// 気まぐれに開いても使えるように、1回10枚の「ラウンド」で区切る。
// 出る確率は「覚え度（最近の成績）」「最後に学習してからの日数」「調べた回数」で決める。
const ROUND_SIZE = 10;
const LEVEL_WEIGHT = [4, 2.5, 1.5, 0.8, 0.4, 0.2]; // 覚え度0〜5。覚えているほど出にくい
function weight(w, now) {
  const lv = Math.min(5, Math.max(0, w.level | 0));
  const base = w.lastReview ? LEVEL_WEIGHT[lv] : 3;               // まだ一度も学習していない単語は高め
  const days = Math.max(0, (now - (w.lastReview || w.created || now)) / 864e5);
  const timeF = 1 + Math.min(days, 60) / 7;                         // 学習から1週間あくごとに出やすく（60日で頭打ち）
  const lookF = 1 + Math.log2(1 + (w.lookups || 0));                // 調べた回数は効きすぎないように対数で
  return base * timeF * lookF;
}
function studyPool() { const inc = $('#sAll').checked; return pool().filter(w => inc || !w.mastered); }
function sampleRound(list) {
  const now = Date.now(), C = list.slice(), out = [];
  while (C.length && out.length < ROUND_SIZE) {
    const wt = C.map(w => weight(w, now));
    let r = Math.random() * wt.reduce((a, b) => a + b, 0), i = 0;
    while (i < C.length - 1 && (r -= wt[i]) > 0) i++;
    out.push(C.splice(i, 1)[0].id);
  }
  return out;
}
let round = null; // {ids, i, res: [{id, ok}]}
function startRound(ids) {
  ids = ids || sampleRound(studyPool());
  round = ids.length ? {ids, i: 0, res: []} : null;
  shown = false; syncCur(); renderStudy();
}
function syncCur() { cur = round && round.i < round.ids.length ? round.ids[round.i] : null; }
function advance() {
  if (!round) return;
  round.i++;
  while (round.i < round.ids.length && !words.get(round.ids[round.i])) round.i++; // 削除された単語は飛ばす
  shown = false; syncCur(); renderStudy();
}
const dots = lv => '<span class="lv" aria-label="覚え度 ' + lv + '/5">' + [0, 1, 2, 3, 4].map(i => `<i class="${i < lv ? 'f' : ''}"></i>`).join('') + '</span>';
function renderStudy() {
  const fc = $('#fc'), bt = $('#sBtns'), pg = $('#sProg');
  if (!round) {
    pg.innerHTML = '';
    fc.innerHTML = `<div class="mute">${loaded ? (pool().length ? 'すべて「覚えた」になっています。<br>「覚えた単語も出す」にチェックすると復習できます。' : '出題できる単語がありません。<br>「調べる」から単語を登録してください。') : '読み込み中…'}</div>`;
    bt.innerHTML = loaded && studyPool().length ? '<button class="ind wide" id="sNext">始める</button>' : '';
    return;
  }
  const total = round.ids.length;
  if (round.i >= total) { // ラウンド終了
    const okN = round.res.filter(r => r.ok).length;
    const miss = round.res.filter(r => !r.ok).map(r => words.get(r.id)).filter(Boolean);
    pg.innerHTML = `<div class="pbar"><span style="width:100%"></span></div>`;
    fc.innerHTML = `<div class="sumr"><p class="big" style="font-size:44px">${okN}<small> / ${round.res.length}</small></p><p class="mute" style="margin:4px 0 0">わかった</p>
      ${miss.length ? `<h3>まだだった単語</h3><div class="chips" style="justify-content:center">${miss.map(w => `<span class="chip"><b lang="${esc(okLang(w.lang))}">${esc(w.word)}</b> ${esc(w.meaning)}</span>`).join('')}</div>` : '<p style="margin:14px 0 0">全部わかりました</p>'}</div>`;
    bt.innerHTML = `${miss.length ? '<button id="sRetry">まだの単語をもう一度</button>' : ''}<button class="ind${miss.length ? '' : ' wide'}" id="sNext">次の${ROUND_SIZE}枚</button>`;
    return;
  }
  const w = words.get(cur); if (!w) { advance(); return; }
  pg.innerHTML = `<div class="pbar"><span style="width:${round.i / total * 100}%"></span></div><span>${round.i + 1} / ${total}</span>`;
  const L = esc(okLang(w.lang)), m2w = $('#sDir').value === 'm2w';
  const meanTxt = w.meaning ? esc(w.meaning) : '（意味未入力）';
  const front = m2w ? `<p class="mean" style="font-size:26px">${meanTxt}</p>` : `<p class="big" lang="${L}">${esc(w.word)}</p>`;
  const back = m2w
    ? `<p class="big" lang="${L}">${esc(w.word)}</p>${w.reading ? `<p class="read">${esc(w.reading)}</p>` : ''}`
    : `${w.reading ? `<p class="read" style="margin-bottom:8px">${esc(w.reading)}</p>` : ''}<p class="mean">${meanTxt}</p>`;
  fc.innerHTML = `<span class="cnt">${dots(Math.min(5, w.level | 0))}${w.lookups || 0}回調べた</span>${front}${shown ? `<div class="ans">${back}${w.note ? `<p class="note">${esc(w.note)}</p>` : ''}</div>` : ''}`;
  bt.innerHTML = shown
    ? `<button id="sNg">まだ</button><button class="ind" id="sOk">わかった</button>${canSpeak ? '<button id="sSpk">発音</button>' : ''}<button id="sMast"${canSpeak ? '' : ' class="wide"'}>もう覚えた（出さない）</button>`
    : `<button class="ind wide" id="sShow">答えを見る</button>${canSpeak && !m2w ? '<button class="wide" id="sSpk">発音を聞く</button>' : ''}`;
}
function grade(correct) {
  const w = cur && words.get(cur); if (!w || !round) return;
  round.res.push({id: cur, ok: correct});
  const id = cur; advance();
  gradeWord(id, correct);
}
$('#sBtns').addEventListener('click', async e => {
  const b = e.target.closest('button'); if (!b) return;
  const w = cur && words.get(cur);
  if (b.id === 'sShow') { shown = true; renderStudy(); }
  else if (b.id === 'sOk') grade(true);
  else if (b.id === 'sNg') grade(false);
  else if (b.id === 'sSpk' && w) speak(w.word, w.lang);
  else if (b.id === 'sNext') startRound();
  else if (b.id === 'sRetry' && round) startRound(round.res.filter(r => !r.ok).map(r => r.id).filter(id => words.get(id)));
  else if (b.id === 'sMast' && w) { const id = cur; advance(); if (await patchWord(id, {mastered: true})) toast(`「${w.word}」を覚えた単語にしました`); }
});
$('#fc').addEventListener('click', () => { if (cur && !shown) { shown = true; renderStudy(); } });
$('#sDir').addEventListener('change', () => { shown = false; renderStudy(); });
$('#sAll').addEventListener('change', () => startRound());

/* ---------- キーボード ---------- */
addEventListener('keydown', e => {
  if ($('#app').hidden || sheet.open || e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
  const inField = /^(INPUT|TEXTAREA|SELECT)$/.test((document.activeElement && document.activeElement.tagName) || '');
  if (e.key === '/' && !inField) { e.preventDefault(); setTab('look'); q.focus(); q.select(); return; }
  if (tab !== 'study' || inField) return;
  if (!cur) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); startRound(); } return; }
  if (e.key === ' ' && !shown) { e.preventDefault(); shown = true; renderStudy(); }
  else if (shown && (e.key === 'ArrowRight' || e.key === 'k')) { e.preventDefault(); grade(true); }
  else if (shown && (e.key === 'ArrowLeft' || e.key === 'j')) { e.preventDefault(); grade(false); }
});

/* ---------- 全体描画・起動 ---------- */
function renderAll() {
  if ($('#app').hidden) return;
  renderLook(); renderList();
  if (tab === 'study') { if (!round && loaded) startRound(); else if (cur && !words.get(cur)) advance(); else renderStudy(); }
  if (editId) sheetCount();
}

// アプリに戻ってきたとき・電波が戻ったときに最新を取り直す（iPhoneでの切り替え対策）
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') fetchAll(); });
addEventListener('online', () => fetchAll());
addEventListener('offline', () => setStatus('オフラインです。表示は前回の控えで、変更は保存できません'));

try { const l = localStorage.getItem('tangocho.lang'); if (l === 'ko' || l === 'zh' || l === 'all') { lang = l; setPressed($('#langSeg'), lang); if (l !== 'all') newLang = l; } } catch (e) {}
setPressed($('#nLang'), newLang);
setTab('look');
setAuthMode('login');

if (!sb) {
  showAuth();
  $('#authForm').innerHTML = `<h2>設定が必要です</h2><p class="mute">${window.supabase ? 'config.js に Supabase の「Project URL」と「Publishable key」を入れてください。手順は README.md にあります。' : 'Supabase のライブラリを読み込めませんでした。ネット接続を確認して開き直してください。'}</p>`;
} else {
  sb.auth.onAuthStateChange((event, session) => { setTimeout(() => handleSession(event, session), 0); });
}
})();
