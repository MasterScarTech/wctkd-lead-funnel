"""Future Follow Up checks (headed Chrome, live Supabase through temp logins).
Creates only 'LF Test ...' leads/funnels and removes them at the end. Real leads and the default funnels are never touched.
"""
import os, sys
sys.path.insert(0, os.path.dirname(__file__))
os.chdir(os.path.dirname(__file__))
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo
from playwright.sync_api import sync_playwright
from lib import check, session, launch, login, shot, summary, shutdown
from users import create, delete, cleanup_test_leads, psql

def today():
    return datetime.now(ZoneInfo('America/Chicago')).date()

def wait_loaded(pg):
    pg.wait_for_function("() => window.LF_STORE && window.LF_STORE.state.loaded", timeout=30000)

def seed():
    t = today()
    psql("""
    insert into public.leads_leads (school, student_name, parent_name, email, source, stage, outcome_reason) values
      ($s$Hoover$s$, $n$LF Test Fu Alpha$n$, $p$Pat Alpha$p$, $e$lf-test-fu-alpha@example.com$e$, $o$Website$o$, $g$contacted_not_scheduled$g$, $r$$r$),
      ($s$Hoover$s$, $n$LF Test Fu Bravo$n$, $p$Pat Bravo$p$, $e$lf-test-fu-bravo@example.com$e$, $o$Website$o$, $g$lead$g$, $r$$r$),
      ($s$Hoover$s$, $n$LF Test Fu Charlie$n$, $p$Pat Charlie$p$, $e$lf-test-fu-charlie@example.com$e$, $o$Website$o$, $g$did_not_sign$g$, $r$Too young$r$);
    """)

