import type { ReactNode } from 'react';
import { Dialog as AriaDialog, Modal, ModalOverlay } from 'react-aria-components';
import styles from './SheetDialog.module.css';

type Props = {
  // The sheet's name (the bar inside it has its own heading, which names it too).
  label: string;
  // Whether Escape and a press on the scrim close it. False while the sheet holds a form: its own Back asks «Discard changes?» (P20).
  dismissable: boolean;
  // Escape or the scrim asked to close it (only when `dismissable`).
  onClose: () => void;
  children: ReactNode;
};

// A SHEET over the screen that opened it, which stays mounted and untouched underneath (the recipe's Food cost, step B1): a card of about
// 640px on a scrim from 700px, the whole screen below it — like FormDialog's `phoneFull`, but closable while it only shows something.
// Its content brings its own bar. Whatever a question asks above it (Discard changes?) opens over this one and closes first.
export function SheetDialog({ label, dismissable, onClose, children }: Props) {
  return (
    <ModalOverlay
      isOpen
      isDismissable={dismissable}
      isKeyboardDismissDisabled={!dismissable}
      onOpenChange={open => { if (!open) onClose(); }}
      className={styles.overlay}
    >
      <Modal className={styles.modal}>
        <AriaDialog aria-label={label} className={styles.dialog}>
          {children}
        </AriaDialog>
      </Modal>
    </ModalOverlay>
  );
}
