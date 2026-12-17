'use strict';
// Sara ka service worker: sirf static files cache karta hai (installable PWA ke liye).
// HTML/navigation aur API kabhi cache nahi — PIN gate server par hi rehta hai.
const CACHE = 'sara-static-v1';
const ASSETS = [
  '/style.css',
  '/app.js',
  '/avatar3d.js',
  '/avatar.js',
  '/manifest.webmanifest',
  '/icon.svg',
  '/icon-192.png',
  '/icon-512.png'
];

self.addEventListener('install', function (e) {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then(function (c) {
    return Promise.all(ASSETS.map(function (u) { return c.add(u).catch(function () {}); }));
  }));
});

self.addEventListener('activate', function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function (e) {
  const req = e.request;
  if (req.method !== 'GET') return;
  let url;
  try { url = new URL(req.url); } catch (err) { return; }
  if (url.origin !== self.location.origin) return;
  // navigation (index/gate/setup) aur API: hamesha network se — gate bypass nahi hona chahiye
  if (req.mode === 'navigate') return;
  if (url.pathname.indexOf('/api/') === 0 || url.pathname.indexOf('/v1/') === 0) return;
  e.respondWith(
    caches.match(req).then(function (hit) {
      const net = fetch(req).then(function (r) {
        if (r && r.ok) {
          const copy = r.clone();
          caches.open(CACHE).then(function (c) { c.put(req, copy); }).catch(function () {});
        }
        return r;
      }).catch(function () { return hit; });
      return hit || net;
    })
  );
});
