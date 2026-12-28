import { useEffect, useState } from 'react';
import { readReadyLabel } from '@mise/shared/ready-label';
import type { ReadyLabel } from '@mise/shared/ready-label';
import { useRecipesStore } from '../recipes/RecipesContext';

// A document of ready-labels as the screens see it: `label` is null when it cannot be read — it is still listed, by its
// name if it has one, and never printed.
export interface ReadyEntry {
  readonly id: string;
  readonly name: string;
  readonly label: ReadyLabel | null;
}

export interface ReadyLabels {
  readonly status: 'loading' | 'ready' | 'failed';
  readonly entries: readonly ReadyEntry[];
}

const LOADING: ReadyLabels = { status: 'loading', entries: [] };

// The ready labels, live, for as long as the component is on screen (P14: the pictures are about 120 KB).
export function useReadyLabels(): ReadyLabels {
  const store = useRecipesStore();
  const [labels, setLabels] = useState<ReadyLabels>(LOADING);

  useEffect(() => store.watchReadyLabels(
    (list, meta) => {
      // ⚠️ NOTHING FROM THE PHONE'S OWN COPY IS NOT «NONE»: it may never have read them.
      if (!meta.fromServer && list.length === 0) return;
      setLabels({
        status: 'ready',
        entries: list.map(doc => ({
          id: doc.id,
          name: typeof doc.name === 'string' ? doc.name : '',
          label: readReadyLabel(doc),
        })),
      });
    },
    // What was already shown stays on screen.
    () => { setLabels(held => ({ status: 'failed', entries: held.entries })); },
  ), [store]);

  return labels;
}
