package app.mise.receiptprinter;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.widget.Button;
import android.widget.TextView;
import android.widget.Toast;
import java.util.List;

/**
 * Opened by Mise with a job: prints it, says how it went and goes back to Mise by itself.
 *
 * ONE OPENING, ONE PRINT: turning the tablet must not print again (configChanges in the manifest), nor may Android bringing
 * the screen back (a saved state) or the list of recent apps (excluded from it).
 */
public final class PrintActivity extends Activity {
    static final String JOB = "job";
    private static final int CLOSE_MS = 1500;

    private final Handler main = new Handler(Looper.getMainLooper());
    private List<List<Slips.Line>> slips;
    private boolean busy;
    private boolean visible;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        setContentView(R.layout.print);
        findViewById(R.id.back).setOnClickListener(v -> finishAndRemoveTask());
        findViewById(R.id.again).setOnClickListener(v -> print());
        findViewById(R.id.settings).setOnClickListener(v -> {
            // Its own task: this one is removed on the next line, with everything in it.
            startActivity(new Intent(this, SettingsActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            finishAndRemoveTask();
        });
        // Android closed the app and brings the screen back: nothing prints again. It stays open, not finished: the next slip from
        // Mise may be right behind (onNewIntent), and a finished screen would never get it.
        if (state != null) { show(R.string.reopened, false, false); return; }
        take(getIntent());
    }

    @Override protected void onStart() { super.onStart(); visible = true; }
    @Override protected void onStop() { visible = false; super.onStop(); }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        // Said, never silently lost: the first job is still on its way to the printer.
        if (busy) { Toast.makeText(this, R.string.busy, Toast.LENGTH_LONG).show(); return; }
        main.removeCallbacksAndMessages(null);
        take(intent);
    }

    private void take(Intent intent) {
        slips = Slips.read(intent.getStringExtra(JOB));
        // The words are held only in memory, only while this screen is open.
        intent.removeExtra(JOB);
        if (slips == null) { show(R.string.bad_job, false, false); return; }
        print();
    }

    private void print() {
        if (busy) return;
        String host = Setting.host(this);
        if (host.isEmpty()) { show(R.string.no_host, false, true); return; }
        busy = true;
        show(R.string.printing, false, false);
        findViewById(R.id.back).setVisibility(View.GONE);
        List<List<Slips.Line>> job = slips;
        new Thread(() -> {
            Printer.Outcome outcome = new Printer().print(host, job);
            main.post(() -> done(outcome));
        }).start();
    }

    // While it prints, Back would leave without knowing how it went.
    @Override public void onBackPressed() { if (!busy) finishAndRemoveTask(); }

    private void done(Printer.Outcome outcome) {
        busy = false;
        if (isDestroyed()) return;
        int total = slips.size();
        switch (outcome.result) {
            case PRINTED: show(R.string.printed, false, false); main.postDelayed(this::finishAndRemoveTask, CLOSE_MS); return;
            case UNREACHABLE: show(R.string.unreachable, true, true); break;
            case PAPER: show(R.string.paper, true, false); break;
            case COVER: show(R.string.cover, true, false); break;
            default: show(R.string.unsure, true, false);
        }
        if (outcome.done > 0) {
            TextView message = findViewById(R.id.message);
            message.setText(getString(R.string.partial, outcome.done, total) + "\n\n" + message.getText());
            slips = slips.subList(outcome.done, total);   // «Again» prints only the rest
        }
        // The person went back to Mise without waiting: they still have to know.
        if (!visible) Toast.makeText(this, ((TextView) findViewById(R.id.message)).getText(), Toast.LENGTH_LONG).show();
    }

    private void show(int text, boolean again, boolean settings) {
        TextView message = findViewById(R.id.message);
        message.setText(text);
        Button button = findViewById(R.id.again);
        button.setText(text == R.string.unsure ? R.string.reprint : R.string.again);
        button.setVisibility(again ? View.VISIBLE : View.GONE);
        findViewById(R.id.settings).setVisibility(settings ? View.VISIBLE : View.GONE);
        findViewById(R.id.back).setVisibility(View.VISIBLE);
    }
}
