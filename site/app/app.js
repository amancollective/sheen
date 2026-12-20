/* Sheen's app: upload a mix, compare the masters with the original, download WAV and MP3.
   On GitHub Pages (or with #demo) it shows a made-up track that Sheen mastered, from site/demo/. */
(function () {
  'use strict';
  var DEMO = location.hostname.endsWith('github.io') || location.protocol === 'file:' || location.hash.indexOf('demo') >= 0;
  var S = null;
  var current = null; // the id of the track on screen
  var version = 'original';
  var view = 'track';
  var poll = null;
  var $ = function (id) { return document.getElementById(id); };
  var audio = $('audio');

  function el(tag, attrs, kids) {
    var n = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      var v = attrs[k];
      if (v === undefined || v === null || v === false) return;
      if (k === 'text') n.textContent = v;
      else if (k === 'class') n.className = v;
      else if (k.slice(0, 2) === 'on') n.addEventListener(k.slice(2), v);
      else if (k === 'value') n.value = v;
      else if (k === 'checked' || k === 'disabled' || k === 'selected') n[k] = Boolean(v);
      else n.setAttribute(k, v === true ? '' : v);
    });
    (kids || []).forEach(function (c) { if (c !== null && c !== undefined && c !== false) n.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c); });
    return n;
  }
  function toast(text) { var t = $('toast'); t.textContent = text; t.hidden = false; clearTimeout(toast.timer); toast.timer = setTimeout(function () { t.hidden = true; }, 3500); }
  var db = function (n) { return (n > 0 ? '+' : n < 0 ? '−' : '') + Math.abs(n).toFixed(1); };
  var lufs = function (n) { return (n < 0 ? '−' : '') + Math.abs(n).toFixed(1); };
  var clock = function (s) { s = Math.max(0, Math.floor(s || 0)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
  var mb = function (b) { return b > 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB'; };
  var bandLabel = function (f) { return f >= 1000 ? f / 1000 + 'k' : String(f); };
  function targetOf(t) { var x = S.targets[t]; return x ? x.lufs : Number(t); }
  function targetName(t) { var x = S.targets[t]; return x ? x.label + ', ' + lufs(x.lufs) + ' LUFS' : lufs(Number(t)) + ' LUFS'; }
  function track() { return S && S.tracks.filter(function (t) { return t.id === current; })[0]; }

  /* ------------------------------------------------------------ server, or the demo */
  async function api(method, path, body, headers) {
    if (DEMO) {
      if (method === 'GET' && path === '/api/state') { if (!S) { var r = await fetch('../demo/demo.json'); S = await r.json(); } return S; }
      throw new Error('That needs Sheen installed. The demo only plays a track Sheen already mastered.');
    }
    var raw = body instanceof Blob;
    var res = await fetch(path, { method: method, credentials: 'same-origin', headers: Object.assign({ 'X-Sheen': '1' }, body !== undefined && !raw ? { 'Content-Type': 'application/json' } : {}, headers || {}), body: body === undefined ? undefined : raw ? body : JSON.stringify(body) });
    var data = {};
    try { data = await res.json(); } catch (e) { /* not JSON */ }
    if (res.status === 401) { showLogin(data.passwordSet); throw new Error(data.error || 'Please sign in.'); }
    if (!res.ok) throw new Error(data.error || 'Something went wrong. Try again.');
    if (data.tracks) S = data;
    return data;
  }
  async function act(method, path, body, done, headers) {
    try { var r = await api(method, path, body, headers); if (done) toast(done); render(); return r; } catch (e) { toast(e.message); return null; }
  }
  function listenUrl(t, v) { return DEMO ? '../demo/' + v + '.mp3' : '/api/tracks/' + t.id + '/listen/' + v; }

  /* ------------------------------------------------------------ uploads */
  async function upload(file, path, done) {
    if (!file) return null;
    if (DEMO) { toast('Uploading needs Sheen installed. The demo only plays a track Sheen already mastered.'); return null; }
    if (!/\.(wav|aif|aiff|flac|mp3|m4a|aac|ogg|opus)$/i.test(file.name)) { toast('Sheen takes WAV, AIFF, FLAC, MP3, M4A, AAC, OGG and Opus files.'); return null; }
    if (file.size > S.setup.maxUpload) { toast('Files can be up to 500 MB.'); return null; }
    toast('Uploading ' + file.name + '…');
    return act('POST', path, file, done, { 'X-Filename': encodeURIComponent(file.name), 'Content-Type': 'application/octet-stream' });
  }
  $('file').addEventListener('change', async function (e) {
    var f = e.target.files[0];
    e.target.value = '';
    var r = await upload(f, '/api/tracks', 'Uploaded. Sheen is listening to it now.');
    if (r && r.id) { current = r.id; view = 'track'; version = 'original'; render(); }
  });
  var drop = $('drop');
  ['dragenter', 'dragover'].forEach(function (ev) { drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.add('over'); }); });
  ['dragleave', 'drop'].forEach(function (ev) { drop.addEventListener(ev, function () { drop.classList.remove('over'); }); });
  drop.addEventListener('drop', async function (e) {
    e.preventDefault();
    var f = e.dataTransfer && e.dataTransfer.files[0];
    var r = await upload(f, '/api/tracks', 'Uploaded. Sheen is listening to it now.');
    if (r && r.id) { current = r.id; view = 'track'; version = 'original'; render(); }
  });

  /* ------------------------------------------------------------ the track list */
  function statusText(t) {
    if (t.status === 'ready') return ['ready', Object.keys(t.masters).length + ' masters at ' + targetName(t.target)];
    if (t.status === 'failed') return ['failed', 'Couldn\'t master it'];
    if (t.status === 'queued') return ['busy', 'Waiting its turn'];
    return ['busy', t.progress && t.progress.step ? t.progress.step : 'Working'];
  }
  function renderList() {
    $('tracks').replaceChildren.apply($('tracks'), S.tracks.map(function (t) {
      var st = statusText(t);
      return el('li', {}, [el('button', { type: 'button', 'aria-current': String(view === 'track' && t.id === current), onclick: function () { if (current !== t.id) { current = t.id; version = 'original'; stop(); } view = 'track'; render(); } }, [el('b', { text: t.name }), el('span', { class: st[0], text: st[1] })])]);
    }));
  }

  /* ------------------------------------------------------------ one track */
  function versions(t) { return ['original'].concat(Object.keys(S.styles).filter(function (s) { return t.masters[s]; })); }
  function info(t, v) { return v === 'original' ? t.analysis : t.masters[v]; }
  function renderTrack() {
    var t = track();
    $('empty').hidden = Boolean(t);
    $('track').hidden = !t;
    if (!t) return;
    $('t-name').textContent = t.name;
    $('t-sub').textContent = t.info ? clock(t.info.duration) + ' · ' + (t.info.sampleRate / 1000) + ' kHz' + (t.analysis ? ' · your mix measures ' + lufs(t.analysis.lufs) + ' LUFS, peaks ' + lufs(t.analysis.truePeak) + ' dBTP' : '') : 'Uploaded ' + mb(t.size);
    var busy = ['queued', 'analysing', 'mastering'].indexOf(t.status) >= 0;
    $('t-working').hidden = !busy;
    var p = t.progress || {};
    $('t-step').textContent = t.status === 'queued' ? 'Waiting for the track before it to finish.' : (p.step || 'Working') + (p.total ? ' (' + (p.done + 1) + ' of ' + p.total + ')' : '') + '. This takes a minute or two for a song.';
    $('t-error').hidden = t.status !== 'failed';
    $('t-error').textContent = t.error || '';
    var ready = Object.keys(t.masters).length > 0 && t.analysis;
    $('t-ready').hidden = !ready;
    if (!ready) return;
    if (versions(t).indexOf(version) < 0) version = 'original';
    // version buttons
    $('versions').replaceChildren.apply($('versions'), versions(t).map(function (v) {
      var i = info(t, v);
      return el('button', { type: 'button', 'aria-pressed': String(v === version), onclick: function () { switchTo(v); } }, [v === 'original' ? 'Original mix' : S.styles[v].label, el('small', { text: lufs(i.lufs) + ' LUFS' })]);
    }));
    // readings
    $('readings').replaceChildren.apply($('readings'), versions(t).map(function (v) {
      var i = info(t, v);
      var tp = el('td', { class: 'n' + (v !== 'original' && i.truePeak <= t.ceiling + 0.05 ? ' ok' : ''), text: lufs(i.truePeak) });
      return el('tr', { class: v === version ? 'on' : '' }, [el('td', { text: v === 'original' ? 'Original mix' : S.styles[v].label }), el('td', { class: 'n', text: lufs(i.lufs) }), tp, el('td', { class: 'n', text: i.lra.toFixed(1) })]);
    }));
    $('target-note').textContent = 'Mastered for ' + targetName(t.target) + ', with peaks kept under ' + lufs(t.ceiling) + ' dBTP.' + (t.reference ? ' EQ matched to ' + t.reference.name + '.' : '');
    // EQ
    var eqv = version === 'original' ? Object.keys(t.masters)[0] : version;
    var gains = t.masters[eqv].gains;
    $('eq-style').textContent = S.styles[eqv].label;
    $('eq').setAttribute('aria-label', gains.map(function (g, i) { return bandLabel(S.bands[i]) + ' Hz ' + db(g) + ' dB'; }).join(', '));
    $('eq').replaceChildren.apply($('eq'), gains.map(function (g) {
      var bar = el('span', { class: g < 0 ? 'cut' : '', title: db(g) + ' dB' });
      var h = Math.min(50, (Math.abs(g) / 6) * 50);
      bar.style.height = h + '%';
      bar.style.top = g >= 0 ? (50 - h) + '%' : '50%';
      return el('div', { class: 'col' }, [bar]);
    }));
    $('eq-labels').replaceChildren.apply($('eq-labels'), S.bands.map(function (f) { return el('span', { text: bandLabel(f) }); }));
    // downloads
    $('downloads').replaceChildren.apply($('downloads'), Object.keys(S.styles).filter(function (s) { return t.masters[s]; }).map(function (s) {
      var m = t.masters[s];
      var link = function (ext, label) {
        if (DEMO && ext === 'wav') return el('span', { class: 'hint', text: 'WAV with Sheen installed' });
        return el('a', { class: 'btn small' + (ext === 'wav' ? ' primary' : ''), href: DEMO ? '../demo/' + s + '.mp3' : '/api/tracks/' + t.id + '/download/' + s + '.' + ext, download: t.name + ' (master, ' + S.styles[s].label.toLowerCase() + ').' + ext, text: label + (m.bytes ? ' · ' + mb(m.bytes[ext]) : '') });
      };
      return el('li', {}, [el('b', { text: S.styles[s].label }), link('wav', 'WAV, 24-bit'), link('mp3', 'MP3, 320 kbps')]);
    }));
    // master again
    $('a-target').replaceChildren.apply($('a-target'), Object.keys(S.targets).map(function (k) { return el('option', { value: k, text: S.targets[k].label + ', ' + lufs(S.targets[k].lufs) + ' LUFS: ' + S.targets[k].about, selected: String(t.target) === k }); }).concat(S.targets[t.target] ? [] : [el('option', { value: String(t.target), text: targetName(t.target), selected: true })]));
    $('a-ceiling').value = String(t.ceiling);
    $('a-styles').replaceChildren.apply($('a-styles'), Object.keys(S.styles).map(function (s) { return el('label', {}, [el('input', { type: 'checkbox', value: s, checked: t.styles.indexOf(s) >= 0 }), S.styles[s].label, el('span', { class: 'hint', text: S.styles[s].about })]); }));
    $('a-ref').replaceChildren(t.reference ? el('div', { class: 'ref-now' }, ['Matching ' + t.reference.name + (t.reference.lufs ? ' (' + lufs(t.reference.lufs) + ' LUFS)' : ''), el('button', { class: 'btn small', type: 'button', text: 'Remove', onclick: function () { act('DELETE', '/api/tracks/' + t.id + '/reference', undefined, 'Removed. Master again to go back to the usual balance.'); } })]) : el('span'));
    drawWave();
  }

  /* ------------------------------------------------------------ listening */
  function volumeFor(t, v) {
    if (!$('match').checked || v === 'original') return 1;
    return Math.min(1, Math.pow(10, (t.analysis.lufs - info(t, v).lufs) / 20));
  }
  function stop() { audio.pause(); audio.removeAttribute('src'); $('play').textContent = '▶'; $('play').setAttribute('aria-label', 'Play'); }
  function switchTo(v) {
    var t = track();
    var at = audio.currentTime || 0, playing = !audio.paused;
    version = v;
    audio.src = listenUrl(t, v);
    audio.volume = volumeFor(t, v);
    var go = function () { try { audio.currentTime = at; } catch (e) { /* not seekable yet */ } if (playing) audio.play().catch(function () {}); audio.removeEventListener('loadedmetadata', go); };
    audio.addEventListener('loadedmetadata', go);
    renderTrack();
  }
  $('play').addEventListener('click', function () {
    var t = track();
    if (!audio.getAttribute('src')) { audio.src = listenUrl(t, version); audio.volume = volumeFor(t, version); }
    if (audio.paused) audio.play().catch(function () { toast('The browser didn\'t start playing. Press play again.'); }); else audio.pause();
  });
  audio.addEventListener('play', function () { $('play').textContent = '❚❚'; $('play').setAttribute('aria-label', 'Pause'); });
  audio.addEventListener('pause', function () { $('play').textContent = '▶'; $('play').setAttribute('aria-label', 'Play'); });
  audio.addEventListener('timeupdate', moveHead);
  $('match').addEventListener('change', function () { var t = track(); if (t) audio.volume = volumeFor(t, version); });
  function duration() { var t = track(); return audio.duration || (t && t.info ? t.info.duration : 0); }
  function moveHead() {
    var d = duration(), x = d ? audio.currentTime / d : 0;
    $('playhead').style.left = (x * 100) + '%';
    $('time').textContent = clock(audio.currentTime) + ' / ' + clock(d);
    $('wave').setAttribute('aria-valuenow', String(Math.round(x * 100)));
  }
  function seek(frac) {
    var t = track();
    if (!audio.getAttribute('src')) { audio.src = listenUrl(t, version); audio.volume = volumeFor(t, version); }
    var d = duration();
    if (d) { audio.currentTime = Math.max(0, Math.min(d - 0.1, frac * d)); moveHead(); }
  }
  $('wave').addEventListener('click', function (e) { var r = $('wave').getBoundingClientRect(); if (r.width) seek((e.clientX - r.left) / r.width); });
  $('wave').addEventListener('keydown', function (e) { var d = duration(); if (!d) return; if (e.key === 'ArrowRight') { seek((audio.currentTime + 5) / d); e.preventDefault(); } if (e.key === 'ArrowLeft') { seek((audio.currentTime - 5) / d); e.preventDefault(); } });
  function drawWave() {
    var t = track(), c = $('wave-canvas');
    var ctx = c.getContext && c.getContext('2d');
    if (!ctx || !t) return;
    var w = c.width, h = c.height, mid = h / 2;
    ctx.clearRect(0, 0, w, h);
    var draw = function (pk, colour) {
      ctx.fillStyle = colour;
      var bw = w / pk.length;
      for (var i = 0; i < pk.length; i++) { var a = Math.max(1, pk[i] * mid * 0.98); ctx.fillRect(i * bw, mid - a, Math.max(1, bw - 0.6), a * 2); }
    };
    if (version !== 'original') draw(t.masters[version].peaks, '#B9A7FF');
    draw(t.analysis.peaks, version === 'original' ? '#B9A7FF' : 'rgba(14,11,22,.55)');
  }

  /* ------------------------------------------------------------ actions */
  $('t-rename').addEventListener('click', function () {
    var t = track();
    var n = prompt('Track name', t.name);
    if (n && n.trim() && n.trim() !== t.name) act('PUT', '/api/tracks/' + t.id, { name: n }, 'Renamed.');
  });
  $('t-delete').addEventListener('click', async function () {
    var t = track();
    if (!confirm('Delete ' + t.name + ' and its masters? This can\'t be undone.')) return;
    stop();
    if (await act('DELETE', '/api/tracks/' + t.id, undefined, 'Deleted.')) { current = S.tracks[0] ? S.tracks[0].id : null; render(); }
  });
  $('ref-file').addEventListener('change', async function (e) {
    var f = e.target.files[0], t = track();
    e.target.value = '';
    await upload(f, '/api/tracks/' + t.id + '/reference', 'Reference added. Press Master again to use it.');
  });
  $('again').addEventListener('submit', async function (e) {
    e.preventDefault();
    var t = track();
    var styles = Array.prototype.filter.call($('a-styles').querySelectorAll('input'), function (i) { return i.checked; }).map(function (i) { return i.value; });
    if (!styles.length) return toast('Choose at least one style.');
    var target = $('a-target').value;
    stop();
    version = 'original';
    if (await act('POST', '/api/tracks/' + t.id + '/master', { styles: styles, target: S.targets[target] ? target : Number(target), ceiling: Number($('a-ceiling').value) }, 'Mastering again.')) watch();
  });
  $('open-settings').addEventListener('click', function () { view = 'settings'; render(); });
  $('settings-form').addEventListener('submit', function (e) { e.preventDefault(); act('PUT', '/api/settings', { target: $('s-target').value, ceiling: Number($('s-ceiling').value) }, 'Saved.'); });
  $('sign-out').addEventListener('click', async function () { await api('POST', '/api/logout', {}); location.reload(); });

  /* ------------------------------------------------------------ the page */
  function render() {
    if (!S) return;
    if (!current || !track()) current = S.tracks[0] ? S.tracks[0].id : null;
    renderList();
    $('no-ffmpeg').hidden = DEMO || S.setup.ffmpeg;
    $('settings').hidden = view !== 'settings';
    if (view === 'settings') {
      $('track').hidden = true; $('empty').hidden = true;
      $('s-target').replaceChildren.apply($('s-target'), Object.keys(S.targets).map(function (k) { return el('option', { value: k, text: S.targets[k].label + ', ' + lufs(S.targets[k].lufs) + ' LUFS: ' + S.targets[k].about, selected: S.settings.target === k }); }));
      $('s-ceiling').value = String(S.settings.ceiling);
      $('sign-out').hidden = DEMO || !S.setup.passwordSet;
    } else renderTrack();
    var t = track();
    document.title = (t && view === 'track' ? t.name + ' · ' : '') + 'Sheen';
    watch();
  }
  function watch() {
    var busy = S && S.tracks.some(function (t) { return ['queued', 'analysing', 'mastering'].indexOf(t.status) >= 0; });
    if (busy && !poll) poll = setInterval(async function () { try { await api('GET', '/api/state'); render(); } catch (e) { /* try again next time */ } }, 2500);
    if (!busy && poll) { clearInterval(poll); poll = null; }
  }
  function showLogin(passwordSet) {
    $('shell').hidden = true;
    $('login').hidden = false;
    if (passwordSet === false) $('login-error').textContent = 'Sheen only opens on the computer it runs on until you set SHEEN_PASSWORD. See the README.';
  }
  $('login-form').addEventListener('submit', async function (e) {
    e.preventDefault();
    var res = await fetch('/api/login', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Sheen': '1' }, body: JSON.stringify({ password: $('login-password').value }) });
    var data = {};
    try { data = await res.json(); } catch (err) { /* not JSON */ }
    if (!res.ok) { $('login-error').textContent = data.error || 'That didn\'t work.'; return; }
    location.reload();
  });
  (async function startApp() {
    if (DEMO) { $('demo-bar').hidden = false; $('drop').classList.add('disabled'); }
    try { await api('GET', '/api/state'); } catch (e) { if (DEMO) toast('The demo track didn\'t load.'); return; }
    $('login').hidden = true;
    $('shell').hidden = false;
    render();
  })();
})();
