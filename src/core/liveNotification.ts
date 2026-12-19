const LIVE_TAG = 'stn-live-trip';

let lastShownText = '';

export interface LiveTripNotice {
  title: string;
  body: string;
}

/**
 * Updates a single persistent in-place trip notification (Swiggy/Rapido style)
 * while the web app/tab stays active or minimized. Deduplicates unchanged updates
 * so the notification shade never flickers or spams sound.
 */
export function updateLiveTripNotification(notice: LiveTripNotice | null): void {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  if (!notice) {
    clearLiveTripNotification();
    return;
  }
  const key = `${notice.title}|${notice.body}`;
  if (key === lastShownText) return;
  lastShownText = key;

  const opts: NotificationOptions & { renotify?: boolean } = {
    body: notice.body,
    tag: LIVE_TAG,
    silent: true,
    renotify: false,
    requireInteraction: false,
  };

  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    void navigator.serviceWorker.ready
      .then((reg) => reg.showNotification(notice.title, opts))
      .catch(() => {
        // Fallback silently if SW notification is blocked in restricted WebViews.
      });
    return;
  }
  try {
    new Notification(notice.title, opts);
  } catch {
    // Ignore restricted Notification errors.
  }
}

/** Closes the persistent in-place live trip notification when tracking/alarm ends. */
export function clearLiveTripNotification(): void {
  lastShownText = '';
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  void navigator.serviceWorker.ready
    .then((reg) => reg.getNotifications({ tag: LIVE_TAG }))
    .then((list) => {
      for (const n of list) n.close();
    })
    .catch(() => {});
}

export function resetLiveNotificationCacheForTest(): void {
  lastShownText = '';
}
