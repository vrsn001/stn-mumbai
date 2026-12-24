package in.stnmumbai.app;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/** Decides when a stop alarm is due. No Android code, so it can be tested on its own. */
final class TripWatch {

    /** Worse fixes than this (often cell towers underground) could ring at the wrong station. */
    static final float MAX_ACCURACY_M = 300f;

    static final class Point {
        final double lat;
        final double lng;
        final double radiusM;

        Point(double lat, double lng, double radiusM) {
            this.lat = lat;
            this.lng = lng;
            this.radiusM = radiusM;
        }
    }

    /** One place to get off. It rings near any of its points; the last point is the stop itself. */
    static final class Stop {
        final String id;
        final String title;
        final String body;
        final List<Point> points;
        /** Null for an alarm set on a single station, without a route. */
        final TripProgress.Ride ride;

        Stop(String id, String title, String body, List<Point> points, TripProgress.Ride ride) {
            this.id = id;
            this.title = title;
            this.body = body;
            this.points = points;
            this.ride = ride;
        }
    }

    private List<Stop> stops = new ArrayList<>();
    private final Set<String> rung = new HashSet<>();

    /** Replaces the stops still ahead. Stops that already rang never ring twice. */
    void setStops(List<Stop> next) {
        stops = new ArrayList<>(next);
    }

    /** The next stop that has not rung, or null when the trip is done. */
    Stop next() {
        for (Stop stop : stops) if (!rung.contains(stop.id)) return stop;
        return null;
    }

    /** The stop after the next one, or null. */
    Stop afterNext() {
        Stop next = next();
        boolean past = false;
        for (Stop stop : stops) {
            if (past && !rung.contains(stop.id)) return stop;
            past |= stop == next;
        }
        return null;
    }

    /** Marks a stop as rung. Returns false when it had already rung. */
    boolean markRung(String id) {
        return rung.add(id);
    }

    Stop find(String id) {
        for (Stop stop : stops) if (stop.id.equals(id)) return stop;
        return null;
    }

    /** Stops are watched in order, so a later change of trains cannot ring early. */
    Stop dueAt(double lat, double lng, float accuracyM) {
        Stop stop = next();
        if (stop == null || accuracyM > MAX_ACCURACY_M) return null;
        for (Point p : stop.points) if (distanceM(lat, lng, p.lat, p.lng) <= p.radiusM) return stop;
        return null;
    }

    static double distanceM(double lat1, double lng1, double lat2, double lng2) {
        double dLat = Math.toRadians(lat2 - lat1);
        double dLng = Math.toRadians(lng2 - lng1);
        double a = Math.pow(Math.sin(dLat / 2), 2)
            + Math.cos(Math.toRadians(lat1)) * Math.cos(Math.toRadians(lat2)) * Math.pow(Math.sin(dLng / 2), 2);
        return 2 * 6_371_000 * Math.asin(Math.sqrt(Math.min(1.0, a)));
    }
}
