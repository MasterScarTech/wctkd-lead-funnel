"""v1 success criteria for the Lead Funnel app. Headed Chrome on DISPLAY=:8.
Creates leftover-safe test leads named 'LF Test …' and deletes them at the end.
Demo (is_demo) families are left in place for the owner's preview.
"""
import os, sys, time
sys.path.insert(0, os.path.dirname(__file__))
os.chdir(os.path.dirname(__file__))

from playwright.sync_api import sync_playwright
from lib import check, session, launch, login, shot, summary, URL, shutdown
from users import create, delete, cleanup_test_leads, psql

def wait_board(pg):
    pg.wait_for_selector('#lead-board, #leads-denied', timeout=30000)
    pg.wait_for_function("() => window.LF_STORE && window.LF_STORE.state.loaded", timeout=30000)

def school_on(pg, name):
    return pg.locator(f'#school-switch button.on').inner_text() == name

def switch_school(pg, name):
    pg.locator(f'#school-switch button[data-school="{name}"]').click()
    pg.wait_for_function(f"() => window.LF_STORE.state.school === '{name}' && window.LF_STORE.state.loaded", timeout=15000)
    time.sleep(0.3)

def no_sms(pg):
    html = pg.content().lower()
    return not any(w in html for w in ['text message', 'send sms', 'twilio', 'sms:', 'text the family', 'send a text'])

def seed_fixtures():
    """Stand-ins for the retired demo families. Named 'LF Test ...' so cleanup removes only these; real leads are never touched."""
    psql("""
    insert into public.leads_leads (school, student_name, parent_name, email, source, stage, scheduled_at, scheduled_kind, follow_up_on) values
      ($s$Hoover$s$, $n$LF Test Maya Chen$n$, $p$Pat Chen$p$, $e$lf-test-maya@example.com$e$, $o$Website$o$, $g$lead$g$, null, $k$$k$, null),
      ($s$Hoover$s$, $n$LF Test Ava Brooks$n$, $p$Sam Brooks$p$, $e$lf-test-ava@example.com$e$, $o$Walk-in$o$, $g$no_showed$g$, null, $k$$k$, current_date),
      ($s$Hoover$s$, $n$LF Test Caleb Ortiz$n$, $p$Lee Ortiz$p$, $e$lf-test-caleb@example.com$e$, $o$Birthday party$o$, $g$contacted_scheduled$g$, (now() at time zone $z$America/Chicago$z$)::date + time $t$23:00$t$ at time zone $z$America/Chicago$z$, $k$intro$k$, null),
      ($s$Hoover$s$, $n$LF Test Eli Nguyen$n$, $p$Kim Nguyen$p$, $e$lf-test-eli@example.com$e$, $o$Referral$o$, $g$lead$g$, null, $k$$k$, null),
      ($s$Inverness$s$, $n$LF Test Quinn Adler$n$, $p$Dana Adler$p$, $e$lf-test-quinn@example.com$e$, $o$Website$o$, $g$lead$g$, null, $k$$k$, null);
    """)

