/* DOM, Chicago time, and shared constants for the Lead Funnel app. */
(function () {
  const TZ = () => window.LF_CONFIG.TIMEZONE;

  function h(sel, attrs, ...kids) {
    const m = sel.match(/^([a-z0-9]*)((?:[.#][\w-]+)*)$/i);
    const el = document.createElement(m[1] || 'div');
    (m[2].match(/[.#][\w-]+/g) || []).forEach((t) => { if (t[0] === '.') el.classList.add(t.slice(1)); else el.id = t.slice(1); });
    if (attrs && (typeof attrs !== 'object' || attrs.nodeType || Array.isArray(attrs))) { kids.unshift(attrs); attrs = null; }
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'dataset') Object.assign(el.dataset, v);
      else if (k === 'class') v.split(' ').filter(Boolean).forEach((c) => el.classList.add(c));
      else if (k === 'value') el.value = v;
      else if (k === 'checked' || k === 'disabled' || k === 'selected' || k === 'hidden') { if (v) el[k] = true; }
      else el.setAttribute(k, v === true ? '' : v);
    }
    const add = (k) => { if (k == null || k === false) return; if (Array.isArray(k)) k.forEach(add); else el.append(k.nodeType ? k : document.createTextNode(String(k))); };
    kids.forEach(add);
    return el;
  }

  function chicagoParts(date) {
    const f = new Intl.DateTimeFormat('en-US', {
      timeZone: TZ(), year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
    });
    const p = {};
    for (const { type, value } of f.formatToParts(date)) p[type] = value;
    return p;
  }

  function todayYMD() {
    const p = chicagoParts(new Date());
    return `${p.year}-${p.month}-${p.day}`;
  }

  function ymd(date) {
    const p = chicagoParts(new Date(date));
    return `${p.year}-${p.month}-${p.day}`;
  }

  function fromChicagoLocal(s) {
    if (!s) return null;
    const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(s);
    if (!m) return null;
    const Y = +m[1], Mo = +m[2], D = +m[3], H = +m[4], Mi = +m[5];
    let utc = Date.UTC(Y, Mo - 1, D, H, Mi);
    for (let i = 0; i < 3; i++) {
      const p = chicagoParts(new Date(utc));
      const got = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute);
      utc += Date.UTC(Y, Mo - 1, D, H, Mi) - got;
    }
    return new Date(utc).toISOString();
  }

  function toChicagoLocal(iso) {
    if (!iso) return '';
    const p = chicagoParts(new Date(iso));
    return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
  }

  function fmtDate(isoOrDay, opts) {
    if (!isoOrDay) return '';
    const d = /^\d{4}-\d{2}-\d{2}$/.test(isoOrDay)
      ? fromChicagoLocal(isoOrDay + 'T12:00')
      : isoOrDay;
    return new Intl.DateTimeFormat('en-US', Object.assign({
      timeZone: TZ(), month: 'short', day: 'numeric', year: 'numeric',
    }, opts)).format(new Date(d));
  }

  function fmtDateTime(iso, opts) {
    if (!iso) return '';
    return new Intl.DateTimeFormat('en-US', Object.assign({
      timeZone: TZ(), month: 'short', day: 'numeric', year: 'numeric',
      hour: 'numeric', minute: '2-digit',
    }, opts)).format(new Date(iso)) + ' CT';
  }

  function fmtTime(iso) {
    if (!iso) return '';
    return new Intl.DateTimeFormat('en-US', {
      timeZone: TZ(), hour: 'numeric', minute: '2-digit',
    }).format(new Date(iso));
  }

  function weekdayShort(isoOrDay) {
    const d = /^\d{4}-\d{2}-\d{2}$/.test(isoOrDay)
      ? fromChicagoLocal(isoOrDay + 'T12:00')
      : isoOrDay;
    return new Intl.DateTimeFormat('en-US', { timeZone: TZ(), weekday: 'short' }).format(new Date(d));
  }

  function toast(msg, kind) {
    let box = document.getElementById('toasts');
    if (!box) { box = h('div#toasts', { role: 'status', 'aria-live': 'polite' }); document.body.append(box); }
    const t = h('div.toast' + (kind ? '.' + kind : ''), msg); box.append(t);
    setTimeout(() => t.remove(), kind === 'bad' ? 7000 : 3500);
  }

  const STAGES = [
    { id: 'lead', label: 'Lead' },
    { id: 'contacted_not_scheduled', label: 'Contacted — not scheduled' },
    { id: 'contacted_scheduled', label: 'Contacted — scheduled' },
    { id: 'no_showed', label: 'No Showed' },
    { id: 'showed', label: 'Showed' },
    { id: 'first_class', label: 'First Class' },
    { id: 'second_class', label: 'Second Class' },
    { id: 'signed', label: 'Signed' },
    { id: 'did_not_sign', label: 'Did not sign' },
  ];
  const STAGE_LABEL = Object.fromEntries(STAGES.map((s) => [s.id, s.label]));
  const NEXT_STAGE = {
    lead: 'contacted_not_scheduled',
    contacted_not_scheduled: 'contacted_scheduled',
    contacted_scheduled: 'showed',
    no_showed: 'contacted_not_scheduled',
    showed: 'first_class',
    first_class: 'second_class',
    second_class: 'signed',
  };
  const OUTCOME_STAGES = new Set(['no_showed', 'did_not_sign']);
  const WON_STAGES = new Set(['signed']);
  const PROGRAMS = ['Little Tigers', 'Kids', 'Teens', 'Adults'];
  const SOURCES = ['Website', 'Birthday party', 'Walk-in', 'Referral', 'Facebook', 'Location'];
  const ARCHIVE_REASONS = ['Enrolled', 'Did not sign', 'No-show / no reschedule', 'Stale / no reply', 'Waiting'];
  const REASON_REQUIRED = new Set(['Did not sign', 'No-show / no reschedule']);

  const MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December'];
  function monthLabel(y, m) { return `${MONTHS[m - 1]} ${y}`; }

  function inMonth(iso, y, m) {
    if (!iso) return false;
    const p = chicagoParts(new Date(iso));
    return +p.year === y && +p.month === m;
  }

  function pct(n, d) { return d ? Math.round((n / d) * 100) : 0; }

  window.LF_UI = {
    h, todayYMD, ymd, fromChicagoLocal, toChicagoLocal, fmtDate, fmtDateTime, fmtTime,
    weekdayShort, toast, STAGES, STAGE_LABEL, NEXT_STAGE, OUTCOME_STAGES, WON_STAGES,
    PROGRAMS, SOURCES, ARCHIVE_REASONS, REASON_REQUIRED, monthLabel, inMonth, pct, chicagoParts,
  };
})();
