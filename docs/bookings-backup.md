# The second copy of the bookings

Every customer booking created, changed or deleted leaves one file in a Cloud Storage bucket within seconds
(`functions/bookings-backup.js`, decisions in `functions/bookings-backup-model.js`). Nothing is overwritten, so every version of a
booking can be read or put back. The app itself is not involved: a tablet with no signal is copied when its bookings reach the server.

What it adds to Firestore's own protection (every minute of the last 7 days, a daily backup kept 98 days): another service and
another place, Milan instead of the United States. It is still the same Google project.

## Before the function goes live (once, by hand)

The bucket must exist first, or every copy fails and is retried for 24 hours.

```
gcloud storage buckets create gs://bakery-app-ebf90-bookings-backup --project=bakery-app-ebf90 --location=europe-west8 --uniform-bucket-level-access --public-access-prevention --soft-delete-duration=7d
gcloud storage buckets update gs://bakery-app-ebf90-bookings-backup --lifecycle-file=scripts/bookings-backup-lifecycle.json
```

After the deploy, copy the bookings already there: `node scripts/bookings-backup.mjs --snapshot <venue>`. Then change a booking on a
test day and check that `--list` shows it.

## Getting a booking back

```
node scripts/bookings-backup.mjs --list <venue> 2026-12-31
node scripts/bookings-backup.mjs --restore <file>
```

`--restore` writes only when the booking is not there: it can never replace a newer one.

## Personal data

The files hold customers' names and orders. Each carries the booking's day, and the bucket deletes it once 30 days have passed
(the rule counts whole days, plus up to 7 days in the bucket's own bin). A booking deleted by hand stays in the copy until then: if
a customer asks for their data to be erased at once, delete their files here too. The bucket is private; only the project's own
accounts read it.
