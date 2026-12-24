self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(clients.claim()));
self.addEventListener('push', e => { const d = e.data?.json() || {}; e.waitUntil(self.registration.showNotification(d.title || 'Double voie', { body: d.body || '', icon: '/icon-192.png' })); });
self.addEventListener('notificationclick', e => { e.notification.close(); e.waitUntil(clients.matchAll({ type: 'window' }).then(l => l[0] ? l[0].focus() : clients.openWindow('/'))); });
