package in.stnmumbai.app;

import android.annotation.SuppressLint;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Typeface;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.Icon;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.util.Log;
import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;
import androidx.core.content.ContextCompat;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Follows the trip and rings the stop alarm, with the screen off and without the web page's help.
 * Runs only while an alarm is set, and always shows a notification.
 */
public class TripAlarmService extends Service {

    interface Listener {
        void onLocation(Location location);

        void onRing(String id);

        void onSilenced();

        void onEnded();
    }

    static final String ARM = "arm";
    static final String RING = "ring";
    static final String SILENCE = "silence";
    static final String DISARM = "disarm";
    /** "End trip" pressed in the notification. */
    static final String END = "end";
    static final String PREFS = "trip";

    private static final String TAG = "TripAlarm";
    private static final String TRIP_CHANNEL = "live";
    private static final String ALARM_CHANNEL = "alarm";
    private static final int TRIP_NOTE = 1;
    private static final int ALARM_NOTE = 2;
    private static final long FIX_EVERY_MS = 3_000;
    private static final long RING_FOR_MS = 120_000;
    private static final long TRIP_MAX_MS = 5 * 60 * 60_000L;

    static volatile Listener listener;
    static volatile boolean running;
    /** The stop ringing now, or null. */
    static volatile String ringing;

    private final TripWatch watch = new TripWatch();
    private final Handler handler = new Handler(Looper.getMainLooper());
    private String mode = "loud";
    private boolean livePill = true;
    private LocationManager locations;
    private PowerManager.WakeLock wakeLock;
    private Ringer ringer;
    private String trip;
    /** The stop that has rung, until the rider gets off there. */
    private TripWatch.Stop leaving;
    /** What the live card shows now. */
    private String shown;
    private Bitmap trainIcon;
    private int trainIconColor;
    private Bitmap lineBadge;
    private String lineBadgeKey;

    private final LocationListener onFix = new LocationListener() {
        @Override
        public void onLocationChanged(Location location) {
            handleFix(location);
        }

        // Called on older Android versions, where the defaults are missing.
        @Override
        public void onStatusChanged(String provider, int status, Bundle extras) {}

        @Override
        public void onProviderEnabled(String provider) {}

        @Override
        public void onProviderDisabled(String provider) {}
    };

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public void onCreate() {
        super.onCreate();
        ringer = new Ringer(this);
        locations = (LocationManager) getSystemService(Context.LOCATION_SERVICE);
        NotificationManager notes = getSystemService(NotificationManager.class);
        NotificationChannel trip = new NotificationChannel(TRIP_CHANNEL, "Live trip", NotificationManager.IMPORTANCE_DEFAULT);
        // High in the list, but never a sound of its own.
        trip.setSound(null, null);
        trip.enableVibration(false);
        trip.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        notes.deleteNotificationChannel("trip");
        NotificationChannel alarm = new NotificationChannel(ALARM_CHANNEL, "Stop alarm", NotificationManager.IMPORTANCE_HIGH);
        // The service plays the sound itself, so it can loop at alarm volume.
        alarm.setSound(null, null);
        alarm.enableVibration(false);
        alarm.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        notes.createNotificationChannel(trip);
        notes.createNotificationChannel(alarm);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent == null ? DISARM : intent.getAction();
        if (ARM.equals(action)) {
            arm(intent);
        } else if (RING.equals(action)) {
            TripWatch.Stop stop = watch.find(intent.getStringExtra("id"));
            if (stop != null) ring(stop);
        } else if (SILENCE.equals(action)) {
            silence();
        } else {
            if (END.equals(action)) endByRider();
            stopEverything();
        }
        return START_NOT_STICKY;
    }

    /** Remembered on the phone too, in case the page is not there to hear it. */
    private void endByRider() {
        getSharedPreferences(PREFS, MODE_PRIVATE).edit().putBoolean(END, true).apply();
        Listener l = listener;
        if (l != null) l.onEnded();
    }

