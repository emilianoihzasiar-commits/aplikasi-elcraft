// Service Worker Push & Notification Click Handler for elcraft karyawan PWA

self.addEventListener('push', (event) => {
  let payload = {
    title: 'Pengingat Tugas elcraft karyawan',
    body: 'Ada tugas karyawan yang perlu segera dicek.',
    tag: 'elcraft-task-reminder',
    url: '/?tab=tugas',
    taskId: '',
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      payload = { ...payload, ...parsed };
    } catch {
      const text = event.data.text();
      if (text) payload.body = text;
    }
  }

  const notifyClients = self.clients
    .matchAll({ type: 'window', includeUncontrolled: true })
    .then((clientList) => {
      for (const client of clientList) {
        try {
          client.postMessage({ type: 'PUSH_TASK_REMINDER', payload });
        } catch {
          // ignore client postMessage failures
        }
      }
    });

  const showNotif = self.registration.showNotification(payload.title, {
    body: payload.body,
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    tag: payload.tag || 'elcraft-task-reminder',
    renotify: true,
    requireInteraction: true,
    vibrate: [250, 120, 250, 120, 250],
    data: {
      url: payload.url || '/?tab=tugas',
      taskId: payload.taskId || '',
    },
  });

  event.waitUntil(Promise.all([notifyClients, showNotif]));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = (event.notification.data && event.notification.data.url) || '/?tab=tugas';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ('focus' in client) {
          if ('navigate' in client && typeof client.navigate === 'function') {
            return client.navigate(targetUrl).then((c) => (c ? c.focus() : client.focus()));
          }
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    })
  );
});
