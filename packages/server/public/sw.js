// Minimal service worker: it exists so the app is installable, but it does not
// cache anything (the server sends everything with no-store, and the live video
// must never be served stale). Every request goes straight to the network.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', () => {
  // No respondWith: the browser performs its normal network fetch.
});
