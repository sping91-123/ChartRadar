package com.staronlabs.chartradar;

import android.app.NotificationManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.pm.PackageManager;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** PackageManager persists the receiver setting even when a signed-out app is stopped or offline. */
@CapacitorPlugin(name = "PushDeliveryGate")
public class PushDeliveryGate extends Plugin {
    static final Object DELIVERY_LOCK = new Object();
    static final String PREFS = "radar_push_delivery";
    static final String BINDING = "binding";

    @PluginMethod
    public void setReceiving(PluginCall call) {
        Boolean enabled = call.getBoolean("enabled");
        if (enabled == null) {
            call.reject("missing_receiver_setting");
            return;
        }
        Context context = getContext();
        synchronized (DELIVERY_LOCK) {
            setReceiverState(context, enabled, call);
        }
    }

    private void setReceiverState(Context context, boolean enabled, PluginCall call) {
        ComponentName receiver = new ComponentName(context, "com.google.firebase.iid.FirebaseInstanceIdReceiver");
        try {
            String binding = call.getString("binding");
            if (enabled && (binding == null || !binding.matches("[0-9a-f]{64}"))) {
                call.reject("invalid_binding");
                return;
            }
            if (!context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
                    .putString(BINDING, enabled ? binding : "").commit()) {
                call.reject("binding_storage_failed");
                return;
            }
            context.getPackageManager().setComponentEnabledSetting(receiver,
                    enabled ? PackageManager.COMPONENT_ENABLED_STATE_DEFAULT : PackageManager.COMPONENT_ENABLED_STATE_DISABLED,
                    PackageManager.DONT_KILL_APP);
            if (!enabled) context.getSystemService(NotificationManager.class).cancelAll();
            call.resolve();
        } catch (RuntimeException failure) {
            call.reject("receiver_setting_failed");
        }
    }
}
