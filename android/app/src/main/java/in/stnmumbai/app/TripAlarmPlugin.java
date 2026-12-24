package in.stnmumbai.app;

import android.Manifest;
import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.location.Location;
import android.os.Build;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

/** Lets the web app set, ring and stop the native trip alarm. */
@CapacitorPlugin(
    name = "TripAlarm",
    permissions = {
        @Permission(alias = "location", strings = { Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION }),
        @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS })
    }
)
public class TripAlarmPlugin extends Plugin {

    private boolean askedForNotifications = false;
    private TripAlarmService.Listener mine;
    private Ringer preview;

    @Override
    public void load() {
        mine = new TripAlarmService.Listener() {
            @Override
            public void onLocation(Location fix) {
                JSObject data = new JSObject();
                data.put("lat", fix.getLatitude());
                data.put("lng", fix.getLongitude());
                data.put("acc", fix.hasAccuracy() ? fix.getAccuracy() : null);
                data.put("spd", fix.hasSpeed() ? fix.getSpeed() : null);
                notifyListeners("location", data);
            }

            @Override
            public void onRing(String id) {
                JSObject data = new JSObject();
                data.put("id", id);
                notifyListeners("ring", data, true);
            }

            @Override
            public void onSilenced() {
                notifyListeners("silenced", new JSObject(), true);
            }

            @Override
            public void onEnded() {
                prefs().edit().remove(TripAlarmService.END).apply();
                notifyListeners("ended", new JSObject(), true);
            }
        };
        TripAlarmService.listener = mine;
        // Catch up on what happened while the page was closed.
        if (prefs().getBoolean(TripAlarmService.END, false)) mine.onEnded();
        String ringing = TripAlarmService.ringing;
        if (ringing != null) mine.onRing(ringing);
    }

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences(TripAlarmService.PREFS, Context.MODE_PRIVATE);
    }

    @Override
    protected void handleOnPause() {
        if (preview != null) preview.stop();
    }

    @Override
    protected void handleOnDestroy() {
        if (TripAlarmService.listener == mine) TripAlarmService.listener = null;
        if (preview != null) preview.stop();
    }

    @PluginMethod
    public void arm(PluginCall call) {
        boolean askNotifications =
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            !askedForNotifications &&
            getPermissionState("notifications") != PermissionState.GRANTED;
        if (getPermissionState("location") != PermissionState.GRANTED || askNotifications) {
            askedForNotifications = true;
            requestAllPermissions(call, "afterPermissions");
        } else {
            startTrip(call);
        }
    }

    @PermissionCallback
    private void afterPermissions(PluginCall call) {
        if (getPermissionState("location") == PermissionState.GRANTED) startTrip(call);
        else call.reject("Location is not allowed");
    }

    private void startTrip(PluginCall call) {
        JSArray stops = call.getArray("stops");
        if (stops == null) {
            call.reject("Missing stops");
            return;
        }
        Context context = getContext();
        Activity activity = getActivity();
        if (context == null || activity == null || activity.isFinishing() || activity.isDestroyed()) {
            call.reject("The app is not ready to start the trip alarm");
            return;
        }
        boolean hasFine = ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED;
        boolean hasCoarse = ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
        if (!hasFine && !hasCoarse) {
            call.reject("Location is not allowed");
            return;
        }
        Intent intent = service(TripAlarmService.ARM);
        intent.putExtra("stops", stops.toString());
        intent.putExtra("mode", call.getString("mode", "loud"));
        intent.putExtra("livePill", call.getBoolean("livePill", true));
        try {
            if (TripAlarmService.running) context.startService(intent);
            else ContextCompat.startForegroundService(context, intent);
            call.resolve();
        } catch (RuntimeException e) {
            call.reject("Could not start the trip alarm", e);
        }
    }

    @PluginMethod
    public void ring(PluginCall call) {
        send(service(TripAlarmService.RING).putExtra("id", call.getString("id")), call);
    }

    @PluginMethod
    public void silence(PluginCall call) {
        if (preview != null) preview.stop();
        send(service(TripAlarmService.SILENCE), call);
    }

    /** Plays the chosen alarm as it will sound on the trip. Ends with silence(). */
    @PluginMethod
    public void preview(PluginCall call) {
        if (preview == null) preview = new Ringer(getContext());
        preview.start(call.getString("mode", "loud"));
        call.resolve();
    }

    @PluginMethod
    public void disarm(PluginCall call) {
        send(service(TripAlarmService.DISARM), call);
    }

    /** These only matter to a service that is already running. */
    private void send(Intent intent, PluginCall call) {
        boolean running = TripAlarmService.running;
        if (running) {
            try {
                getContext().startService(intent);
            } catch (IllegalStateException | SecurityException e) {
                call.reject("The trip alarm is not reachable", e);
                return;
            }
        }
        JSObject result = new JSObject();
        result.put("rang", running);
        call.resolve(result);
    }

    private Intent service(String action) {
        return new Intent(getContext(), TripAlarmService.class).setAction(action);
    }
}
