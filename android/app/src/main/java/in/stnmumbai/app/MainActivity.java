package in.stnmumbai.app;

import android.content.Intent;
import android.os.Build;
import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(TripAlarmPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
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

    /** Only a ringing alarm may appear over the lock screen. */
    private void showOverLockScreen() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O_MR1) return;
        setShowWhenLocked(TripAlarmService.ringing != null);
        setTurnScreenOn(TripAlarmService.ringing != null);
    }
}
