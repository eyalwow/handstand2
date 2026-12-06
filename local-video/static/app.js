const $ = (selector, root = document) => root.querySelector(selector);
const names = {
  clips: ['קליפים', 'סקירה, תיקון ואישור של ניסיונות שזוהו בסרטוני המקור.'],
  jobs: ['קליטה ועיבוד', 'ייבוא סרטונים והרצת משימות ברקע.'],
  catalog: ['קטלוג', 'מעקב אחר כיסוי התרגילים והגדרת יעדי איסוף.'],
  reference: ['סימוני ייחוס', 'סקירה עצמאית של המקור וסימון כל הניסיונות בחלון הנבדק.'],
  reports: ['דוחות דיוק', 'השוואת זיהוי ומדידות מול ניסיונות שתועדו באופן עצמאי.'],
};
const labels = {
  queued: 'בתור', running: 'בעיבוד', paused: 'מושהה', done: 'הושלם', error: 'שגיאה',
  pending: 'ממתין', approved: 'מאושר', rejected: 'נפסל', pose: 'זיהוי שלד', scan: 'סיווג לאורך זמן',
  clips: 'ייצוא קליפים', motion: 'איתור תנועה', actions: 'בדיקת מודל תרגילים', dynamic: 'דינמי', static: 'סטטי', transition: 'מקטע תנועה',
  activity: 'תרגיל אפשרי', coverage: 'סקירת מקור', rest: 'מקטע שקט', untracked: 'ללא שלד אמין', 'possible-failure': 'ניסיון לא ודאי', manual: 'ידני',
  handstand: 'עמידת ידיים', planche: 'פלאנץ׳', 'front-lever': 'פרונט לבר',
  squat: 'סקוואט', 'push-up': 'שכיבת סמיכה', dev: 'פיתוח', test: 'בדיקה סופית',
  'missed-attempt': 'ניסיון שפספס המנוע', 'false-positive': 'זיהוי שגוי',
  abstention: 'סיווג לא ודאי', 'wrong-label': 'תרגיל שגוי',
  fast: 'מצב מהיר', balanced: 'מצב מאוזן', accurate: 'מצב מדויק',
};
const categoryNames = {
  balance: 'שיווי משקל', strength: 'כוח', bar: 'מתח', core: 'ליבה',
  push: 'דחיפה', pull: 'משיכה', legs: 'רגליים', warmup: 'חימום', mobility: 'גמישות',
};
const links = [[11,12],[11,13],[13,15],[12,14],[14,16],[11,23],[12,24],[23,24],
  [23,25],[25,27],[24,26],[26,28],[27,31],[28,32],[27,29],[28,30]];
