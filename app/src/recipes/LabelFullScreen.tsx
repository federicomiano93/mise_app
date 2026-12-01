import { useEffect, useId, useRef, useState } from 'react';
import { Minus, Plus, X } from 'lucide-react';
import { canStep, scaleOf, stepBy } from '@mise/shared/zoom-steps';
import { useT } from '../i18n/useT';
import { LABEL_ZOOM_KEY, readZoomStep, saveZoomStep } from '../ui/zoomStorage';
import { LabelSheet } from './LabelSheet';
import type { SheetSource } from './LabelSheet';
import styles from './LabelFullScreen.module.css';

// The label drawn larger than the preview, for somebody who cannot read it small. At step 1 (the middle of the six) it is twice its
// paper size: the preview is the paper's own size, so the first look is already bigger.
const BASE_SCALE = 2;

type Props = {
  // The recipe's name, the dialog's title.
  name: string;
  resolved: SheetSource;
  fontMm: number;
  // Closing hands the focus back to the magnifier that opened the view.
  onClose: () => void;
};

// The label, full screen (the magnifier on the label's preview, 1 Dec 2026). Modelled on ui/RecipeFullScreen.tsx: a native modal
// <dialog> (page behind inert, Tab stays inside), six sizes from shared/src/zoom-steps.ts remembered on this device, − / + with
// `aria-disabled` (never `disabled`: a disabled button leaves the Tab order and the focus would be lost at the end of the range), × and
// Escape through ONE road out.
//
// ⚠️ THE SAME LabelSheet AS THE PREVIEW, scaled, never redrawn at another size: what is read here is what prints. The scale is a transform
// on the sheet inside a wrapper SIZED to the scaled paper, so the area scrolls when the label is larger than the screen (a bare transform
// does not change the layout box and nothing would scroll). Two-finger zoom is the browser's own page pinch; no gesture code.
export function LabelFullScreen({ name, resolved, fontMm, onClose }: Props) {
  const { t } = useT();
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [step, setStep] = useState(() => readZoomStep(LABEL_ZOOM_KEY));

  useEffect(() => {
    const node = dialog.current;
    if (node && !node.open) node.showModal();
    return () => { if (node?.open) node.close(); };
  }, []);

  // ⚠️ CLOSE THE DIALOG FIRST, THEN SAY SO: the page behind a modal dialog is inert, so whoever takes the focus back must find it closed.
  const close = () => {
    if (dialog.current?.open) dialog.current.close();
    onClose();
  };

  const change = (delta: number) => {
    if (!canStep(step, delta)) return;
    const next = stepBy(step, delta);
    setStep(next);
    saveZoomStep(LABEL_ZOOM_KEY, next);
  };

  const scale = BASE_SCALE * scaleOf(step);
  return (
    <dialog
      ref={dialog}
      className={styles.view}
      aria-labelledby={titleId}
      onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); close(); } }}
      onCancel={event => { event.preventDefault(); close(); }}
    >
      <div className={styles.top}>
        <h2 id={titleId} className={styles.name}>{name}</h2>
        <button type="button" className={styles.close} autoFocus aria-label={t('calc.exitFullScreen')} onClick={close}>
          <X aria-hidden="true" />
        </button>
      </div>
      <div className={styles.scroll} tabIndex={0} role="region" aria-labelledby={titleId}>
        <div className={styles.paper} style={{ width: `${resolved.widthMm * scale}mm`, height: `${resolved.heightMm * scale}mm` }}>
          <div className={styles.scaled} style={{ transform: `scale(${scale})` }}>
            <LabelSheet resolved={resolved} fontMm={fontMm} />
          </div>
        </div>
      </div>
      <div role="group" aria-label={t('label.zoom.size')} className={styles.zoom}>
        <button type="button" className={styles.step} aria-label={t('label.zoom.smaller')} aria-disabled={!canStep(step, -1)} onClick={() => { change(-1); }}>
          <Minus aria-hidden="true" />
        </button>
        <button type="button" className={styles.step} aria-label={t('label.zoom.larger')} aria-disabled={!canStep(step, 1)} onClick={() => { change(1); }}>
          <Plus aria-hidden="true" />
        </button>
      </div>
    </dialog>
  );
}
