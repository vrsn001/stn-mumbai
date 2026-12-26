package in.stnmumbai.app;

import android.content.Intent;
import android.os.Build;
import android.os.Bundle;
import android.view.Display;
import android.view.WindowManager;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(TripAlarmPlugin.class);
        registerPlugin(NfcCardPlugin.class);
        registerPlugin(GnssPlugin.class);
        registerPlugin(HomeWidgetPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        useSmoothestRefreshRate();
        showOverLockScreen();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        showOverLockScreen();
    }

    @Override
    public void onStop() {
        super.onStop();
        if (TripAlarmService.ringing == null) showOverLockScreen();
    }

    /** Many phones hold an app at 60 frames a second unless it asks for more. */
    @SuppressWarnings("deprecation")
    private void useSmoothestRefreshRate() {
        Display display = Build.VERSION.SDK_INT >= Build.VERSION_CODES.R
            ? getDisplay()
            : getWindowManager().getDefaultDisplay();
        if (display == null) return;
        float best = 60;
        for (float rate : display.getSupportedRefreshRates()) {
            if (rate > best && rate < 166) best = rate;
        }
        WindowManager.LayoutParams params = getWindow().getAttributes();
        params.preferredRefreshRate = best;
        getWindow().setAttributes(params);
    }

    /** Only a ringing alarm may appear over the lock screen. */
    private void showOverLockScreen() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O_MR1) return;
        setShowWhenLocked(TripAlarmService.ringing != null);
        setTurnScreenOn(TripAlarmService.ringing != null);
    }
}
