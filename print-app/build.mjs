// Builds the Android app with Google's own tools and nothing else: no Gradle, no library.
//   ANDROID_TOOLS  folder holding platform/android-35 and build/<version> (unzipped from dl.google.com/android/repository)
//   MISE_PRINT_KEY folder holding release.jks and password.txt (never in this repo: it is public)
// node print-app/build.mjs test   runs only the plain Java tests and needs neither.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const out = join(here, 'build');
const run = (cmd, args) => execFileSync(cmd, args, { cwd: here, stdio: 'inherit' });
const files = (dir, end) => readdirSync(dir, { recursive: true }).filter(f => f.endsWith(end)).map(f => join(dir, f));
const source = join(here, 'src/app/mise/receiptprinter');

rmSync(out, { recursive: true, force: true });
for (const dir of ['test', 'gen', 'classes', 'dex']) mkdirSync(join(out, dir), { recursive: true });

run('javac', ['-encoding', 'UTF-8', '-d', join(out, 'test'), join(source, 'Slips.java'), join(source, 'Printer.java'), join(here, 'test/SlipsTest.java')]);
run('java', ['-cp', join(out, 'test'), 'app.mise.receiptprinter.SlipsTest']);
if (process.argv[2] === 'test') process.exit(0);

const tools = process.env.ANDROID_TOOLS, key = process.env.MISE_PRINT_KEY;
if (!tools || !key || !existsSync(join(key, 'release.jks'))) throw new Error('Set ANDROID_TOOLS and MISE_PRINT_KEY (see the top of this file).');
const platform = join(tools, 'platform/android-35/android.jar');
const bin = join(tools, 'build', readdirSync(join(tools, 'build'))[0]);

run(join(bin, 'aapt2'), ['compile', '--dir', 'res', '-o', join(out, 'res.zip')]);
run(join(bin, 'aapt2'), ['link', '-I', platform, '--manifest', 'AndroidManifest.xml', '--java', join(out, 'gen'), '-o', join(out, 'app.apk'), join(out, 'res.zip')]);
run('javac', ['-encoding', 'UTF-8', '--release', '11', '-Xlint:-options', '-cp', platform, '-d', join(out, 'classes'), ...files(join(here, 'src'), '.java'), ...files(join(out, 'gen'), '.java')]);
run('java', ['-cp', join(bin, 'lib/d8.jar'), 'com.android.tools.r8.D8', '--release', '--min-api', '25', '--lib', platform, '--output', join(out, 'dex'), ...files(join(out, 'classes'), '.class')]);
run('jar', ['--update', '--file', join(out, 'app.apk'), '-C', join(out, 'dex'), 'classes.dex']);
run(join(bin, 'zipalign'), ['-f', '4', join(out, 'app.apk'), join(out, 'aligned.apk')]);
run('java', ['-jar', join(bin, 'lib/apksigner.jar'), 'sign', '--ks', join(key, 'release.jks'), '--ks-pass', `file:${join(key, 'password.txt')}`, '--out', join(out, 'mise-print.apk'), join(out, 'aligned.apk')]);
run('java', ['-jar', join(bin, 'lib/apksigner.jar'), 'verify', '--min-sdk-version', '25', join(out, 'mise-print.apk')]);
console.log('Built', join(out, 'mise-print.apk'));
