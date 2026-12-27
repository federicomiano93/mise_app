package app.mise.receiptprinter;

import java.io.ByteArrayOutputStream;
import java.text.Normalizer;
import java.util.ArrayList;
import java.util.List;

/**
 * The slips Mise hands over, and the bytes a plain 80 mm receipt printer (ESC/POS) understands.
 *
 * The job is text: a first line "1" (the version), then one line per printed line, its first character the style
 * ('n' normal, 'b' bold, 'x' double size) and the rest the words; a line "=" starts the next slip.
 *
 * NO COMMAND CAN COME FROM A JOB. Any web page may open this app, and a receipt printer obeys control bytes: open the cash
 * drawer, change its settings. So every character is looked up in the table below and one that is not there is dropped: no
 * byte under 0x20 can be made from a job.
 *
 * Plain Java, no Android: test/SlipsTest.java runs it on a computer.
 */
final class Slips {
    static final int MAX_CHARS = 60000;
    static final int MAX_SLIPS = 300;
    static final int MAX_LINES = 400;
    static final int MAX_LINE_CHARS = 200;

    static final class Line {
        final char style;
        final String text;
        Line(char style, String text) { this.style = style; this.text = text; }
    }

    private Slips() {}

    /** The job, checked whole; null when it is anything else. */
    static List<List<Line>> read(String job) {
        if (job == null || job.length() > MAX_CHARS) return null;
        String[] rows = job.split("\n", -1);
        if (rows.length < 2 || !rows[0].equals("1")) return null;
        List<List<Line>> slips = new ArrayList<>();
        List<Line> slip = new ArrayList<>();
        for (int i = 1; i < rows.length; i++) {
            String row = rows[i];
            if (row.equals("=")) {
                if (slip.isEmpty()) return null;
                slips.add(slip);
                slip = new ArrayList<>();
                continue;
            }
            if (row.isEmpty() || "nbx".indexOf(row.charAt(0)) < 0 || row.length() > MAX_LINE_CHARS + 1) return null;
            slip.add(new Line(row.charAt(0), row.substring(1)));
            if (slip.size() > MAX_LINES) return null;
        }
        if (slip.isEmpty()) return null;
        slips.add(slip);
        return slips.size() > MAX_SLIPS ? null : slips;
    }

    // Code page 858 (Western Europe with the euro), the characters from 0x80 up, in order. Written as codes: some of these
    // letters look alike, and a wrong one shifts every byte after it. Number 19 on the shop's ST20, seen on paper on 27 Dec 2026.
    private static final int CODE_PAGE = 19;
    private static final String HIGH =
        "\u00c7\u00fc\u00e9\u00e2\u00e4\u00e0\u00e5\u00e7\u00ea\u00eb\u00e8\u00ef\u00ee\u00ec\u00c4\u00c5"
        + "\u00c9\u00e6\u00c6\u00f4\u00f6\u00f2\u00fb\u00f9\u00ff\u00d6\u00dc\u00f8\u00a3\u00d8\u00d7\u0192"
        + "\u00e1\u00ed\u00f3\u00fa\u00f1\u00d1\u00aa\u00ba\u00bf\u00ae\u00ac\u00bd\u00bc\u00a1\u00ab\u00bb"
        + "\u2591\u2592\u2593\u2502\u2524\u00c1\u00c2\u00c0\u00a9\u2563\u2551\u2557\u255d\u00a2\u00a5\u2510"
        + "\u2514\u2534\u252c\u251c\u2500\u253c\u00e3\u00c3\u255a\u2554\u2569\u2566\u2560\u2550\u256c\u00a4"
        + "\u00f0\u00d0\u00ca\u00cb\u00c8\u20ac\u00cd\u00ce\u00cf\u2518\u250c\u2588\u2584\u00a6\u00cc\u2580"
        + "\u00d3\u00df\u00d4\u00d2\u00f5\u00d5\u00b5\u00fe\u00de\u00da\u00db\u00d9\u00fd\u00dd\u00af\u00b4"
        + "\u00ad\u00b1\u2017\u00be\u00b6\u00a7\u00f7\u00b8\u00b0\u00a8\u00b7\u00b9\u00b3\u00b2\u25a0\u00a0";

    private static boolean put(ByteArrayOutputStream out, char c) {
        if (c >= 0x20 && c <= 0x7e) { out.write(c); return true; }
        int at = HIGH.indexOf(c);
        if (at < 0) return false;
        out.write(0x80 + at);
        return true;
    }

    static byte[] textBytes(String text) {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        String clean = Normalizer.normalize(text, Normalizer.Form.NFC)
            .replace('\u2019', '\'').replace('\u2018', '\'').replace('\u201c', '"').replace('\u201d', '"')
            .replace('\u2013', '-').replace('\u2014', '-').replace("\u2026", "...")
            .replace('\u202f', ' ').replace('\u00a0', ' ').replace('\u2022', '\u00b7');
        for (char c : clean.toCharArray()) {
            if (put(out, c)) continue;
            // A letter the page lacks keeps its base (s with a cedilla becomes s); anything else is dropped.
            for (char part : Normalizer.normalize(String.valueOf(c), Normalizer.Form.NFD).toCharArray()) put(out, part);
        }
        return out.toByteArray();
    }

    private static void add(ByteArrayOutputStream out, int... bytes) { for (int b : bytes) out.write(b); }

    /**
     * One slip, cut from the next. It ends with a reset: the till prints its pre-bills on this same printer and must find it
     * as it left it. The very last command asks for the paper's state, which the printer answers only once it got that far.
     */
    static byte[] bytes(List<Line> slip) {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        add(out, 0x1b, 0x40, 0x1b, 0x74, CODE_PAGE);
        for (Line line : slip) {
            add(out, 0x1b, 0x45, line.style == 'n' ? 0 : 1, 0x1d, 0x21, line.style == 'x' ? 0x11 : 0);
            byte[] words = textBytes(line.text);
            out.write(words, 0, words.length);
            out.write(0x0a);
        }
        add(out, 0x1b, 0x45, 0, 0x1d, 0x21, 0, 0x1d, 0x56, 66, 3, 0x1b, 0x40, 0x1d, 0x72, 1);
        return out.toByteArray();
    }

    /** Four numbers of a private network: a customer's name must never be sent to an address on the internet. */
    static boolean isShopAddress(String address) {
        if (address == null || !address.matches("(0|[1-9][0-9]{0,2})(\\.(0|[1-9][0-9]{0,2})){3}")) return false;
        int[] n = new int[4];
        String[] parts = address.split("\\.");
        for (int i = 0; i < 4; i++) { n[i] = Integer.parseInt(parts[i]); if (n[i] > 255) return false; }
        return n[0] == 10 || (n[0] == 192 && n[1] == 168) || (n[0] == 172 && n[1] >= 16 && n[1] <= 31);
    }
}
