// bookings-backup.js — copies every version of every customer booking to Cloud Storage. WHAT is written is
// bookings-backup-model.js; this file only listens, saves and, with the 30-day clean-up, deletes.
//
// ⚠️ Google may deliver one event twice: a file is created only if it is not there yet (ifGenerationMatch: 0) and its name carries
// the event's own id, so twice is once.
// ⚠️ THE BUCKET MUST EXIST BEFORE THIS IS DEPLOYED (docs/bookings-backup.md).
// ⚠️ ONLY THE VENUE AND AN ERROR CODE ARE LOGGED: never a name, a phone, an address or a booking id.
// Nobody waits for it: a failure here never touches the booking, which is already saved.

import { setTimeout as sleep } from 'node:timers/promises';
import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import { getStorage } from 'firebase-admin/storage';
import { logger } from 'firebase-functions';
import { BACKUP_BUCKET, backupFile, bookingFolder, isCleanUp, saveWithRetries } from './bookings-backup-model.js';

export const backupBooking = onDocumentWritten(
  { region: 'us-central1', document: 'locations/{lid}/bookings/{id}', timeoutSeconds: 300 },
  async event => {
    const { lid, id } = event.params;
    const before = event.data?.before?.data() ?? null;
    const after = event.data?.after?.data() ?? null;
    const bucket = getStorage().bucket(BACKUP_BUCKET);
    const failed = (what, err) => {
      // The code alone: a Storage message names the file, and so the booking.
      logger.error(what, { location: lid, code: err?.code ?? 'unknown' });
      throw new Error(what);
    };
    if (isCleanUp({ before, after })) {
      try {
        await bucket.deleteFiles({ prefix: bookingFolder(lid, id) });
      } catch (err) {
        // The bucket's own rule still deletes them, by each file's day.
        failed('Old booking copies not deleted', err);
      }
      return;
    }
    const file = backupFile({ lid, id, before, after, time: event.time, eventId: event.id });
    if (file === null) return;
    try {
      await saveWithRetries(() => bucket.file(file.name).save(file.body, {
        resumable: false,
        contentType: 'application/json',
        metadata: { customTime: file.customTime },
        preconditionOpts: { ifGenerationMatch: 0 },
      }), seconds => sleep(seconds * 1000));
    } catch (err) {
      failed('Booking backup failed', err);
    }
  },
);
