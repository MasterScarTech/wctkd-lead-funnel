"""Grab-and-drop on the Lead Funnel board. Headed Chrome on DISPLAY=:8.
Uses one temporary example.com owner login and temporary 'LF Test Drag …' leads, all deleted at the end.
Demo (is_demo) families are never moved or deleted.

  DISPLAY=:8 python3 tests/stage_drag.py                       # against production files
  DISPLAY=:8 LF_LOCAL_SITE=../site python3 tests/stage_drag.py # unreleased files under the real hostname
"""
import os, sys, time
sys.path.insert(0, os.path.dirname(__file__))
os.chdir(os.path.dirname(__file__))

from playwright.sync_api import sync_playwright
from lib import check, session, shot, summary, shutdown
from users import create, delete, cleanup_test_leads, psql

NOVA, IVY, RUE = 'LF Test Drag Nova', 'LF Test Drag Ivy', 'LF Test Drag Rue'

def wait_board(pg):
    pg.wait_for_selector('#lead-board', timeout=30000)
    pg.wait_for_function("() => window.LF_STORE && window.LF_STORE.state.loaded", timeout=30000)

def db_stage(name):
    return psql("select stage || '|' || coalesce(outcome_reason,'') || '|' || coalesce(follow_up_on::text,'') from public.leads_leads where student_name = $n$%s$n$;" % name)

def card(pg, name):
    return pg.locator(f'#lead-board .card:has-text("{name}")')

def col_of(pg, name):
    return pg.evaluate("(n) => { const c = [...document.querySelectorAll('#lead-board .card')].find(x => x.querySelector('h3').textContent === n); return c ? c.closest('.col').dataset.stage : null; }", name)

def wait_col(pg, name, stage, timeout=10000):
    pg.wait_for_function("([n, s]) => { const c = [...document.querySelectorAll('#lead-board .card')].find(x => x.querySelector('h3').textContent === n); return c && c.closest('.col').dataset.stage === s && !c.classList.contains('pending'); }", arg=[name, stage], timeout=timeout)

def drag(pg, name, stage, release=True, hold_shot=None):
    c = card(pg, name)
    c.scroll_into_view_if_needed()
    src = c.bounding_box()
    tgt_col = pg.locator(f'#lead-board .col[data-stage="{stage}"]')
    tgt_col.scroll_into_view_if_needed()
    src = c.bounding_box()
    tgt = tgt_col.bounding_box()
    sx, sy = src['x'] + src['width'] / 2, src['y'] + 18
    tx, ty = tgt['x'] + tgt['width'] / 2, tgt['y'] + min(140, tgt['height'] / 2)
    pg.mouse.move(sx, sy)
    pg.mouse.down()
    pg.mouse.move(sx + 4, sy + 2, steps=2)
    pg.mouse.move(tx, ty, steps=18)
    state = pg.evaluate("""(s) => ({
      ghost: !!document.querySelector('.drag-ghost'),
      dragging: document.body.classList.contains('is-dragging'),
      highlighted: !!document.querySelector('#lead-board .col.drop-ok[data-stage="' + s + '"]'),
      reasonHint: !!document.querySelector('#lead-board .col.drop-reason[data-stage="' + s + '"]'),
      others: document.querySelectorAll('#lead-board .col.drop-ok').length,
      cursor: getComputedStyle(document.body).cursor,
    })""", stage)
    if hold_shot:
        shot(pg, hold_shot)
    if release:
        pg.mouse.up()
    return state

