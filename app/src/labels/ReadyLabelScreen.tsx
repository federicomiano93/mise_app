import { useContext, useEffect, useId, useRef, useState } from 'react';
import { Printer } from 'lucide-react';
import { imageAgentState, imageLabelJob } from '@mise/shared/image-label-print';
import type { ImageAgentState } from '@mise/shared/image-label-print';
import { LABEL_H, LABEL_W } from '@mise/shared/label-image-raster';
import type { Bitmap } from '@mise/shared/label-image-raster';
import { readyLabelBitmap } from '@mise/shared/ready-label';
import type { ReadyLabel } from '@mise/shared/ready-label';
import { MAX_IMAGE_COPIES, MAX_JOB_CHARS, imageLabelZpl } from '@mise/shared/zpl-z64';
import { useLocation, useNavigate } from 'react-router';
import type { MessageKey } from '../i18n/en';
import { useT } from '../i18n/useT';
import { bitmapPng, loadLogoImage, paintBitmap } from '../recipes/labelCanvas';
import { browserDeflate, browserInflate } from '../recipes/labelDeflate';
import { closePrintHost, openImagePrintHost } from '../recipes/printHost';
import { useRecipes, useRecipesStore } from '../recipes/RecipesContext';
import { usePresenceClock } from '../recipes/usePresenceClock';
import { useSession } from '../session/SessionContext';
import { KEEP_FOCUS } from '../shell/Page';
import { ScrollAreaContext } from '../shell/scrollArea';
import { announceAction } from '../telemetry/usage';
import { FormBar } from '../ui/FormBar';
import { useConfirm } from '../ui/useConfirm';
import { clampCopies } from './copies';
import { labelListPath } from './labelsPath';
import { PrintOutcomeLine } from './PrintOutcomeLine';
import type { ReadyLabels } from './useReadyLabels';
import { usePrintJob } from './usePrintJob';
import styles from './ReadyLabelScreen.module.css';

// One ready label: its very dots, the copies and Print (NEW IN MISE 2). Nothing is laid out and nothing is checked here:
// the picture was made and checked before it was loaded, and it is printed as it is.
//
// Print goes to the shop computer's queue when one that knows picture labels is answering; otherwise to this device's print
// window — only for the 80 × 60 mm size, the one that window has a page for.

const fromList = (state: unknown): boolean => typeof state === 'object' && state !== null && 'fromReadyList' in state;

export function ReadyLabelScreen({ id, labels }: { id: string; labels: ReadyLabels }) {
  const { t } = useT();
  const navigate = useNavigate();
  const { state } = useLocation();
  const titleId = useId();
  const title = useRef<HTMLHeadingElement>(null);
  const scrollArea = useContext(ScrollAreaContext);
  const entry = labels.entries.find(candidate => candidate.id === id) ?? null;

  // One level up: the entry behind is the list, or, opened by its address, it replaces itself with the list.
  const leave = () => {
    if (fromList(state)) void navigate(-1);
    else void navigate(labelListPath('ready'), { replace: true, state: KEEP_FOCUS });
  };

  // Opened from a row: the top of the screen, and the focus on the title once there is one.
  const shown = entry !== null;
  useEffect(() => {
    const area = scrollArea.element();
    if (area) area.scrollTop = 0;
  }, []);
  useEffect(() => {
    if (shown && fromList(state)) title.current?.focus({ preventScroll: true });
  }, [shown]);

  const name = entry === null ? null : entry.name === '' ? t('cat.noName') : entry.name;
  const waiting = entry === null && labels.status === 'loading';

  return (
    <section className={styles.screen} aria-labelledby={titleId}>
      <FormBar
        backLabel={t('ui.back')}
        onBack={leave}
        title={name ?? (waiting ? t('labels.ready') : t(labels.status === 'failed' ? 'labels.ready.loadFailed' : 'labels.ready.gone'))}
        titleId={titleId}
        titleRef={title}
      />
      <div className={styles.body}>
        {waiting ? <p className={styles.quiet} aria-busy="true">{t('session.loading')}</p> : null}
        {entry === null ? null : <Printable id={id} label={entry.label} name={name ?? ''} />}
      </div>
    </section>
  );
}

// The dots of a label, unpacked. Keyed on the values they come from, so a snapshot that changed nothing redraws nothing.
function useDots(label: ReadyLabel | null): { bitmap: Bitmap | null; unreadable: boolean } {
  const [dots, setDots] = useState<{ readonly graphic: string; readonly bitmap: Bitmap | null } | null>(null);
  const graphic = label?.graphic ?? null;
  const width = label?.width;
  const height = label?.height;
  useEffect(() => {
    if (label === null) return undefined;
    let alive = true;
    void readyLabelBitmap(label, browserInflate).then(bitmap => {
      if (alive) setDots({ graphic: label.graphic, bitmap });
    });
    return () => { alive = false; };
  }, [graphic, width, height]);
  if (label === null) return { bitmap: null, unreadable: true };
  if (dots === null || dots.graphic !== label.graphic) return { bitmap: null, unreadable: false };
  return { bitmap: dots.bitmap, unreadable: dots.bitmap === null };
}

// Why the shop computer's queue is not the road now.
function reason(agents: ImageAgentState, windowFits: boolean): MessageKey | null {
  if (agents === 'ready') return null;
  if (agents === 'outdated') return 'label.image.agentOutdated';
  if (!windowFits) return 'label.print.printerOffline';
  return agents === 'offline' ? 'label.image.printerOffline' : 'labels.ready.noComputer';
}

