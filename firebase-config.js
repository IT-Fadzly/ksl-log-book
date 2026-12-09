/* Firebase web config — used by the admin page and by the push worker.
   From the Firebase console: Project settings → General → Your apps → Web
   app → "SDK setup and configuration" → Config. These values identify the
   project; they are not secrets and are meant to be public.

   The VAPID key is under Project settings → Cloud Messaging → Web Push
   certificates → Key pair. It is public too.

   The private half — the service account — never goes here. It lives in
   Apps Script's Script properties as FCM_SERVICE_ACCOUNT. */
self.FIREBASE_CONFIG = {
  apiKey: 'AIzaSyAh0ND2lt1dDU9LvNl9xEXltmeVklHElDI',
  authDomain: 'ksl-logbook.firebaseapp.com',
  projectId: 'ksl-logbook',
  storageBucket: 'ksl-logbook.firebasestorage.app',
  messagingSenderId: '1039774467311',
  appId: '1:1039774467311:web:a0908c27779c71d0f7871a'
};
self.FIREBASE_VAPID_KEY = 'BGlb53os5tGOdpeo4pcE58f3jvwUMuT7yUQ4gycGrcoW4FzpBHRNGouY9LxgtgZFNHF-WOoWzHgLy6iuojlkEhg';
