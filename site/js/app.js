/* Lead Funnel shell, board, scoreboard, archive, and lead detail. */
(function () {
  const { h, todayYMD, ymd, fromChicagoLocal, toChicagoLocal, fmtDate, fmtDateTime, fmtTime,
    weekdayShort, toast, STAGES, STAGE_LABEL, NEXT_STAGE, OUTCOME_STAGES, WON_STAGES,
    PROGRAMS, SOURCES, ARCHIVE_REASONS, REASON_REQUIRED, monthLabel, inMonth, pct } = window.LF_UI;
  const S = window.LF_STORE, A = window.LF_AUTH;
  const root = document.getElementById('app');

  const ui = { view: 'board', search: '', drawerId: null, modal: null, month: null, saving: false, pending: {} };

  function chicagoMonth(d) {
    const p = window.LF_UI.chicagoParts(d || new Date());
    return { y: +p.year, m: +p.month };
  }
  if (!ui.month) ui.month = chicagoMonth();

  function go(view, extra) {
    ui.view = view;
    if (extra && 'drawerId' in extra) ui.drawerId = extra.drawerId;
    if (view !== 'board') ui.drawerId = extra && extra.drawerId || null;
    render();
  }

  function matches(lead, q) {
    if (!q) return true;
    const s = q.toLowerCase();
    return [lead.student_name, lead.parent_name, lead.phone, lead.email, lead.source, lead.program, lead.owner_name]
      .some((v) => (v || '').toLowerCase().includes(s));
  }

  function lastNote(lead) {
    const notes = S.state.notes[lead.id];
    if (notes && notes.length) {
      const n = notes.find((x) => x.kind !== 'system') || notes[0];
      return n.body;
    }
    return '';
  }

  function weekRange() {
    const today = todayYMD();
    const iso = fromChicagoLocal(today + 'T12:00');
    const dt = new Date(iso);
    const dow = new Intl.DateTimeFormat('en-US', { timeZone: window.LF_CONFIG.TIMEZONE, weekday: 'short' }).format(dt);
    const map = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
    const start = new Date(dt.getTime() - (map[dow] || 0) * 86400000);
    const end = new Date(start.getTime() + 6 * 86400000);
    return { start: ymd(start), end: ymd(end) };
  }

  function needsAction(leads) {
    const today = todayYMD();
    const items = [];
    for (const l of leads) {
      if (l.archived) continue;
      if (l.stage === 'no_showed') {
        items.push({ lead: l, why: 'No-show — waiting to reschedule', when: l.follow_up_on && l.follow_up_on <= today ? 'Call today' : 'Reschedule', sort: 1 });
      } else if (l.follow_up_on && l.follow_up_on < today && l.stage !== 'signed') {
        items.push({ lead: l, why: 'Overdue follow-up · ' + fmtDate(l.follow_up_on, { year: undefined }), when: 'Overdue', sort: 0 });
      } else if (l.follow_up_on && l.follow_up_on === today && l.stage !== 'signed') {
        items.push({ lead: l, why: 'Follow-up due today', when: 'Today', sort: 2 });
      } else if (l.scheduled_at && ymd(l.scheduled_at) === today && (l.stage === 'contacted_scheduled' || l.stage === 'first_class' || l.stage === 'second_class')) {
        const kind = l.scheduled_kind === 'first_class' ? 'First class' : l.scheduled_kind === 'second_class' ? 'Second class' : 'Intro';
        items.push({ lead: l, why: kind + ' today · ' + fmtTime(l.scheduled_at), when: fmtTime(l.scheduled_at), sort: 3 });
      }
    }
    items.sort((a, b) => a.sort - b.sort || (a.lead.student_name || '').localeCompare(b.lead.student_name));
    return items;
  }

  function expectedToday(leads) {
    const today = todayYMD();
    return leads.filter((l) => !l.archived && l.scheduled_at && ymd(l.scheduled_at) === today
      && ['contacted_scheduled', 'showed', 'first_class', 'second_class'].includes(l.stage))
      .sort((a, b) => a.scheduled_at.localeCompare(b.scheduled_at))
      .map((l) => {
        const kind = l.scheduled_kind === 'first_class' ? 'First class' : l.scheduled_kind === 'second_class' ? 'Second class' : (l.scheduled_kind === 'trial' ? 'Trial' : 'Intro');
        return { lead: l, why: kind, when: fmtTime(l.scheduled_at) };
      });
  }

  function errMsg(e) {
    const m = (e && e.message) || String(e || 'Something went wrong');
    if (/reason is required/i.test(m)) return m;
    if (/does not sign/i.test(m)) return 'A reason is required when a family does not sign.';
    if (/row-level security|42501|permission/i.test(m)) return 'You do not have access to that school.';
    return m;
  }

  async function save(fn, okMsg) {
    if (ui.saving) return;
    ui.saving = true;
    try {
      await fn();
      if (okMsg) toast(okMsg);
      render();
      return true;
    } catch (e) {
      toast(errMsg(e), 'bad');
      render();
      return false;
    } finally { ui.saving = false; }
  }

  /* ---------- shell ---------- */
  function topbar() {
    const schools = S.state.schools;
    const switcher = h('div.switch#school-switch', { role: 'group', 'aria-label': 'School' },
      schools.map((sc) => h('button', {
        type: 'button',
        class: sc === S.state.school ? 'on' : '',
        'data-school': sc,
        onclick: () => save(() => S.setSchool(sc)),
      }, sc)));
    return h('header.topbar',
      h('div.brand',
        h('img', { src: 'assets/logo.png', alt: '' }),
        h('div', h('strong', 'Lead Funnel'), h('small', 'World Class Tae Kwon Do'))),
      h('div.top-right',
        switcher,
        h('button.btn.primary.small#add-lead-btn', { type: 'button', onclick: () => openAdd() }, 'Add lead'),
        h('button.btn.ghost-light.small', { type: 'button', onclick: () => A.signOut() }, 'Sign out')));
  }

  function tabs() {
    const t = (id, label) => h('button.tab' + (ui.view === id ? '.on' : ''), {
      type: 'button', 'data-view': id, onclick: () => { ui.search = ''; go(id); },
    }, label);
    const due = followupDueCount();
    const fu = h('button.tab' + (ui.view === 'followup' ? '.on' : ''), {
      type: 'button', 'data-view': 'followup', onclick: () => { ui.search = ''; go('followup'); },
    }, 'Future Follow Up', due ? h('span.badge#followup-badge', { title: due + ' due or overdue this week' }, String(due)) : null);
    return h('nav.tabs', t('board', 'Board'), fu, t('scoreboard', 'Scoreboard'), t('archive', 'Archive'));
  }

  /* ---------- board ---------- */
  function renderLists() {
    const leads = S.active();
    const need = needsAction(leads);
    const exp = expectedToday(leads);
    const row = (it) => h('button.item', {
      type: 'button', 'data-lead': it.lead.id,
      onclick: () => openDrawer(it.lead.id),
    }, h('div', h('div.who', it.lead.student_name), h('div.why', it.why)), h('div.when', it.when));
    return h('div.lists',
      h('section.panel.action#needs-action',
        h('h3', 'Needs action today'),
        need.length ? need.map(row) : h('p.empty', 'Nothing waiting on the desk today.')),
      h('section.panel.expect#expected-today',
        h('h3', 'Expected today'),
        exp.length ? exp.map(row) : h('p.empty', 'No intros or classes scheduled today.')));
  }

  function cardEl(lead, selected) {
    const today = todayYMD();
    let follow = null;
    if (lead.follow_up_on && !['signed', 'did_not_sign'].includes(lead.stage)) {
      const overdue = lead.follow_up_on < today;
      const due = lead.follow_up_on <= today;
      follow = h('div.follow', due ? (overdue ? 'Follow-up overdue' : 'Follow up today') : 'Follow up ' + weekdayShort(lead.follow_up_on) + ' ' + fmtDate(lead.follow_up_on, { year: undefined }));
    }
    if (lead.scheduled_at && ['contacted_scheduled', 'first_class', 'second_class'].includes(lead.stage)) {
      const kind = lead.scheduled_kind === 'first_class' ? 'First class' : lead.scheduled_kind === 'second_class' ? 'Second class' : 'Intro';
      follow = h('div.follow.ok', kind + ' ' + weekdayShort(lead.scheduled_at) + ' ' + fmtTime(lead.scheduled_at));
    }
    const snippet = lastNote(lead);
    const card = h('button.card' + (selected ? '.selected' : '') + (ui.pending[lead.id] ? '.pending' : ''), {
      type: 'button', 'data-lead': lead.id, 'data-stage': lead.stage,
      title: 'Drag to move · click to open',
      'aria-label': lead.student_name + ', ' + (STAGE_LABEL[lead.stage] || lead.stage) + '. Open to edit or change stage.',
      onclick: () => { if (window.LF_DRAG.justDropped()) return; openDrawer(lead.id); },
    },
      h('h3', lead.student_name),
      lead.parent_name ? h('div.parent', lead.parent_name) : null,
      h('div.meta',
        lead.program ? h('span.chip', lead.program) : null,
        lead.source ? h('span.chip.source', lead.source) : null,
        lead.owner_name ? h('span.chip.owner', lead.owner_name) : null),
      snippet ? h('div.note', snippet) : null,
      follow);
    window.LF_DRAG.attach(card, lead.id, lead.stage, {
      onDrop: onCardDrop,
      onEnd: () => { if (renderDeferred) setTimeout(render, 0); },
      needsReason: (stage) => stage === 'did_not_sign',
    });
    return card;
  }

  /* ---------- grab and drop ---------- */
  // Any stage is a valid drop (next, skip ahead, or back). Did not sign still asks for a reason first;
  // everything else saves the moment the card lands, then persists through the same moveStage API.
  function dropExtras(lead, stage) {
    const extras = {};
    if (stage === 'first_class') extras.scheduled_kind = 'first_class';
    if (stage === 'second_class') extras.scheduled_kind = 'second_class';
    if (stage === 'no_showed' && !lead.follow_up_on) extras.follow_up_on = todayYMD();
    return extras;
  }

  function dropToast(lead, stage) {
    const label = STAGE_LABEL[stage];
    if (stage === 'no_showed') return 'Moved ' + lead.student_name + ' to No Showed. Open the card to add a note or bounce them back with a reschedule date.';
    if (stage === 'signed') return lead.student_name + ' signed. Membership stays in Spark; archive the card after enrollment.';
    if ((stage === 'contacted_scheduled' || stage === 'first_class' || stage === 'second_class') && !lead.scheduled_at) {
      return 'Moved ' + lead.student_name + ' to ' + label + '. Open the card to add the date and time.';
    }
    return 'Moved ' + lead.student_name + ' to ' + label;
  }

  async function onCardDrop(id, stage) {
    const lead = S.lead(id);
    if (!lead || lead.archived || stage === lead.stage || !STAGE_LABEL[stage]) return;
    if (ui.pending[id]) { toast('Still saving the last move for ' + lead.student_name + '.', 'bad'); return; }
    if (stage === 'did_not_sign') { openDidNotSign(lead); return; } // cancel leaves the card where it was
    const before = Object.assign({}, lead);
    const extras = dropExtras(lead, stage);
    Object.assign(lead, { stage }, extras); // optimistic
    ui.pending[id] = true;
    render();
    try {
      await S.moveStage(id, stage, extras);
      delete S.state.notes[id]; // the server adds a "Moved from … to …" history note
      delete ui.pending[id];
      toast(dropToast(before, stage));
    } catch (e) {
      const i = S.state.leads.findIndex((l) => l.id === id);
      if (i >= 0) S.state.leads[i] = before; // roll back
      delete ui.pending[id];
      toast('Could not move ' + before.student_name + ': ' + errMsg(e) + ' The card is back in ' + STAGE_LABEL[before.stage] + '.', 'bad');
    }
    render();
  }

  function renderBoard() {
    const q = ui.search.trim();
    const leads = S.active().filter((l) => matches(l, q));
    const week = weekRange();
    const open = S.active().length;
    const scheduledWeek = S.active().filter((l) => l.scheduled_at && ymd(l.scheduled_at) >= week.start && ymd(l.scheduled_at) <= week.end).length;
    const follow = needsAction(S.active()).length;
    const signedWeek = S.state.leads.filter((l) => l.ever_signed && l.updated_at && ymd(l.updated_at) >= week.start && ymd(l.updated_at) <= week.end).length;
    const cols = STAGES.map((st) => {
      const items = leads.filter((l) => l.stage === st.id);
      const cls = 'col' + (OUTCOME_STAGES.has(st.id) ? ' outcome' : '') + (WON_STAGES.has(st.id) ? ' won' : '');
      return h('section.' + cls.split(' ').join('.'), { 'data-stage': st.id },
        h('div.col-head', h('h2', st.label), h('span.count', String(items.length))),
        h('div.drop-label', { 'aria-hidden': 'true' }, st.id === 'did_not_sign' ? 'Drop · reason required' : 'Drop here'),
        items.map((l) => cardEl(l, l.id === ui.drawerId)));
    });
    const search = h('input.search#board-search', {
      type: 'search', placeholder: 'Search name, parent, or phone', value: ui.search,
      oninput: (e) => { ui.search = e.target.value; render(); },
    });
    return h('div#page',
      renderLists(),
      h('div.toolbar',
        h('div.stats',
          h('span', h('b', String(open)), ' open'),
          S.parked().length ? h('span#parked-count', h('b', String(S.parked().length)), ' in Future Follow Up') : null,
          h('span', h('b', String(scheduledWeek)), ' scheduled this week'),
          h('span', h('b', String(follow)), ' need a follow-up'),
          h('span', h('b', String(signedWeek)), ' signed this week')),
        h('div.board-tools',
          h('span.drag-hint#drag-hint', 'Grab a card and drop it on any stage'),
          search)),
      h('div.board-wrap', h('div.board#lead-board', cols)));
  }

  /* ---------- drawer / modals ---------- */
  async function openDrawer(id) {
    ui.drawerId = id;
    const l0 = S.lead(id);
    ui.view = (l0 && !l0.archived && l0.followup_funnel_id) ? 'followup' : 'board';
    try { await S.loadNotes(id); } catch (e) { toast(errMsg(e), 'bad'); }
    render();
  }

  function closeOverlays() {
    ui.drawerId = null;
    ui.modal = null;
    render();
  }

  function openAdd() { ui.modal = { type: 'add' }; render(); document.getElementById('add-student')?.focus(); }

  function reasonClass(r) {
    if (/enrolled/i.test(r)) return 'signed';
    if (/did not sign/i.test(r)) return 'nosign';
    if (/stale|waiting/i.test(r)) return 'stale';
    return '';
  }

  function drawer(lead) {
    const notes = S.state.notes[lead.id] || [];
    const next = NEXT_STAGE[lead.stage];
    const staffOpts = [h('option', { value: '' }, 'Unassigned')]
      .concat(S.state.staff.map((s) => h('option', { value: s.id, selected: lead.owner_id === s.id }, s.display_name)));
    if (lead.owner_name && !lead.owner_id) {
      staffOpts.push(h('option', { value: 'custom:' + lead.owner_name, selected: true }, lead.owner_name));
    }
    const parked = !lead.archived && !!lead.followup_funnel_id;
    const stageSel = h('select#lead-stage', { value: lead.stage, disabled: parked, onchange: (e) => onStageChange(lead, e.target.value) },
      STAGES.map((s) => h('option', { value: s.id, selected: s.id === lead.stage }, s.label)));
    const follow = h('input#lead-follow', { type: 'date', value: lead.follow_up_on || '' });
    const sched = h('input#lead-sched', { type: 'datetime-local', value: toChicagoLocal(lead.scheduled_at) });
    const kind = h('select#lead-kind',
      ['', 'intro', 'trial', 'first_class', 'second_class', 'class'].map((k) =>
        h('option', { value: k, selected: (lead.scheduled_kind || '') === k }, k ? k.replace('_', ' ') : '—')));
    const owner = h('select#lead-owner', staffOpts);
    const program = combo('lead-program', PROGRAMS, lead.program);
    const source = combo('lead-source', SOURCES, lead.source);
    const phone = h('input#lead-phone', { type: 'tel', value: lead.phone || '' });
    const email = h('input#lead-email', { type: 'email', value: lead.email || '' });
    const student = h('input#lead-student', { value: lead.student_name || '', placeholder: 'Student name', required: true });
    const parent = h('input#lead-parent', { value: lead.parent_name || '' });
    const composer = h('textarea.composer#lead-note', { placeholder: 'Add a note…' });
    const actions = [];
    if (parked) {
      actions.push(h('button.btn.primary.small#reactivate-btn', { type: 'button', onclick: () => reactivate(lead) }, 'Reactivate'));
      actions.push(h('button.btn.small#edit-followup-btn', { type: 'button', onclick: () => openPark(lead) }, 'Edit follow-up'));
    } else if (!lead.archived) {
      actions.push(h('button.btn.small#park-btn', { type: 'button', onclick: () => openPark(lead) }, 'Future follow up'));
    }
    if (next && !parked) actions.push(h('button.btn.primary.small#move-next', { type: 'button', onclick: () => onStageChange(lead, next) }, 'Move to ' + STAGE_LABEL[next]));
    if (!parked && (lead.stage === 'contacted_scheduled' || lead.stage === 'showed')) {
      actions.push(h('button.btn.danger.small#mark-noshow', { type: 'button', onclick: () => openNoshow(lead) }, 'Mark no-show'));
    }
    if (!parked && (lead.stage === 'no_showed' || lead.stage === 'contacted_not_scheduled')) {
      actions.push(h('button.btn.small#reschedule-btn', { type: 'button', onclick: () => openReschedule(lead) }, 'Reschedule'));
    }
    if (!lead.archived) actions.push(h('button.btn.quiet.small#archive-btn', { type: 'button', onclick: () => openArchive(lead) }, 'Archive'));
    else actions.push(h('button.btn.small#restore-btn', { type: 'button', onclick: () => save(() => S.restore(lead.id), 'Restored to the board') }, 'Restore'));
    actions.push(h('button.btn.small#save-lead', { type: 'button', onclick: () => saveDetails(lead, { composer, student, parent, phone, email, program, source, owner, follow, sched, kind }) }, 'Save details'));
    actions.push(h('button.btn.ghost.small#close-drawer', { type: 'button', onclick: async () => {
      // never lose a note that was typed but not yet saved
      const t = composer.value.trim();
      if (t) { const ok = await save(async () => { await S.addNote(lead.id, t); composer.value = ''; }, 'Note saved'); if (!ok) return; }
      closeOverlays();
    } }, 'Close'));

    return h('aside.drawer#lead-drawer', { role: 'dialog', 'aria-label': lead.student_name },
      h('div.drawer-body#drawer-body',
      h('div.drawer-head',
        h('div.kicker', (lead.school || '') + (lead.is_demo ? ' · sample lead' : '')),
        h('h2', lead.student_name),
        h('div.sub', [lead.parent_name, lead.program].filter(Boolean).join(' · ')),
        h('div.stage-pill', STAGE_LABEL[lead.stage] || lead.stage),
        parked ? followupBanner(lead) : null,
        lead.archived ? h('div.muted.small', 'Archived · ' + (lead.archive_reason || '') + (lead.archive_detail ? ' — ' + lead.archive_detail : '')) : null),
      h('div.facts',
        h('div', h('label', 'Student name'), student),
        h('div', h('label', 'Parent / guardian'), parent),
        h('div', h('label', 'Program'), program),
        h('div', h('label', 'Phone'), phone),
        h('div', h('label', 'Email'), email),
        h('div', h('label', 'Source'), source),
        h('div', h('label', 'Staff owner'), owner),
        h('div', h('label', 'Stage'), stageSel),
        h('div', h('label', 'Next follow-up'), follow),
        h('div', h('label', 'Intro / class'), sched),
        h('div', h('label', 'Visit type'), kind)),
      h('div.notes',
        h('h3', 'Notes'),
        notes.length ? notes.map((n) => h('div.entry' + (n.kind === 'system' ? '.system' : ''),
          h('div.when', fmtDateTime(n.created_at) + (n.created_by_name ? ' · ' + n.created_by_name : '')),
          h('div', n.body))) : h('p.muted', 'No notes yet.'),
        composer,
        h('div', { style: 'margin-top:8px' }, h('button.btn.small#add-note-btn', {
          type: 'button',
          onclick: () => {
            const t = composer.value.trim();
            if (!t) return;
            save(async () => { await S.addNote(lead.id, t); composer.value = ''; }, 'Note saved');
          },
        }, 'Add note')))),
      h('div.actions.drawer-foot#drawer-actions', actions));
  }

  function combo(id, options, value) {
    const wrap = h('div', { style: 'display:grid;gap:6px' });
    const known = options.includes(value);
    const sel = h('select#' + id, {
      onchange: () => {
        const other = wrap.querySelector('.other');
        if (sel.value === '__other') { if (other) other.hidden = false; else {} }
        else if (other) other.hidden = true;
      },
    },
      h('option', { value: '' }, '—'),
      options.map((o) => h('option', { value: o, selected: o === value }, o)),
      h('option', { value: '__other', selected: value && !known }, 'Other…'));
    const other = h('input.other#' + id + '-other', { hidden: !value || known, value: known ? '' : (value || ''), placeholder: 'Type a source or program' });
    wrap.append(sel, other);
    wrap.getValue = () => sel.value === '__other' ? other.value.trim() : sel.value;
    return wrap;
  }

  async function saveDetails(lead, fields) {
    const ownerVal = fields.owner.value;
    const newStudent = fields.student.value.trim();
    if (!newStudent) { toast('Student name can\u2019t be empty.'); fields.student.focus(); return; }
    const patch = {
      student_name: newStudent,
      parent_name: fields.parent.value.trim(),
      phone: fields.phone.value.trim(),
      email: fields.email.value.trim(),
      program: fields.program.getValue ? fields.program.getValue() : fields.program.value,
      source: fields.source.getValue ? fields.source.getValue() : fields.source.value,
      follow_up_on: fields.follow.value || null,
      scheduled_at: fields.sched.value ? fromChicagoLocal(fields.sched.value) : null,
      scheduled_kind: fields.kind.value || '',
    };
    if (ownerVal.startsWith('custom:')) { patch.owner_id = null; patch.owner_name = ownerVal.slice(7); }
    else if (ownerVal) { patch.owner_id = ownerVal; }
    else { patch.owner_id = null; patch.owner_name = ''; }
    const oldStudent = lead.student_name, oldParent = lead.parent_name || '';
    const pendingNote = fields.composer ? fields.composer.value.trim() : '';
    await save(async () => {
      await S.updateLead(lead.id, patch);
      if (pendingNote) { await S.addNote(lead.id, pendingNote); fields.composer.value = ''; }
      const parts = [];
      if (oldStudent !== patch.student_name) parts.push('Student name changed from \u201c' + oldStudent + '\u201d to \u201c' + patch.student_name + '\u201d');
      if (oldParent !== patch.parent_name && oldParent) parts.push('Parent name changed from \u201c' + oldParent + '\u201d to \u201c' + patch.parent_name + '\u201d');
      if (parts.length) await S.addNote(lead.id, parts.join('. ') + '.', 'system');
    }, 'Saved');
  }

  function onStageChange(lead, stage) {
    if (stage === lead.stage) return;
    if (stage === 'did_not_sign') { openDidNotSign(lead); return; }
    if (stage === 'contacted_scheduled' && !lead.scheduled_at) { openReschedule(lead, { toStage: 'contacted_scheduled' }); return; }
    if ((stage === 'first_class' || stage === 'second_class') && !lead.scheduled_at) {
      openReschedule(lead, { toStage: stage, kind: stage });
      return;
    }
    const extras = {};
    if (stage === 'first_class') extras.scheduled_kind = 'first_class';
    if (stage === 'second_class') extras.scheduled_kind = 'second_class';
    save(() => S.moveStage(lead.id, stage, extras), 'Moved to ' + STAGE_LABEL[stage]);
  }

  function openNoshow(lead) {
    ui.modal = { type: 'noshow', leadId: lead.id };
    render();
  }
  function openReschedule(lead, opts) {
    ui.modal = Object.assign({ type: 'reschedule', leadId: lead.id, toStage: 'contacted_scheduled', kind: 'intro' }, opts || {});
    render();
  }
  function openArchive(lead) {
    const preset = lead.stage === 'signed' ? 'Enrolled'
      : lead.stage === 'did_not_sign' ? 'Did not sign'
      : lead.stage === 'no_showed' ? 'No-show / no reschedule'
      : '';
    ui.modal = { type: 'reason', leadId: lead.id, mode: 'archive', title: 'Archive this lead', hint: 'Archived families leave the active board but stay searchable.', preset };
    render();
  }
  function openDidNotSign(lead) {
    ui.modal = { type: 'reason', leadId: lead.id, mode: 'did_not_sign', title: 'Did not sign', hint: 'A reason is required when a family does not sign.', preset: 'Did not sign' };
    render();
  }

  function modalRoot() {
    if (!ui.modal) return null;
    if (ui.modal.type === 'add') return addModal();
    if (ui.modal.type === 'noshow') return noshowModal();
    if (ui.modal.type === 'reschedule') return rescheduleModal();
    if (ui.modal.type === 'reason') return reasonModal();
    if (ui.modal.type === 'park') return parkModal();
    if (ui.modal.type === 'funnel') return funnelModal();
    return null;
  }

  function addModal() {
    const student = h('input#add-student', { required: true, placeholder: 'Student name' });
    const parent = h('input#add-parent', { placeholder: 'Parent name' });
    const phone = h('input#add-phone', { type: 'tel', placeholder: '(205) 555-0100' });
    const email = h('input#add-email', { type: 'email', placeholder: 'name@email.com' });
    const program = combo('add-program', PROGRAMS, 'Kids');
    const source = combo('add-source', SOURCES, 'Website');
    const staffOpts = [h('option', { value: '' }, 'Unassigned')].concat(S.state.staff.map((s) => h('option', { value: s.id }, s.display_name)));
    const owner = h('select#add-owner', staffOpts);
    const note = h('textarea#add-note', { placeholder: 'How they found you, best times, anything the desk should know' });
    const err = h('p.error#add-error', '');
    async function submit() {
      err.textContent = '';
      try {
        const ownerVal = owner.value;
        const row = await S.addLead({
          student_name: student.value, parent_name: parent.value, phone: phone.value, email: email.value,
          program: program.getValue(), source: source.getValue(),
          owner_id: ownerVal || null, note: note.value,
        });
        ui.modal = null;
        toast('Lead added');
        await openDrawer(row.id);
      } catch (e) { err.textContent = errMsg(e); }
    }
    return h('div.modal#add-modal',
      h('h2', 'Add a lead'),
      h('p.hint', 'Starts in the Lead column at ' + S.state.school + '.'),
      h('div.fields',
        h('div.field', h('label', 'Student'), student),
        h('div.field', h('label', 'Parent / guardian'), parent),
        h('div.field', h('label', 'Phone'), phone),
        h('div.field', h('label', 'Email'), email),
        h('div.field', h('label', 'Program'), program),
        h('div.field', h('label', 'Source'), source),
        h('div.field.wide', h('label', 'Staff owner'), owner),
        h('div.field.wide', h('label', 'First note'), note)),
      err,
      h('div.actions',
        h('button.btn.ghost', { type: 'button', onclick: () => { ui.modal = null; render(); } }, 'Cancel'),
        h('button.btn.primary#save-lead-btn', { type: 'button', onclick: submit }, 'Save lead')));
  }

  function noshowModal() {
    const lead = S.lead(ui.modal.leadId);
    const note = h('textarea#noshow-note', { placeholder: 'What happened, and when you will try again' });
    const when = h('input#noshow-date', { type: 'date', value: todayYMD() });
    const err = h('p.error', '');
    return h('div.modal#noshow-modal',
      h('h2', 'Mark no-show'),
      h('p.hint', (lead && lead.student_name) + ' usually returns to Contacted — not scheduled, with a note and a reschedule date.'),
      h('div.field', h('label', 'Note'), note),
      h('div.field', { style: 'margin-top:10px' }, h('label', 'Reschedule / follow-up date'), when),
      err,
      h('div.choices',
        h('button.choice#noshow-bounce', { type: 'button', onclick: async () => {
          if (!note.value.trim() || !when.value) { err.textContent = 'Add a note and a reschedule date.'; return; }
          await save(async () => {
            await S.moveStage(lead.id, 'contacted_not_scheduled', { follow_up_on: when.value, scheduled_at: null });
            await S.addNote(lead.id, 'No-show. ' + note.value.trim() + ' Follow up ' + fmtDate(when.value) + '.');
          }, 'Returned to Contacted — not scheduled');
          ui.modal = null;
        } }, h('b', 'Return to Contacted — not scheduled'), h('span', 'Usual path. Keeps a note and a reschedule date.')),
        h('button.choice#noshow-hold', { type: 'button', onclick: async () => {
          await save(async () => {
            await S.moveStage(lead.id, 'no_showed', { follow_up_on: when.value || todayYMD() });
            if (note.value.trim()) await S.addNote(lead.id, 'No-show. ' + note.value.trim());
          }, 'Left in No Showed');
          ui.modal = null;
        } }, h('b', 'Leave in No Showed'), h('span', 'For families not yet rebooked.')),
        h('button.choice#noshow-never', { type: 'button', onclick: () => {
          ui.modal = { type: 'reason', leadId: lead.id, mode: 'never_reschedule', title: 'No-show, never reschedule', hint: 'A reason is required when a family no-shows and never reschedules.', preset: 'No-show / no reschedule' };
          render();
        } }, h('b', 'Never reschedule — archive'), h('span', 'Requires a reason.'))),
      h('div.actions', h('button.btn.ghost', { type: 'button', onclick: () => { ui.modal = null; render(); } }, 'Cancel')));
  }

  function rescheduleModal() {
    const lead = S.lead(ui.modal.leadId);
    const when = h('input#resched-at', { type: 'datetime-local', value: toChicagoLocal(lead && lead.scheduled_at) || (todayYMD() + 'T16:45') });
    const kind = h('select#resched-kind',
      ['intro', 'trial', 'first_class', 'second_class', 'class'].map((k) =>
        h('option', { value: k, selected: (ui.modal.kind || 'intro') === k }, k.replace('_', ' '))));
    const err = h('p.error', '');
    return h('div.modal#reschedule-modal',
      h('h2', 'Reschedule'),
      h('p.hint', 'Books an intro or class and moves the card to Contacted — scheduled, unless you picked a class stage.'),
      h('div.fields',
        h('div.field', h('label', 'Date and time'), when),
        h('div.field', h('label', 'Visit type'), kind)),
      err,
      h('div.actions',
        h('button.btn.ghost', { type: 'button', onclick: () => { ui.modal = null; render(); } }, 'Cancel'),
        h('button.btn.primary#save-reschedule', { type: 'button', onclick: async () => {
          if (!when.value) { err.textContent = 'Pick a date and time.'; return; }
          const stage = ui.modal.toStage || 'contacted_scheduled';
          await save(() => S.moveStage(lead.id, stage, {
            scheduled_at: fromChicagoLocal(when.value),
            scheduled_kind: kind.value,
            follow_up_on: null,
          }), 'Scheduled');
          ui.modal = null;
        } }, 'Save')));
  }

  function reasonModal() {
    const m = ui.modal;
    const lead = S.lead(m.leadId);
    let picked = m.preset || '';
    const detail = h('textarea#reason-detail', { placeholder: m.mode === 'did_not_sign' ? 'Why they did not sign' : 'Optional detail (for example, until January)' });
    const err = h('p.error#reason-error', '');
    const btns = ARCHIVE_REASONS.map((r) => h('button', {
      type: 'button', class: r === picked ? 'on' : '', 'data-reason': r,
      onclick: (e) => {
        picked = r;
        [...e.currentTarget.parentNode.children].forEach((b) => b.classList.toggle('on', b === e.currentTarget));
      },
    }, r));
    async function confirm() {
      err.textContent = '';
      const extra = detail.value.trim();
      const reason = picked || extra;
      if (!reason) { err.textContent = 'Pick or type a reason.'; return; }
      if (REASON_REQUIRED.has(picked) && !picked) { err.textContent = 'A reason is required for this outcome.'; return; }
      try {
        if (m.mode === 'archive' || m.mode === 'never_reschedule') {
          if (m.mode === 'never_reschedule') {
            await S.moveStage(lead.id, 'no_showed', {});
          }
          await S.archive(lead.id, picked || reason, extra);
          toast('Archived');
        } else if (m.mode === 'did_not_sign') {
          await S.moveStage(lead.id, 'did_not_sign', { outcome_reason: extra || picked || reason });
          toast('Moved to Did not sign');
        }
        ui.modal = null;
        render();
      } catch (e) { err.textContent = errMsg(e); }
    }
    return h('div.modal#reason-modal',
      h('h2', m.title),
      h('p.hint', m.hint),
      h('div.reasons#reason-picks', btns),
      h('div.field', h('label', 'Detail'), detail),
      err,
      h('div.actions',
        h('button.btn.ghost', { type: 'button', onclick: () => { ui.modal = null; render(); } }, 'Cancel'),
        h('button.btn.primary#confirm-reason', { type: 'button', onclick: confirm }, 'Save')));
  }


  /* ---------- Future Follow Up ---------- */
  function addMonths(d, n) {
    const [y, m, dd] = d.split('-').map(Number);
    const t = new Date(Date.UTC(y, m - 1 + n, 1));
    const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
    t.setUTCDate(Math.min(dd, last));
    return t.toISOString().slice(0, 10);
  }

  // 'overdue' | 'week' | 'later'
  function dueState(date) {
    const today = todayYMD();
    if (date < today) return 'overdue';
    if (date <= weekRange().end) return 'week';
    return 'later';
  }

  function followupDueCount() {
    return S.parked().filter((l) => l.followup_date && dueState(l.followup_date) !== 'later').length;
  }

  function followupBanner(lead) {
    const f = S.funnel(lead.followup_funnel_id);
    const st = lead.followup_date ? dueState(lead.followup_date) : 'later';
    return h('div.parked-banner#parked-banner',
      h('b', 'Future Follow Up · ' + (f ? f.title : 'Funnel')),
      h('div', 'Follow up ' + (lead.followup_date ? fmtDate(lead.followup_date) : '') + (st === 'overdue' ? ' · overdue' : st === 'week' ? ' · due this week' : '')),
      lead.followup_note ? h('div.muted', lead.followup_note) : null);
  }

  async function logNote(id, text) {
    await S.addNote(id, text, 'system');
    delete S.state.notes[id];
    if (ui.drawerId === id) { try { await S.loadNotes(id); } catch (e) {} }
  }

  function openPark(lead) { ui.modal = { type: 'park', leadId: lead.id }; render(); }
  function openFunnel(funnel) { ui.modal = { type: 'funnel', funnelId: funnel ? funnel.id : null }; render(); }

  async function reactivate(lead) {
    const f = S.funnel(lead.followup_funnel_id);
    const extras = {};
    let stage = lead.stage;
    if (stage === 'signed' || stage === 'did_not_sign') stage = 'lead';
    else if (['contacted_scheduled', 'first_class', 'second_class'].includes(stage) && (!lead.scheduled_at || lead.scheduled_at < new Date().toISOString())) {
      stage = 'contacted_not_scheduled'; extras.scheduled_at = null; extras.scheduled_kind = '';
    }
    if (stage !== lead.stage) extras.stage = stage;
    extras.follow_up_on = todayYMD();
    const ok = await save(async () => {
      await S.unpark(lead.id, extras);
      await logNote(lead.id, 'Reactivated from Future Follow Up (' + (f ? f.title : 'funnel') + ') to ' + STAGE_LABEL[stage] + '.');
    }, lead.student_name + ' is back on the Board in ' + STAGE_LABEL[stage]);
    if (!ok) return;
    ui.view = 'board';
    ui.drawerId = lead.id;
    render();
  }

  function renderFollowup() {
    const q = ui.search.trim();
    const parked = S.parked().filter((l) => matches(l, q));
    const manage = S.state.canManageFollowup;
    const week = weekRange();
    const search = h('input.search#followup-search', {
      type: 'search', placeholder: 'Search name, parent, or phone', value: ui.search,
      oninput: (e) => { ui.search = e.target.value; render(); },
    });
    const leadCard = (l) => {
      const st = dueState(l.followup_date || '9999-12-31');
      const label = st === 'overdue' ? 'Overdue · ' + fmtDate(l.followup_date) : st === 'week' ? 'Due this week · ' + fmtDate(l.followup_date) : 'Follow up ' + fmtDate(l.followup_date);
      return h('div.card.fu-card.' + st, { 'data-lead': l.id, 'data-due': st },
        h('button.fu-open', { type: 'button', onclick: () => openDrawer(l.id), 'aria-label': 'Open ' + l.student_name },
          h('h3', l.student_name),
          l.parent_name ? h('div.parent', l.parent_name) : null,
          h('div.meta',
            l.program ? h('span.chip', l.program) : null,
            h('span.chip.source', STAGE_LABEL[l.stage] || l.stage)),
          h('div.follow.fu-date' + (st === 'later' ? '.ok' : ''), label),
          l.followup_note ? h('div.note', l.followup_note) : null),
        h('div.fu-actions',
          h('button.btn.small.fu-edit', { type: 'button', onclick: () => openPark(l) }, 'Edit'),
          h('button.btn.small.primary.fu-react', { type: 'button', onclick: () => reactivate(l) }, 'Reactivate')));
    };
    const cols = S.state.funnels.map((f) => {
      const items = parked.filter((l) => l.followup_funnel_id === f.id)
        .sort((a, b) => (a.followup_date || '').localeCompare(b.followup_date || '') || (a.student_name || '').localeCompare(b.student_name));
      const all = S.parked().filter((l) => l.followup_funnel_id === f.id).length;
      const due = items.filter((l) => dueState(l.followup_date) !== 'later').length;
      return h('section.col.fu-col', { 'data-funnel': f.id },
        h('div.col-head',
          h('h2', f.title),
          h('span.count', String(items.length))),
        due ? h('div.fu-due', due + ' due or overdue') : null,
        manage ? h('div.fu-manage',
          h('button.btn.quiet.small.fu-rename', { type: 'button', onclick: () => openFunnel(f) }, 'Rename'),
          h('button.btn.quiet.small.fu-delete', {
            type: 'button', disabled: all > 0,
            title: all > 0 ? 'Move the leads out first' : 'Delete this empty funnel',
            onclick: () => { if (confirm('Delete the funnel \u201c' + f.title + '\u201d?')) save(() => S.deleteFunnel(f.id), 'Funnel deleted'); },
          }, 'Delete')) : null,
        items.length ? items.map(leadCard) : h('p.empty', q ? 'No matches.' : 'Nobody here yet.'));
    });
    return h('div#page',
      h('div.page-head',
        h('div',
          h('h2', 'Future follow up'),
          h('p', 'Families who are not ready to sign yet (too young, too busy, wrong season). They leave the Board while parked, keep their full history, and come back with Reactivate on the date you pick.')),
        h('div.board-tools',
          manage ? h('button.btn.primary.small#add-funnel-btn', { type: 'button', onclick: () => openFunnel(null) }, 'Add funnel') : null,
          search)),
      h('div.toolbar', h('div.stats',
        h('span', h('b', String(S.parked().length)), ' parked'),
        h('span', h('b', String(followupDueCount())), ' due or overdue this week'))),
      S.state.funnels.length
        ? h('div.fu-grid#followup-grid', cols)
        : h('div.empty-state', manage ? 'No follow-up funnels yet. Use Add funnel to create one.' : 'No follow-up funnels yet. A head instructor or administrator can add them.'));
  }

  function funnelModal() {
    const f = ui.modal.funnelId ? S.funnel(ui.modal.funnelId) : null;
    const title = h('input#funnel-title', { placeholder: 'For example: Too young', value: f ? f.title : '', maxlength: 60 });
    const err = h('p.error#funnel-error', '');
    return h('div.modal#funnel-modal',
      h('h2', f ? 'Rename funnel' : 'Add a follow-up funnel'),
      h('p.hint', 'Funnels are specific to ' + S.state.school + '.'),
      h('div.field', h('label', 'Title'), title),
      err,
      h('div.actions',
        h('button.btn.ghost', { type: 'button', onclick: () => { ui.modal = null; render(); } }, 'Cancel'),
        h('button.btn.primary#save-funnel', { type: 'button', onclick: async () => {
          err.textContent = '';
          const t = title.value.trim();
          if (!t) { err.textContent = 'A funnel needs a title.'; return; }
          try {
            if (f) await S.renameFunnel(f.id, t); else await S.addFunnel(t);
            ui.modal = null; toast(f ? 'Funnel renamed' : 'Funnel added'); render();
          } catch (e) { err.textContent = errMsg(e); }
        } }, 'Save')));
  }

  function parkModal() {
    const lead = S.lead(ui.modal.leadId);
    if (!lead) return null;
    const editing = !!lead.followup_funnel_id;
    const oldFunnel = editing ? S.funnel(lead.followup_funnel_id) : null;
    const funnel = h('select#park-funnel',
      S.state.funnels.map((f) => h('option', { value: f.id, selected: f.id === lead.followup_funnel_id }, f.title)));
    const date = h('input#park-date', { type: 'date', value: lead.followup_date || '', min: todayYMD() });
    const note = h('textarea#park-note', { placeholder: 'Optional: what the family said, best way to reach them' });
    note.value = lead.followup_note || '';
    const err = h('p.error#park-error', '');
    const quick = [[1, '1 month'], [3, '3 months'], [6, '6 months'], [12, '1 year']].map(([n, label]) =>
      h('button.btn.quiet.small.quick', { type: 'button', 'data-months': String(n), onclick: () => { date.value = addMonths(todayYMD(), n); } }, label));
    return h('div.modal#park-modal',
      h('h2', editing ? 'Edit follow-up' : 'Move to Future Follow Up'),
      h('p.hint', lead.student_name + (editing ? '' : ' leaves the Board while parked. History stays with the lead.')),
      S.state.funnels.length ? h('div.fields',
        h('div.field.wide', h('label', 'Funnel'), funnel),
        h('div.field.wide', h('label', 'Follow-up date'), date, h('div.quick-row', quick)),
        h('div.field.wide', h('label', 'Note (optional)'), note))
        : h('p.error', 'There are no follow-up funnels yet. Ask a head instructor or administrator to add one in the Future Follow Up tab.'),
      err,
      h('div.actions',
        h('button.btn.ghost', { type: 'button', onclick: () => { ui.modal = null; render(); } }, 'Cancel'),
        S.state.funnels.length ? h('button.btn.primary#save-park', { type: 'button', onclick: async () => {
          err.textContent = '';
          if (!funnel.value) { err.textContent = 'Pick a funnel.'; return; }
          if (!date.value) { err.textContent = 'Pick a follow-up date.'; return; }
          const target = S.funnel(funnel.value);
          const wasFunnel = oldFunnel ? oldFunnel.title : '';
          const oldDate = lead.followup_date;
          const oldNote = lead.followup_note || '';
          const nNote = note.value.trim();
          const ok = await save(async () => {
            await S.park(lead.id, funnel.value, date.value, nNote);
            if (!editing) await logNote(lead.id, 'Moved to Future Follow Up \u00b7 ' + target.title + ' \u00b7 follow up ' + fmtDate(date.value) + '.' + (nNote ? ' ' + nNote : ''));
            else {
              const parts = [];
              if (wasFunnel !== target.title) parts.push('funnel changed from \u201c' + wasFunnel + '\u201d to \u201c' + target.title + '\u201d');
              if (oldDate !== date.value) parts.push('follow-up date changed from ' + fmtDate(oldDate) + ' to ' + fmtDate(date.value));
              if (oldNote !== nNote) parts.push('note updated' + (nNote ? ': ' + nNote : ''));
              if (parts.length) await logNote(lead.id, 'Future Follow Up: ' + parts.join('; ') + '.');
            }
          }, editing ? 'Follow-up updated' : lead.student_name + ' moved to Future Follow Up');
          if (ok) {
            ui.modal = null;
            if (!editing) { ui.drawerId = null; ui.view = 'followup'; }
            render();
          }
        } }, editing ? 'Save' : 'Move to follow-up') : null));
  }

  /* ---------- scoreboard ---------- */
  function cohort(y, m) {
    const all = S.state.leads.filter((l) => inMonth(l.inquired_at, y, m));
    const inquiry = all.length;
    const scheduled = all.filter((l) => l.ever_scheduled).length;
    const showed = all.filter((l) => l.ever_showed).length;
    const signed = all.filter((l) => l.ever_signed).length;
    const bySource = {};
    for (const l of all) {
      const key = l.source || 'Unspecified';
      if (!bySource[key]) bySource[key] = { source: key, inquiry: 0, scheduled: 0, showed: 0, signed: 0 };
      bySource[key].inquiry += 1;
      if (l.ever_scheduled) bySource[key].scheduled += 1;
      if (l.ever_showed) bySource[key].showed += 1;
      if (l.ever_signed) bySource[key].signed += 1;
    }
    const sources = Object.values(bySource).sort((a, b) => b.inquiry - a.inquiry || a.source.localeCompare(b.source));
    return { inquiry, scheduled, showed, signed, sources, all };
  }

  function renderScoreboard() {
    const { y, m } = ui.month;
    const c = cohort(y, m);
    const card = (cls, label, num, pctText, sub) =>
      h('div.stat-card.' + cls, h('div.label', label), h('div.num', String(num)), h('div.pct', pctText), h('div.sub', sub));
    const bar = (name, n, ofInquiry, cls) =>
      h('div.bar-row',
        h('div.name', name),
        h('div.track', h('div.fill.' + cls, { style: 'width:' + (c.inquiry ? Math.round(ofInquiry) : 0) + '%' })),
        h('div.vals', h('b', String(n)), ' · ' + (c.inquiry ? Math.round(ofInquiry) : 0) + '% of inquiries'));
    return h('div#page',
      h('div.page-head',
        h('div',
          h('h2', 'Monthly scoreboard'),
          h('p', monthLabel(y, m) + ' inquiries at ' + S.state.school + ', and how far that same group has moved. Each step percentage is of the previous step. Signed also shows the close rate from inquiry.' + (S.parked().length ? ' Leads parked in Future Follow Up stay counted as inquiries here, but they are not in the Board\u2019s open count.' : ''))),
        h('div.month-nav',
          h('button.arrow#prev-month', { type: 'button', onclick: () => { const d = m === 1 ? { y: y - 1, m: 12 } : { y, m: m - 1 }; ui.month = d; render(); } }, '‹'),
          h('div.month#score-month', monthLabel(y, m)),
          h('button.arrow#next-month', { type: 'button', onclick: () => { const d = m === 12 ? { y: y + 1, m: 1 } : { y, m: m + 1 }; ui.month = d; render(); } }, '›'))),
      h('div.funnel-cards',
        card('inquiry', 'Inquiry', c.inquiry, '100%', 'New leads this month'),
        card('scheduled', 'Scheduled', c.scheduled, pct(c.scheduled, c.inquiry) + '%', 'of inquiries'),
        card('showed', 'Showed', c.showed, pct(c.showed, c.scheduled) + '%', 'of scheduled'),
        card('signed', 'Signed', c.signed, pct(c.signed, c.showed) + '%', 'of showed · ' + pct(c.signed, c.inquiry) + '% of inquiries')),
      h('div.funnel-panel',
        h('h3', 'Conversion from inquiry'),
        bar('Inquiry', c.inquiry, 100, 's1'),
        bar('Scheduled', c.scheduled, c.inquiry ? (c.scheduled / c.inquiry) * 100 : 0, 's2'),
        bar('Showed', c.showed, c.inquiry ? (c.showed / c.inquiry) * 100 : 0, 's3'),
        bar('Signed', c.signed, c.inquiry ? (c.signed / c.inquiry) * 100 : 0, 's4')),
      h('div.funnel-panel#source-breakdown',
        h('h3', 'Source breakdown'),
        c.sources.length ? h('table.list',
          h('thead', h('tr', h('th', 'Source'), h('th', 'Inquiry'), h('th', 'Scheduled'), h('th', 'Showed'), h('th', 'Signed'), h('th', 'Close rate'))),
          h('tbody', c.sources.map((s) => h('tr',
            h('td.who', s.source),
            h('td', String(s.inquiry)),
            h('td', s.scheduled + ' · ' + pct(s.scheduled, s.inquiry) + '%'),
            h('td', s.showed + ' · ' + pct(s.showed, s.scheduled) + '%'),
            h('td', String(s.signed)),
            h('td', pct(s.signed, s.inquiry) + '% of inquiries'))))
        ) : h('p.muted', 'No inquiries this month.')));
  }

  /* ---------- archive ---------- */
  function renderArchive() {
    const q = ui.search.trim();
    const rows = S.archived().filter((l) => matches(l, q))
      .sort((a, b) => (b.archived_at || '').localeCompare(a.archived_at || ''));
    const search = h('input.search#archive-search', {
      type: 'search', placeholder: 'Search archived leads', value: ui.search,
      oninput: (e) => { ui.search = e.target.value; render(); },
    });
    return h('div#page',
      h('div.page-head',
        h('div',
          h('h2', 'Archived leads'),
          h('p', 'Archived families leave the active board but stay searchable. Signed students can be archived after enrollment. Did-not-sign and stale leads can be archived too, and restored if they come back.')),
        search),
      rows.length ? h('table.list#archive-table',
        h('thead', h('tr', h('th', 'Student'), h('th', 'Parent'), h('th', 'Program'), h('th', 'Last stage'), h('th', 'Archived'), h('th', 'Reason'), h('th', ''))),
        h('tbody', rows.map((l) => h('tr', { 'data-lead': l.id },
          h('td.who', h('button.btn.link', { type: 'button', onclick: () => openDrawer(l.id) }, l.student_name)),
          h('td.muted', l.parent_name || '—'),
          h('td', l.program || '—'),
          h('td', STAGE_LABEL[l.stage] || l.stage),
          h('td.muted', l.archived_at ? fmtDate(l.archived_at) : '—'),
          h('td', h('span.reason' + (reasonClass(l.archive_reason) ? '.' + reasonClass(l.archive_reason) : ''), l.archive_reason + (l.archive_detail ? ' — ' + l.archive_detail : ''))),
          h('td', h('button.btn.quiet.small.restore-btn', { type: 'button', onclick: () => save(() => S.restore(l.id), 'Restored to the board') }, 'Restore')))
        ))) : h('div.empty-state', 'No archived leads' + (q ? ' match that search.' : ' at ' + S.state.school + ' yet.')));
  }

  /* ---------- render ---------- */
  let renderDeferred = false;
  function render() {
    // Never rebuild the board under a card that is being dragged; catch up when it lands.
    if (window.LF_DRAG.active()) { renderDeferred = true; return; }
    renderDeferred = false;
    if (!S.state.loaded) {
      root.replaceChildren(h('main.auth', h('p.muted', 'Loading…')));
      return;
    }
    const lead = ui.drawerId ? S.lead(ui.drawerId) : null;
    const modal = modalRoot();
    const overlay = (lead || modal) ? h('div.overlay' + (modal && !lead ? '.center' : ''), {
      onclick: (e) => { if (e.target === e.currentTarget) closeOverlays(); },
    }, lead ? drawer(lead) : null, modal) : null;
    const page = ui.view === 'scoreboard' ? renderScoreboard()
      : ui.view === 'archive' ? renderArchive()
      : ui.view === 'followup' ? renderFollowup()
      : renderBoard();
    document.body.classList.toggle('noscroll', !!(lead || modal));
    document.documentElement.classList.toggle('noscroll', !!(lead || modal));
    const oldBody = document.getElementById('drawer-body');
    const keep = oldBody && lead && oldBody.dataset.lead === lead.id ? oldBody.scrollTop : 0;
    root.replaceChildren(...[topbar(), tabs(), page, overlay].filter(Boolean));
    const newBody = document.getElementById('drawer-body');
    if (newBody && lead) { newBody.dataset.lead = lead.id; if (keep) newBody.scrollTop = keep; }
  }

  async function boot() {
    root.replaceChildren(h('main.auth', h('p.muted', 'Loading…')));
    try {
      await A.gate(root);
      await S.loadSession();
      await S.loadSchool();
      A.touch();
      render();
    } catch (e) {
      root.replaceChildren(h('main.auth',
        h('p.error', 'Could not load the Lead Funnel.'),
        h('button.btn.primary', { type: 'button', onclick: () => location.reload() }, 'Try again')));
    }
  }

  window.LF_APP = { render, go, openDrawer, needsAction, expectedToday, cohort };
  boot();
})();
