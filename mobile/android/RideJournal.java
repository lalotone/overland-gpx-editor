package com.wails.app;

import java.io.Closeable;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.RandomAccessFile;
import java.nio.charset.StandardCharsets;
import java.util.Locale;

/**
 * The ride being recorded, as one JSON object per line, appended as it happens.
 *
 * Every accepted fix reaches the file at once, so a process Android kills
 * loses nothing and a lost battery loses at most SYNC_MILLIS. Opening never
 * truncates: an interrupted ride continues in a new segment, because the
 * ground between two segments was not recorded.
 *
 * Lines are {"seg":millis} or {"t":millis,"lat":..,"lon":..,"acc":metres} with
 * "ele" only when Android supplied a height above mean sea level. The mobile
 * Go host reads the file (mobile/host/ride.go).
 */
final class RideJournal implements Closeable {
    /** A worse fix than this says which valley, not which track. */
    static final float MAX_ACCURACY_M = 50;
    /** Closer fixes are mostly jitter, which would add distance while parked. */
    static final double MIN_STEP_M = 5;
    private static final long SYNC_MILLIS = 15_000;

    private final FileOutputStream out;
    private boolean hasLast;
    private double lastLat, lastLon;
    private long lastTime, lastSync;

    RideJournal(File file, long now) throws IOException {
        File directory = file.getParentFile();
        if (directory != null && !directory.isDirectory() && !directory.mkdirs()) {
            throw new IOException("Cannot create the ride directory.");
        }
        boolean torn = false;
        if (file.length() > 0) {
            try (RandomAccessFile existing = new RandomAccessFile(file, "r")) {
                existing.seek(existing.length() - 1);
                torn = existing.read() != '\n';
            }
        }
        out = new FileOutputStream(file, true);
        // Finish a line cut short by power loss so it cannot swallow the next.
        write((torn ? "\n" : "") + "{\"seg\":" + now + "}\n");
        sync(now);
    }

    /** Appends a fix, or returns false when it is too vague, old or close. */
    boolean add(long time, double lat, double lon, float accuracy, Double elevation) throws IOException {
        if (!finite(lat) || !finite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return false;
        if (!(accuracy >= 0 && accuracy <= MAX_ACCURACY_M)) return false;
        if (hasLast && (time <= lastTime || metres(lastLat, lastLon, lat, lon) < MIN_STEP_M)) return false;
        StringBuilder line = new StringBuilder(96);
        line.append("{\"t\":").append(time)
            .append(String.format(Locale.ROOT, ",\"lat\":%.7f,\"lon\":%.7f,\"acc\":%.1f", lat, lon, accuracy));
        if (elevation != null && finite(elevation)) {
            line.append(String.format(Locale.ROOT, ",\"ele\":%.1f", elevation));
        }
        write(line.append("}\n").toString());
        hasLast = true;
        lastLat = lat;
        lastLon = lon;
        lastTime = time;
        if (time - lastSync >= SYNC_MILLIS) sync(time);
        return true;
    }

    @Override
    public void close() throws IOException {
        try {
            out.getFD().sync();
        } finally {
            out.close();
        }
    }

    private void write(String line) throws IOException {
        out.write(line.getBytes(StandardCharsets.UTF_8));
    }

    private void sync(long now) throws IOException {
        out.getFD().sync();
        lastSync = now;
    }

    private static boolean finite(double value) {
        return !Double.isNaN(value) && !Double.isInfinite(value);
    }

    /** Good to millimetres over a few metres; used only to thin points. */
    private static double metres(double lat1, double lon1, double lat2, double lon2) {
        double x = Math.toRadians(lon2 - lon1) * Math.cos(Math.toRadians((lat1 + lat2) / 2));
        double y = Math.toRadians(lat2 - lat1);
        return Math.sqrt(x * x + y * y) * 6371008.8;
    }
}
