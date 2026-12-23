// Caches nothing; the dashboard needs the network anyway.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('fetch', () => {});
