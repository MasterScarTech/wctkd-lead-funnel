"""Shared helpers for Lead Funnel live checks (headed Chrome: Turnstile challenges headless browsers).
Uses temporary logins in /path/to/secrets/leads-temp-users.json (never printed).
Until a custom domain is approved, tests open https://leads.example.com and fulfill
from leads-example.pages.dev so the Turnstile widget (which allows example.com) can issue a token.
Do not add *.pages.dev to the Turnstile widget.
"""
import os
from playwright.sync_api import sync_playwright  # noqa: F401
from users import creds

LEADS_HOST = 'leads.example.com'
PAGES_HOST = 'leads-example.pages.dev'
URL = os.environ.get('LF_URL', f'https://{LEADS_HOST}/')
CHROME = '/usr/bin/google-chrome'
SHOTS = os.path.join(os.path.dirname(__file__), '..', 'screenshots')
res = []

def check(c, m):
    res.append(bool(c))
    print(('  PASS ' if c else '  FAIL ') + m, flush=True)
    return c

LOCAL_SITE = os.environ.get('LF_LOCAL_SITE')  # e.g. ../site to test unreleased files under the real hostname
_TYPES = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
          '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain'}

def _local(route):
    from urllib.parse import urlparse
    path = urlparse(route.request.url).path
    if path.endswith('/'):
        path += 'index.html'
    f = os.path.realpath(os.path.join(LOCAL_SITE, path.lstrip('/')))
    if not f.startswith(os.path.realpath(LOCAL_SITE)) or not os.path.isfile(f):
        return False
    route.fulfill(status=200, body=open(f, 'rb').read(),
                  headers={'content-type': _TYPES.get(os.path.splitext(f)[1], 'application/octet-stream'), 'cache-control': 'no-store'})
    return True

def _proxy(ctx):
    def handle(route):
        try:
            if LOCAL_SITE and _local(route):
                return
            u = route.request.url.replace(LEADS_HOST, PAGES_HOST, 1)
            r = route.fetch(url=u)
            route.fulfill(response=r)
        except Exception:
            try:
                route.abort()
            except Exception:
                pass
    ctx.route(f'https://{LEADS_HOST}/**', handle)

def shutdown(b, ctx=None):
    try:
        if ctx is not None:
            ctx.unroute_all(behavior='ignoreErrors')
    except Exception:
        pass
    try:
        b.close()
    except Exception:
        pass

TOK = "() => { const i = document.querySelector('#login-captcha input[name=\"cf-turnstile-response\"]'); return i && i.value ? 1 : 0; }"

def token_ready(pg):
    for _ in range(3):
        try:
            pg.wait_for_function(TOK, timeout=9000)
            return True
        except Exception:
            bb = pg.locator('#login-captcha').bounding_box()
            if bb:
                pg.mouse.click(bb['x'] + 28, bb['y'] + bb['height'] / 2)
    return False

def launch(p, width=1440, height=960, **kw):
    b = p.chromium.launch(executable_path=CHROME, headless=False, args=['--disable-blink-features=AutomationControlled'])
    ctx = b.new_context(viewport={'width': width, 'height': height}, **kw)
    _proxy(ctx)
    return b, ctx, ctx.new_page()

def login(pg, who='lf_owner', url=None):
    c = creds(who)
    pg.goto(url or URL)
    pg.wait_for_selector('#login-email')
    check(token_ready(pg), 'Turnstile widget issues a token')
    pg.fill('#login-email', c['email'])
    pg.fill('#login-password', c['password'])
    pg.click('#login-submit')

def session(p, who='lf_owner', width=1440, height=960, expect='app'):
    b, ctx, pg = launch(p, width, height)
    login(pg, who)
    if expect == 'app':
        pg.wait_for_selector('#school-switch, #leads-denied', timeout=30000)
    elif expect == 'denied':
        pg.wait_for_selector('#leads-denied', timeout=30000)
    elif expect == 'login':
        pg.wait_for_selector('#login-email', timeout=30000)
    return b, ctx, pg

def shot(pg, name):
    os.makedirs(SHOTS, exist_ok=True)
    path = os.path.join(SHOTS, name)
    pg.screenshot(path=path, full_page=True)
    print('  SHOT', name, flush=True)
    return path

def summary():
    print(f'\n{sum(res)}/{len(res)} checks passed')
    raise SystemExit(0 if all(res) else 1)
