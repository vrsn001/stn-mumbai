package in.stnmumbai.app;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.MediaPlayer;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.util.Log;

/** The alarm's sound and vibration, at the phone's alarm volume. */
final class Ringer {

    private final Context context;
    private final Vibrator vibrator;
    private MediaPlayer player;

    Ringer(Context context) {
        this.context = context;
        this.vibrator = context.getSystemService(Vibrator.class);
    }

    void start(String mode) {
        stop();
        AudioAttributes asAlarm = new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_ALARM)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build();
        boolean gentle = "chime".equals(mode);
        long[] pattern = gentle ? new long[] { 0, 200, 1200 } : new long[] { 0, 700, 400, 700, 900 };
        if (vibrator != null && vibrator.hasVibrator()) {
            try {
                vibrator.vibrate(VibrationEffect.createWaveform(pattern, 0), asAlarm);
            } catch (RuntimeException ignored) {}
        }
        if ("vibrate".equals(mode)) return;
        try {
            Uri uri = RingtoneManager.getDefaultUri(gentle ? RingtoneManager.TYPE_NOTIFICATION : RingtoneManager.TYPE_ALARM);
            if (uri == null) return;
            MediaPlayer mp = new MediaPlayer();
            player = mp;
            mp.setAudioAttributes(asAlarm);
            mp.setDataSource(context, uri);
            mp.setLooping(true);
            mp.setOnPreparedListener(ready -> {
                if (ready == player) ready.start();
            });
            mp.setOnErrorListener((failed, what, extra) -> {
                Log.w("TripAlarm", "Alarm player error: what=" + what + " extra=" + extra);
                if (failed == player) player = null;
                failed.release();
                return true;
            });
            mp.prepareAsync();
        } catch (Exception e) {
            // No alarm sound chosen on this phone: the vibration and the notification remain.
            Log.w("TripAlarm", "Could not play the alarm sound", e);
            releasePlayer();
        }
    }

    void stop() {
        if (vibrator != null) {
            try {
                vibrator.cancel();
            } catch (RuntimeException ignored) {}
        }
        releasePlayer();
    }

    private void releasePlayer() {
        if (player != null) {
            player.release();
            player = null;
        }
    }
}