def main():
    create(); cleanup_test_leads(); seed()
    try:
        with sync_playwright() as p:
            b, ctx, pg = session(p, who='lf_owner')
            wait_loaded(pg)
            if pg.locator('#school-switch button.on').inner_text() != 'Hoover':
                pg.locator('#school-switch button[data-school="Hoover"]').click(); wait_loaded(pg)
            pg.wait_for_selector('#lead-board')
            check(pg.locator('button.tab[data-view="followup"]').count() == 1, 'Future Follow Up tab is next to the other views')
            pg.locator('button.tab[data-view="followup"]').click()
            pg.wait_for_selector('#followup-grid')
            titles = [t.strip() for t in pg.locator('#followup-grid .col-head h2').all_text_contents()]
            check(all(x in titles for x in ['Too young', 'Too busy', 'Not the right season']), 'Default funnels are seeded: Too young, Too busy, Not the right season')

            # ----- funnel management -----
            pg.click('#add-funnel-btn'); pg.wait_for_selector('#funnel-modal')
            pg.click('#save-funnel')
            check('title' in pg.locator('#funnel-error').inner_text().lower(), 'An empty funnel title is refused')
            pg.fill('#funnel-title', 'LF Test Moving away')
            pg.click('#save-funnel')
            pg.wait_for_selector('.fu-col:has(h2:text-is("LF Test Moving away"))')
            check(True, 'Instructor can add a funnel with a title')
            pg.click('#add-funnel-btn'); pg.fill('#funnel-title', 'lf test moving AWAY'); pg.click('#save-funnel')
            pg.wait_for_function("() => document.querySelector('#funnel-error') && document.querySelector('#funnel-error').textContent.includes('already')", timeout=8000)
            check(True, 'A duplicate funnel title is refused')
            pg.locator('#funnel-modal button:has-text("Cancel")').click()
            col = pg.locator('.fu-col:has(h2:text-is("LF Test Moving away"))')
            col.locator('.fu-rename').click(); pg.wait_for_selector('#funnel-modal')
            pg.fill('#funnel-title', 'LF Test Relocating'); pg.click('#save-funnel')
            pg.wait_for_selector('.fu-col:has(h2:text-is("LF Test Relocating"))')
            check(pg.locator('.fu-col:has(h2:text-is("LF Test Moving away"))').count() == 0, 'Instructor can rename a funnel')

            # ----- park a lead from the board drawer -----
            pg.locator('button.tab[data-view="board"]').click(); pg.wait_for_selector('#lead-board')
            pg.locator('.card:has-text("LF Test Fu Alpha")').click(); pg.wait_for_selector('#lead-drawer')
            pg.click('#park-btn'); pg.wait_for_selector('#park-modal')
            pg.click('#save-park')
            check('date' in pg.locator('#park-error').inner_text().lower(), 'A follow-up date is required to park a lead')
            pg.click('#park-modal .quick[data-months="6"]')
            want = pg.input_value('#park-date')
            t = today(); m = t.month - 1 + 6
            exp_y, exp_m = t.year + m // 12, m % 12 + 1
            check(want.startswith('%04d-%02d-' % (exp_y, exp_m)), 'The 6-month quick pick sets a date six months out')
            pg.select_option('#park-funnel', label='Too busy')
            pg.fill('#park-note', 'Basketball season. Call after.')
            pg.click('#save-park')
            pg.wait_for_selector('#park-modal', state='detached')
            pg.wait_for_selector('#followup-grid')
            check(pg.locator('.fu-col:has(h2:text-is("Too busy")) .fu-card:has-text("LF Test Fu Alpha")').count() == 1, 'Parked lead shows in the chosen funnel')
            row = psql("select followup_date::text || '|' || (select title from leads_followup_funnels where id = followup_funnel_id) || '|' || stage from public.leads_leads where student_name = $n$LF Test Fu Alpha$n$")
            check(row == want + '|Too busy|contacted_not_scheduled', 'Funnel, date and original stage are saved; stage is untouched')
            pg.locator('button.tab[data-view="board"]').click(); pg.wait_for_selector('#lead-board')
            check(pg.locator('#lead-board .card:has-text("LF Test Fu Alpha")').count() == 0, 'Parked lead has left the active board')
            check(pg.locator('#parked-count').count() == 1, 'The board labels parked leads separately instead of counting them as open')
            pg.evaluate("() => LF_APP.go('followup', { drawerId: null })")
            pg.wait_for_selector('#followup-grid')

            # ----- history, ordering, due highlighting, badge -----
            psql("update public.leads_leads set followup_funnel_id = (select id from public.leads_followup_funnels where school = $s$Hoover$s$ and title = $t$Too busy$t$), followup_date = current_date - 3, followup_note = $n$Check in$n$ where student_name = $x$LF Test Fu Bravo$x$")
            pg.reload(); wait_loaded(pg)
            if pg.locator('#school-switch button.on').inner_text() != 'Hoover':
                pg.locator('#school-switch button[data-school="Hoover"]').click(); wait_loaded(pg)
            pg.locator('button.tab[data-view="followup"]').click(); pg.wait_for_selector('#followup-grid')
            names = pg.locator('.fu-col:has(h2:text-is("Too busy")) .fu-card h3').all_inner_texts()
            check([n for n in names if 'LF Test Fu' in n][:2] == ['LF Test Fu Bravo', 'LF Test Fu Alpha'], 'Leads in a funnel are sorted by follow-up date')
            check(pg.locator('.fu-card[data-lead][data-due="overdue"]:has-text("LF Test Fu Bravo")').count() == 1, 'Overdue follow-ups are highlighted')
            check(pg.locator('#followup-badge').count() == 1 and int(pg.locator('#followup-badge').inner_text()) >= 1, 'The tab badge counts due or overdue leads')
            shot(pg, 'followup.png')

            # ----- edit date + funnel, with history -----
            pg.locator('.fu-card:has-text("LF Test Fu Alpha") .fu-edit').click(); pg.wait_for_selector('#park-modal')
            pg.select_option('#park-funnel', label='Not the right season')
            pg.click('#park-modal .quick[data-months="3"]')
            new = pg.input_value('#park-date')
            pg.click('#save-park'); pg.wait_for_selector('#park-modal', state='detached')
            check(pg.locator('.fu-col:has(h2:text-is("Not the right season")) .fu-card:has-text("LF Test Fu Alpha")').count() == 1, 'Editing moves the lead to another funnel')
            hist = psql("select string_agg(body, ' ## ' order by created_at) from public.leads_notes where lead_id = (select id from public.leads_leads where student_name = $n$LF Test Fu Alpha$n$) and kind = $k$system$k$")
            check('Moved to Future Follow Up' in hist and 'funnel changed from' in hist and 'follow-up date changed' in hist, 'Park and edit are logged as system notes in the lead history')

            # ----- delete guard -----
            pg.locator('.fu-col:has(h2:text-is("Too busy")) .fu-delete').is_disabled()
            check(pg.locator('.fu-col:has(h2:text-is("Too busy")) .fu-delete').is_disabled(), 'Delete is disabled for a funnel that still has leads')
            blocked = False
            try:
                psql("delete from public.leads_followup_funnels where id = (select followup_funnel_id from public.leads_leads where student_name = $n$LF Test Fu Bravo$n$)")
            except Exception:
                blocked = True
            check(blocked, 'The database refuses to delete a funnel that still has leads')
            pg.once('dialog', lambda d: d.accept())
            pg.locator('.fu-col:has(h2:text-is("LF Test Relocating")) .fu-delete').click()
            pg.wait_for_function("() => ![...document.querySelectorAll('.fu-col h2')].some(h => h.textContent === 'LF Test Relocating')", timeout=8000)
            check(True, 'An empty funnel can be deleted')

            # ----- reactivate -----
            pg.locator('.fu-card:has-text("LF Test Fu Alpha") .fu-react').click()
            pg.wait_for_selector('#lead-drawer')
            check('not scheduled' in pg.locator('.stage-pill').inner_text().lower(), 'Reactivate returns the lead to its previous stage')
            pg.locator('#lead-drawer button:has-text("Close")').click()
            check(pg.locator('#lead-board .card:has-text("LF Test Fu Alpha")').count() == 1, 'Reactivated lead is back on the board')
            hist = psql("select string_agg(body, ' ## ') from public.leads_notes where lead_id = (select id from public.leads_leads where student_name = $n$LF Test Fu Alpha$n$) and kind = $k$system$k$")
            check('Reactivated from Future Follow Up' in hist, 'Reactivate is logged in the lead history')
            # did-not-sign lead reactivates to Lead
            psql("update public.leads_leads set followup_funnel_id = (select id from public.leads_followup_funnels where school = $s$Hoover$s$ and title = $t$Too young$t$), followup_date = current_date + 400 where student_name = $x$LF Test Fu Charlie$x$")
            pg.reload(); wait_loaded(pg)
            pg.locator('button.tab[data-view="followup"]').click(); pg.wait_for_selector('#followup-grid')
            pg.locator('.fu-card:has-text("LF Test Fu Charlie") .fu-react').click(); pg.wait_for_selector('#lead-drawer')
            check(pg.locator('.stage-pill').inner_text().strip() == 'Lead', 'A closed lead reactivates into Lead')

            # ----- scoreboard / counts -----
            pg.locator('#lead-drawer button:has-text("Close")').click()
            pg.locator('button.tab[data-view="scoreboard"]').click(); pg.wait_for_selector('#score-month')
            check('Future Follow Up' in pg.locator('#page .page-head p').inner_text(), 'Scoreboard labels how parked leads are counted')
            # ----- phone layout (same session, narrow viewport) -----
            pg.set_viewport_size({'width': 390, 'height': 844})
            pg.locator('button.tab[data-view="followup"]').click(); pg.wait_for_selector('#followup-grid')
            check(pg.evaluate("() => document.documentElement.scrollWidth <= window.innerWidth + 2"), 'Future Follow Up has no sideways scroll on a phone')
            check(pg.evaluate("() => { const c = document.querySelectorAll('.fu-col'); return c.length > 1 && c[0].getBoundingClientRect().left === c[1].getBoundingClientRect().left; }"), 'Funnels stack in one column on a phone')
            shot(pg, 'followup-phone.png')
            shutdown(b, ctx)

            # ----- roles and school scoping -----
            b, ctx, pg = session(p, who='lf_head_inv'); wait_loaded(pg)
            pg.locator('button.tab[data-view="followup"]').click(); pg.wait_for_selector('#followup-grid')
            check(pg.locator('#add-funnel-btn').count() == 1, 'Head instructor can manage funnels for their school')
            res = pg.evaluate("""async () => {
              const { data } = await LF_STORE.sb.from('leads_followup_funnels').select('id').eq('school','Hoover');
              const ins = await LF_STORE.sb.from('leads_followup_funnels').insert({ school: 'Hoover', title: 'LF Test Should Fail' }).select('id');
              return { seen: (data||[]).length, denied: !!ins.error };
            }""")
            check(res['seen'] == 0 and res['denied'], 'Inverness head cannot read or create Hoover funnels')
            shutdown(b, ctx)
            b, ctx, pg = session(p, who='lf_admin_inv'); wait_loaded(pg)
            pg.locator('button.tab[data-view="followup"]').click(); pg.wait_for_selector('#followup-grid')
            check(pg.locator('#add-funnel-btn').count() == 1, 'Administrator can manage funnels for their school')
            shutdown(b, ctx)
    finally:
        try:
            cleanup_test_leads(); delete()
        except Exception as e:
            print('cleanup error:', type(e).__name__, flush=True); raise
    summary()

if __name__ == '__main__':
    main()
