"""Lead drawer layout at laptop, short-laptop, small and phone sizes: every field, the whole notes list,
the note box (typing + saving) and every footer button must be reachable and clickable; background must not scroll.
Fixture leads are 'LF Test ...' only and are removed at the end."""
import os, sys
sys.path.insert(0, os.path.dirname(__file__))
os.chdir(os.path.dirname(__file__))
from playwright.sync_api import sync_playwright
from lib import check, session, shot, summary, shutdown
from users import create, delete, cleanup_test_leads, psql

SIZES = [(1280, 720), (1440, 800), (1366, 650), (1024, 600), (390, 844)]
SHOT_PREFIX = os.environ.get('LF_SHOT_PREFIX', 'drawer')

HIT = """(el) => { const r = el.getBoundingClientRect(); const x = r.left + Math.min(r.width / 2, 20), y = r.top + r.height / 2;
  const t = document.elementFromPoint(x, y); return !!t && (t === el || el.contains(t)) &&
  r.top >= 0 && r.bottom <= window.innerHeight + 0.5 && r.left >= 0 && r.right <= window.innerWidth + 0.5; }"""

def seed():
    psql("""
    insert into public.leads_leads (school, student_name, parent_name, phone, email, program, source, stage, follow_up_on) values
      ($s$Hoover$s$, $n$LF Test Layout NoShow$n$, $p$Meredith Layout$p$, $ph$(205) 555-0142$ph$, $e$lf-test-layout-ns@example.com$e$, $g$Kids$g$, $o$Website$o$, $st$no_showed$st$, current_date),
      ($s$Hoover$s$, $n$LF Test Layout Lead$n$, $p$Pat Layout$p$, $ph$$ph$, $e$lf-test-layout-lead@example.com$e$, $g$Teens$g$, $o$Walk-in$o$, $st$contacted_scheduled$st$, null),
      ($s$Hoover$s$, $n$LF Test Layout Parked$n$, $p$Sam Layout$p$, $ph$$ph$, $e$lf-test-layout-park@example.com$e$, $g$Little Tigers$g$, $o$Referral$o$, $st$lead$st$, null);
    insert into public.leads_notes (lead_id, school, body, kind, created_by_name)
      select l.id, l.school, $b$LF Test layout note number $b$ || g || $b$. Called the family, talked about class times, schedules and the next step for the student.$b$, $k$note$k$, $c$Test$c$
      from public.leads_leads l, generate_series(1, 18) g where l.student_name = $n$LF Test Layout NoShow$n$;
    update public.leads_leads set followup_funnel_id = (select id from public.leads_followup_funnels where school = $s$Hoover$s$ and title = $t$Too young$t$),
      followup_date = current_date + 90, followup_note = $f$Turns four in the spring.$f$ where student_name = $n$LF Test Layout Parked$n$;
    """)

def open_lead(pg, name, parked=False):
    if pg.locator('#lead-drawer').count():
        pg.evaluate("() => { LF_APP.go(LF_APP && 'board', { drawerId: null }); }")
    if parked:
        pg.locator('button.tab[data-view="followup"]').click(); pg.wait_for_selector('#followup-grid')
        pg.locator(f'.fu-card:has-text("{name}") .fu-open').click()
    else:
        pg.locator('button.tab[data-view="board"]').click(); pg.wait_for_selector('#lead-board')
        pg.locator(f'#lead-board .card:has-text("{name}")').scroll_into_view_if_needed()
        pg.locator(f'#lead-board .card:has-text("{name}")').click()
    pg.wait_for_selector('#lead-drawer'); pg.wait_for_timeout(500)