    private void arm(Intent intent) {
        boolean wasRunning = running;
        try {
            if (!wasRunning) {
                ServiceCompat.startForeground(
                    this,
                    TRIP_NOTE,
                    tripNote(null, "Trip alarm on", "Finding your train"),
                    Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q ? ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION : 0
                );
                running = true;
            }
            watch.setStops(parse(intent.getStringExtra("stops")));
        } catch (JSONException | RuntimeException e) {
            // Without location permission Android refuses to start the service.
            Log.e(TAG, "Could not start the trip alarm", e);
            stopEverything();
            return;
        }
        mode = intent.getStringExtra("mode");
        boolean nextPill = intent.getBooleanExtra("livePill", true);
        if (!wasRunning) {
            shown = null;
            trip = null;
            getSharedPreferences(PREFS, MODE_PRIVATE).edit().remove(END).apply();
            startWatching();
            if (!running) return;
        }
        TripWatch.Stop next = watch.next();
        if (next == null && ringing == null) stopEverything();
        if (next == null) return;
        int sep = next.id.indexOf('|');
        String nextTrip = next.ride == null || sep < 0 ? next.id : next.id.substring(0, sep);
        if (nextTrip.equals(trip) && nextPill == livePill) return;
        livePill = nextPill;
        shown = null;
        trip = nextTrip;
        leaving = null;
        updateTripNote(next, null);
    }

    static List<TripWatch.Stop> parse(String json) throws JSONException {
        List<TripWatch.Stop> stops = new ArrayList<>();
        JSONArray list = new JSONArray(json);
        for (int i = 0; i < list.length(); i++) {
            JSONObject o = list.getJSONObject(i);
            JSONArray pts = o.getJSONArray("points");
            List<TripWatch.Point> points = new ArrayList<>();
            for (int j = 0; j < pts.length(); j++) {
                JSONObject p = pts.getJSONObject(j);
                points.add(new TripWatch.Point(p.getDouble("lat"), p.getDouble("lng"), p.getDouble("radiusM")));
            }
            stops.add(new TripWatch.Stop(o.getString("id"), o.getString("title"), o.getString("body"), points, parseRide(o.optJSONObject("ride"))));
        }
        return stops;
    }

    private static TripProgress.Ride parseRide(JSONObject o) throws JSONException {
        if (o == null) return null;
        JSONArray list = o.getJSONArray("path");
        List<TripProgress.Station> path = new ArrayList<>();
        for (int i = 0; i < list.length(); i++) {
            JSONObject p = list.getJSONObject(i);
            path.add(new TripProgress.Station(p.getString("name"), p.getDouble("lat"), p.getDouble("lng")));
        }
        if (path.size() < 2) return null;
        return new TripProgress.Ride(o.getString("line"), Color.parseColor(o.getString("color")), o.getDouble("minutes"), path);
    }

