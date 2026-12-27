# Mise Print («Mise Stampa»)

A very small Android app that prints Mise's booking slips on a plain 80 mm receipt printer (ESC/POS, port 9100) on the shop's
network. A web page cannot open that kind of connection; an installed app can.

- Mise opens it with the slips' words (`app/src/bookings/printApp.ts`), it prints, says how it went and goes back to Mise.
- It keeps one thing: the printer's address, typed in the app itself. Slips are never stored or logged.
- It asks Android for one permission (network) and only accepts addresses of a private network.
- A job is words and three styles, never printer commands: any web page may open the app.

## Build

Needs a JDK, and two archives from Google unzipped in one folder (`platform/android-35`, `build/android-16`): Android platform 35
and build-tools 36.0.0. No Gradle and no library.

```bash
node print-app/build.mjs test    # the tests only: plain Java, a fake printer
ANDROID_TOOLS=… MISE_PRINT_KEY=… node print-app/build.mjs
```

`MISE_PRINT_KEY` is a folder outside this repository with `release.jks` and `password.txt`. **Lose the key and the app cannot be
updated**, only removed and installed again. Raise `versionCode` in `AndroidManifest.xml` at every release.

Install: `adb install -r print-app/build/mise-print.apk`, open the app, type the printer's address, print a test. Then in Mise:
Bookings → Receipt printer → «Print with the Mise Print app».
