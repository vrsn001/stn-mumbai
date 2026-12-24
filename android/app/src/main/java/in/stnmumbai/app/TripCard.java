package in.stnmumbai.app;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.drawable.Drawable;
import android.view.View;
import android.widget.RemoteViews;
import androidx.core.content.ContextCompat;
import androidx.core.graphics.ColorUtils;

/** The live trip card in the notification shade: line colour, stops left and a moving train. */
final class TripCard {

    private static final int DARK = 0xFF14140F;
    private static final int TRACK_W = 480;
    private static final int TRACK_H = 48;
    /** More dots than this would touch each other. */
    private static final int MAX_DOTS = 26;

    private TripCard() {}

    static RemoteViews small(Context context, TripProgress.Ride ride, TripProgress p) {
        return fill(context, R.layout.trip_card_small, ride, p);
    }

    static RemoteViews big(Context context, TripProgress.Ride ride, TripProgress p, String then) {
        RemoteViews v = fill(context, R.layout.trip_card_big, ride, p);
        int ink = inkOn(ride.color);
        v.setTextViewText(R.id.trip_line, ride.line);
        v.setTextColor(R.id.trip_line, ink);
        v.setTextViewText(R.id.trip_from, ride.from());
        v.setTextColor(R.id.trip_from, ink);
        v.setTextViewText(R.id.trip_to, ride.to());
        v.setTextColor(R.id.trip_to, ink);
        v.setImageViewBitmap(R.id.trip_track, track(context, ride, p.at, ink));
        v.setViewVisibility(R.id.trip_then, then == null ? View.GONE : View.VISIBLE);
        if (then != null) {
            v.setTextViewText(R.id.trip_then, then);
            v.setTextColor(R.id.trip_then, ink);
        }
        return v;
    }

    private static RemoteViews fill(Context context, int layout, TripProgress.Ride ride, TripProgress p) {
        RemoteViews v = new RemoteViews(context.getPackageName(), layout);
        int ink = inkOn(ride.color);
        v.setInt(R.id.trip_bg, "setColorFilter", ride.color);
        v.setTextViewText(R.id.trip_title, p.title);
        v.setTextColor(R.id.trip_title, ink);
        v.setTextViewText(R.id.trip_detail, p.detail);
        v.setTextColor(R.id.trip_detail, ink);
        v.setTextViewText(R.id.trip_corner, p.corner);
        v.setTextColor(R.id.trip_corner, ink);
        return v;
    }

    /** White or near-black, whichever reads better on the line's colour. */
    static int inkOn(int color) {
        return ColorUtils.calculateContrast(Color.WHITE, color) >= ColorUtils.calculateContrast(DARK, color) ? Color.WHITE : DARK;
    }

    private static Bitmap track(Context context, TripProgress.Ride ride, double at, int ink) {
        Bitmap bitmap = Bitmap.createBitmap(TRACK_W, TRACK_H, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(bitmap);
        Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        paint.setStrokeCap(Paint.Cap.ROUND);
        float r = TRACK_H / 2f - 2;
        float y = TRACK_H / 2f;
        float start = r + 1;
        float end = TRACK_W - r - 1;
        int last = Math.max(1, ride.path.size() - 1);
        float frac = Math.max(0f, Math.min(1f, (float) (at / last)));
        float train = start + (end - start) * frac;

        paint.setStrokeWidth(7);
        paint.setColor(ColorUtils.setAlphaComponent(ink, 90));
        canvas.drawLine(start, y, end, y, paint);
        paint.setColor(ink);
        canvas.drawLine(start, y, train, y, paint);

        if (last < MAX_DOTS) {
            for (int i = 0; i < last; i++) {
                float x = start + (end - start) * i / last;
                paint.setColor(ink);
                canvas.drawCircle(x, y, 6.5f, paint);
                paint.setColor(ride.color);
                canvas.drawCircle(x, y, 3.5f, paint);
            }
        }
        // The stop to get off at.
        paint.setColor(ink);
        canvas.drawCircle(end, y, 14, paint);
        paint.setColor(ride.color);
        canvas.drawCircle(end, y, 9, paint);
        paint.setColor(ink);
        canvas.drawCircle(end, y, 4.5f, paint);

        paint.setColor(ride.color);
        canvas.drawCircle(train, y, r + 2, paint);
        paint.setColor(ink);
        canvas.drawCircle(train, y, r, paint);
        Drawable icon = ContextCompat.getDrawable(context, R.drawable.ic_stat_train);
        if (icon != null) {
            int half = 14;
            icon = icon.mutate();
            icon.setTint(ride.color);
            icon.setBounds((int) train - half, (int) y - half, (int) train + half, (int) y + half);
            icon.draw(canvas);
        }
        return bitmap;
    }
}