def check_drawer(pg, w, h, tag, note=None):
    body = pg.locator('#drawer-body')
    box = pg.locator('#lead-drawer').bounding_box()
    check(box['y'] >= -0.5 and box['y'] + box['height'] <= h + 0.5, f'{tag}: drawer fits inside the {w}x{h} viewport')
    foot = pg.locator('#drawer-actions').bounding_box()
    bb = body.bounding_box()
    check(bb['y'] + bb['height'] <= foot['y'] + 0.5, f'{tag}: footer sits below the scroll area (no overlap)')
    pg.wait_for_function("() => !document.querySelector('#toasts .toast')", timeout=10000)
    btns = pg.locator('#drawer-actions button')
    bad = [btns.nth(i).inner_text() + str(btns.nth(i).bounding_box()) for i in range(btns.count()) if not btns.nth(i).evaluate(HIT)]
    if bad: print('   not hittable:', bad, flush=True)
    ok = all(btns.nth(i).evaluate(HIT) for i in range(btns.count()))
    check(ok, f'{tag}: all {btns.count()} footer buttons fully visible and clickable')
    # trackpad / wheel scroll of the body, and the page behind stays put
    sy = pg.evaluate('() => window.scrollY')
    top0 = body.evaluate('e => e.scrollTop')
    pg.mouse.move(bb['x'] + bb['width'] / 2, bb['y'] + min(120, bb['height'] / 2))
    pg.mouse.wheel(0, 400); pg.wait_for_timeout(300)
    scrollable = body.evaluate('e => e.scrollHeight > e.clientHeight + 1')
    if scrollable:
        check(body.evaluate('e => e.scrollTop') > top0, f'{tag}: wheel/trackpad scrolls the panel body')
    check(pg.evaluate('() => window.scrollY') == sy, f'{tag}: background page does not scroll')
    # every field reachable
    fields = pg.locator('#lead-drawer .facts input, #lead-drawer .facts select')
    miss = []
    for i in range(fields.count()):
        f = fields.nth(i)
        if not f.is_visible():
            continue
        f.scroll_into_view_if_needed()
        if not f.evaluate(HIT):
            miss.append(f.get_attribute('id'))
    check(not miss, f'{tag}: every field is reachable and clickable {miss}')
    # bottom: last note, note box, Add note
    body.evaluate('e => { e.scrollTop = e.scrollHeight; }'); pg.wait_for_timeout(200)
    entries = pg.locator('#lead-drawer .notes .entry')
    if entries.count():
        entries.first.scroll_into_view_if_needed()
        check(entries.first.evaluate(HIT), f'{tag}: newest note is reachable')
        entries.last.scroll_into_view_if_needed()
        check(entries.last.evaluate(HIT), f'{tag}: oldest note (end of the list) is reachable')
    body.evaluate('e => { e.scrollTop = e.scrollHeight; }'); pg.wait_for_timeout(200)
    check(pg.locator('#lead-note').evaluate(HIT), f'{tag}: note box fully visible at the bottom')
    check(pg.locator('#add-note-btn').evaluate(HIT), f'{tag}: Add note button fully visible at the bottom')
    if note:
        pg.click('#lead-note'); pg.keyboard.type(note)
        pg.click('#add-note-btn')
        pg.wait_for_function("(t) => document.querySelector('.notes') && document.querySelector('.notes').textContent.includes(t)", arg=note, timeout=8000)
        check(psql(f"select count(*) from public.leads_notes where body = $b${note}$b$") == '1', f'{tag}: typing and saving a note works')
        body.evaluate('e => { e.scrollTop = e.scrollHeight; }'); pg.wait_for_timeout(200)

def main():
    create(); cleanup_test_leads(); seed()
    try:
        with sync_playwright() as p:
            b, ctx, pg = session(p, who='lf_owner')
            pg.wait_for_function("() => window.LF_STORE && window.LF_STORE.state.loaded")
            if pg.locator('#school-switch button.on').inner_text() != 'Hoover':
                pg.locator('#school-switch button[data-school="Hoover"]').click()
                pg.wait_for_function("() => LF_STORE.state.school === 'Hoover' && LF_STORE.state.loaded")
            for (w, h) in SIZES:
                pg.set_viewport_size({'width': w, 'height': h}); pg.wait_for_timeout(300)
                for name, parked in (('LF Test Layout NoShow', False), ('LF Test Layout Lead', False), ('LF Test Layout Parked', True)):
                    open_lead(pg, name, parked)
                    tag = f'{w}x{h} {name.replace("LF Test Layout ", "")}'
                    check_drawer(pg, w, h, tag, note=(f'LF Test layout typed note {w}x{h}' if name.endswith('NoShow') else None))
                    if name.endswith('NoShow'):
                        pg.screenshot(path=os.path.join('..', 'screenshots', f'{SHOT_PREFIX}-{w}x{h}-bottom.png'))
                        print('  SHOT', f'{SHOT_PREFIX}-{w}x{h}-bottom.png', flush=True)
                    pg.locator('#close-drawer').click(); pg.wait_for_selector('#lead-drawer', state='detached')
                # Future Follow Up modal (park) fits too
                open_lead(pg, 'LF Test Layout Lead')
                pg.click('#park-btn'); pg.wait_for_selector('#park-modal')
                m = pg.locator('#park-modal')
                m.evaluate('e => { e.scrollTop = e.scrollHeight; }')
                check(pg.locator('#save-park').evaluate(HIT), f'{w}x{h}: Future Follow Up modal buttons reachable')
                pg.locator('#park-modal button:has-text("Cancel")').click()
                pg.locator('#close-drawer').click(); pg.wait_for_selector('#lead-drawer', state='detached')
            shutdown(b, ctx)
    finally:
        try:
            cleanup_test_leads(); delete()
        except Exception as e:
            print('cleanup error:', type(e).__name__, flush=True); raise
    summary()

if __name__ == '__main__':
    main()
