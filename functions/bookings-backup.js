// bookings-backup.js — copies every version of every customer booking to Cloud Storage. WHAT is written is
// bookings-backup-model.js; this file only listens and saves.
//
// ⚠️ `retry: true`: a copy that fails is tried again by Google for up to 24 hours. It is safe to run twice, because a file is
// created only if it is not there yet (ifGenerationMatch: 0) and its name carries the event's own id.
// ⚠️ THE BUCKET MUST EXIST BEFORE THIS IS DEPLOYED (docs/bookings-backup.md); until then every run fails and is retried.
// ⚠️ ONLY THE VENUE AND THE KIND OF CHANGE ARE LOGGED: never a name, a phone, an address or a booking id.
// Not awaited by anybody: a failure here never touches the booking, which is already saved.

import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import { getStorage } from 'firebase-admin/storage';
import { logger } from 'firebase-functions';
import { BACKUP_BUCKET, alreadySaved, backupFile } from './bookings-backup-model.js';

export const backupBooking = onDocumentWritten(
  { region: 'us-central1', document: 'locations/{lid}/bookings/{id}', retry: true },
  async event => {
    const { lid, id } = event.params;
    const file = backupFile({
      lid,
      id,
      before: event.data?.before?.data() ?? null,
      after: event.data?.after?.data() ?? null,
      time: event.time,
      eventId: event.id,
    });
    if (file === null) return;
    try {
      await getStorage().bucket(BACKUP_BUCKET).file(file.name).save(file.body, {
        resumable: false,
        contentType: 'application/json',
        metadata: { customTime: file.customTime },
        preconditionOpts: { ifGenerationMatch: 0 },
      });
    } catch (err) {
      if (alreadySaved(err)) return;
      // The code alone: a Storage message names the file, and so the booking.
      logger.error('Booking backup failed', { location: lid, code: err?.code ?? 'unknown' });
      throw new Error('Booking backup failed');
    }
  },
);
