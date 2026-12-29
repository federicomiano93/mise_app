// The addresses of «Labels» (the owner's «Etichette», 13 Nov 2026), in one place so the section, its screens and the
// shell's usage names cannot disagree.
//
//   /labels           the two choices: product label, HACCP label
//   /labels/product   the recipes, with a search box; a tap opens that recipe's product label
//   /labels/haccp     the recipes, with a search box; a tap opens that recipe's HACCP label
//   /labels/ready     the ready labels (finished pictures), with a search box
//   /labels/ready/x   one ready label: its picture and Print
//   anything else     unknown: the section goes back to /labels
//
// ⚠️ A RECIPE'S LABEL HAS NO ADDRESS HERE (a ready label has: it is this section's own screen). A tap opens the Recipe catalogue's own label screen at its own address
// (`/recipes/<id>/label`, `/recipes/<id>/haccp`): the very screen the recipe's buttons open, never a copy of it.
export const LABELS_PATH = '/labels';

export type LabelKind = 'product' | 'haccp' | 'ready';

export const LABEL_KINDS: readonly LabelKind[] = ['product', 'haccp', 'ready'];

export const labelListPath = (kind: LabelKind): string => `${LABELS_PATH}/${kind}`;

export const readyLabelPath = (id: string): string => `${labelListPath('ready')}/${encodeURIComponent(id)}`;

export type LabelsView = { readonly kind: 'choices' } | { readonly kind: 'list'; readonly label: LabelKind }
  | { readonly kind: 'ready-label'; readonly id: string } | { readonly kind: 'unknown' };

// `rest` is what follows /labels in the address.
export function parseLabelsPath(rest: string | undefined): LabelsView {
  const parts = (rest ?? '').split('/').filter(part => part !== '');
  if (parts.length === 0) return { kind: 'choices' };
  const [first, second] = parts;
  if (parts.length === 1 && (first === 'product' || first === 'haccp' || first === 'ready')) return { kind: 'list', label: first };
  if (parts.length === 2 && first === 'ready') return { kind: 'ready-label', id: decoded(second as string) };
  return { kind: 'unknown' };
}

// An address typed by hand can hold a broken %-escape: it is then an id nothing has, never a crash.
function decoded(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}

// What the usage record calls each screen (shell/sections.ts, screenNameFor). A junk address is sent back to the choices, so
// it is counted as the choices, the screen a person actually sees.
export function labelsScreenName(rest: string): string {
  const view = parseLabelsPath(rest);
  // No id in the statistics.
  if (view.kind === 'ready-label') return 'labels-ready-label';
  return view.kind === 'list' ? `labels-${view.label}` : 'labels';
}