def main():
    create(only=['lf_owner'])
    cleanup_test_leads()
    try:
        with sync_playwright() as p:
            b, ctx, pg = session(p, who='lf_owner', width=1920, height=1080)
            wait_board(pg)
            if pg.locator('#school-switch button.on').inner_text() != 'Hoover':
                pg.locator('#school-switch button[data-school="Hoover"]').click()
                pg.wait_for_function("() => window.LF_STORE.state.school === 'Hoover' && window.LF_STORE.state.loaded")
            check(pg.evaluate("() => !!window.LF_DRAG"), 'Drag script is loaded')
            demo_before = psql("select string_agg(id::text || ':' || stage || ':' || archived::text, ',' order by id) from public.leads_leads where is_demo")

            # temp leads through the app's own API (RLS applies), then redraw
            pg.evaluate("""async (names) => {
              for (const [n, e] of names) await LF_STORE.addLead({ student_name: n, parent_name: 'Sample Parent', email: e, program: 'Kids', source: 'Website' });
              LF_APP.render();
            }""", [[NOVA, 'lf-test-drag-nova@example.com'], [IVY, 'lf-test-drag-ivy@example.com'], [RUE, 'lf-test-drag-rue@example.com']])
            wait_col(pg, NOVA, 'lead'); wait_col(pg, IVY, 'lead'); wait_col(pg, RUE, 'lead')
            check(True, 'Temp leads start in Lead')
            check(pg.evaluate("() => getComputedStyle(document.querySelector('#lead-board .card')).cursor") == 'grab', 'Cards show a grab cursor')
            check(pg.locator('#drag-hint').count() == 1, 'Board shows the grab hint')

            # 1. next stage
            st = drag(pg, NOVA, 'contacted_not_scheduled', hold_shot='drag-highlight.png')
            check(st['ghost'] and st['dragging'], 'Card follows the pointer while grabbed (ghost shown)')
            check(st['highlighted'] and st['others'] == 1, 'Only the target column is highlighted as a valid drop')
            check(st['cursor'] == 'grabbing', 'Cursor switches to grabbing during a drag')
            wait_col(pg, NOVA, 'contacted_not_scheduled')
            check(pg.locator('.drag-ghost').count() == 0, 'Ghost is removed after drop')
            check(pg.locator('#lead-drawer').count() == 0, 'Dropping does not open the card drawer')
            time.sleep(0.5)
            check(db_stage(NOVA).startswith('contacted_not_scheduled|'), 'Drag to the next stage saved (Contacted — not scheduled)')

            # 2. skip stages: Contacted — not scheduled -> Showed (skips Contacted — scheduled and No Showed)
            drag(pg, NOVA, 'showed')
            wait_col(pg, NOVA, 'showed'); time.sleep(0.5)
            check(db_stage(NOVA).startswith('showed|'), 'Drag that skips stages saved (Showed)')
            drag(pg, RUE, 'second_class')
            wait_col(pg, RUE, 'second_class'); time.sleep(0.5)
            check(db_stage(RUE).startswith('second_class|'), 'Drag from Lead straight to Second Class saved')

            # 3. Did not sign needs a reason; cancel leaves the card in place
            st = drag(pg, IVY, 'did_not_sign', hold_shot='drag-reason-highlight.png')
            check(st['reasonHint'], 'Did not sign column is flagged "reason required" while hovering')
            pg.wait_for_selector('#reason-modal', timeout=5000)
            check(True, 'Dropping on Did not sign opens the required-reason prompt')
            shot(pg, 'drag-reason-prompt.png')
            pg.locator('#reason-modal button:has-text("Cancel")').click()
            pg.wait_for_selector('#reason-modal', state='detached')
            time.sleep(0.6)
            check(col_of(pg, IVY) == 'lead', 'Cancelling the reason leaves the card in Lead')
            check(db_stage(IVY).startswith('lead|'), 'Cancelling the reason saves nothing')

            # 4. successful reasoned move
            drag(pg, IVY, 'did_not_sign')
            pg.wait_for_selector('#reason-modal', timeout=5000)
            pg.fill('#reason-detail', 'Chose a different after-school activity.')
            pg.click('#confirm-reason')
            wait_col(pg, IVY, 'did_not_sign'); time.sleep(0.5)
            got = db_stage(IVY)
            check(got.startswith('did_not_sign|Chose a different'), 'Did not sign saved with the reason')

            # 5. backward and onto/off No Showed as explicit moves
            drag(pg, NOVA, 'no_showed')
            wait_col(pg, NOVA, 'no_showed'); time.sleep(0.5)
            got = db_stage(NOVA)
            check(got.startswith('no_showed|') and got.split('|')[2] != '', 'Drag back onto No Showed saved with a follow-up date')
            drag(pg, NOVA, 'contacted_scheduled')
            wait_col(pg, NOVA, 'contacted_scheduled'); time.sleep(0.5)
            check(db_stage(NOVA).startswith('contacted_scheduled|'), 'Drag off No Showed saved (Contacted — scheduled)')

            # 6. Escape cancels a drag; plain click still opens the card
            drag(pg, RUE, 'lead', release=False)
            pg.keyboard.press('Escape')
            pg.mouse.up()
            time.sleep(0.5)
            check(col_of(pg, RUE) == 'second_class', 'Escape cancels a drag and the card stays put')
            card(pg, RUE).click()
            pg.wait_for_selector('#lead-drawer', timeout=5000)
            check(pg.locator('#lead-drawer h2').inner_text() == RUE, 'A plain click on a card still opens it')
            check(pg.locator('#lead-stage').count() == 1, 'Stage select is still available as a fallback')
            pg.locator('#lead-drawer button:has-text("Close")').click()
            pg.wait_for_selector('#lead-drawer', state='detached')

            # 7. failed save rolls back with an error
            def fail(route):
                if route.request.method == 'PATCH':
                    route.fulfill(status=500, content_type='application/json', body='{"message":"Simulated network failure"}')
                else:
                    route.continue_()
            pg.route('**/rest/v1/leads_leads**', fail)
            drag(pg, RUE, 'signed')
            pg.wait_for_selector('.toast.bad', timeout=8000)
            time.sleep(0.4)
            check(col_of(pg, RUE) == 'second_class', 'A failed save puts the card back where it was')
            check('Could not move' in pg.locator('.toast.bad').last.inner_text(), 'A failed save shows an error')
            pg.unroute('**/rest/v1/leads_leads**', fail)
            check(db_stage(RUE).startswith('second_class|'), 'Database unchanged after the failed save')

            # 8. Signed
            drag(pg, RUE, 'signed')
            wait_col(pg, RUE, 'signed'); time.sleep(0.5)
            check(db_stage(RUE).startswith('signed|'), 'Drag to Signed saved')
            check(psql("select ever_signed::text from public.leads_leads where student_name = $n$%s$n$;" % RUE) == 'true', 'Signed still marks the family as signed')

            # 9. persists after reload
            pg.reload()
            wait_board(pg)
            check(col_of(pg, NOVA) == 'contacted_scheduled' and col_of(pg, IVY) == 'did_not_sign' and col_of(pg, RUE) == 'signed',
                  'After reload every card is in the stage it was dropped on')
            card(pg, NOVA).click()
            pg.wait_for_selector('#lead-drawer .entry')
            check('Moved from' in pg.locator('#lead-drawer .notes').inner_text(), 'Stage history note is recorded for dragged moves')
            pg.locator('#lead-drawer button:has-text("Close")').click()
            pg.wait_for_selector('#lead-drawer', state='detached')
            pg.evaluate("() => window.scrollTo(0, 0)")
            shot(pg, 'board-after-drag.png')
            # 10. narrow screen: board auto-scrolls while a card is held near the edge
            pg.set_viewport_size({'width': 1280, 'height': 900})
            pg.evaluate("() => { document.querySelector('.board-wrap').scrollLeft = 0; }")
            c = card(pg, NOVA); c.scroll_into_view_if_needed(); bb = c.bounding_box()
            wrap = pg.locator('.board-wrap').bounding_box()
            pg.mouse.move(bb['x'] + bb['width'] / 2, bb['y'] + 18); pg.mouse.down()
            pg.mouse.move(bb['x'] + bb['width'] / 2 + 30, bb['y'] + 30, steps=4)
            pg.mouse.move(wrap['x'] + wrap['width'] - 15, bb['y'] + 30, steps=10)
            pg.wait_for_function("() => document.querySelector('.board-wrap').scrollLeft > 300", timeout=8000)
            tgt = pg.locator('#lead-board .col[data-stage="second_class"]').bounding_box()
            pg.mouse.move(tgt['x'] + tgt['width'] / 2, tgt['y'] + 120, steps=8)
            pg.mouse.up()
            wait_col(pg, NOVA, 'second_class'); time.sleep(0.5)
            check(db_stage(NOVA).startswith('second_class|'), 'Board auto-scrolls during a drag on a narrow screen and the drop saves')

            # 11. touch: press-and-hold, then drag (CDP touch events)
            cdp = ctx.new_cdp_session(pg)
            pg.evaluate("() => { document.querySelector('.board-wrap').scrollLeft = 0; window.scrollTo(0, 0); }")
            c = card(pg, IVY); c.scroll_into_view_if_needed()
            pg.evaluate("() => { document.querySelector('.board-wrap').scrollLeft = document.querySelector('.board-wrap').scrollWidth; }")
            c = card(pg, IVY); bb = c.bounding_box()
            tgt = pg.locator('#lead-board .col[data-stage="signed"]').bounding_box()
            x0, y0 = bb['x'] + bb['width'] / 2, bb['y'] + 18
            x1, y1 = tgt['x'] + tgt['width'] / 2, tgt['y'] + 140
            cdp.send('Input.dispatchTouchEvent', {'type': 'touchStart', 'touchPoints': [{'x': x0, 'y': y0}]})
            time.sleep(0.5)
            for i in range(1, 13):
                cdp.send('Input.dispatchTouchEvent', {'type': 'touchMove', 'touchPoints': [{'x': x0 + (x1 - x0) * i / 12, 'y': y0 + (y1 - y0) * i / 12}]})
                time.sleep(0.03)
            cdp.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []})
            try:
                wait_col(pg, IVY, 'signed'); time.sleep(0.5)
                ok = db_stage(IVY).startswith('signed|')
            except Exception:
                ok = False
            check(ok, 'Touch press-and-hold drag moves a card (Did not sign -> Signed)')
            pg.set_viewport_size({'width': 1920, 'height': 1080})

            demo_after = psql("select string_agg(id::text || ':' || stage || ':' || archived::text, ',' order by id) from public.leads_leads where is_demo")
            check(demo_before == demo_after, 'Demo families were not moved')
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
