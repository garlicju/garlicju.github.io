self.addEventListener('install', event => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
});