def main():
    create()
    cleanup_test_leads()
    seed_fixtures()
    try:
        with sync_playwright() as p:
            # ----- signed out -----
            b, ctx, pg = launch(p)
            pg.goto(URL)
            pg.wait_for_selector('#login-email')
            check(pg.locator('#login-email').count() == 1, 'Signed-out users see only the login form')
            check(pg.locator('#lead-board').count() == 0, 'Signed-out users do not see the board')
            shot(pg, 'login.png')
            shutdown(b, ctx)

            # ----- unassigned administrator denied -----
            b, ctx, pg = session(p, who='lf_admin_none', expect='denied')
            check(pg.locator('#leads-denied').count() == 1, 'Unassigned administrator is refused')
            check(pg.locator('#lead-board').count() == 0, 'Denied admin does not see the board')
            shutdown(b, ctx)

            # ----- owner: Hoover board, lists, scoreboard, archive -----
            b, ctx, pg = session(p, who='lf_owner')
            wait_board(pg)
            if not school_on(pg, 'Hoover'):
                switch_school(pg, 'Hoover')
            check(school_on(pg, 'Hoover'), 'Owner can use the Hoover school')
            check(pg.locator('#school-switch button[data-school="Inverness"]').count() == 1, 'Owner sees the Inverness switcher too')
            check(pg.locator('#needs-action').count() == 1, 'Needs action today list is on the board')
            check(pg.locator('#expected-today').count() == 1, 'Expected today list is on the board')
            # demo data should populate both lists on 2026-11-11
            need_text = pg.locator('#needs-action').inner_text()
            exp_text = pg.locator('#expected-today').inner_text()
            check('LF Test Ava Brooks' in need_text, 'Needs action today includes the no-show fixture lead')
            check('LF Test Caleb Ortiz' in exp_text, 'Expected today includes the scheduled intro fixture lead')
            check(pg.locator('#lead-board [data-stage="lead"] .card:has-text("LF Test Maya Chen")').count() == 1, 'Fixture lead Maya Chen is in Lead')
            check(no_sms(pg), 'No SMS / texting UI on the board')
            shot(pg, 'board.png')

            # ----- add a lead -----
            pg.click('#add-lead-btn')
            pg.wait_for_selector('#add-modal')
            shot(pg, 'add-lead.png')
            pg.fill('#add-student', 'LF Test Willow Sage')
            pg.fill('#add-parent', 'Jordan Sage')
            pg.fill('#add-phone', '(205) 555-0199')
            pg.fill('#add-email', 'lf-test-willow@example.com')
            pg.fill('#add-note', 'Called the desk about Little Tigers.')
            pg.click('#save-lead-btn')
            pg.wait_for_selector('#lead-drawer')
            check(pg.locator('#lead-drawer h2').inner_text() == 'LF Test Willow Sage', 'Add lead opens the new card')
            pg.locator('#lead-drawer button:has-text("Close")').click()
            pg.wait_for_selector('#lead-board')
            check(pg.locator('#lead-board [data-stage="lead"] .card:has-text("LF Test Willow Sage")').count() == 1,
                  'New lead appears in the Lead column at Hoover')

            # ----- move stages, note, follow-up, staff owner -----
            pg.locator('.card:has-text("LF Test Willow Sage")').click()
            pg.wait_for_selector('#lead-drawer')
            # pick a staff owner if any exist
            owner = pg.locator('#lead-owner')
            options = owner.locator('option').all()
            if len(options) > 1:
                owner.select_option(index=1)
            pg.fill('#lead-follow', '2026-11-11')
            pg.click('#save-lead')
            pg.wait_for_timeout(800)
            pg.fill('#lead-note', 'Left a voicemail. Follow up today.')
            pg.click('#add-note-btn')
            pg.wait_for_timeout(800)
            pg.click('#move-next')  # to Contacted — not scheduled
            pg.wait_for_timeout(800)
            # drawer may have re-rendered; wait for stage pill
            pg.wait_for_function("() => document.querySelector('.stage-pill') && document.querySelector('.stage-pill').textContent.includes('not scheduled')", timeout=10000)
            check('not scheduled' in pg.locator('.stage-pill').inner_text().lower(), 'Moved to Contacted — not scheduled')
            check(pg.locator('#lead-follow').input_value() == '2026-11-11', 'Follow-up date saved')
            check('Left a voicemail' in pg.locator('.notes').inner_text(), 'Dated note is on the card')
            shot(pg, 'lead-detail.png')

            # ----- no-show bounce-back: first schedule, then no-show -----
            pg.click('#move-next')  # should open reschedule because no scheduled_at
            pg.wait_for_selector('#reschedule-modal')
            pg.fill('#resched-at', '2026-11-11T16:30')
            pg.click('#save-reschedule')
            pg.wait_for_function("() => document.querySelector('.stage-pill') && document.querySelector('.stage-pill').textContent.includes('scheduled')", timeout=10000)
            check('scheduled' in pg.locator('.stage-pill').inner_text().lower(), 'Moved to Contacted — scheduled')
            pg.click('#mark-noshow')
            pg.wait_for_selector('#noshow-modal')
            pg.fill('#noshow-note', 'Missed the intro. Will try Thursday afternoon.')
            pg.fill('#noshow-date', '2026-11-12')
            pg.click('#noshow-bounce')
            pg.wait_for_function("() => document.querySelector('.stage-pill') && document.querySelector('.stage-pill').textContent.includes('not scheduled')", timeout=10000)
            check('not scheduled' in pg.locator('.stage-pill').inner_text().lower(), 'No-show bounced back to Contacted — not scheduled')
            check(pg.locator('#lead-follow').input_value() == '2026-11-12', 'No-show set a reschedule date')
            check('No-show' in pg.locator('.notes').inner_text(), 'No-show note was saved')

            # ----- required reason: did not sign -----
            pg.select_option('#lead-stage', 'did_not_sign')
            pg.wait_for_selector('#reason-modal')
            # try confirm with nothing
            # unselect? default may have no preset in this path - openDidNotSign presets 'Did not sign'
            # Clear by clicking confirm should work if preset is set. Force empty: click confirm after we... 
            # The preset is selected. That's valid. Also test never-reschedule archive required reason separately.
            pg.fill('#reason-detail', 'Wants to wait until spring sports are over.')
            pg.click('#confirm-reason')
            pg.wait_for_function("() => document.querySelector('.stage-pill') && document.querySelector('.stage-pill').textContent.includes('Did not sign')", timeout=10000)
            check('Did not sign' in pg.locator('.stage-pill').inner_text(), 'Moved to Did not sign with a reason')

            # A second test lead for never-reschedule archive reason + restore
            pg.locator('#lead-drawer button:has-text("Close")').click()
            pg.click('#add-lead-btn')
            pg.wait_for_selector('#add-modal')
            pg.fill('#add-student', 'LF Test Rowan Pike')
            pg.fill('#add-parent', 'Casey Pike')
            pg.fill('#add-email', 'lf-test-rowan@example.com')
            pg.click('#save-lead-btn')
            pg.wait_for_selector('#lead-drawer')
            pg.click('#archive-btn')
            pg.wait_for_selector('#reason-modal')
            # leave unpicked if possible — first try save without a reason by... preset may be empty for a Lead-stage archive
            pg.click('#confirm-reason')
            # if no reason selected, error should appear
            err = pg.locator('#reason-error').inner_text() if pg.locator('#reason-error').count() else ''
            if 'reason' in err.lower() or pg.locator('#reason-modal').count():
                check(True, 'Archive without a reason is blocked')
                pg.locator('#reason-picks button[data-reason="No-show / no reschedule"]').click()
                pg.fill('#reason-detail', 'Never called back after the missed intro.')
                pg.click('#confirm-reason')
                pg.wait_for_timeout(800)
            else:
                check(False, 'Archive without a reason is blocked')
            # close the drawer so the Archive tab is clickable
            if pg.locator('#lead-drawer button:has-text("Close")').count():
                pg.locator('#lead-drawer button:has-text("Close")').click()
            pg.wait_for_timeout(400)
            # lead should now be archived; go to archive view
            pg.locator('button.tab[data-view="archive"]').click()
            pg.wait_for_selector('#archive-table, .empty-state')
            check(pg.locator('#archive-table :text("LF Test Rowan Pike")').count() == 1, 'Archived lead appears in the Archive view')
            check(pg.locator('#archive-table :text("No-show / no reschedule")').count() >= 1, 'Archive reason is shown')
            shot(pg, 'archive.png')
            pg.locator('#archive-table tr:has-text("LF Test Rowan Pike") .restore-btn').click()
            pg.wait_for_timeout(800)
            check(pg.locator('#archive-table :text("LF Test Rowan Pike")').count() == 0, 'Restore removes the lead from Archive')
            pg.locator('button.tab[data-view="board"]').click()
            wait_board(pg)
            check(pg.locator('#lead-board .card:has-text("LF Test Rowan Pike")').count() == 1, 'Restore puts the lead back on the active board')

            # ----- scoreboard -----
            pg.locator('button.tab[data-view="scoreboard"]').click()
            pg.wait_for_selector('#score-month')
            # November 2026 should be current month on 2026-11-11
            month = pg.locator('#score-month').inner_text()
            from datetime import datetime
            from zoneinfo import ZoneInfo
            want = datetime.now(ZoneInfo('America/Chicago')).strftime('%B %Y')
            check(want in month, 'Scoreboard opens on the current Chicago month')
            inquiry = int(pg.locator('.stat-card.inquiry .num').inner_text())
            scheduled = int(pg.locator('.stat-card.scheduled .num').inner_text())
            showed = int(pg.locator('.stat-card.showed .num').inner_text())
            signed = int(pg.locator('.stat-card.signed .num').inner_text())
            check(inquiry >= 5, 'This month\u2019s Hoover inquiry count includes the fixture and test leads')
            check(scheduled <= inquiry and showed <= scheduled and signed <= showed, 'Cohort counts are monotonic inquiry ≥ scheduled ≥ showed ≥ signed')
            close = pg.locator('.stat-card.signed .sub').inner_text()
            check('of inquiries' in close and 'of showed' in close, 'Signed shows % of showed and close rate from inquiry')
            src = pg.locator('#source-breakdown').inner_text()
            check('Website' in src and 'Walk-in' in src and 'Birthday party' in src and 'Referral' in src,
                  'Source breakdown lists website, birthday party, walk-in, and referral')
            check(no_sms(pg), 'No SMS / texting UI on the scoreboard')
            shot(pg, 'scoreboard.png')

            # ----- school switcher isolation -----
            pg.locator('button.tab[data-view="board"]').click()
            wait_board(pg)
            switch_school(pg, 'Inverness')
            check(pg.locator('.card:has-text("LF Test Willow Sage")').count() == 0, 'Hoover test lead is not on the Inverness board')
            check(pg.locator('.card:has-text("LF Test Quinn Adler")').count() == 1, 'Inverness fixture lead is on the Inverness board')
            check(pg.locator('.card:has-text("LF Test Maya Chen")').count() == 0, 'Hoover fixture lead is not on the Inverness board')
            shot(pg, 'board-inverness.png')
            pg.locator('button.tab[data-view="scoreboard"]').click()
            pg.wait_for_selector('#score-month')
            inv_inq = int(pg.locator('.stat-card.inquiry .num').inner_text())
            inv_db = int(psql("select count(*) from public.leads_leads where school = $s$Inverness$s$ and inquired_at >= date_trunc($m$month$m$, now() at time zone $z$America/Chicago$z$) at time zone $z$America/Chicago$z$"))
            check(inv_inq == inv_db, 'Inverness cohort matches the Inverness rows only, not mixed with Hoover')
            shutdown(b, ctx)

            # ----- administrator limited to their school (Hoover) -----
            b, ctx, pg = session(p, who='lf_admin_hoo')
            wait_board(pg)
            check(school_on(pg, 'Hoover'), 'Hoover administrator lands on Hoover')
            check(pg.locator('#school-switch button[data-school="Inverness"]').count() == 0, 'Hoover administrator does not get an Inverness switcher')
            check(pg.locator('.card:has-text("LF Test Maya Chen")').count() == 1, 'Hoover administrator can see Hoover leads')
            # RLS: try to read Inverness via the client
            leaked = pg.evaluate("""async () => {
              const { data, error } = await LF_STORE.sb.from('leads_leads').select('student_name,school').eq('school','Inverness');
              return { n: (data||[]).length, error: error && error.message || null };
            }""")
            check(leaked['n'] == 0, 'Hoover administrator RLS returns no Inverness rows')
            shutdown(b, ctx)

            # ----- Inverness head limited to Inverness -----
            b, ctx, pg = session(p, who='lf_head_inv')
            wait_board(pg)
            check(school_on(pg, 'Inverness'), 'Inverness head lands on Inverness')
            check(pg.locator('#school-switch button[data-school="Hoover"]').count() == 0, 'Inverness head does not get a Hoover switcher')
            check(pg.locator('.card:has-text("LF Test Quinn Adler")').count() == 1, 'Inverness head can see Inverness leads')
            leaked = pg.evaluate("""async () => {
              const { data } = await LF_STORE.sb.from('leads_leads').select('student_name,school').eq('school','Hoover');
              return (data||[]).length;
            }""")
            check(leaked == 0, 'Inverness head RLS returns no Hoover rows')
            # insert into the other school should fail
            inserted = pg.evaluate("""async () => {
              const { data, error } = await LF_STORE.sb.from('leads_leads').insert({
                school: 'Hoover', student_name: 'LF Test Should Fail', email: 'lf-test-fail@example.com'
              }).select('id');
              return { n: (data||[]).length, denied: !!(error) };
            }""")
            check(inserted['denied'] and inserted['n'] == 0, 'Inverness head cannot insert a Hoover lead')
            shutdown(b, ctx)

            # ----- Inverness administrator allowed for their school -----
            b, ctx, pg = session(p, who='lf_admin_inv')
            wait_board(pg)
            check(school_on(pg, 'Inverness'), 'Inverness administrator can use the app for their school')
            check(pg.locator('.card:has-text("LF Test Quinn Adler")').count() == 1, 'Inverness administrator sees Inverness leads')
            shutdown(b, ctx)
    finally:
        try:
            cleanup_test_leads()
            delete()
        except Exception as e:
            print('cleanup error:', type(e).__name__, flush=True)
            raise
    summary()

if __name__ == '__main__':
    main()
