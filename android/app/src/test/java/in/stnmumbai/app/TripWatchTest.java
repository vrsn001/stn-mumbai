package in.stnmumbai.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.util.Arrays;
import java.util.List;
import org.junit.Test;

public class TripWatchTest {

    private static TripWatch.Stop stop(String id, double lat, double lng) {
        return new TripWatch.Stop(id, id, "", List.of(new TripWatch.Point(lat, lng, 350)), null);
    }

    private static TripWatch watching(TripWatch.Stop... stops) {
        TripWatch watch = new TripWatch();
        watch.setStops(Arrays.asList(stops));
        return watch;
    }

    @Test
    public void ringsInsideTheCircleOnly() {
        TripWatch watch = watching(stop("a", 19.10, 72.85));
        assertNull(watch.dueAt(19.11, 72.85, 10));
        assertEquals("a", watch.dueAt(19.1025, 72.85, 10).id);
    }

    @Test
    public void ignoresRoughPositions() {
        assertNull(watching(stop("a", 19.10, 72.85)).dueAt(19.10, 72.85, 900));
    }

    @Test
    public void takesStopsInOrderAndNeverRingsTwice() {
        TripWatch watch = watching(stop("a", 19.10, 72.85), stop("b", 19.20, 72.90));
        assertNull(watch.dueAt(19.20, 72.90, 10));
        assertTrue(watch.markRung("a"));
        assertFalse(watch.markRung("a"));
        assertNull(watch.dueAt(19.10, 72.85, 10));
        assertEquals("b", watch.dueAt(19.20, 72.90, 10).id);
        watch.markRung("b");
        assertNull(watch.next());
    }

    @Test
    public void keepsRungStopsQuietWhenTheTripIsSentAgain() {
        TripWatch watch = watching(stop("a", 19.10, 72.85));
        watch.markRung("a");
        watch.setStops(List.of(stop("a", 19.10, 72.85), stop("b", 19.20, 72.90)));
        assertEquals("b", watch.next().id);
    }
}