const jointNames = {elbow: 'מרפק', shoulder: 'כתף', hip: 'ירך', knee: 'ברך'};
const state = {page: 'clips', clips: 0, jobs: 0, downloads: 0, videos: 0, files: [], entries: [], categories: [], selected: null};
const time = value => Number(value).toFixed(2);
const pct = value => value == null ? '—' : Math.round(value * 100) + '%';
const translate = text => labels[text] || text;
const clock = seconds => {
  const total = Math.max(0, Math.round(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor(total % 3600 / 60);
  const rest = String(total % 60).padStart(2, '0');
  return hours ? hours + ':' + String(minutes).padStart(2, '0') + ':' + rest : minutes + ':' + rest;
};
const liveSummary = live => [
  live.speed_x != null ? live.speed_x + '× מהירות המקור' : '',
  live.eta_s != null ? 'נותרו כ־' + clock(live.eta_s) : 'מחשב זמן משוער…',
  live.workers ? live.workers + '/' + live.max_workers + ' תהליכים' : '',
].filter(Boolean).map(text => ' · ' + text).join('');
const exerciseName = id => state.entries.find(entry => entry.id === id)?.name || id || 'לא מזוהה';

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(text, action, cls) {
  const node = el('button', cls, text);
  node.type = 'button';
  node.addEventListener('click', action);
  return node;
}

function link(text, url, cls = '') {
  const node = el('a', cls, text);
  node.href = url;
  return node;
}

function remoteLink(text, source) {
  try {
    const url = new URL(source);
    if (!['https:', 'http:'].includes(url.protocol)) return null;
    const anchor = link(text, url.href);
    anchor.target = '_blank';
    anchor.rel = 'noreferrer noopener';
    return anchor;
  } catch {
    return null;
  }
}

function notice(text, error = false) {
  const box = $('#notice');
  box.hidden = !text;
  box.classList.toggle('error', error);
  box.textContent = text || '';
}

async function api(url, method = 'GET', value) {
  const response = await fetch(url, {
    method,
    headers: method === 'GET' ? {} : {'Content-Type': 'application/json', 'X-MOVALYT-Local': '1'},
    body: value === undefined ? undefined : JSON.stringify(value),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || response.statusText);
  return result;
}

function safely(action) {
  return async event => {
    event?.preventDefault();
    try {
      await action(event);
    } catch (error) {
      notice(error.message, true);
    }
  };
}

function setOptions(select, items, placeholder) {
  const previous = select.value;
  select.replaceChildren(new Option(placeholder, ''));
  for (const [value, name] of items) select.append(new Option(name, value));
  if ([...select.options].some(option => option.value === previous)) select.value = previous;
}

function blank(title, description) {
  const node = el('div', 'empty');
  node.append(el('strong', '', title));
  if (description) node.append(el('p', '', description));
  return node;
}

function row(name, summary, action, meta, active = false) {
  const item = el(action ? 'button' : 'article', 'row');
  if (action) {
    item.type = 'button';
    item.addEventListener('click', safely(action));
  }
  item.classList.toggle('selected', active);
  const info = el('span', 'row-info');
  info.append(el('strong', '', name), el('small', '', summary));
  item.append(info);
  if (meta) item.append(meta);
  return item;
}

function pill(value) {
  return el('span', 'pill ' + value, translate(value));
}

function pager(selector, key, count, refresh) {
  const parent = $(selector);
  parent.replaceChildren();
  if (!state[key] && count < 60) return;
  const previous = button('הקודם', safely(async () => { state[key]--; await refresh(); }));
  const next = button('הבא', safely(async () => { state[key]++; await refresh(); }));
  previous.disabled = !state[key];
  next.disabled = count < 60;
  parent.append(previous, el('span', 'muted', 'עמוד ' + (state[key] + 1)), next);
}

async function stats() {
  const overview = await api('/api/overview');
  for (const key of ['videos', 'pending', 'approved', 'catalog']) {
    $('#count-' + key).textContent = overview[key].toLocaleString('he');
  }
  if (overview.worker_error) notice(overview.worker_error, true);
}

async function catalog() {
  const data = await api('/api/catalog');
  state.entries = data.entries;
  state.categories = data.categories;
  const families = [...new Set(['squat', ...state.entries.map(entry => entry.family)])];
  setOptions($('#filter-family'), families.map(id => [id, labels[id] || exerciseName(id)]), 'הכול');
  filterExercises();
  setOptions($('#category-select'), state.categories.map(item => [item.id, categoryNames[item.id] || item.name]), 'בחירה');
}

function filterExercises() {
  const family = $('#filter-family').value;
  const exercises = state.entries.filter(entry => !family || entry.family === family);
  setOptions($('#filter-exercise'), [['unknown', 'לא מזוהה'], ...exercises.map(item => [item.id, item.name])], 'הכול');
}

async function clips() {
  const params = new URLSearchParams({page: state.clips});
  for (const key of ['family', 'exercise', 'state', 'evidence', 'mode']) params.set(key, $('#filter-' + key).value);
  const items = await api('/api/clips?' + params);
  if (state.page !== 'clips') return;
  const list = $('#clip-list');
  list.replaceChildren(...items.map(item => {
    const label = item.exercise ? exerciseName(item.exercise)
      : item.kind === 'activity' || item.kind === 'coverage' ? translate(item.kind) : 'לא מזוהה';
    const secondary = JSON.parse(item.scout || '{}').action?.find(action => action.hint && action.score >= .12);
    const guess = item.family ? translate(item.family) : secondary?.hint;
    const hint = guess && !item.exercise && item.kind !== 'coverage' ? ' · כיוון לבדיקה: ' + guess : '';
    const data = [item.name, time(item.start) + '–' + time(item.end) + ' שנ׳', translate(item.kind)].join(' · ');
    const path = item.id ? '/api/clip/' + item.id : '/api/manual/' + item.review_id;
    return row(label + hint, data, () => showClip(path), pill(item.status), state.selected === path);
  }));
  if (!items.length) list.append(blank('אין קליפים בתצוגה', 'אפשר לשנות את הסינון או לייבא סרטונים.'));
  pager('#clip-pages', 'clips', items.length, clips);
}

function makePlayer(source, offset, end, skeleton) {
  const wrap = el('div');
  const stage = el('div', 'player');
  const video = el('video');
  video.controls = true;
  video.playsInline = true;
  video.preload = 'metadata';
  video.src = source;
  stage.append(video);
  const info = el('div', 'player-info');
  const at = el('output', 'number', time(offset) + ' s');
  const timecode = () => Math.min(end, offset + video.currentTime);
  wrap.append(stage, info);
  info.append(at);
  video.addEventListener('timeupdate', () => { at.textContent = time(timecode()) + ' s'; });
  video.addEventListener('error', () => { at.textContent = 'שגיאת ניגון. נסו חלון קצר יותר או את קובץ המקור.'; });
  if (skeleton) {
    const canvas = el('canvas');
    canvas.setAttribute('aria-hidden', 'true');
    stage.append(canvas);
    const overlay = el('input');
    overlay.type = 'checkbox';
    overlay.checked = true;
    const checked = el('label', 'check');
    checked.append(overlay, 'שלד וזוויות');
    const angles = el('output', 'number', '—');
    info.append(checked, angles);
    const context = canvas.getContext('2d');
    const cache = new Map();
    let pending = null;

    function render() {
      if (!wrap.isConnected || !context) return;
      if (canvas.width !== stage.clientWidth || canvas.height !== stage.clientHeight) {
        canvas.width = stage.clientWidth;
        canvas.height = stage.clientHeight;
      }
      context.clearRect(0, 0, canvas.width, canvas.height);
      if (!overlay.checked || !video.videoWidth) { angles.textContent = '—'; return; }
      const t = timecode();
      const bucket = Math.floor(t / 20);
      if (!cache.has(bucket) && pending !== bucket) {
        pending = bucket;
        const params = new URLSearchParams({
          start: Math.max(offset, bucket * 20 - .2),
          end: Math.min(end, (bucket + 1) * 20 + .2),
          ...skeleton.options,
        });
        if (Number(params.get('end')) - Number(params.get('start')) >= .04) {
          api(skeleton.url + '?' + params).then(points => { cache.set(bucket, points); render(); })
            .catch(() => cache.set(bucket, [])).finally(() => { if (pending === bucket) pending = null; });
        }
      }
      const nearest = cache.get(bucket)?.reduce((nearest, point) =>
        Math.abs(point.t - t) < Math.abs(nearest.t - t) ? point : nearest, {t: Infinity});
      if (!nearest || Math.abs(nearest.t - t) > .16 || !nearest.people.length) {
        angles.textContent = '—'; return;
      }
      const contain = Math.min(canvas.width / video.videoWidth, canvas.height / video.videoHeight);
      const width = video.videoWidth * contain, height = video.videoHeight * contain;
      const x0 = (canvas.width - width) / 2, y0 = (canvas.height - height) / 2;
      context.lineWidth = 2;
      for (const person of nearest.people) {
        context.strokeStyle = person.track % 2 ? '#c3ed76' : '#78dffc';
        for (const [a, b] of links) {
          const from = person.points[a], to = person.points[b];
          if (from[3] < .55 || to[3] < .55) continue;
          context.beginPath();
          context.moveTo(x0 + from[0] * width, y0 + from[1] * height);
          context.lineTo(x0 + to[0] * width, y0 + to[1] * height);
          context.stroke();
        }
      }
      angles.textContent = nearest.people.map(person =>
        Object.entries(person.angles).map(([joint, degrees]) => jointNames[joint] + ' ' + Math.round(degrees) + '°').join(' · '),
      ).filter(Boolean).join(' / ') || '—';
    }
    for (const event of ['timeupdate', 'loadeddata', 'seeked', 'pause']) video.addEventListener(event, render);
    if (video.requestVideoFrameCallback) {
      const paint = () => { render(); if (wrap.isConnected) video.requestVideoFrameCallback(paint); };
      video.requestVideoFrameCallback(paint);
    }
    overlay.addEventListener('change', render);
    window.addEventListener('resize', render, {signal: skeleton.lifecycle.signal});
  }
  return {wrap, timecode, video, offset};
}

function makeLabel(value, player) {
  const form = $('#label-template').content.firstElementChild.cloneNode(true);
  setOptions(form.elements.exercise, state.entries.map(entry => [entry.id, entry.name]), 'בחירת תרגיל');
  for (const key of ['exercise','start','end','hold_start','hold_end','reps','outcome','technique']) {
    if (value[key] != null) form.elements[key].value = value[key];
  }
  for (const action of form.querySelectorAll('[data-stamp]')) {
    action.addEventListener('click', () => {
      const current = typeof player === 'function' ? player() : player;
      form.elements[action.dataset.stamp].value = time(current.timecode());
    });
  }
  return form;
}

function collectLabel(form) {
  const value = Object.fromEntries(new FormData(form));
  for (const key of ['start','end','hold_start','hold_end','reps']) value[key] = value[key] === '' ? null : Number(value[key]);
  return value;
}

function inputLabel(caption, name, value, type = 'text') {
  const label = el('label', '', caption);
  const input = el('input');
  input.type = type;
  input.name = name;
  input.value = value ?? '';
  label.append(input);
  return [label, input];
}

let clipLifecycle;
async function showClip(path, refreshed = false) {
  state.selected = path;
  const detail = await api(path);
  if (state.selected !== path || state.page !== 'clips') return;
  clipLifecycle?.abort();
  clipLifecycle = new AbortController();
  const {clip, review, video, origin, window_start: start, window_end: end} = detail;
  const value = review || clip;
  const main = $('#clip-detail');
  const title = el('h2', '', !value.exercise && ['activity','coverage'].includes(clip?.kind)
    ? translate(clip.kind) : exerciseName(value.exercise));
  const source = el('p', 'muted');
  source.textContent = origin.name + ' · ' + origin.origin + ' · ' + origin.rights;
  const options = {};
  if (clip?.job) options.job = clip.job;
  if (clip?.track) options.track = clip.track;
  const player = makePlayer(path + '/video?v=' + (review?.revision || 0), start, end, {
    url: '/api/video/' + video.id + '/poses', options, lifecycle: clipLifecycle,
  });
  const tools = el('div', 'actions');
  const download = link('הורדת קליפ', path + '/video?v=' + (review?.revision || 0), 'button');
  download.download = 'movalyt-clip.mp4';
  const openSource = link('פתיחת המקור', '#reference/' + video.id, 'button');
  tools.append(download, openSource);
  const remote = [...new Set((detail.imports || []).map(item => item.origin))];
  for (const sourceUrl of remote) {
    const anchor = remoteLink('קישור המקור', sourceUrl);
    if (anchor) tools.append(anchor);
  }
  if (clip) {
    tools.append(pill(clip.kind));
    if (clip.evidence != null) tools.append(el('span', 'muted', 'ראיות גאומטריות: ' + clip.evidence.toFixed(2)));
    if (!clip.exercise && clip.family) {
      tools.append(el('span', 'muted', 'כיוון לבדיקה: ' + translate(clip.family) + (clip.hint ? ' · ' + clip.hint : '')));
    }
  }
  const form = makeLabel(value, player);
  const scout = JSON.parse(clip?.scout || '{}');
  const guesses = el('div', 'review-guesses');
  if (scout.variants?.length && !clip.exercise) {
    guesses.append(el('h3', '', 'וריאציות לבדיקה'));
    const group = el('div', 'row-actions');
    for (const id of scout.variants.slice(0, 4)) {
      const choose = button(exerciseName(id), () => {
        form.elements.exercise.value = id;
        form.elements.exercise.focus();
      }, 'small');
      group.append(choose);
    }
    guesses.append(group, el('p', 'muted', 'בחירת וריאציה דורשת אימות של המנח והסיוע בווידאו.'));
  }
  if (scout.variant_intervals?.length) {
    const intervalList = el('details', 'details-box');
    intervalList.append(el('summary', '', 'שינויי מנח שנמצאו בתוך הניסיון'));
    for (const [index, interval] of scout.variant_intervals.entries()) {
      const commands = el('div', 'row-actions');
      const seek = button(time(interval.start) + '–' + time(interval.end) + ' שנ׳', () => {
        player.video.currentTime = Math.max(0, interval.start - start);
      }, 'small');
      const subclip = link('הורדת מקטע', path + '/variation/' + index);
      subclip.download = 'movalyt-variation.mp4';
      commands.append(seek, el('span', 'muted', exerciseName(interval.variants[0])), subclip);
      intervalList.append(commands);
    }
    guesses.append(intervalList);
  }
  const actionHints = scout.action?.filter(action => action.hint && action.score >= .12);
  if (actionHints?.length) {
    guesses.append(el('p', 'muted', 'כיוון ממודל הווידאו: ' + actionHints.map(action => action.hint).join(' · ')));
  }
  const [reviewer, who] = inputLabel('מזהה בודק', 'reviewer', review?.reviewer || localStorage.getItem('movalyt-reviewer'));
  who.required = true;
  who.maxLength = 120;
  form.append(reviewer);
  const actions = el('div', 'row-actions');
  for (const [status, caption, cls] of [['approved', 'אישור קליפ', 'primary'], ['pending', 'שמירת תיקון', ''], ['rejected', 'פסילה', 'danger']]) {
    actions.append(button(caption, safely(async () => {
      if (!form.reportValidity()) return;
      const value = collectLabel(form);
      await api(path, 'PUT', {...value, status, revision: review?.revision});
      localStorage.setItem('movalyt-reviewer', value.reviewer);
      await Promise.all([showClip(path, true), stats()]);
      notice('הסקירה נשמרה.');
    }), cls));
  }
  form.append(actions);
  form.addEventListener('submit', event => event.preventDefault());
  main.replaceChildren(title, source, player.wrap, tools, guesses, form);
  await clips();
  if (!refreshed && matchMedia('(max-width:765px)').matches) main.scrollIntoView({block: 'start'});
}

async function jobs() {
  const items = await api('/api/jobs?page=' + state.jobs);
  if (state.page !== 'jobs') return;
  const list = $('#job-list');
  list.replaceChildren(...items.map(item => {
    const tools = el('span', 'row-actions');
    tools.append(pill(item.state));
    const action = ['running', 'queued'].includes(item.state) ? 'pause' : ['paused', 'error'].includes(item.state) ? 'resume' : '';
    if (action) tools.append(button(action === 'pause' ? 'השהיה' : 'המשך', safely(async () => {
      await api('/api/job/' + item.id, 'POST', {action});
      await jobs();
    }), 'small'));
    const metrics = item.stats && JSON.parse(item.stats);
    const live = metrics?.live;
    const summary = item.error || (metrics && !live
      ? time(metrics.wall_seconds) + ' שנ׳ עיבוד · ' + metrics.source_seconds_per_wall_second + '× מהירות המקור' +
        (metrics.mode ? ' · ' + translate(metrics.mode) : '') +
        (metrics.action_devices?.length ? ' · OpenVINO: ' + metrics.action_devices.join(', ') : '')
      : translate(item.stage) + ' · ' + pct(item.progress) + (live && item.state === 'running' ? liveSummary(live) : ''));
    const node = row(item.name, summary, null, tools);
    const progress = el('progress');
    progress.max = 1;
    progress.value = item.progress;
    progress.setAttribute('aria-label', 'התקדמות העיבוד');
    if (metrics?.action_error || metrics?.action_warning) {
      $('.row-info', node).append(el('small', '', metrics.action_error || metrics.action_warning));
    }
    $('.row-info', node).append(progress);
    return node;
  }));
  if (!items.length) list.append(blank('תור העיבוד ריק', 'אחרי ייבוא סרטונים, המשימות יופיעו כאן.'));
  pager('#job-pages', 'jobs', items.length, jobs);
}

function readableBytes(size) {
  const bytes = Number(size || 0);
  return bytes >= 1024 * 1024 ? (bytes / (1024 * 1024)).toFixed(1) + ' MiB' : (bytes / 1024).toFixed(0) + ' KiB';
}

async function downloadQueue() {
  const items = await api('/api/downloads?page=' + state.downloads);
  if (state.page !== 'jobs') return;
  const listing = $('#download-list');
  listing.replaceChildren(...items.map(item => {
    const tools = el('span', 'row-actions');
    tools.append(pill(item.state));
    const action = ['queued','running'].includes(item.state) ? ['pause','השהיה']
      : item.state === 'paused' ? ['resume','המשך'] : item.state === 'error' ? ['retry','ניסיון חוזר'] : null;
    if (action) tools.append(button(action[1], safely(async () => {
      await api('/api/downloads/' + item.id, 'POST', {action: action[0]});
      await downloadQueue();
    }), 'small'));
    if (item.video) tools.append(link('מקור במאגר', '#reference/' + item.video));
    const summary = item.error || (item.duplicate_content ? 'התוכן כבר נמצא במאגר'
      : item.processing_job ? 'הועבר לעיבוד · #' + item.processing_job
      : readableBytes(item.bytes) + (item.total ? ' / ' + readableBytes(item.total) : ''));
    const hostname = new URL(item.url).hostname;
    const entry = row(hostname + ' · ' + (item.provider === 'direct' ? 'איכות מקור' : item.quality + 'p'), summary, null, tools);
    const linkToSource = remoteLink('קישור מקור', item.url);
    if (linkToSource) $('.row-info', entry).append(linkToSource);
    if (item.state === 'running' || item.state === 'paused') {
      const progress = el('progress');
      progress.max = 1;
      if (item.total) progress.value = Math.min(1, item.bytes / item.total);
      progress.setAttribute('aria-label', 'התקדמות ההורדה');
      $('.row-info', entry).append(progress);
    }
    return entry;
  }));
  if (!items.length) listing.append(blank('תור ההורדות ריק'));
  pager('#download-pages', 'downloads', items.length, downloadQueue);
}

$('#link-form').addEventListener('submit', safely(async event => {
  const form = event.currentTarget;
  const value = new FormData(form);
  const submit = $('button', form);
  submit.disabled = true;
  try {
    const result = await api('/api/downloads', 'POST', {
      urls: value.get('urls'), quality: Number(value.get('quality')),
      rights: value.get('rights'), allowed: value.has('allowed'),
    });
    const message = $('#link-status');
    message.hidden = false;
    message.textContent = result.accepted.length + ' נוספו · ' + result.duplicates.length + ' כפולים · ' +
      result.errors.length + ' קישורים לא תקינים' +
      (result.errors.length ? ' · שורות ' + result.errors.slice(0, 20).map(error => error.line).join(', ') : '');
    if (!result.errors.length) form.elements.urls.value = '';
    state.downloads = 0;
    await downloadQueue();
  } finally {
    submit.disabled = false;
  }
}));
for (const action of ['pause', 'resume']) {
  $('#' + action + '-downloads').addEventListener('click', safely(async () => {
    await api('/api/downloads/queue', 'POST', {action});
    await downloadQueue();
  }));
}

const supported = /\.(mp4|mov|webm|mkv|avi|m4v|mpeg|mpg|mts|m2ts|wmv)$/i;
function setFiles(entries) {
  state.files = entries.filter(({file}) => supported.test(file.name));
  const skipped = entries.length - state.files.length;
  $('#upload-status').textContent = state.files.length + ' סרטונים ממתינים לייבוא' + (skipped ? ' · ' + skipped + ' קבצים דולגו' : '');
  $('#upload-errors').replaceChildren();
}

async function fromEntry(entry, folder = '') {
  if (entry.isFile) {
    const file = await new Promise((resolve, reject) => entry.file(resolve, reject));
    return [{file, path: folder + file.name}];
  }
  if (!entry.isDirectory) return [];
  const reader = entry.createReader();
  const files = [];
  for (;;) {
    const batch = await new Promise((resolve, reject) => reader.readEntries(resolve, reject));
    if (!batch.length) return files;
    for (const child of batch) files.push(...await fromEntry(child, folder + entry.name + '/'));
  }
}

const drop = $('#drop-zone');
for (const type of ['dragover','dragenter','dragleave','drop']) {
  drop.addEventListener(type, event => {
    event.preventDefault();
    drop.classList.toggle('drag', type === 'dragover' || type === 'dragenter');
  });
}
drop.addEventListener('drop', safely(async event => {
  const selection = [...event.dataTransfer.items].map(item => ({entry: item.webkitGetAsEntry?.(), file: item.getAsFile()}));
  const fallback = [...event.dataTransfer.files];
  const all = [];
  for (const {entry, file} of selection) {
    if (entry) all.push(...await fromEntry(entry));
    else if (file) all.push({file, path: file.name});
  }
  setFiles(all.length ? all : fallback.map(file => ({file, path: file.name})));
}));
for (const pick of drop.querySelectorAll('[data-pick]')) {
  const input = document.getElementById(pick.dataset.pick);
  pick.addEventListener('click', () => input.click());
  input.addEventListener('change', () => {
    setFiles([...input.files].map(file => ({file, path: file.webkitRelativePath || file.name})));
    input.value = '';
  });
}
$('#upload-form').addEventListener('submit', safely(async event => {
  const form = event.currentTarget;
  const uploadButton = $('button[type=submit]', form);
  const fields = new FormData(form);
  if (!state.files.length) throw new Error('בחרו קבצים או תיקייה לייבוא.');
  const queue = [...state.files];
  uploadButton.disabled = true;
  let imported = 0, duplicates = 0;
  const fails = [];
  $('#upload-errors').replaceChildren();
  try {
    for (const [index, item] of queue.entries()) {
      $('#upload-status').textContent = (index + 1) + '/' + queue.length + ' · ' + item.path;
      try {
        const response = await fetch('/api/upload', {method: 'POST', body: item.file, headers: {
          'Content-Type': 'application/octet-stream', 'X-MOVALYT-Local': '1',
          'X-Filename': encodeURIComponent(item.path), 'X-Origin': encodeURIComponent(fields.get('origin')),
          'X-Rights': encodeURIComponent(fields.get('rights')),
        }});
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || response.statusText);
        if (result.duplicate) duplicates++;
        else imported++;
      } catch (error) {
        fails.push(item);
        $('#upload-errors').append(el('li', '', item.path + ' · ' + error.message));
      }
    }
    state.files = fails;
    $('#upload-status').textContent = imported + ' יובאו · ' + duplicates + ' כפולים · ' + fails.length + ' נכשלו';
    await Promise.all([stats(), jobs()]);
  } finally {
    uploadButton.disabled = false;
  }
}));

function catalogTable() {
  const search = $('#catalog-search').value.trim().toLowerCase();
  const entries = state.entries.filter(item => [item.name, item.id, item.english].some(value => value.toLowerCase().includes(search)));
  $('#catalog-rows').replaceChildren(...entries.map(item => {
    const node = el('tr');
    const target = el('input');
    const missing = el('td', 'number', item.missing);
    target.type = 'number';
    target.min = 0;
    target.max = 100000;
    target.value = item.target;
    target.setAttribute('aria-label', 'יעד סרטוני מקור — ' + item.name);
    target.addEventListener('change', safely(async () => {
      await api('/api/exercise/' + encodeURIComponent(item.id), 'PATCH', {target: Number(target.value)});
      item.target = Number(target.value);
      missing.textContent = Math.max(0, item.target - item.approved_videos);
    }));
    const cell = el('td');
    cell.append(target);
    node.append(el('td', '', item.name),
      el('td', '', categoryNames[item.category] || state.categories.find(category => category.id === item.category)?.name || item.category),
      el('td', 'number', item.approved_videos), el('td', 'number', item.verified_clips), cell, missing);
    return node;
  }));
}

for (const type of ['category', 'exercise']) {
  $('#' + type + '-form').addEventListener('submit', safely(async event => {
    const form = event.currentTarget;
    await api('/api/' + type, 'POST', Object.fromEntries(new FormData(form)));
    form.reset();
    await Promise.all([catalog(), stats()]);
    catalogTable();
    notice('נוסף לקטלוג.');
  }));
}
$('#catalog-search').addEventListener('input', catalogTable);

async function videos() {
  const params = new URLSearchParams({page: state.videos, q: $('#video-search').value});
  const items = await api('/api/videos?' + params);
  if (state.page !== 'reference') return;
  const list = $('#video-list');
  list.replaceChildren(...items.map(item => row(item.name, time(item.duration) + ' שנ׳ · ' + item.origin,
    () => { location.hash = '#reference/' + item.id; }, null, state.source === item.id)));
  if (!items.length) list.append(blank('אין סרטוני מקור', 'ייבוא מקור מאפשר לסמן ניסיונות גם אם העיבוד פספס אותם.'));
  pager('#video-pages', 'videos', items.length, videos);
}

function sourcePreview(video) {
  const area = el('div');
  const controls = el('form', 'row-actions');
  const [label, input] = inputLabel('נקודת התחלה לניגון (שנ׳)', 'preview', 0, 'number');
  input.min = 0;
  input.max = Math.max(0, video.duration - .05);
  input.step = 'any';
  input.required = true;
  let player;
  const current = () => player;
  function open(start) {
    const end = Math.min(video.duration, start + 30);
    const params = new URLSearchParams({start, end});
    player = makePlayer('/api/video/' + video.id + '/window?' + params, start, end);
    input.value = start;
    area.replaceChildren(player.wrap);
  }
  const load = el('button', '', 'טעינת 30 שנ׳ מהמקור');
  controls.append(label, load, button('חלון הבא', () => {
    open(Math.max(0, Math.min(video.duration - .05, player.offset + 30)));
  }), link('קובץ המקור', '/api/video/' + video.id + '/source', 'button'));
  controls.addEventListener('submit', safely(() => open(Number(input.value))));
  open(0);
  return {controls, area, current, open};
}

async function sourceDetails(id) {
  state.source = id;
  const video = await api('/api/video/' + id);
  if (state.source !== id || state.page !== 'reference') return;
  const panel = $('#source-detail');
  const preview = sourcePreview(video);
  const origins = el('details', 'details-box');
  origins.append(el('summary', '', 'מקורות והרשאות'));
  for (const item of video.imports) {
    const line = el('p', 'muted', [item.name, item.rights].join(' · ') + ' · ');
    line.append(remoteLink('קישור המקור', item.origin) || item.origin);
    origins.append(line);
  }

  const roster = el('form', 'label-form');
  const [personLabel, people] = inputLabel('מזהי כל המתאמנים (מופרדים בפסיק)', 'athletes', video.athletes.map(item => item.id).join(', '));
  const splitLabel = el('label', '', 'מאגר לפי זהות');
  const split = el('select');
  setOptions(split, [['dev','פיתוח'], ['test','בדיקה סופית']], 'בחירה');
  split.value = video.athletes[0]?.split || '';
  people.required = true;
  split.required = true;
  splitLabel.append(split);
  const rosterGrid = el('div', 'form-grid');
  rosterGrid.append(personLabel, splitLabel);
  roster.append(rosterGrid, el('button', 'small', 'שמירת שיוך'));
  roster.addEventListener('submit', safely(async () => {
    await api('/api/video/' + id + '/roster', 'PUT', {
      athletes: people.value.split(',').map(value => value.trim()).filter(Boolean), split: split.value,
    });
    await sourceDetails(id);
    notice('שיוך המתאמנים נשמר.');
  }));

  const coverForm = el('form', 'label-form');
  const [startLabel, start] = inputLabel('תחילת חלון (שנ׳)', 'start', 0, 'number');
  const [endLabel, end] = inputLabel('סוף חלון (שנ׳)', 'end', video.duration, 'number');
  for (const input of [start, end]) {
    input.min = 0;
    input.max = video.duration;
    input.step = 'any';
    input.required = true;
  }
  const [reviewerLabel, reviewer] = inputLabel('מזהה בודק ייחוס', 'reviewer', '');
  reviewer.required = true;
  const confirm = el('label', 'check');
  const independent = el('input');
  independent.type = 'checkbox';
  independent.required = true;
  confirm.append(independent, 'אני צופה בחלון באופן עצמאי ואסמן את כל הניסיונות הנראים בו.');
  const grid = el('div', 'form-grid');
  grid.append(startLabel, endLabel);
  coverForm.append(grid, reviewerLabel, confirm, el('button', 'primary', 'פתיחת חלון ייחוס'));
  coverForm.addEventListener('submit', safely(async () => {
    const record = await api('/api/coverage', 'POST', {video: id, start: Number(start.value),
      end: Number(end.value), reviewer: reviewer.value, independent: independent.checked});
    await sourceDetails(id);
    $('#source-detail [data-coverage="' + record.id + '"]')?.click();
  }));

  const coverageList = el('div', 'item-list');
  const editor = el('div');
  for (const window of video.coverage) {
    const item = row('חלון ' + window.id, time(window.start) + '–' + time(window.end) + ' שנ׳',
      () => editCoverage(window.id, editor, preview), pill(window.complete ? 'done' : 'pending'));
    item.dataset.coverage = window.id;
    coverageList.append(item);
  }

  const manual = el('details', 'details-box');
  manual.append(el('summary', '', 'הוספת קליפ ידני למאגר'));
  const manualForm = makeLabel({start: 0, end: Math.min(video.duration, 5)}, preview.current);
  const [manualReviewer, manualWho] = inputLabel('מזהה בודק', 'reviewer', localStorage.getItem('movalyt-reviewer'));
  manualWho.required = true;
  manualForm.append(manualReviewer, el('button', 'primary', 'שמירת קליפ ידני'));
  manualForm.addEventListener('submit', safely(async () => {
    const value = collectLabel(manualForm);
    await api('/api/manual', 'POST', {...value, video: id, status: value.exercise ? 'approved' : 'pending'});
    localStorage.setItem('movalyt-reviewer', value.reviewer);
    await stats();
    notice('קליפ ידני נשמר במאגר.');
  }));
  manual.append(manualForm);

  const rescan = button('סריקה בתצורה הנוכחית', safely(async () => {
    const result = await api('/api/video/' + id + '/rescan', 'POST', {});
    notice('המשימה #' + result.job + ' זמינה בתור העיבוד.');
    await stats();
  }), 'small');
  panel.replaceChildren(el('h2', '', video.imports[0].name), preview.controls, preview.area, origins, rescan,
    el('h3', '', 'שיוך מתאמנים'), roster, manual,
    el('h3', '', 'חלונות ייחוס'), coverageList, coverForm, editor);
  await videos();
}

async function editCoverage(id, destination, preview, reference, seek = true) {
  const coverage = await api('/api/coverage/' + id);
  if (seek) preview.open(coverage.start);
  const entries = el('div', 'item-list');
  entries.append(...coverage.truth.map(item => row(exerciseName(item.exercise),
    time(item.start) + '–' + time(item.end) + ' שנ׳',
    coverage.complete ? null : () => editCoverage(id, destination, preview, item, false),
    pill(item.outcome === 'failed' ? 'possible-failure' : 'approved'))));
  destination.replaceChildren(el('h3', '', 'סימון בחלון ' + id), entries);
  if (coverage.complete) {
    destination.append(el('p', 'muted', 'החלון הושלם ונכלל בהערכות בהתאם למאגר המתאמן.'));
    return;
  }
  const form = makeLabel(reference || {start: coverage.start, end: Math.min(coverage.start + 4, coverage.end)}, preview.current);
  form.elements.exercise.required = true;
  const angleField = el('label', '', 'זוויות ייחוס ידניות (JSON, מעלות)');
  const angles = el('textarea');
  angles.placeholder = '{"elbow": 170, "shoulder": 160}';
  angles.dir = 'ltr';
  angles.rows = 2;
  angles.value = reference?.angles || '';
  angleField.append(angles);
  const sideLabel = el('label', 'check');
  const sideView = el('input');
  sideView.type = 'checkbox';
  sideView.checked = Boolean(reference?.side_view);
  sideLabel.append(sideView, 'צילום צד מתאים למדידות המנוע');
  form.append(angleField, sideLabel, el('button', 'primary', reference ? 'עדכון ניסיון' : 'שמירת ניסיון'));
  form.addEventListener('submit', safely(async () => {
    const value = collectLabel(form);
    const path = '/api/coverage/' + id + '/truth' + (reference ? '/' + reference.id : '');
    await api(path, reference ? 'PUT' : 'POST', {...value,
      angles: angles.value.trim() ? JSON.parse(angles.value) : {}, side_view: sideView.checked});
    await editCoverage(id, destination, preview, null, false);
    notice('סימון הייחוס נשמר.');
  }));
  const finish = el('form', 'label-form');
  const label = el('label', 'check');
  const all = el('input');
  all.type = 'checkbox';
  all.required = true;
  label.append(all, 'צפיתי בחלון כולו ותיעדתי כל ניסיון, או אישרתי שאין ניסיונות.');
  finish.append(label, el('button', '', 'סגירת החלון להערכה'));
  finish.addEventListener('submit', safely(async () => {
    await api('/api/coverage/' + id + '/finish', 'POST', {complete: all.checked});
    await editCoverage(id, destination, preview, null, false);
    notice('חלון הייחוס ננעל להערכה.');
  }));
  destination.append(form, finish);
}

async function reports() {
  const [versions, saved] = await Promise.all([api('/api/configs'), api('/api/reports')]);
  const slots = $('#config-list');
  slots.replaceChildren(...versions.map((entry, index) => {
    const label = el('label', 'check');
    const choice = el('input');
    choice.type = 'checkbox';
    choice.name = 'config';
    choice.value = entry.id;
    choice.checked = index === 0;
    label.append(choice, '#' + entry.id + ' · ' + entry.config.scanner + ' · ' + entry.config.fps +
      ' FPS · ' + entry.config.delegate.toUpperCase() + ' · ' + entry.videos + ' סרטונים');
    return label;
  }));
  if (!versions.length) slots.append(el('p', 'muted', 'יש להשלים עיבוד של סרטון לפני יצירת דוח.'));
  const list = $('#report-list');
  list.replaceChildren(...saved.map(item => row('דוח ' + item.id + ' · ' + translate(item.split),
    item.created + ' UTC · IoU ' + item.iou_threshold, async () => drawReport(await api('/api/report/' + item.id)))));
  if (!saved.length) list.append(blank('אין דוחות שמורים'));
}

function drawReport(report) {
  const panel = $('#report-result');
  panel.hidden = false;
  const header = el('div', 'panel-heading');
  header.append(el('h2', '', 'דוח ' + report.id + ' · ' + translate(report.split)),
    link('פתיחת JSON', '/api/report/' + report.id));
  const summary = el('div', 'form-content');
  summary.append(el('p', 'muted', report.reviewed_windows + ' חלונות שנבדקו · ' +
    report.athletes + ' מתאמנים · ' + time(report.coverage_seconds) + ' שנ׳ ייחוס · ' +
    report.excluded_windows.length + ' חלונות ללא ריצה תואמת'));
  if (!report.reviewed_windows) summary.append(el('p', '', 'אין חלונות ייחוס סגורים עם עיבוד תואם במאגר שנבחר.'));
  panel.replaceChildren(header, summary);
  for (const [id, version] of Object.entries(report.versions)) {
    const section = el('section', 'report-part');
    section.append(el('h3', '', 'תצורה #' + id + ' · ' + version.configuration.scanner));
    const values = el('div', 'report-grid');
    const cards = [
      ['דיוק איתור ניסיונות', pct(version.attempt_precision)], ['כיסוי ניסיונות', pct(version.attempt_recall)],
      ['ניסיונות מכוסים בהצעות סקירה', pct(version.review?.reference_capture)],
      ['דיוק משפחה בזיהויים', pct(version.family_precision)],
      ['דיוק כיוון בהצעות חופפות', pct(version.family_hint_accuracy_on_matches)],
      ['דיוק וריאציה בניסיונות חופפים', pct(version.variant_accuracy_on_matches)],
      ['דיוק סיווג לתרגיל', pct(version.exercise_precision ?? version.variant_precision)], ['כיסוי סיווג לתרגיל', pct(version.exercise_recall ?? version.variant_recall)],
      ['זיהויים שגויים', version.counts.false_positive || 0], ['פספוסים', version.counts.missed || 0],
    ];
    for (const [caption, value] of cards) {
      const metric = el('div', '', caption);
      metric.append(el('strong', 'number', value));
      values.append(metric);
    }
    section.append(values);
    const engines = version.app_engines;
    const sources = [['מדידות הסורק', version.measurements], ...(engines
      ? [['מנועי האפליקציה · ' + engines.measured_holds + '/' + engines.reference_attempts + ' החזקות נמדדו', engines.measurements]]
      : [])];
    for (const [caption, metrics] of sources) {
      section.append(el('h3', '', caption));
      const entries = Object.entries(metrics);
      if (!entries.length) section.append(el('p', 'muted', 'אין מדידות עם ערכי ייחוס תואמים.'));
      for (const [measurement, stats] of entries) {
        section.append(el('p', '', measurement + ' · MAE ' + stats.mae + ' · הטיה ' + stats.bias + ' · ' + stats.pairs + ' מדידות'));
      }
    }
    const failures = el('details', 'details-box');
    failures.append(el('summary', '', 'מקרי כשל (' + version.failures.length + ')'));
    for (const failure of version.failures.slice(0, 100)) {
      const start = failure.reference?.start ?? failure.prediction?.start;
      const end = failure.reference?.end ?? failure.prediction?.end;
      const line = el('p');
      line.append(link(translate(failure.kind) + ' · ' + time(start) + '–' + time(end) + ' שנ׳',
        '#reference/' + failure.video));
      if (failure.reference?.exercise) line.append(' · ייחוס: ' + exerciseName(failure.reference.exercise));
      if (failure.prediction?.exercise) line.append(' · זיהוי: ' + exerciseName(failure.prediction.exercise));
      failures.append(line);
    }
    if (version.failures.length > 100) failures.append(el('p', 'muted', 'כל המקרים זמינים ב־JSON.'));
    section.append(failures);
    panel.append(section);
  }
}

$('#report-form').addEventListener('submit', safely(async event => {
  const form = event.currentTarget;
  const submit = $('button', form);
  const value = new FormData(form);
  submit.disabled = true;
  notice('הדוח מחושב על חלונות הייחוס שנבחרו…');
  try {
    const report = await api('/api/report', 'POST', {configs: value.getAll('config').map(Number),
      split: value.get('split'), threshold: Number(value.get('threshold')), app: value.has('app')});
    drawReport(report);
    await reports();
    notice('דוח ההערכה נשמר.');
  } finally {
    submit.disabled = false;
  }
}));

async function navigate() {
  notice('');
  const [path, arg] = (location.hash.slice(1) || 'clips').split('/');
  const section = Object.hasOwn(names, path) ? path : 'clips';
  state.page = section;
  if (section !== 'clips') clipLifecycle?.abort();
  for (const page of document.querySelectorAll('.page')) page.hidden = page.id !== section;
  for (const item of document.querySelectorAll('.sidebar nav a')) {
    if (item.hash === '#' + section) item.setAttribute('aria-current', 'page');
    else item.removeAttribute('aria-current');
  }
  $('#page-title').textContent = names[section][0];
  $('#page-subtitle').textContent = names[section][1];
  if (section === 'jobs') await Promise.all([jobs(), downloadQueue()]);
  else if (section === 'clips') {
    $('#clip-detail').replaceChildren(blank('בחרו קליפ לסקירה', 'הנגן, הסיווג וגבולות הניסיון יופיעו כאן.'));
    if (state.selected) await showClip(state.selected, true);
    else await clips();
  } else if (section === 'catalog') {
    await catalog();
    catalogTable();
  } else if (section === 'reference') {
    $('#source-detail').replaceChildren(blank('בחרו סרטון מקור', 'פתחו חלון ייחוס או הוסיפו ידנית ניסיון שפספס הסורק.'));
    if (arg) await sourceDetails(arg);
    else { state.source = null; await videos(); }
  } else await reports();
}

for (const key of ['family','exercise','state','evidence']) {
  $('#filter-' + key).addEventListener('change', safely(async () => {
    state.clips = 0;
    if (key === 'family') filterExercises();
    await clips();
  }));
}
$('#video-search').addEventListener('input', safely(async () => { state.videos = 0; await videos(); }));
window.addEventListener('hashchange', safely(navigate));
await safely(async () => { await Promise.all([catalog(), stats()]); await navigate(); })();
setInterval(safely(async () => {
  await stats();
  if (state.page === 'jobs') await Promise.all([jobs(), downloadQueue()]);
  else if (state.page === 'clips' && !document.activeElement?.closest('#clip-list,.pager')) await clips();
}), 3500);
