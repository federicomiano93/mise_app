package app.mise.receiptprinter;

import android.content.Context;

/** The printer's address: the only thing this app keeps. Slips are never stored. */
final class Setting {
    private Setting() {}
    static String host(Context context) {
        String host = context.getSharedPreferences("printer", Context.MODE_PRIVATE).getString("host", "");
        return Slips.isShopAddress(host) ? host : "";
    }
    static void save(Context context, String host) {
        context.getSharedPreferences("printer", Context.MODE_PRIVATE).edit().putString("host", host).apply();
    }
}
