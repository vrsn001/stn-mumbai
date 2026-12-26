package in.stnmumbai.app;

import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.Intent;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Hands the home-screen widget its train times, and tells the page when the widget was tapped. */
@CapacitorPlugin(name = "HomeWidget")
public class HomeWidgetPlugin extends Plugin {

    @PluginMethod
    public void sync(PluginCall call) {
        NextTrainWidget.save(getContext(), call.getString("trips", "[]"));
        call.resolve();
    }

    /** What the widget tap that opened the app asked for. Answers once. */
    @PluginMethod
    public void takeAction(PluginCall call) {
        String go = getActivity() == null ? null : take(getActivity().getIntent());
        JSObject res = new JSObject();
        res.put("go", go == null ? JSObject.NULL : go);
        call.resolve(res);
    }

    private static String take(Intent intent) {
        if (intent == null) return null;
        String go = intent.getStringExtra(NextTrainWidget.EXTRA_GO);
        intent.removeExtra(NextTrainWidget.EXTRA_GO);
        return "home".equals(go) || "work".equals(go) ? go : null;
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        String go = take(intent);
        if (go == null) return;
        JSObject data = new JSObject();
        data.put("go", go);
        notifyListeners("go", data, true);
    }

    @PluginMethod
    public void pin(PluginCall call) {
        AppWidgetManager widgets = AppWidgetManager.getInstance(getContext());
        boolean asked =
            widgets != null &&
            widgets.isRequestPinAppWidgetSupported() &&
            widgets.requestPinAppWidget(new ComponentName(getContext(), NextTrainWidget.class), null, null);
        JSObject res = new JSObject();
        res.put("asked", asked);
        call.resolve(res);
    }
}
