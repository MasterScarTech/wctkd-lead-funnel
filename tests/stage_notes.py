"""Regression: a note typed in the lead drawer must save and survive a reload (owner and head instructor)."""
import os, sys
sys.path.insert(0, os.path.dirname(__file__))
os.chdir(os.path.dirname(__file__))
from playwright.sync_api import sync_playwright
from lib import check, session, summary, shutdown
from users import create, delete, cleanup_test_leads, psql

def wait_loaded(pg):
    pg.wait_for_function("() => window.LF_STORE && window.LF_STORE.state.loaded", timeout=30000)

def run(p, who, school, lead, text):
    b, ctx, pg = session(p, who=who)
    errs = []
    pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' else None)
    pg.on('pageerror', lambda e: errs.append(str(e)))
    bad = []
    pg.on('response', lambda r: bad.append((r.status, r.url.split('?')[0][-40:])) if 'leads_notes' in r.url and r.status >= 400 else None)
    wait_loaded(pg)
    if pg.locator('#school-switch button.on').inner_text() != school:
        pg.locator(f'#school-switch button[data-school="{school}"]').click(); wait_loaded(pg)
    pg.wait_for_selector('#lead-board')
    pg.locator(f'.card:has-text("{lead}")').click(); pg.wait_for_selector('#lead-drawer')
    pg.fill('#lead-note', text)
    pg.click('#add-note-btn')
    try:
        pg.wait_for_function("(t) => document.querySelector('.notes') && document.querySelector('.notes').textContent.includes(t)", arg=text, timeout=8000)
        shown = True
    except Exception:
        shown = False
    check(shown, f'{who}: note appears in the history right after Add note')
    check(pg.input_value('#lead-note') == '', f'{who}: the note box is cleared after saving')
    pg.reload(); wait_loaded(pg)
    if pg.locator('#school-switch button.on').inner_text() != school:
        pg.locator(f'#school-switch button[data-school="{school}"]').click(); wait_loaded(pg)
    pg.wait_for_selector('#lead-board')
    pg.locator(f'.card:has-text("{lead}")').click(); pg.wait_for_selector('#lead-drawer')
    pg.wait_for_timeout(800)
    check(text in pg.locator('.notes').inner_text(), f'{who}: note is still there after a reload')
    in_db = psql(f"select count(*) from public.leads_notes where body = $b${text}$b$ and kind = $k$note$k$")
    check(in_db == '1', f'{who}: note row exists in leads_notes')
    check(not bad, f'{who}: no failed leads_notes requests ' + str(bad))
    print('  console errors:', errs[:5], flush=True)
    # typed but not "Add note": Save details and Close must keep the note
    for label, sel, note in (('Save details', '#save-lead', text + ' (via Save details)'), ('Close', '#close-drawer', text + ' (via Close)')):
        if not pg.locator('#lead-drawer').count():
            pg.locator(f'.card:has-text("{lead}")').click(); pg.wait_for_selector('#lead-drawer')
        pg.fill('#lead-note', note)
        pg.click(sel)
        pg.wait_for_timeout(1500)
        check(psql(f"select count(*) from public.leads_notes where body = $b${note}$b$ and kind = $k$note$k$") == '1',
              f'{who}: a note typed then {label} is saved, not lost')
    # phone: the note box and Add note button are reachable without hidden scroll panes
    pg.set_viewport_size({'width': 390, 'height': 844})
    pg.locator(f'.card:has-text("{lead}")').click(); pg.wait_for_selector('#lead-drawer')
    pg.fill('#lead-note', text + ' (phone)')
    pg.locator('#add-note-btn').scroll_into_view_if_needed()
    bb = pg.locator('#add-note-btn').bounding_box()
    check(bb and 0 <= bb['y'] and bb['y'] + bb['height'] <= 844, f'{who}: Add note button is on screen on a phone')
    pg.click('#add-note-btn'); pg.wait_for_timeout(1500)
    check(psql(f"select count(*) from public.leads_notes where body = $b${text} (phone)$b$") == '1', f'{who}: phone note saved')
    shutdown(b, ctx)

def main():
    create(); cleanup_test_leads()
    psql("""insert into public.leads_leads (school, student_name, email, stage) values
      ($s$Hoover$s$, $n$LF Test Note Hoover$n$, $e$lf-test-note-hoover@example.com$e$, $g$lead$g$),
      ($s$Inverness$s$, $n$LF Test Note Inverness$n$, $e$lf-test-note-inv@example.com$e$, $g$lead$g$);""")
    try:
        with sync_playwright() as p:
            run(p, 'lf_owner', 'Hoover', 'LF Test Note Hoover', 'LF Test note from the owner: called, will visit Saturday.')
            run(p, 'lf_head_inv', 'Inverness', 'LF Test Note Inverness', 'LF Test note from the head instructor: left a voicemail.')
    finally:
        try:
            cleanup_test_leads(); delete()
        except Exception as e:
            print('cleanup error:', type(e).__name__, flush=True); raise
    summary()

if __name__ == '__main__':
    main()
