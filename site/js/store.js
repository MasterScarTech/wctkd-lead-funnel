/* Data layer: one Supabase project, RLS on leads_* decides what each login can see. */
(function () {
  const C = window.LF_CONFIG;
  const sb = window.supabase.createClient(C.SUPABASE_URL, C.SUPABASE_ANON_KEY);
  const SCHOOL_KEY = 'wctkd-leads-school';

  const state = {
    loaded: false,
    schools: [],
    school: null,
    staff: [],
    me: { id: null, name: '' },
    leads: [],
    funnels: [],
    canManageFollowup: false,
    notes: {}, // leadId -> array
  };

  function allowed(school) { return state.schools.includes(school); }

  function pickSchool(preferred) {
    const saved = preferred || localStorage.getItem(SCHOOL_KEY);
    if (saved && allowed(saved)) return saved;
    if (allowed('Hoover')) return 'Hoover';
    return state.schools[0] || null;
  }

  async function loadSession() {
    const { data, error } = await sb.rpc('leads_my_schools');
    if (error) throw error;
    state.schools = Array.isArray(data) ? data.filter((s) => s === 'Inverness' || s === 'Hoover') : [];
    const { data: sess } = await sb.auth.getSession();
    state.me.id = sess && sess.session ? sess.session.user.id : null;
    const { data: name } = await sb.rpc('leads_actor_name');
    state.me.name = name || 'Staff';
    state.school = pickSchool(state.school);
    if (state.school) try { localStorage.setItem(SCHOOL_KEY, state.school); } catch (e) {}
    return state.schools;
  }

  async function loadSchool() {
    if (!state.school) { state.leads = []; state.staff = []; state.funnels = []; state.canManageFollowup = false; state.loaded = true; return; }
    const [leadsRes, staffRes, funnelRes, manageRes] = await Promise.all([
      sb.from('leads_leads').select('*').eq('school', state.school).order('inquired_at', { ascending: false }),
      sb.rpc('leads_staff_for_school', { p_school: state.school }),
      sb.from('leads_followup_funnels').select('*').eq('school', state.school).order('sort_order').order('created_at'),
      sb.rpc('leads_can_manage_followup', { p_school: state.school }),
    ]);
    if (leadsRes.error) throw leadsRes.error;
    if (staffRes.error) throw staffRes.error;
    state.leads = leadsRes.data || [];
    state.staff = staffRes.data || [];
    // Future Follow Up is additive: if its tables are unavailable the rest of the app still loads.
    state.funnels = funnelRes.error ? [] : (funnelRes.data || []);
    state.canManageFollowup = manageRes.error ? false : manageRes.data === true;
    state.notes = {};
    state.loaded = true;
  }

  async function setSchool(school) {
    if (!allowed(school) || school === state.school) return;
    state.school = school;
    try { localStorage.setItem(SCHOOL_KEY, school); } catch (e) {}
    state.loaded = false;
    await loadSchool();
  }

  function lead(id) { return state.leads.find((l) => l.id === id) || null; }
  function parked() { return state.leads.filter((l) => !l.archived && l.followup_funnel_id); }
  function active() { return state.leads.filter((l) => !l.archived && !l.followup_funnel_id); }
  function archived() { return state.leads.filter((l) => l.archived); }

  async function loadNotes(id) {
    if (state.notes[id]) return state.notes[id];
    const { data, error } = await sb.from('leads_notes').select('*').eq('lead_id', id).order('created_at', { ascending: false });
    if (error) throw error;
    state.notes[id] = data || [];
    return state.notes[id];
  }

  function upsertLocal(row) {
    const i = state.leads.findIndex((l) => l.id === row.id);
    if (i >= 0) state.leads[i] = row; else state.leads.unshift(row);
  }

  async function addLead(fields) {
    const row = {
      school: state.school,
      student_name: (fields.student_name || '').trim(),
      parent_name: (fields.parent_name || '').trim(),
      phone: (fields.phone || '').trim(),
      email: (fields.email || '').trim(),
      program: (fields.program || '').trim(),
      source: (fields.source || '').trim(),
      owner_id: fields.owner_id || null,
      owner_name: fields.owner_name || '',
      stage: 'lead',
      follow_up_on: fields.follow_up_on || null,
    };
    if (!row.student_name) throw new Error('Student name is required.');
    const { data, error } = await sb.from('leads_leads').insert(row).select('*').single();
    if (error) throw error;
    upsertLocal(data);
    if (fields.note && fields.note.trim()) await addNote(data.id, fields.note.trim());
    return data;
  }

  async function updateLead(id, patch) {
    const { data, error } = await sb.from('leads_leads').update(patch).eq('id', id).select('*').single();
    if (error) throw error;
    upsertLocal(data);
    return data;
  }

  async function addNote(id, body, kind) {
    const { data, error } = await sb.from('leads_notes').insert({
      lead_id: id, school: state.school, body: body.trim(), kind: kind || 'note',
    }).select('*').single();
    if (error) throw error;
    state.notes[id] = [data].concat(state.notes[id] || []);
    return data;
  }

  async function moveStage(id, stage, extras) {
    const patch = Object.assign({ stage }, extras || {});
    return updateLead(id, patch);
  }

  async function archive(id, reason, detail) {
    if (!reason || !String(reason).trim()) throw new Error('A reason is required to archive a lead.');
    return updateLead(id, {
      archived: true,
      archive_reason: reason.trim(),
      archive_detail: (detail || '').trim(),
    });
  }

  async function restore(id) {
    return updateLead(id, { archived: false });
  }

  async function remove(id) {
    const { error } = await sb.from('leads_leads').delete().eq('id', id);
    if (error) throw error;
    state.leads = state.leads.filter((l) => l.id !== id);
    delete state.notes[id];
  }

  function funnel(id) { return state.funnels.find((f) => f.id === id) || null; }

  async function addFunnel(title) {
    const t = (title || '').trim();
    if (!t) throw new Error('A funnel needs a title.');
    const sort = state.funnels.reduce((m, f) => Math.max(m, f.sort_order || 0), 0) + 1;
    const { data, error } = await sb.from('leads_followup_funnels').insert({ school: state.school, title: t, sort_order: sort }).select('*').single();
    if (error) throw dupMsg(error);
    state.funnels.push(data);
    return data;
  }

  async function renameFunnel(id, title) {
    const t = (title || '').trim();
    if (!t) throw new Error('A funnel needs a title.');
    const { data, error } = await sb.from('leads_followup_funnels').update({ title: t }).eq('id', id).select('*').single();
    if (error) throw dupMsg(error);
    const i = state.funnels.findIndex((f) => f.id === id);
    if (i >= 0) state.funnels[i] = data;
    return data;
  }

  async function deleteFunnel(id) {
    if (state.leads.some((l) => l.followup_funnel_id === id)) throw new Error('This follow-up funnel still has leads in it. Move them first.');
    const { error } = await sb.from('leads_followup_funnels').delete().eq('id', id);
    if (error) throw error;
    state.funnels = state.funnels.filter((f) => f.id !== id);
  }

  function dupMsg(error) {
    if (error && (error.code === '23505' || /duplicate key/i.test(error.message || ''))) return new Error('A funnel with that title already exists.');
    return error;
  }

  // Park (or re-file) a lead in a follow-up funnel. Stage and history stay as they were.
  async function park(id, funnelId, date, note) {
    if (!funnelId) throw new Error('Pick a follow-up funnel.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) throw new Error('A follow-up date is required.');
    return updateLead(id, { followup_funnel_id: funnelId, followup_date: date, followup_note: (note || '').trim(), follow_up_on: null });
  }

  async function unpark(id, extras) {
    return updateLead(id, Object.assign({ followup_funnel_id: null }, extras || {}));
  }

  window.LF_STORE = {
    funnel, addFunnel, renameFunnel, deleteFunnel, park, unpark, parked,
    sb, state, loadSession, loadSchool, setSchool, allowed, lead, active, archived,
    loadNotes, addLead, updateLead, addNote, moveStage, archive, restore, remove,
  };
})();
