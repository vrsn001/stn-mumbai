package in.stnmumbai.app;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.os.SystemClock;
import android.text.format.DateFormat;
import android.view.View;
import android.widget.RemoteViews;
import java.util.Calendar;
import java.util.Date;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Home-screen widget: the next scheduled train of the commute, and one button that starts it.
 * The page leaves a day or more of departures here, so the widget needs neither network nor the app.
 */
public class NextTrainWidget extends AppWidgetProvider {

    static final String EXTRA_GO = "in.stnmumbai.app.GO";
    private static final String PREFS = "next_train_widget";
    private static final String TRIPS = "trips";
    private static final String TICK = "in.stnmumbai.app.WIDGET_TICK";

    static void save(Context context, String trips) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(TRIPS, trips).apply();
        redraw(context);
    }

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        redraw(context);
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        String action = intent.getAction();
        if (TICK.equals(action) || Intent.ACTION_TIME_CHANGED.equals(action) || Intent.ACTION_TIMEZONE_CHANGED.equals(action)) {
            redraw(context);
        } else {
            super.onReceive(context, intent);
        }
    }

    @Override
    public void onDisabled(Context context) {
        AlarmManager alarms = context.getSystemService(AlarmManager.class);
        if (alarms != null) alarms.cancel(tick(context));
    }

    private static PendingIntent tick(Context context) {
        Intent intent = new Intent(context, NextTrainWidget.class).setAction(TICK);
        return PendingIntent.getBroadcast(context, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static PendingIntent open(Context context, String go) {
        Intent intent = new Intent(context, MainActivity.class)
            .setAction("in.stnmumbai.app.WIDGET_" + (go == null ? "OPEN" : go))
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        if (go != null) intent.putExtra(EXTRA_GO, go);
        return PendingIntent.getActivity(context, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static void redraw(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        if (manager == null) return;
        ComponentName me = new ComponentName(context, NextTrainWidget.class);
        if (manager.getAppWidgetIds(me).length == 0) return;
        long now = System.currentTimeMillis();
        long[] next = new long[1];
        manager.updateAppWidget(me, draw(context, now, next));

        // Redraws just after the train has left. Not exact, and it never wakes a sleeping phone.
        AlarmManager alarms = context.getSystemService(AlarmManager.class);
        if (alarms != null && next[0] > 0) alarms.set(AlarmManager.RTC, next[0] + 1000, tick(context));
    }

    private static RemoteViews draw(Context context, long now, long[] nextOut) {
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_next_train);
        views.setOnClickPendingIntent(R.id.widget_root, open(context, null));
        JSONObject trip = pick(context, now);
        if (trip == null) return message(context, views, R.string.widget_set_up);

        JSONArray at = trip.optJSONArray("at");
        int i = 0;
        int count = at == null ? 0 : at.length();
        while (i < count && at.optLong(i) * 1000 <= now) i++;
        if (i >= count) return message(context, views, R.string.widget_refresh);

        long next = at.optLong(i) * 1000;
        nextOut[0] = next;
        views.setTextViewText(R.id.widget_title, context.getString(R.string.widget_from, trip.optString("from")));
        views.setTextViewText(R.id.widget_time, clock(context, next));
        views.setViewVisibility(R.id.widget_time, View.VISIBLE);
        // Hours away, a ticking countdown says nothing useful.
        boolean soon = next - now < 60 * 60_000L;
        views.setViewVisibility(R.id.widget_count, soon ? View.VISIBLE : View.GONE);
        if (soon) {
            views.setChronometerCountDown(R.id.widget_count, true);
            views.setChronometer(R.id.widget_count, SystemClock.elapsedRealtime() + (next - now), context.getString(R.string.widget_in), true);
        }
        StringBuilder then = new StringBuilder();
        for (int k = i + 1; k < Math.min(count, i + 3); k++) {
            if (then.length() > 0) then.append(", ");
            then.append(clock(context, at.optLong(k) * 1000));
        }
        views.setTextViewText(
            R.id.widget_sub,
            then.length() > 0
                ? context.getString(R.string.widget_then, trip.optString("towards"), then)
                : context.getString(R.string.widget_towards, trip.optString("towards"))
        );
        String target = trip.optString("target");
        views.setViewVisibility(R.id.widget_go, View.VISIBLE);
        views.setTextViewText(
            R.id.widget_go,
            context.getString("home".equals(target) ? R.string.widget_go_home : R.string.widget_go_work, trip.optInt("minutes"))
        );
        views.setOnClickPendingIntent(R.id.widget_go, open(context, target));
        return views;
    }

    private static RemoteViews message(Context context, RemoteViews views, int text) {
        views.setTextViewText(R.id.widget_title, context.getString(R.string.app_name));
        views.setTextViewText(R.id.widget_sub, context.getString(text));
        views.setViewVisibility(R.id.widget_time, View.GONE);
        views.setViewVisibility(R.id.widget_count, View.GONE);
        views.setViewVisibility(R.id.widget_go, View.GONE);
        return views;
    }

    private static String clock(Context context, long ms) {
        return DateFormat.getTimeFormat(context).format(new Date(ms));
    }

    /** To work until 1 pm, home after that. */
    private static JSONObject pick(Context context, long now) {
        Calendar cal = Calendar.getInstance();
        cal.setTimeInMillis(now);
        int hour = cal.get(Calendar.HOUR_OF_DAY);
        String want = hour >= 3 && hour < 13 ? "work" : "home";
        try {
            JSONArray trips = new JSONArray(context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(TRIPS, "[]"));
            for (int i = 0; i < trips.length(); i++) {
                JSONObject trip = trips.getJSONObject(i);
                if (want.equals(trip.optString("target"))) return trip;
            }
            return trips.length() > 0 ? trips.getJSONObject(0) : null;
        } catch (JSONException e) {
            return null;
        }
    }
}
