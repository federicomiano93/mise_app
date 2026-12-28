# The second copy of the bookings

Every customer booking created, changed or deleted leaves one file in a Cloud Storage bucket within seconds
(`functions/bookings-backup.js`, decisions in `functions/bookings-backup-model.js`). Nothing is overwritten, so every version of a
booking can be read or put back. The app itself is not involved: a tablet with no signal is copied when its bookings reach the server.

What it adds to Firestore's own protection (every minute of the last 7 days, a daily backup kept 98 days): another service and
another place, Milan instead of the United States. It is still the same Google project.

## Before the function goes live (once, by hand)

The bucket must exist first, or every copy fails (each is tried for about four minutes, then lost). The function writes as the
project's own server account, whose Editor role covers a bucket made with the commands below.

```
gcloud storage buckets create gs://bakery-app-ebf90-bookings-backup --project=bakery-app-ebf90 --location=europe-west8 --uniform-bucket-level-access --public-access-prevention --soft-delete-duration=7d
gcloud storage buckets update gs://bakery-app-ebf90-bookings-backup --lifecycle-file=scripts/bookings-backup-lifecycle.json
```

After the deploy, copy the bookings already there: `node scripts/bookings-backup.mjs --snapshot <venue>`. Then change a booking on a
test day and check that `--list` shows it: `--snapshot` uses your own login, so only a real change proves the function can write.

## Getting a booking back

```
node scripts/bookings-backup.mjs --list <venue> 2026-12-31
node scripts/bookings-backup.mjs --restore <file>
```

`--list` shows every version of each booking that was ever on that day, also from before it was moved there or after it left.
`--restore` writes only when the booking is not there: it can never replace a newer one.

## Personal data

The files hold customers' names and orders. When the nightly clean-up deletes a booking, 30 days after its day, the function deletes
all its files. A booking deleted by hand stays in the copy, which is the point: each of its files carries the day the booking had
then, and the bucket deletes it 30 days after that. Everything deleted spends 7 more days in the bucket's own bin. If a customer asks
for their data to be erased at once, delete the booking's folder here too. The bucket is private; only the project's own
accounts read it.
