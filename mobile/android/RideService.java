package com.wails.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import android.util.Log;

/**
 * Keeps GPS running for a recording with the screen off or another app open.
 * Separate from Wails' data-sync service, which Android time-limits and which
 * stops when downloads finish.
 */
public final class RideService extends Service {
    private static final String CHANNEL = "overland_ride";
    private static final int NOTIFICATION = 0x0E1D;

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        try {
            Notification notification = notification();
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(NOTIFICATION, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION);
            } else {
                startForeground(NOTIFICATION, notification);
            }
            RideLocation.startRecording(this);
            // After a kill Android may start this again with no intent. The
            // journal then continues in a new segment. Newer versions refuse a
            // location service started from the background; that lands in the
            // catch below and the app offers to resume when it is next opened.
            return START_STICKY;
        } catch (Exception refused) {
            Log.e("OverlandRide", "cannot record in the background", refused);
            RideLocation.fail("service");
            stopSelf();
            return START_NOT_STICKY;
        }
    }

    @Override
    public void onDestroy() {
        RideLocation.stopRecording(this);
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) { return null; }

    private Notification notification() {
        NotificationManager manager = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        manager.createNotificationChannel(
            new NotificationChannel(CHANNEL, "Ride recording", NotificationManager.IMPORTANCE_LOW));
        Notification.Builder builder = new Notification.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.overland_icon_monochrome)
            .setContentTitle("Recording your ride")
            .setContentText("Tap to open Overland")
            .setCategory(Notification.CATEGORY_SERVICE)
            .setOngoing(true);
        Intent launch = getPackageManager().getLaunchIntentForPackage(getPackageName());
        if (launch != null) {
            builder.setContentIntent(PendingIntent.getActivity(this, 0, launch, PendingIntent.FLAG_IMMUTABLE));
        }
        return builder.build();
    }
}
