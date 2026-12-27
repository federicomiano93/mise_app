package app.mise.receiptprinter;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;
import android.widget.EditText;
import android.widget.TextView;

/** Opened from the tablet's own app list: the printer's address and a test slip. */
public final class SettingsActivity extends Activity {
    private EditText host;
    private TextView message;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        setContentView(R.layout.settings);
        host = findViewById(R.id.host);
        message = findViewById(R.id.message);
        if (state == null) host.setText(Setting.host(this));
        findViewById(R.id.save).setOnClickListener(v -> save());
        findViewById(R.id.test).setOnClickListener(v -> test());
    }

    private boolean save() {
        String typed = host.getText().toString().trim();
        if (!Slips.isShopAddress(typed)) {
            message.setText(R.string.host_wrong);
            host.requestFocus();
            return false;
        }
        Setting.save(this, typed);
        message.setText(getString(R.string.saved, typed));
        return true;
    }

    private void test() {
        if (!host.getText().toString().trim().equals(Setting.host(this)) || Setting.host(this).isEmpty()) {
            message.setText(R.string.save_first);
            return;
        }
        startActivity(new Intent(this, PrintActivity.class).putExtra(PrintActivity.JOB, getString(R.string.test_job)));
    }
}
