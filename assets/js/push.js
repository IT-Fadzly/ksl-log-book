/* ══════════════════════════════════════════════════════════════════════
   KSL IT Service Request Form — push alerts and install-to-home-screen
   Shared by the IT Desk and the Admin page. Both pages carry the same
   Notifications panel (#push-status, #push-on, #push-off, #push-test,
   #push-state) and install row (#btn-install, #install-hint).
   ════════════════════════════════════════════════════════════════════ */
(() => {
'use strict';
const $ = (s, r = document) => r.querySelector(s);

/** Wire up the panel. Call load() once someone is signed in. */
function mountPush(toast) {
  /* ── notifications ─────────────────────────────────────────────────────
     Firebase Cloud Messaging. Each phone turns alerts on for itself: it asks
     permission, registers the push worker, gets a token from Firebase and
     hands it to the script, which sends every new request to all such tokens.
     An already-on phone re-sends its token on each visit, because Firebase
     rotates them now and then and a stale one would quietly stop ringing.
     Each phone also tells the script which page to open when an alert is
     tapped — the IT Desk or the Admin page, whichever turned it on. */
  const PUSH_SW = 'firebase-messaging-sw.js';
  let push = { configured: false, devices: 0 };       // what the script knows
  let myToken = '', messaging = null;

  const fbReady = () => !!(window.firebase && self.FIREBASE_CONFIG && self.FIREBASE_CONFIG.apiKey && self.FIREBASE_VAPID_KEY);
  const pageUrl = () => location.href.split(/[?#]/)[0];

  function fbMessaging() {
    if (!messaging) {
      if (!firebase.apps.length) firebase.initializeApp(self.FIREBASE_CONFIG);
      messaging = firebase.messaging();
      /* With the app open the worker stays quiet, so the alert is raised here
         instead — as a real notification too, not just a toast, or a phone
         with the admin page left open would never ring. */
      messaging.onMessage(async p => {
        const n = p.notification || {};
        toast(n.title || 'New request', 'ok', 5000);   // the list updates by itself
        try {
          const reg = await pushReg();
          if (reg && Notification.permission === 'granted') {
            await reg.showNotification(n.title || 'KSL IT Service Request', {
              body: n.body || '', icon: 'assets/icons/icon-192.png',
              tag: p.data && p.data.id ? 'req-' + p.data.id : 'ksl', renotify: true
            });
          }
        } catch (ignore) { /* the toast has already said it */ }
      });
    }
    return messaging;
  }

  /** Why this phone cannot take pushes, or '' when it can. */
  async function pushBlocker() {
    if (!fbReady()) return 'Firebase is not set up in firebase-config.js yet.';
    const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
    const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
    if (ios && !standalone) return 'On iPhone, add this page to the Home Screen and open it from there.';
    if (!('serviceWorker' in navigator) || !('Notification' in window) || !(await firebase.messaging.isSupported())) {
      return 'This browser cannot receive push alerts.';
    }
    if (Notification.permission === 'denied') return 'Alerts are blocked for this site — allow them in the browser settings, then reload.';
    return '';
  }

  async function pushReg() {
    const reg = await navigator.serviceWorker.getRegistration();
    const w = reg && (reg.active || reg.waiting || reg.installing);
    return w && w.scriptURL.indexOf(PUSH_SW) !== -1 ? reg : null;
  }

  async function tokenFor(reg) {
    await navigator.serviceWorker.ready;
    return fbMessaging().getToken({ vapidKey: self.FIREBASE_VAPID_KEY, serviceWorkerRegistration: reg });
  }

  function paintPush(blocker) {
    const n = push.devices || 0;
    const many = `${n} phone${n === 1 ? '' : 's'} receive alerts.`;
    let text;
    if (blocker) text = blocker;
    else if (!push.configured) text = 'Firebase is not set up in Apps Script yet — FCM_SERVICE_ACCOUNT is missing.';
    else if (myToken) text = `✅ On for this phone. ${many}`;
    else text = `Off for this phone. ${many}`;
    $('#push-status').textContent = text;
    $('#push-on').hidden = !!(blocker || myToken || !push.configured);
    $('#push-off').hidden = !myToken;
    $('#push-test').hidden = !push.configured || !n;
  }

  async function loadPush() {
    try { push = await KSL.callScript({ action: 'notify' }); } catch (ignore) { /* an older script: shown as not set up */ }
    let blocker;
    try { blocker = await pushBlocker(); } catch (err) { blocker = 'This browser cannot receive push alerts.'; }
    if (!blocker && push.configured && Notification.permission === 'granted') {
      try {
        const reg = await pushReg();
        if (reg) {
          myToken = await tokenFor(reg);
          push = await KSL.callScript({ action: 'saveToken', token: myToken, click: pageUrl() });
        }
      } catch (ignore) { /* shown as off; turning it on again will say why */ }
    }
    paintPush(blocker);
  }

  $('#push-on').addEventListener('click', async () => {
    const btn = $('#push-on');
    btn.disabled = true; $('#push-state').textContent = 'Turning on…';
    try {
      // ask first, straight from the tap: iPhone refuses a prompt that is not
      if (await Notification.requestPermission() !== 'granted') throw new Error('Alerts were not allowed');
      const reg = await navigator.serviceWorker.register(PUSH_SW);
      myToken = await tokenFor(reg);
      push = await KSL.callScript({ action: 'saveToken', token: myToken, click: pageUrl() });
      toast('Alerts on for this phone. Press Send test to try it.');
    } catch (err) {
      myToken = '';
      // the browser itself could not reach its push service — never Firebase's doing
      const hint = /push service/i.test(err.message)
        ? ' — open this page in Google Chrome. In Brave: Settings → Privacy → turn on "Use Google services for push messaging".'
        : '';
      toast('Could not turn on: ' + err.message + hint, 'err', hint ? 12000 : 6000);
    } finally {
      btn.disabled = false; $('#push-state').textContent = '';
      paintPush(await pushBlocker().catch(() => ''));
    }
  });

  $('#push-off').addEventListener('click', async () => {
    const btn = $('#push-off');
    btn.disabled = true; $('#push-state').textContent = 'Turning off…';
    try {
      push = await KSL.callScript({ action: 'dropToken', token: myToken });
      try { await fbMessaging().deleteToken(); } catch (ignore) {}
      const reg = await pushReg();
      if (reg) await reg.unregister();
      myToken = '';
      toast('Alerts off for this phone.');
    } catch (err) {
      toast('Could not turn off: ' + err.message, 'err', 5000);
    } finally {
      btn.disabled = false; $('#push-state').textContent = '';
      paintPush('');
    }
  });

  $('#push-test').addEventListener('click', async () => {
    const btn = $('#push-test');
    btn.disabled = true; $('#push-state').textContent = 'Sending…';
    try {
      const d = await KSL.callScript({ action: 'testNotify' });
      $('#push-state').textContent = `Sent to ${d.sent}` + (d.failed ? `, ${d.failed} unreachable` : '');
      toast('Test sent — check the phone.');
    } catch (err) {
      $('#push-state').textContent = '';
      toast('Test failed: ' + err.message, 'err', 6000);
    } finally { btn.disabled = false; }
  });

  /* ── install to home screen ────────────────────────────────────────────
     Chrome on Android offers this itself; the button only shows when it has.
     iPhone has no such event — there it is Share → Add to Home Screen. */
  let installEvt = null;
  window.addEventListener('beforeinstallprompt', e => {
    e.preventDefault(); installEvt = e;
    $('#btn-install').hidden = false; $('#install-hint').hidden = true;
  });
  $('#btn-install').addEventListener('click', async () => {
    if (!installEvt) return;
    installEvt.prompt();
    await installEvt.userChoice.catch(() => {});
    installEvt = null; $('#btn-install').hidden = true;
  });
  window.addEventListener('appinstalled', () => { $('#btn-install').hidden = true; });
  // already opened from the home screen: nothing left to offer
  if (matchMedia('(display-mode: standalone)').matches || navigator.standalone) {
    $('#btn-install').closest('div').style.display = 'none';   // .flex would beat [hidden]
  }

  return { load: loadPush };
}

window.KSL.mountPush = mountPush;
})();
