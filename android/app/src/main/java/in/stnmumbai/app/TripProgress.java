package in.stnmumbai.app;

import java.util.List;
import java.util.Locale;

/** Works out what the live card says. No Android code, so it can be tested on its own. */
final class TripProgress {

    /** Further than this from the line, the rider is still on the way to the first station. */
    private static final double OFF_LINE_M = 1500;
    private static final double AT_STATION_M = 250;

    static final class Station {
        final String name;
        final double lat;
        final double lng;

        Station(String name, double lat, double lng) {
            this.name = name;
            this.lat = lat;
            this.lng = lng;
        }
    }

    /** The train ride that ends at a stop. */
    static final class Ride {
        final String line;
        final int color;
        final double minutes;
        final List<Station> path;

        Ride(String line, int color, double minutes, List<Station> path) {
            this.line = line;
            this.color = color;
            this.minutes = minutes;
            this.path = path;
        }

        String from() {
            return path.get(0).name;
        }

        String to() {
            return path.get(path.size() - 1).name;
        }
    }

    final String title;
    final String detail;
    /** Short time or distance for the corner of the card. Empty when unknown. */
    final String corner;
    /** Position in stations: 2.5 is halfway between the third and fourth. */
    final double at;
    /** The ride is over, or the rider is somewhere else. */
    final boolean offTrain;

    private TripProgress(String title, String detail, String corner, double at, boolean offTrain) {
        this.title = title;
        this.detail = detail;
        this.corner = corner;
        this.at = at;
        this.offTrain = offTrain;
    }

    static TripProgress waiting(Ride ride) {
        return new TripProgress("To " + ride.to(), "Spotting your train... hang tight", "", 0, false);
    }

    static TripProgress at(Ride ride, double lat, double lng) {
        List<Station> path = ride.path;
        int last = path.size() - 1;
        double best = Double.MAX_VALUE;
        int seg = 0;
        double part = 0;
        for (int i = 0; i < last; i++) {
            Station a = path.get(i);
            Station b = path.get(i + 1);
            // Flat map is exact enough between two stations.
            double kx = Math.cos(Math.toRadians(lat));
            double bx = (b.lng - a.lng) * kx;
            double by = b.lat - a.lat;
            double px = (lng - a.lng) * kx;
            double py = lat - a.lat;
            double len = bx * bx + by * by;
            double u = len == 0 ? 0 : Math.max(0, Math.min(1, (px * bx + py * by) / len));
            double off = TripWatch.distanceM(lat, lng, a.lat + u * (b.lat - a.lat), a.lng + u * (b.lng - a.lng));
            if (off < best) {
                best = off;
                seg = i;
                part = u;
            }
        }

        if (best > OFF_LINE_M) {
            Station first = path.get(0);
            double m = TripWatch.distanceM(lat, lng, first.lat, first.lng);
            return new TripProgress("Go to " + first.name, "Then " + stops(last) + " to " + ride.to() + " \u00b7 chalo!", distance(m), 0, true);
        }

        double total = 0;
        double left = 0;
        for (int i = 0; i < last; i++) {
            Station a = path.get(i);
            Station b = path.get(i + 1);
            double d = TripWatch.distanceM(a.lat, a.lng, b.lat, b.lng);
            total += d;
            if (i == seg) left += d * (1 - part);
            else if (i > seg) left += d;
        }
        int near = part < 0.5 ? seg : seg + 1;
        Station close = path.get(near);
        boolean atStation = TripWatch.distanceM(lat, lng, close.lat, close.lng) <= AT_STATION_M;
        int ahead = atStation ? near + 1 : seg + 1;
        int stopsLeft = last - ahead + 1;
        String corner = Math.max(1, Math.round(ride.minutes * (total == 0 ? 0 : left / total))) + " min";
        double at = seg + part;

        if (stopsLeft <= 0) return new TripProgress("You made it to " + ride.to() + "!", "Step out safe \u00b7 mind the gap", "", last, true);
        String title = stopsLeft == 1 ? ride.to() + " is next!" : stops(stopsLeft) + " to " + ride.to();
        String next = path.get(ahead).name;
        String detail;
        if (atStation) {
            detail = stopsLeft == 1
                ? "At " + close.name + " \u00b7 move near the door"
                : "At " + close.name + " \u00b7 next " + next;
        } else if (stopsLeft == 1) {
            detail = "Bags ready, eyes up \u2014 your stop is next";
        } else if (stopsLeft == 2) {
            detail = "Next: " + next + " \u00b7 wrap up that reel";
        } else if (stopsLeft <= 4) {
            detail = "Next: " + next + " \u00b7 cruising smooth";
        } else {
            detail = "Next: " + next + " \u00b7 vibe mode on";
        }
        return new TripProgress(title, detail, corner, at, false);
    }

    private static String stops(int n) {
        return n + (n == 1 ? " stop" : " stops");
    }

    static String distance(double m) {
        return m >= 1000 ? String.format(Locale.ENGLISH, "%.1f km", m / 1000) : Math.round(m / 10) * 10 + " m";
    }
}
