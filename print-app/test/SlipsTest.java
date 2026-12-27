package app.mise.receiptprinter;

import java.io.*;
import java.net.*;
import java.util.*;

/** Run by build.mjs: plain Java, no test library. */
public final class SlipsTest {
    static int checks;
    static void check(boolean ok, String what) { checks++; if (!ok) throw new AssertionError(what); }
    static String hex(byte[] b) { StringBuilder s = new StringBuilder(); for (byte x : b) s.append(String.format("%02x", x)); return s.toString(); }

    /** A printer on this computer. talks: answers; end: its answer after each slip; paper: its paper byte; dieAfter: closes the line after that many slips. */
    static final class Fake implements AutoCloseable {
        final ServerSocket server = new ServerSocket(0, 5, InetAddress.getLoopbackAddress());
        final ByteArrayOutputStream got = new ByteArrayOutputStream();
        Fake(boolean talks, int offline, int paper, int dieAfter) throws IOException { this(talks, offline, paper, dieAfter, 0); }
        Fake(boolean talks, int offline, int paper, int dieAfter, int... end) throws IOException {
            Thread t = new Thread(() -> {
                try (Socket s = server.accept()) {
                    InputStream in = s.getInputStream(); OutputStream out = s.getOutputStream();
                    int a = 0, b = 0, c, slips = 0;
                    while ((c = in.read()) >= 0) {
                        got.write(c);
                        if (talks && a == 0x10 && b == 4) { out.write(c == 2 ? offline : paper); out.flush(); }
                        if (a == 0x1d && b == 0x72) { if (++slips > dieAfter) return; if (talks) { for (int e : end) out.write(e); out.flush(); } }
                        a = b; b = c;
                    }
                } catch (IOException e) { /* the test's end */ }
            });
            t.setDaemon(true); t.start();
        }
        Printer.Outcome print(List<List<Slips.Line>> slips) { return new Printer(server.getLocalPort(), 1000, 200, 500).print("127.0.0.1", slips); }
        public void close() throws IOException { server.close(); }
    }

    public static void main(String[] args) throws Exception {
        // Reading
        List<List<Slips.Line>> two = Slips.read("1\nxAnna Finta [2]\nbScacciata\n=\nnuno\nn");
        check(two.size() == 2 && two.get(0).size() == 2 && two.get(1).get(1).text.isEmpty(), "two slips, an empty line kept");
        for (String bad : new String[] {null, "", "1", "1\n", "2\nnx", "1\nqx", "1\n=\nnx", "1\nnx\n=", "1\nn" + "a".repeat(201), "1\nnx" + "\nnx".repeat(400), "1\nnx" + "\n=\nnx".repeat(300), "1\nn" + "\nnaaaaaaaaaa".repeat(6000)})
            check(Slips.read(bad) == null, "refused: " + (bad == null ? null : bad.substring(0, Math.min(12, bad.length()))));
        // Letters
        check(hex(Slips.textBytes("àèéìòùÀÈÉÌÒÙ€«»×£°")).equals("858a828d9597b7d490dee3ebd5aeaf9e9cf8"), "accents and euro");
        check(new String(Slips.textBytes("ş’\u00a0x"), "US-ASCII").equals("s' x"), "nearest letters");
        StringBuilder all = new StringBuilder();
        for (int c = 0; c < 0x10000; c++) all.append((char) c);
        for (byte b : Slips.textBytes(all.toString())) check((b & 0xff) >= 0x20 && b != 0x7f, "no control byte from any character");
        // Bytes
        String slip = hex(Slips.bytes(Slips.read("1\nna\nbb\nxc").get(0)));
        check(slip.equals("1b401b7413" + "1b45001d2100610a" + "1b45011d2100620a" + "1b45011d2111630a" + "1b45001d21001d5642031b401d7201"), slip);
        // Addresses
        for (String ok : new String[] {"192.168.1.50", "10.0.0.5", "172.16.0.1", "172.31.255.1"}) check(Slips.isShopAddress(ok), ok);
        for (String no : new String[] {null, "", "8.8.8.8", "172.32.0.1", "192.168.1", "192.168.1.256", "192.168.01.2", "127.0.0.1", "192.168.1.5\n", "printer.example.com"}) check(!Slips.isShopAddress(no), "" + no);
        // Printing
        try (Fake f = new Fake(true, 0x12, 0x12, 99)) { Printer.Outcome o = f.print(two); check(o.result == Printer.Result.PRINTED && o.done == 2, "printed " + o.result); }
        try (Fake f = new Fake(false, 0, 0, 99)) { Printer.Outcome o = f.print(two); check(o.result == Printer.Result.UNSURE && o.done == 0, "silence is never success " + o.result); check(hex(f.got.toByteArray()).endsWith(hex(Slips.bytes(two.get(1)))), "silent got it all"); }
        try (Fake f = new Fake(true, 0x12, 0x72, 99)) { check(f.print(two).result == Printer.Result.PAPER, "paper"); check(f.got.size() == 6, "nothing sent without paper"); }
        try (Fake f = new Fake(true, 0x16, 0x12, 99)) { check(f.print(two).result == Printer.Result.COVER, "cover"); }
        try (Fake f = new Fake(true, 0x12, 0x12, 1)) { Printer.Outcome o = f.print(two); check(o.result == Printer.Result.UNSURE && o.done == 1, "stopped after one: " + o.result + o.done); }
        try (Fake f = new Fake(true, 0x12, 0x12, 99, 0x0c)) { Printer.Outcome o = f.print(two); check(o.result == Printer.Result.UNSURE && o.done == 0, "paper ran out while printing"); }
        try (Fake f = new Fake(true, 0x12, 0x12, 99, 0x10, 0, 0, 0)) { check(f.print(two).result == Printer.Result.UNSURE, "the printer's own report is not an answer"); }
        try (Fake f = new Fake(true, 0x12, 0x12, 99, 0x10, 0, 0, 0, 0)) { check(f.print(two).result == Printer.Result.PRINTED, "an answer after its own report"); }
        try (ServerSocket deaf = new ServerSocket(0, 5, InetAddress.getLoopbackAddress())) { check(new Printer(deaf.getLocalPort(), 1000, 200, 500).print("127.0.0.1", two).result == Printer.Result.UNSURE, "busy with the till"); }
        int free; try (ServerSocket s = new ServerSocket(0)) { free = s.getLocalPort(); }
        check(new Printer(free, 500, 200, 500).print("127.0.0.1", two).result == Printer.Result.UNREACHABLE, "unreachable");
        System.out.println(checks + " checks passed");
    }
}