    @SuppressLint("MissingPermission")
    private void startWatching() {
        if (locations == null) {
            Log.w(TAG, "LocationManager unavailable");
            stopEverything();
            return;
        }
        int registered = 0;
        // GPS is exact outdoors. The network keeps a rough position going in stations and cuttings.
        for (String provider : new String[] { LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER }) {
            try {
                if (locations.getAllProviders().contains(provider)) {
                    locations.requestLocationUpdates(provider, FIX_EVERY_MS, 0, onFix, Looper.getMainLooper());
                    registered++;
                }
            } catch (SecurityException | IllegalArgumentException e) {
                Log.w(TAG, "Could not watch " + provider, e);
            }
        }
        if (registered == 0) {
            Log.w(TAG, "No location providers available");
            stopEverything();
            return;
        }
        PowerManager pm = getSystemService(PowerManager.class);
        if (pm != null) {
            wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "stn:trip");
            wakeLock.acquire(TRIP_MAX_MS);
        }
        handler.postDelayed(
            () -> {
                endByRider();
                stopEverything();
            },
            TRIP_MAX_MS
        );
    }

    private void handleFix(Location fix) {
        Listener l = listener;
        if (l != null) l.onLocation(fix);
        float accuracy = fix.hasAccuracy() ? fix.getAccuracy() : TripWatch.MAX_ACCURACY_M;
        TripWatch.Stop due = watch.dueAt(fix.getLatitude(), fix.getLongitude(), accuracy);
        if (due != null) ring(due);
        // Between the alarm and the platform the rider is still on this train, not the next one.
        if (leaving != null && TripProgress.at(leaving.ride, fix.getLatitude(), fix.getLongitude()).offTrain) leaving = null;
        TripWatch.Stop next = leaving != null ? leaving : watch.next();
        if (next != null) updateTripNote(next, fix);
    }

    private void ring(TripWatch.Stop stop) {
        if (!watch.markRung(stop.id)) return;
        ringing = stop.id;
        leaving = stop.ride == null ? null : stop;
        PendingIntent open = openApp();
        Notification note = new NotificationCompat.Builder(this, ALARM_CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_train)
            .setContentTitle(stop.title)
            .setContentText(stop.body)
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            // Its own group, or Android folds it together with the live card and hides both.
            .setGroup(ALARM_CHANNEL)
            .setColor(stop.ride == null ? 0xFFFFD400 : stop.ride.color)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOngoing(true)
            .setContentIntent(open)
            .setFullScreenIntent(open, true)
            .addAction(0, "Stop alarm", command(SILENCE))
            .build();
        try {
            NotificationManager notes = getSystemService(NotificationManager.class);
            if (notes != null) notes.notify(ALARM_NOTE, note);
        } catch (RuntimeException ignored) {}
        ringer.start(mode);
        handler.removeCallbacks(quietDown);
        handler.postDelayed(quietDown, RING_FOR_MS);
        Listener l = listener;
        if (l != null) l.onRing(stop.id);
    }

    /** Goes quiet after a while but leaves the notification, in case nobody was there to stop it. */
    private final Runnable quietDown = () -> ringer.stop();

    private void silence() {
        boolean was = ringing != null;
        ringing = null;
        handler.removeCallbacks(quietDown);
        ringer.stop();
        getSystemService(NotificationManager.class).cancel(ALARM_NOTE);
        Listener l = listener;
        if (was && l != null) l.onSilenced();
        if (watch.next() == null) stopEverything();
    }

    private void releaseResources() {
        running = false;
        ringing = null;
        handler.removeCallbacksAndMessages(null);
        if (ringer != null) ringer.stop();
        if (locations != null) locations.removeUpdates(onFix);
        if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
        wakeLock = null;
    }

    private void stopEverything() {
        releaseResources();
        NotificationManager notes = getSystemService(NotificationManager.class);
        if (notes != null) notes.cancel(ALARM_NOTE);
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE);
        stopSelf();
    }

    @Override
    public void onDestroy() {
        releaseResources();
        super.onDestroy();
    }

    private void updateTripNote(TripWatch.Stop next, Location fix) {
        String title = next.title;
        String text = "The alarm rings before your stop, even with the screen off";
        Card card = null;
        if (next.ride != null) {
            TripProgress p = fix == null
                ? TripProgress.waiting(next.ride)
                : TripProgress.at(next.ride, fix.getLatitude(), fix.getLongitude());
            TripWatch.Stop after = next == leaving ? watch.next() : watch.afterNext();
            card = new Card(next.ride, p, after == null || after.ride == null ? null : "Then " + after.ride.line + " to " + after.ride.to());
            title = p.title;
            text = p.corner.isEmpty() ? p.detail : p.corner + " \u00b7 " + p.detail;
        } else if (fix != null && !next.points.isEmpty()) {
            TripWatch.Point end = next.points.get(next.points.size() - 1);
            text = TripProgress.distance(TripWatch.distanceM(fix.getLatitude(), fix.getLongitude(), end.lat, end.lng)) + " away";
        }
        // Redraw smoothly when the card would look different (~1% station step).
        String now = title + text + livePill + (card == null ? "" : next.id + Math.round(card.progress.at * 100) + card.then);
        if (now.equals(shown)) return;
        shown = now;
        try {
            NotificationManager notes = getSystemService(NotificationManager.class);
            if (notes != null) notes.notify(TRIP_NOTE, tripNote(card, title, text));
        } catch (RuntimeException ignored) {}
    }

    private static final class Card {
        final TripProgress.Ride ride;
        final TripProgress progress;
        final String then;

        Card(TripProgress.Ride ride, TripProgress progress, String then) {
            this.ride = ride;
            this.progress = progress;
            this.then = then;
        }
    }

    private Notification tripNote(Card card, String title, String text) {
        if (livePill && card != null && Build.VERSION.SDK_INT >= 36) {
            NotificationManager notes = getSystemService(NotificationManager.class);
            if (notes != null && notes.canPostPromotedNotifications()) {
                try {
                    return livePillNote(card, title, text);
                } catch (Throwable t) {
                    Log.w(TAG, "Could not build live pill notification", t);
                }
            }
        }
        NotificationCompat.Builder note = new NotificationCompat.Builder(this, TRIP_CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_train)
            .setContentTitle(title)
            .setContentText(text)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setGroup(TRIP_CHANNEL)
            .setShowWhen(false)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setCategory(NotificationCompat.CATEGORY_NAVIGATION)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .setContentIntent(openApp())
            .addAction(0, "End trip", command(END));
        if (card != null) {
            note
                .setColor(card.ride.color)
                .setStyle(new NotificationCompat.DecoratedCustomViewStyle())
                .setCustomContentView(TripCard.small(this, card.ride, card.progress))
                .setCustomBigContentView(TripCard.big(this, card.ride, card.progress, card.then));
        }
        return note.build();
    }

    /** High-contrast circular train tracker badge (visible on both light & dark shades). */
    private Icon trainTrackerIcon(int lineColor) {
        if (trainIcon == null || trainIcon.isRecycled() || trainIconColor != lineColor) {
            int sz = 56;
            Bitmap bmp = Bitmap.createBitmap(sz, sz, Bitmap.Config.ARGB_8888);
            Canvas canvas = new Canvas(bmp);
            Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
            float r = sz / 2f;
            // Solid line-color circle with crisp white rim
            paint.setColor(Color.WHITE);
            canvas.drawCircle(r, r, r - 1f, paint);
            paint.setColor(lineColor);
            canvas.drawCircle(r, r, r - 4.5f, paint);
            Drawable d = ContextCompat.getDrawable(this, R.drawable.ic_stat_train);
            if (d != null) {
                d = d.mutate();
                int pad = 13;
                d.setTint(contrastInk(lineColor));
                d.setBounds(pad, pad, sz - pad, sz - pad);
                d.draw(canvas);
            }
            trainIcon = bmp;
            trainIconColor = lineColor;
        }
        return Icon.createWithBitmap(trainIcon);
    }

    /** Clean circular line badge (e.g. L1, L3, WR, CR) replacing the default target icon. */
    private Icon lineCodeBadge(String lineName, int lineColor) {
        String code = shortLineCode(lineName);
        String key = code + ":" + lineColor;
        if (lineBadge == null || lineBadge.isRecycled() || !key.equals(lineBadgeKey)) {
            int sz = 96;
            Bitmap bmp = Bitmap.createBitmap(sz, sz, Bitmap.Config.ARGB_8888);
            Canvas canvas = new Canvas(bmp);
            Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
            paint.setColor(lineColor);
            canvas.drawCircle(sz / 2f, sz / 2f, sz / 2f - 2f, paint);
            paint.setColor(contrastInk(lineColor));
            paint.setTypeface(Typeface.create(Typeface.DEFAULT, Typeface.BOLD));
            paint.setTextAlign(Paint.Align.CENTER);
            paint.setTextSize(code.length() >= 3 ? 30f : 38f);
            Paint.FontMetrics fm = paint.getFontMetrics();
            float y = sz / 2f - (fm.ascent + fm.descent) / 2f;
            canvas.drawText(code, sz / 2f, y, paint);
            lineBadge = bmp;
            lineBadgeKey = key;
        }
        return Icon.createWithBitmap(lineBadge);
    }

    private static int contrastInk(int bg) {
        double lum = (0.299 * Color.red(bg) + 0.587 * Color.green(bg) + 0.114 * Color.blue(bg)) / 255.0;
        return lum > 0.62 ? Color.rgb(18, 18, 22) : Color.WHITE;
    }

    private static String shortLineCode(String name) {
        if (name == null || name.isEmpty()) return "STN";
        String upper = name.toUpperCase(java.util.Locale.ROOT);
        if (upper.contains("2A")) return "2A";
        if (upper.contains("2B")) return "2B";
        if (upper.contains("NM1") || upper.contains("NAVI")) return "NM1";
        if (upper.contains("MONO")) return "M";
        if (upper.contains("LINE 1") || upper.contains("BLUE")) return "L1";
        if (upper.contains("LINE 3") || upper.contains("AQUA")) return "L3";
        if (upper.contains("LINE 4")) return "L4";
        if (upper.contains("LINE 7")) return "L7";
        if (upper.contains("LINE 9")) return "L9";
        if (upper.contains("WESTERN")) return "WR";
        if (upper.contains("CENTRAL")) return "CR";
        if (upper.contains("TRANS")) return "TH";
        if (upper.contains("HARBOUR")) return "HR";
        if (upper.contains("URAN") || upper.contains("PORT")) return "UR";
        return "STN";
    }

    @android.annotation.TargetApi(36)
    private Notification livePillNote(Card card, String title, String text) {
        int lineColor = card.ride.color;
        int dimColor = Color.argb(68, Color.red(lineColor), Color.green(lineColor), Color.blue(lineColor));
        int last = Math.max(1, card.ride.path.size() - 1);
        int max = last * 100;
        int progress = Math.max(0, Math.min(max, (int) Math.round(card.progress.at * 100)));

        Notification.ProgressStyle style = new Notification.ProgressStyle()
            .setStyledByProgress(true)
            .setProgress(progress)
            .setProgressTrackerIcon(trainTrackerIcon(lineColor));

        // 2-tone progress track: vivid line color behind the train, soft translucent ahead.
        if (progress > 0 && progress < max) {
            style.addProgressSegment(new Notification.ProgressStyle.Segment(progress).setColor(lineColor));
            style.addProgressSegment(new Notification.ProgressStyle.Segment(max - progress).setColor(dimColor));
        } else if (progress >= max) {
            style.addProgressSegment(new Notification.ProgressStyle.Segment(max).setColor(lineColor));
        } else {
            style.addProgressSegment(new Notification.ProgressStyle.Segment(max).setColor(dimColor));
        }

        // Station milestone dots along the bar (sampled cleanly up to ~8 stops).
        int step = Math.max(1, (int) Math.ceil(last / 7.0));
        for (int i = 0; i <= last; i += step) {
            int pos = i * 100;
            int dotColor = pos <= progress ? lineColor : Color.argb(180, Color.red(lineColor), Color.green(lineColor), Color.blue(lineColor));
            style.addProgressPoint(new Notification.ProgressStyle.Point(pos).setColor(dotColor));
        }
        if (last % step != 0) {
            style.addProgressPoint(new Notification.ProgressStyle.Point(max).setColor(lineColor));
        }

        Notification.Builder b = new Notification.Builder(this, TRIP_CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_train)
            .setLargeIcon(lineCodeBadge(card.ride.line, lineColor))
            .setContentTitle(title)
            .setContentText(card.then == null ? text : text + " \u00b7 " + card.then)
            .setSubText(card.ride.line)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setGroup(TRIP_CHANNEL)
            .setShowWhen(false)
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .setCategory(Notification.CATEGORY_NAVIGATION)
            .setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
            .setColor(lineColor)
            .setColorized(false)
            .setRequestPromotedOngoing(true)
            .setContentIntent(openApp())
            .addAction(new Notification.Action.Builder(null, "End trip", command(END)).build())
            .setStyle(style);
        String corner = card.progress.corner;
        if (corner != null && !corner.isEmpty() && corner.length() <= 7) {
            b.setShortCriticalText(corner);
        }
        return b.build();
    }

    private PendingIntent openApp() {
        Intent intent = new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(this, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private PendingIntent command(String action) {
        Intent intent = new Intent(this, TripAlarmService.class).setAction(action);
        return PendingIntent.getService(this, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }
}
