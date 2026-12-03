package com.staronlabs.chartradar;

import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import androidx.annotation.NonNull;
import androidx.core.app.NotificationCompat;
import com.capacitorjs.plugins.pushnotifications.MessagingService;
import com.google.firebase.messaging.RemoteMessage;
import java.util.Map;

public class RadarMessagingService extends MessagingService {
    @Override
    public void onMessageReceived(@NonNull RemoteMessage message) {
        Map<String, String> data = message.getData();
        if (!"event_radar".equals(data.get("type"))) {
            super.onMessageReceived(message);
            return;
        }
        synchronized (PushDeliveryGate.DELIVERY_LOCK) {
            showIfRegistered(message, data);
        }
    }

    private void showIfRegistered(RemoteMessage message, Map<String, String> data) {
        String binding = getSharedPreferences(PushDeliveryGate.PREFS, Context.MODE_PRIVATE)
                .getString(PushDeliveryGate.BINDING, "");
        if (binding == null || binding.isEmpty() || !binding.equals(data.get("binding"))) return;
        String event = data.get("eventId");
        String notice = data.get("noticeId");
        if (event == null || notice == null || message.getMessageId() == null) return;
        Intent open = new Intent(this, MainActivity.class).setAction("OPEN_ALERTS")
                .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        open.putExtra("google.message_id", message.getMessageId());
        for (String key : new String[]{"type","asset","eventId","noticeId","receipt","binding"}) {
            if (data.containsKey(key)) open.putExtra(key, data.get(key));
        }
        PendingIntent tap = PendingIntent.getActivity(this, notice.hashCode(), open,
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        NotificationCompat.Builder notification = new NotificationCompat.Builder(this, "radar-alerts")
                .setContentTitle(data.get("title")).setContentText(data.get("body"))
                .setSmallIcon(R.drawable.ic_stat_chart_radar).setAutoCancel(true)
                .setVisibility(NotificationCompat.VISIBILITY_PRIVATE).setContentIntent(tap);
        getSystemService(NotificationManager.class).notify(event, 0, notification.build());
        super.onMessageReceived(message);
    }
}
