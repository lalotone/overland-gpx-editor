package com.wails.app;

import android.annotation.SuppressLint;
import android.content.Context;
import android.content.Intent;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.location.altitude.AltitudeConverter;
import android.os.Build;
import android.os.Bundle;
import android.os.HandlerThread;
import android.util.Log;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;
import java.io.IOException;

/**
 * One GPS subscription shared by following (while the app is on screen) and
 * recording (while {@link RideService} holds a foreground service). Fixes are
 * handled on their own thread, never on the UI thread or through the WebView,
 * so a throttled or destroyed page cannot cost a recording any points.
 */
final class RideLocation {
    private static final String TAG = "OverlandRide";
    private static final Object LOCK = new Object();

    private static HandlerThread thread;
    private static LocationListener listener;
    private static boolean following;
    private static RideJournal journal;
    private static Location latest;
    private static String error = "";
    private static Object altitude;

    private RideLocation() {}

    static File journalFile(Context context) {
        return new File(context.getFilesDir(), "overland/ride/active.jsonl");
    }

    static void setFollowing(Context context, boolean on) {
        synchronized (LOCK) {
            following = on;
            update(context.getApplicationContext());
        }
    }

    static void startRecording(Context context) throws IOException {
        synchronized (LOCK) {
            if (journal != null) return;
            journal = new RideJournal(journalFile(context), System.currentTimeMillis());
            error = "";
            update(context.getApplicationContext());
        }
    }

    /** When this returns the file is complete and no more points will follow. */
    static void stopRecording(Context context) {
        synchronized (LOCK) {
            closeJournal();
            update(context.getApplicationContext());
        }
    }

    static void fail(String code) {
        synchronized (LOCK) { error = code; }
    }

    /** Polled by the page: {recording, error, fix?}. */
    static String state() {
        synchronized (LOCK) {
            try {
                JSONObject state = new JSONObject().put("recording", journal != null).put("error", error);
                if (latest != null) {
                    JSONObject fix = new JSONObject()
                        .put("lat", latest.getLatitude()).put("lon", latest.getLongitude())
                        .put("accuracyM", latest.getAccuracy()).put("time", latest.getTime());
                    if (latest.hasSpeed()) fix.put("speedKmh", latest.getSpeed() * 3.6);
                    if (latest.hasBearing()) fix.put("bearing", latest.getBearing());
                    state.put("fix", fix);
                }
                return state.toString();
            } catch (JSONException impossible) {
                return "{}";
            }
        }
    }

    @SuppressLint("MissingPermission") // SecurityException is handled below.
    private static void update(Context context) {
        LocationManager manager = (LocationManager) context.getSystemService(Context.LOCATION_SERVICE);
        boolean wanted = following || journal != null;
        if (!wanted) {
            if (listener != null) manager.removeUpdates(listener);
            if (thread != null) thread.quitSafely();
            listener = null;
            thread = null;
            // An old position must not greet the next ride as if it were live.
            latest = null;
            return;
        }
        if (listener != null) return;
        HandlerThread worker = new HandlerThread("overland-ride");
        worker.start();
        LocationListener next = new LocationListener() {
            @Override public void onLocationChanged(Location location) { receive(context, this, location); }
            @Override public void onProviderDisabled(String provider) { fail("provider"); }
            @Override public void onProviderEnabled(String provider) {
                synchronized (LOCK) { if ("provider".equals(error)) error = ""; }
            }
            // Abstract before Android 11: leaving it out crashes there.
            @Override public void onStatusChanged(String provider, int status, Bundle extras) {}
        };
        try {
            // GPS rather than network positions: a cell tower is not a track.
            // The provider reports disabled through the listener if it is off.
            manager.requestLocationUpdates(LocationManager.GPS_PROVIDER, 1000, 0, next, worker.getLooper());
            listener = next;
            thread = worker;
            error = manager.isProviderEnabled(LocationManager.GPS_PROVIDER) ? "" : "provider";
        } catch (SecurityException denied) {
            worker.quit();
            error = "permission";
        } catch (IllegalArgumentException noGps) {
            worker.quit();
            error = "provider";
        }
    }

    private static void receive(Context context, LocationListener source, Location location) {
        Double elevation = null;
        synchronized (LOCK) {
            if (source != listener) return;
        }
        // May read the geoid model from disk, so it stays outside the lock.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) elevation = seaLevel(context, location);
        synchronized (LOCK) {
            if (source != listener) return;
            latest = location;
            if ("provider".equals(error)) error = "";
            if (journal == null) return;
            try {
                journal.add(location.getTime(), location.getLatitude(), location.getLongitude(),
                    location.hasAccuracy() ? location.getAccuracy() : Float.NaN, elevation);
            } catch (IOException full) {
                Log.e(TAG, "ride recording stopped", full);
                closeJournal();
                error = "storage";
                // The notification must not go on claiming to record.
                context.stopService(new Intent(context, RideService.class));
            }
        }
    }

    /**
     * Location.getAltitude() is height above the WGS-84 ellipsoid, about 50 m
     * above sea level across Spain, so it is never stored as elevation. Only
     * Android 14+ converts it; older phones record no elevation and the editor
     * can read it from the terrain model instead.
     */
    @androidx.annotation.RequiresApi(Build.VERSION_CODES.UPSIDE_DOWN_CAKE)
    private static Double seaLevel(Context context, Location location) {
        if (!location.hasAltitude()) return null;
        try {
            if (!location.hasMslAltitude()) {
                if (altitude == null) altitude = new AltitudeConverter();
                ((AltitudeConverter) altitude).addMslAltitudeToLocation(context, location);
            }
            return location.hasMslAltitude() ? location.getMslAltitudeMeters() : null;
        } catch (IOException | IllegalArgumentException unavailable) {
            return null;
        }
    }

    private static void closeJournal() {
        if (journal == null) return;
        try {
            journal.close();
        } catch (IOException failed) {
            Log.e(TAG, "closing the ride journal", failed);
        }
        journal = null;
    }
}
