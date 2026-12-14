// expensesWrite.ts — what the import tells the costs register («Spese»), and what it says back. NEW in Mise 2.
// The reader (buildImportFromRead with `expenses: true`) has already made one entry per distinct invoice of the file, from EVERY
// invoice it read — those the import log sets aside, the products left out and the suppliers skipped included: a bill is a cost
// whatever happens to its products. This file only writes them.
//
// ⚠️ A FAILURE HERE NEVER CHANGES THE IMPORT. It never throws: whatever goes wrong (offline, a refusal, a timeout, a rules error) comes
// back as `failed`, the screen says so in one line, and loading the same file again writes the same documents again (whole `set`s
// under ids made from the invoice itself), so the register is completed, never doubled.

import type { ImportResult } from '@mise/shared/invoice-zip/build-import';
import type { InvoiceImportSource } from './importSource';

// What the screen says: how many invoices went in, how many documents were not read, and whether the write failed.
export interface ExpensesNote {
  readonly saved: number;
  readonly unread: number;
  readonly failed: boolean;
}

// null = the file holds nothing for the register and nothing to say (no invoice, no unread document).
export async function writeExpenses(source: Pick<InvoiceImportSource, 'saveExpenses'>, built: ImportResult): Promise<ExpensesNote | null> {
  const entries = built.expenses ?? [];
  const unread = built.expensesUnread ?? 0;
  if (built.expensesFailed) return { saved: 0, unread, failed: true };
  if (entries.length === 0) return unread > 0 ? { saved: 0, unread, failed: false } : null;
  try {
    await source.saveExpenses(entries);
    return { saved: entries.length, unread, failed: false };
  } catch (error) {
    // The code only, never an entry: the logs carry no supplier name and no amount.
    console.error('The costs register could not be updated:', (error as { code?: unknown } | null)?.code ?? 'unknown');
    return { saved: 0, unread, failed: true };
  }
}
