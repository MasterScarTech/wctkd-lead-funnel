import pathlib, re
root = pathlib.Path(__file__).resolve().parent.parent
app = (root / 'site/js/app.js').read_text(); store = (root / 'site/js/store.js').read_text()
css = (root / 'site/css/app.css').read_text(); sql = (root / 'supabase/migration_followup.sql').read_text()
for n in ["data-view': 'followup'", 'renderFollowup', 'parkModal', 'funnelModal', 'reactivate(', 'Moved to Future Follow Up', 'Reactivated from Future Follow Up', 'data-months', 'followup-badge', 'A follow-up date is required']:
    assert n in app + store, n
assert "!l.archived && !l.followup_funnel_id" in store, 'active() must exclude parked leads'
for n in ['leads_followup_funnels', 'followup_funnel_id', 'followup_date', 'enable row level security', 'leads_can_manage_followup', 'on delete restrict', 'still has leads']:
    assert n in sql, n
assert not re.search(r'(?i)\b(alter|drop|delete from)\b[^;]*\b(profiles|testing_|bbprep_)', sql)
assert '(?i)service_role' not in sql and 'service_role' not in app + store
used = set(c.lower() for c in re.findall(r'#[0-9a-fA-F]{6}\b', css[css.index('Future Follow Up'):] if 'Future Follow Up' in css else ''))
assert used <= {'#e6f8fe'}, used
print('follow-up static checks ok')
