package app.mise.receiptprinter;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.util.List;

/** Sends slips to the printer over the shop's network and says how many came out. Plain Java, no Android. */
final class Printer {
    static final int PORT = 9100;

    enum Result { PRINTED, UNREACHABLE, PAPER, COVER, UNSURE }

    static final class Outcome {
        final Result result;
        /** Slips the printer said it finished: a retry starts after them. */
        final int done;
        Outcome(Result result, int done) { this.result = result; this.done = done; }
    }

    private final int port, connectMs, askMs, slipMs;

    Printer() { this(PORT, 5000, 1000, 15000); }
    Printer(int port, int connectMs, int askMs, int slipMs) {
        this.port = port; this.connectMs = connectMs; this.askMs = askMs; this.slipMs = slipMs;
    }

    Outcome print(String host, List<List<Slips.Line>> slips) {
        int done = 0;
        boolean sending = false;
        try (Socket socket = new Socket()) {
            socket.connect(new InetSocketAddress(host, port), connectMs);
            socket.setTcpNoDelay(true);
            InputStream in = socket.getInputStream();
            OutputStream out = socket.getOutputStream();

            // Real-time state: 2 = why it is off line, 4 = its paper. Asked before anything is sent.
            int offline = ask(socket, in, out, 2);
            int paper = ask(socket, in, out, 4);
            if (offline >= 0 && (offline & 0x04) != 0) return new Outcome(Result.COVER, 0);
            if ((paper >= 0 && (paper & 0x60) != 0) || (offline >= 0 && (offline & 0x20) != 0)) return new Outcome(Result.PAPER, 0);

            // A SILENT PRINTER MAY STILL PRINT, so it gets the slips, but silence is never called success: it is also what a
            // printer busy with the till, or off line, looks like. The person is told to look at the paper.
            boolean talks = offline >= 0 || paper >= 0;
            socket.setSoTimeout(slipMs);
            for (List<Slips.Line> slip : slips) {
                sending = true;
                out.write(Slips.bytes(slip));
                out.flush();
                if (!talks) continue;
                int state = finished(in);
                if (state < 0) return new Outcome(Result.UNSURE, done);
                // Out of paper by the time it got here: this slip may be cut short.
                if ((state & 0x0c) != 0) return new Outcome(Result.UNSURE, done);
                done++;
            }
            if (talks) return new Outcome(Result.PRINTED, done);
            // It gets time to take everything in before the line is closed.
            socket.shutdownOutput();
            try { Thread.sleep(askMs); } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
            return new Outcome(Result.UNSURE, 0);
        } catch (IOException e) {
            // Once a slip has left, it may have come out: the person looks at the paper before printing it again.
            return new Outcome(sending ? Result.UNSURE : Result.UNREACHABLE, done);
        }
    }

    // A real-time answer always has bits 1 and 4 set and bits 0 and 7 clear. -1: none came.
    private int ask(Socket socket, InputStream in, OutputStream out, int what) throws IOException {
        out.write(new byte[] {0x10, 0x04, (byte) what});
        out.flush();
        socket.setSoTimeout(askMs);
        try {
            int b = next(in);
            if (b < 0) throw new IOException("closed");
            return (b & 0x93) == 0x12 ? b : -1;
        } catch (SocketTimeoutException e) {
            return -1;
        }
    }

    // The answer to the last command of a slip has bits 4 and 7 clear; a late real-time answer has bit 4 set and is skipped.
    // -1: none came.
    private int finished(InputStream in) throws IOException {
        try {
            for (;;) {
                int b = next(in);
                if (b < 0 || (b & 0x90) == 0) return b;
            }
        } catch (SocketTimeoutException e) {
            return -1;
        }
    }

    // The next byte that answers a question. The till may have asked this printer to report every change by itself: such a
    // report is four bytes, the first with bit 4 set and bits 0, 1 and 7 clear, and its last three would pass for an answer.
    private static int next(InputStream in) throws IOException {
        for (;;) {
            int b = in.read();
            if (b < 0 || (b & 0x93) != 0x10) return b;
            for (int i = 0; i < 3; i++) if (in.read() < 0) return -1;
        }
    }
}