function Printable({ id, label, name }: { id: string; label: ReadyLabel | null; name: string }) {
  const { t } = useT();
  const { locationId, user } = useSession();
  const { printAgents } = useRecipes();
  const store = useRecipesStore();
  const copiesId = useId();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const { bitmap, unreadable } = useDots(label);
  const [png, setPng] = useState<string | null>(null);
  const [copiesText, setCopiesText] = useState('1');
  const [sendNote, setSendNote] = useState<MessageKey | null>(null);
  const [confirm, confirmDialog] = useConfirm();
  const job = usePrintJob(store, `ready:${id}`);
  const { now, refresh: refreshClock } = usePresenceClock(printAgents.length > 0);
  const agents = imageAgentState(printAgents, now);
  const queueReady = agents === 'ready';
  // ⚠️ THE PRINT WINDOW'S PICTURE PAGE IS 80 × 60 mm: any other size would come out stretched.
  const windowFits = label !== null && label.width === LABEL_W && label.height === LABEL_H;

  const resetJob = job.reset;
  useEffect(() => {
    setSendNote(null);
    resetJob();
  }, [queueReady, resetJob]);

  // The preview, and the picture for the print window — decoded before Print is pressed: window.print() does not wait for
  // a picture still being decoded.
  useEffect(() => {
    setPng(null);
    if (bitmap === null || canvasRef.current === null) return undefined;
    let alive = true;
    void (async () => {
      try {
        paintBitmap(canvasRef.current as HTMLCanvasElement, bitmap);
        if (!windowFits) return;
        const made = bitmapPng(bitmap);
        await loadLogoImage(made).catch(() => undefined);
        if (alive) setPng(made);
      } catch {
        // No canvas: the queue road still works.
      }
    })();
    return () => { alive = false; };
  }, [bitmap, windowFits]);

  const printWindow = () => {
    if (png === null) return;
    openImagePrintHost(png);
    try {
      window.print();
      announceAction('label-printed');
    } catch {
      closePrintHost();
    }
  };

  const sendToShopComputer = async () => {
    if (bitmap === null || label === null || job.busy) return;
    // ⚠️ THE PRINTER CANNOT SAY WHICH ROLL IS IN IT: a size other than the usual 80 × 60 is asked first, as on the HACCP label.
    if (!windowFits) {
      const loaded = await confirm({
        title: t('haccp.label.rollQuestion', { w: String(Math.round(label.width / 8)), h: String(Math.round(label.height / 8)) }),
        okLabel: t('label.print'),
        cancelLabel: t('common.cancel'),
      });
      if (!loaded) return;
    }
    // ⚠️ RE-JUDGED AT TAP TIME: nothing is queued for a computer that stopped answering since the screen was drawn.
    if (imageAgentState(printAgents, Date.now()) !== 'ready') {
      refreshClock();
      return;
    }
    setSendNote(null);
    const queued = await job.send(async () => {
      const copies = clampCopies(copiesText);
      let payload: string;
      try {
        payload = await imageLabelZpl(bitmap, { copies, rotate180: label.rotate180 }, browserDeflate);
      } catch (error) {
        setSendNote(error instanceof Error && error.message === 'no-compression' ? 'label.image.noCompression' : 'label.print.queueFailed');
        return null;
      }
      const made = payload.length > MAX_JOB_CHARS
        ? null
        : imageLabelJob({ payload, copies, createdBy: user?.uid, bakery: locationId, now: Date.now() });
      if (made === null) {
        setSendNote('label.print.queueFailed');
        return null;
      }
      return made as unknown as Record<string, unknown>;
    });
    if (queued) announceAction('label-printed');
  };

  const off = bitmap === null || (!queueReady && (!windowFits || png === null));
  const why = reason(agents, windowFits);

  return (
    <>
      <div role="status" className={styles.live}>
        {unreadable ? <p className={styles.unreadable}>{t('labels.ready.unreadable')}</p> : null}
      </div>
      {bitmap === null ? null : (
        <canvas ref={canvasRef} className={styles.preview} role="img" aria-label={t('labels.ready.preview', { name })} />
      )}
      {!unreadable && bitmap === null ? <p className={styles.quiet} aria-busy="true">{t('label.image.preparing')}</p> : null}
      {/* Always there, so a change of road is announced. */}
      <div role="status" className={styles.live}>
        {why === null || unreadable ? null : <p className={styles.quiet}>{t(why)}</p>}
      </div>
      <div className={styles.actions}>
        {/* In the print window the copies are chosen there. */}
        {queueReady ? (
          <div className={styles.copies}>
            <label htmlFor={copiesId}>{t('label.image.copies')}</label>
            <input
              id={copiesId}
              type="number"
              min="1"
              max={MAX_IMAGE_COPIES}
              step="1"
              inputMode="numeric"
              className={styles.copiesInput}
              value={copiesText}
              onChange={event => { setCopiesText(event.target.value); job.reset(); }}
              onBlur={() => { setCopiesText(String(clampCopies(copiesText))); }}
            />
          </div>
        ) : null}
        <button
          type="button"
          className={styles.button}
          disabled={off}
          // aria-disabled, not disabled: the pressed button would lose the keyboard's focus.
          aria-disabled={queueReady && job.busy ? true : undefined}
          onClick={queueReady ? () => { void sendToShopComputer(); } : printWindow}
        >
          <Printer aria-hidden="true" />
          <span>{t('label.print')}</span>
        </button>
        <PrintOutcomeLine state={job.state} />
        <span role="status" className={styles.note}>{sendNote === null ? '' : t(sendNote)}</span>
      </div>
      {confirmDialog}
    </>
  );
}
