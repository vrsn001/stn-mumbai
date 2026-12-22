package in.stnmumbai.app;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.MediaPlayer;
import android.media.RingtoneManager;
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
        if (vibrator != null) vibrator.vibrate(VibrationEffect.createWaveform(pattern, 0), asAlarm);
        if ("vibrate".equals(mode)) return;
        try {
            player = new MediaPlayer();
            player.setAudioAttributes(asAlarm);
            player.setDataSource(
                context,
                RingtoneManager.getDefaultUri(gentle ? RingtoneManager.TYPE_NOTIFICATION : RingtoneManager.TYPE_ALARM)
            );
            player.setLooping(true);
            player.prepare();
            player.start();
        } catch (Exception e) {
            // No alarm sound chosen on this phone: the vibration and the notification remain.
            Log.w("TripAlarm", "Could not play the alarm sound", e);
        }
    }

    void stop() {
        if (vibrator != null) vibrator.cancel();
        if (player != null) player.release();
        player = null;
    }
}
