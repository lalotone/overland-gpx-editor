package com.wails.app;

import android.Manifest;
import android.app.Activity;
import android.app.Application;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.media.AudioManager;
import android.media.ToneGenerator;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;

/**
 * What ride mode needs from Android: live positions while the app is on
 * screen, and starting or stopping a recording. Recorded points never pass
 * through here; the page reads them from the Go host.
 *
 * The page polls {@link #state()}, so a missed callback can never leave it
 * showing a recording that is not running.
 */
public final class OverlandRide implements Application.ActivityLifecycleCallbacks {
    private static final int PERMISSION_REQUEST = 7020;

    private final Activity activity;
    private final Handler main = new Handler(Looper.getMainLooper());
    // Main thread only.
    private boolean following, recordWhenAllowed, asking, resumed = true;

    OverlandRide(Activity activity) {
        this.activity = activity;
        activity.getApplication().registerActivityLifecycleCallbacks(this);
    }

    @JavascriptInterface
    public String state() { return RideLocation.state(); }

    /** Positions and an awake screen, only while the app is visible. */
    @JavascriptInterface
    public void follow(boolean on) {
        main.post(() -> {
            following = on;
            if (on) {
                activity.getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                if (!allowed()) { ask(); return; }
            } else {
                activity.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            }
            RideLocation.setFollowing(activity, on && resumed);
        });
    }

    @JavascriptInterface
    public void startRecording() {
        main.post(() -> {
            if (allowed()) { record(); return; }
            recordWhenAllowed = true;
            ask();
        });
    }

    /** Returns once the recording file is complete, so it can be read at once. */
    @JavascriptInterface
    public void stopRecording() {
        RideLocation.stopRecording(activity);
        main.post(() -> {
            recordWhenAllowed = false;
            activity.stopService(new Intent(activity, RideService.class));
        });
    }

    /** Off route: felt on the bars, and heard through a helmet headset. */
    @JavascriptInterface
    public void alert() {
        main.post(() -> {
            Vibrator vibrator = (Vibrator) activity.getSystemService(Context.VIBRATOR_SERVICE);
            if (vibrator != null) {
                vibrator.vibrate(VibrationEffect.createWaveform(new long[]{0, 350, 150, 350}, -1));
            }
            try {
                ToneGenerator tone = new ToneGenerator(AudioManager.STREAM_MUSIC, 90);
                tone.startTone(ToneGenerator.TONE_PROP_BEEP2, 400);
                main.postDelayed(tone::release, 800);
            } catch (RuntimeException noAudio) {
                // The vibration and the banner still say it.
            }
        });
    }

    private boolean allowed() {
        return activity.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    private void ask() {
        if (asking) return;
        asking = true;
        // Without the notification permission a recording still runs, only
        // less visibly, so its answer does not decide anything.
        activity.requestPermissions(Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
            ? new String[]{Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION,
                Manifest.permission.POST_NOTIFICATIONS}
            : new String[]{Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION},
            PERMISSION_REQUEST);
    }

    private void record() {
        recordWhenAllowed = false;
        try {
            activity.startForegroundService(new Intent(activity, RideService.class));
        } catch (RuntimeException refused) {
            RideLocation.fail("service");
        }
    }

    /** The permission dialog pauses the activity; its answer is in by now. */
    @Override
    public void onActivityResumed(Activity resuming) {
        if (resuming != activity) return;
        resumed = true;
        if (asking) {
            asking = false;
            if (!allowed()) {
                recordWhenAllowed = false;
                RideLocation.fail("permission");
                return;
            }
        }
        if (following && allowed()) RideLocation.setFollowing(activity, true);
        if (recordWhenAllowed && allowed()) record();
    }

    @Override
    public void onActivityPaused(Activity pausing) {
        if (pausing != activity) return;
        resumed = false;
        // A recording keeps its own claim on the GPS.
        if (following) RideLocation.setFollowing(activity, false);
    }

    @Override
    public void onActivityDestroyed(Activity destroyed) {
        if (destroyed != activity) return;
        activity.getApplication().unregisterActivityLifecycleCallbacks(this);
        RideLocation.setFollowing(activity, false);
    }

    @Override public void onActivityCreated(Activity a, Bundle state) {}
    @Override public void onActivityStarted(Activity a) {}
    @Override public void onActivityStopped(Activity a) {}
    @Override public void onActivitySaveInstanceState(Activity a, Bundle state) {}
}
