package in.stnmumbai.app;

import android.Manifest;
import android.annotation.SuppressLint;
import android.content.Context;
import android.content.pm.PackageManager;
import android.location.GnssStatus;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

/** Tells the satellite screen which satellites the phone hears. Runs only while that screen is open. */
@CapacitorPlugin(
    name = "Gnss",
    permissions = @Permission(
        alias = "location",
        strings = { Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION }
    )
)
public class GnssPlugin extends Plugin {

    private final Handler main = new Handler(Looper.getMainLooper());
    private boolean running = false;
    private Integer firstFixMs = null;

    /** Android reports satellites only while something asks for satellite positions. */
    private final LocationListener keepAwake = new LocationListener() {
        @Override
        public void onLocationChanged(Location location) {}

        @Override
        public void onProviderEnabled(String provider) {}

        @Override
        public void onProviderDisabled(String provider) {}

        @Override
        @SuppressWarnings("deprecation")
        public void onStatusChanged(String provider, int status, Bundle extras) {}
    };

    private final GnssStatus.Callback callback = new GnssStatus.Callback() {
        @Override
        public void onFirstFix(int ttffMillis) {
            firstFixMs = ttffMillis;
        }

        @Override
        public void onSatelliteStatusChanged(GnssStatus status) {
            JSArray list = new JSArray();
            for (int i = 0; i < status.getSatelliteCount(); i++) {
                JSObject sat = new JSObject();
                sat.put("id", status.getSvid(i));
                sat.put("system", nameOf(status.getConstellationType(i)));
                sat.put("cn0", Math.round(status.getCn0DbHz(i) * 10) / 10.0);
                sat.put("used", status.usedInFix(i));
                list.put(sat);
            }
            JSObject data = new JSObject();
            data.put("satellites", list);
            data.put("firstFixSec", firstFixMs == null ? JSObject.NULL : Math.round(firstFixMs / 100.0) / 10.0);
            notifyListeners("status", data);
        }
    };

    private static String nameOf(int type) {
        switch (type) {
            case GnssStatus.CONSTELLATION_GPS: return "GPS";
            case GnssStatus.CONSTELLATION_IRNSS: return "NavIC";
            case GnssStatus.CONSTELLATION_GLONASS: return "GLONASS";
            case GnssStatus.CONSTELLATION_GALILEO: return "Galileo";
            case GnssStatus.CONSTELLATION_BEIDOU: return "BeiDou";
            case GnssStatus.CONSTELLATION_QZSS: return "QZSS";
            case GnssStatus.CONSTELLATION_SBAS: return "SBAS";
            default: return "Other";
        }
    }

    private LocationManager manager() {
        return (LocationManager) getContext().getSystemService(Context.LOCATION_SERVICE);
    }

    @PluginMethod
    public void start(PluginCall call) {
        if (hasPreciseLocation()) answer(call);
        else requestPermissionForAlias("location", call, "afterPermission");
    }

    @PermissionCallback
    private void afterPermission(PluginCall call) {
        answer(call);
    }

    private boolean hasPreciseLocation() {
        return ContextCompat.checkSelfPermission(getContext(), Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    private void answer(PluginCall call) {
        main.post(() -> {
            String reason = begin();
            JSObject res = new JSObject();
            res.put("started", reason == null);
            if (reason != null) res.put("reason", reason);
            call.resolve(res);
        });
    }

    /** Null when it started, else why it could not. */
    @SuppressLint("MissingPermission")
    private String begin() {
        if (running) return null;
        if (!hasPreciseLocation()) return "permission";
        LocationManager lm = manager();
        if (lm == null || !lm.getAllProviders().contains(LocationManager.GPS_PROVIDER)) return "unsupported";
        if (!lm.isProviderEnabled(LocationManager.GPS_PROVIDER)) return "gps_off";
        try {
            firstFixMs = null;
            lm.requestLocationUpdates(LocationManager.GPS_PROVIDER, 1000, 0, keepAwake, Looper.getMainLooper());
            if (!lm.registerGnssStatusCallback(callback, main)) {
                lm.removeUpdates(keepAwake);
                return "unsupported";
            }
        } catch (RuntimeException e) {
            lm.removeUpdates(keepAwake);
            return "unsupported";
        }
        running = true;
        return null;
    }

    private void end() {
        if (!running) return;
        running = false;
        LocationManager lm = manager();
        if (lm == null) return;
        lm.unregisterGnssStatusCallback(callback);
        lm.removeUpdates(keepAwake);
    }

    @PluginMethod
    public void stop(PluginCall call) {
        main.post(() -> {
            end();
            call.resolve();
        });
    }

    private boolean resume = false;

    @Override
    protected void handleOnPause() {
        resume = running;
        end();
    }

    @Override
    protected void handleOnResume() {
        if (resume) begin();
        resume = false;
    }

    @Override
    protected void handleOnDestroy() {
        end();
    }
}
