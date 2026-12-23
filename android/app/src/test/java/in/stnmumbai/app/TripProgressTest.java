package in.stnmumbai.app;

import static org.junit.Assert.assertEquals;

import java.util.List;
import org.junit.Test;

public class TripProgressTest {

    /** Four stations about 1.1 km apart, going north. */
    private static final TripProgress.Ride RIDE = new TripProgress.Ride(
        "Blue Line 1",
        0xFF1F5CFF,
        9,
        List.of(
            new TripProgress.Station("A", 19.10, 72.85),
            new TripProgress.Station("B", 19.11, 72.85),
            new TripProgress.Station("C", 19.12, 72.85),
            new TripProgress.Station("D", 19.13, 72.85)
        )
    );

    private static void check(double lat, double lng, String title, String detail, String corner) {
        TripProgress p = TripProgress.at(RIDE, lat, lng);
        assertEquals(title, p.title);
        assertEquals(detail, p.detail);
        assertEquals(corner, p.corner);
    }

    @Test
    public void countsDownTheStops() {
        check(19.10, 72.85, "3 stops to D", "At A \u00b7 next B", "9 min");
        check(19.105, 72.85, "3 stops to D", "Next: B \u00b7 cruising smooth", "8 min");
        check(19.115, 72.85, "2 stops to D", "Next: C \u00b7 wrap up that reel", "5 min");
        check(19.12, 72.85, "D is next!", "At C \u00b7 move near the door", "3 min");
        check(19.1245, 72.85, "D is next!", "Bags ready, eyes up \u2014 your stop is next", "2 min");
        check(19.13, 72.85, "You made it to D!", "Step out safe \u00b7 mind the gap", "");
    }

    @Test
    public void sendsTheRiderToTheFirstStationWhenAwayFromTheLine() {
        check(19.10, 72.90, "Go to A", "Then 3 stops to D \u00b7 chalo!", "5.3 km");
    }

    @Test
    public void movesAlongTheTrack() {
        assertEquals(1.5, TripProgress.at(RIDE, 19.115, 72.85).at, 0.01);
    }
}
