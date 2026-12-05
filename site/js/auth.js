/*
 * Sign-in: the same Supabase accounts as the staff site. Email + password + Turnstile.
 * No 2-step code in this app (same as the other example.com ops apps).
 * Who gets in is decided by leads_my_schools() in the database, not this file.
 */
(function () {
  const { h } = window.LF_UI;
  const S = window.LF_STORE, sb = S.sb, C = window.LF_CONFIG;
  const ACTIVE_KEY = 'wctkd-leads-last-active';
  let widgetId = null;

  const touch = (() => { let t = 0; return () => { const n = Date.now(); if (n - t > 30000) { t = n; try { localStorage.setItem(ACTIVE_KEY, String(n)); } catch (e) {} } }; })();
  ['pointerdown', 'keydown', 'touchstart', 'scroll'].forEach((ev) => window.addEventListener(ev, touch, { passive: true }));
  function idleExpired() {
    const last = parseInt(localStorage.getItem(ACTIVE_KEY) || '0', 10);
    return last && Date.now() - last > C.IDLE_SIGNOUT_HOURS * 3600 * 1000;
  }

  async function signOut() {
    try { localStorage.removeItem(ACTIVE_KEY); } catch (e) {}
    await sb.auth.signOut();
    location.hash = '';
    location.reload();
  }

  async function checkSession() {
    const { data: { session } } = await sb.auth.getSession();
    if (!session) return 'login';
    if (idleExpired()) { await sb.auth.signOut(); return 'login'; }
    const { data, error } = await sb.rpc('leads_my_schools');
    if (error) throw error;
    const schools = Array.isArray(data) ? data : [];
    touch();
    return schools.length ? 'ok' : 'denied';
  }

  function shell(...kids) {
    return h('main.auth',
      h('img.auth-logo', { src: 'assets/logo.png', alt: 'World Class Tae Kwon Do' }),
      h('h1', 'Lead Funnel'),
      h('p.muted', 'World Class Tae Kwon Do'),
      ...kids);
  }

  function showLogin(root, onDone, msg) {
    const err = h('p.error', { role: 'alert', id: 'login-error' }, msg || '');
    const email = h('input#login-email', { type: 'email', autocomplete: 'username', required: true, placeholder: 'Email', inputmode: 'email' });
    const pw = h('input#login-password', { type: 'password', autocomplete: 'current-password', required: true, placeholder: 'Password' });
    const cap = h('div#login-captcha');
    const btn = h('button#login-submit.btn.primary.big', { type: 'submit' }, 'Sign in');
    const form = h('form', {
      onsubmit: async (e) => {
        e.preventDefault(); err.textContent = ''; btn.disabled = true;
        const token = window.turnstile && widgetId != null ? window.turnstile.getResponse(widgetId) : '';
        const { error } = await sb.auth.signInWithPassword({
          email: email.value.trim(), password: pw.value,
          options: { captchaToken: token || undefined },
        });
        if (error) {
          err.textContent = /captcha/i.test(error.message)
            ? 'Please finish the "I am human" check, then try again.'
            : 'That email or password is not right.';
          if (window.turnstile && widgetId != null) window.turnstile.reset(widgetId);
          btn.disabled = false; return;
        }
        touch(); onDone();
      },
    }, email, pw, cap, err, btn,
    h('p.muted.small', 'Use your World Class Staff login (same email and password). Forgot it? Reset it on the staff site.'));
    root.replaceChildren(shell(form));
    const render = () => {
      if (!window.turnstile) return setTimeout(render, 250);
      widgetId = window.turnstile.render(cap, { sitekey: C.TURNSTILE_SITE_KEY, theme: 'light' });
    };
    if (C.TURNSTILE_SITE_KEY) render();
    email.focus();
  }

  function showDenied(root) {
    root.replaceChildren(shell(
      h('p.error#leads-denied', 'This login does not have access to the Lead Funnel. You need a school assignment on the staff site, or an owner login.'),
      h('button.btn', { type: 'button', onclick: signOut }, 'Sign out')));
  }

  async function gate(root) {
    for (;;) {
      let s;
      try { s = await checkSession(); }
      catch (e) {
        root.replaceChildren(shell(h('p.error', 'Could not reach the server. Check the connection.'),
          h('button.btn.primary', { type: 'button', onclick: () => location.reload() }, 'Try again')));
        await new Promise(() => {});
      }
      if (s === 'ok') return;
      await new Promise((resolve) => {
        if (s === 'login') showLogin(root, resolve);
        else showDenied(root);
      });
    }
  }

  window.LF_AUTH = { gate, signOut, touch };
})();
