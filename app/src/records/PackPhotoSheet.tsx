import { useEffect, useId, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import { Camera, Image as ImageIcon, Trash2 } from 'lucide-react';
import { MAX_PHOTOS, base64Of, mediaTypeOf, payloadProblem } from '@mise/shared/photo-model';
import { localNumber } from '@mise/shared/currency';
import { NUTRIENTS } from '@mise/shared/allergen-model';
import type { NutrientKey } from '@mise/shared/allergen-model';
import { nutrientName, outputLanguage } from '@mise/shared/market';
import { packErrorKey, readPackAnswer } from '@mise/shared/pack-photo-model';
import type { PackReading } from '@mise/shared/pack-photo-model';
import type { MessageKey } from '../i18n/en';
import { useT } from '../i18n/useT';
import { PhotoImageError, shrinkPhoto } from '../recipes/photoImage';
import { markBusy } from '../session/busy';
import { useSession } from '../session/SessionContext';
import { useMoney } from '../session/useMoney';
import { Button } from '../ui/Button';
import { FormBar } from '../ui/FormBar';
import { SheetDialog } from '../ui/SheetDialog';
import styles from './PackPhotoSheet.module.css';

// «Fill from a photo» on the ingredient card (step 3e-8, parity C117–C130): up to five photographs of the back of a packet, read by
// the server, and then WHAT WAS READ shown here — the ingredient list and the nutrition table — for the person to choose from.
// A sheet over the untouched card (it stays mounted underneath, so nothing typed is lost).
//
// ⚠️⚠️ NOTHING HERE WRITES ANYTHING. It hands back a choice (`onUse`), and the card puts it in its WORKING COPY like typing; the
// stamp «I have checked» is not this file's business at all (a spec reads the code and pins it).
//
// ⚠️ IT IS THE ONE PART OF THE SECTION THAT CANNOT WORK OFFLINE: the reader lives somewhere else. It says so plainly, before the
// call, and never blames the connection for anything but a missing one.
//
// ⚠️ A READ IN THE AIR IS PAID FOR: the app's `markBusy` is held until the call settles, even if the sheet is closed meanwhile, so
// a reload the app starts by itself waits. Closing asks nothing (nothing is lost: the card is underneath, and the photographs are
// never kept); an answer that lands after the sheet has gone opens nothing and sets nothing.
//
// ⚠️ THE TEXT IS THE PACK'S OWN WORDS (`translate="no"`): the page language is the app's, and a translating browser must not
// rewrite an ingredient list.

type Photo = { readonly id: number; readonly dataUrl: string };
type Status = { readonly key: MessageKey; readonly kind: 'bad' | 'busy' } | null;

export interface PackPhotoChoice {
  // The pack's text, or null when it was not chosen.
  readonly text: string | null;
  // The figures to put in their boxes (a null one leaves its box as it was), or null when the table was not chosen.
  readonly values: Readonly<Record<NutrientKey, number | null>> | null;
}

// What the sheet needs of the reader: the photographs in, the server's answer out (it rejects when the call fails).
export interface PackPhotoReader {
  read(images: readonly { mediaType: string; data: string }[]): Promise<unknown>;
}

type Props = {
  read: PackPhotoReader['read'];
  // Which halves the venue uses: a half it hides is not offered.
  allergens: boolean;
  nutrition: boolean;
  // The card already holds a pack text / any nutrition figure: that half opens unticked.
  hasText: boolean;
  hasNutrition: boolean;
  onUse(choice: PackPhotoChoice): void;
  onClose(): void;
};

// The slots in the shared model's table are keys of the app's dictionary; a key not in it is a failing spec, never a blank line.
const asKey = (key: string): MessageKey => key as MessageKey;

let nextPhotoId = 0;

export function PackPhotoSheet({ read, allergens, nutrition, hasText, hasNutrition, onUse, onClose }: Props) {
  const { t } = useT();
  // ⚠️ THE NUTRIENT NAMES ARE FOOD WORDS: the venue's country, never the interface language (a LABEL file, label-separation.spec.ts).
  const { location } = useSession();
  const lang = outputLanguage(location);
  const money = useMoney();
  const titleId = useId();
  const title = useRef<HTMLHeadingElement>(null);
  const resultHead = useRef<HTMLHeadingElement>(null);

  const [photos, setPhotos] = useState<readonly Photo[]>([]);
  const [status, setStatus] = useState<Status>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<PackReading | null>(null);
  const [pickList, setPickList] = useState(false);
  const [pickNutrition, setPickNutrition] = useState(false);
  const busyRef = useRef(false);
  // Slots taken by photos shown OR being prepared, so two picks that overlap share the same room.
  const countRef = useRef(0);
  const pending = useRef(0);
  const [ring, setRing] = useState<'camera' | 'gallery' | null>(null);
  const readButton = useRef<HTMLButtonElement>(null);
  const galleryInput = useRef<HTMLInputElement>(null);
  const removeButtons = useRef(new Map<number, HTMLButtonElement>());
  // Where the focus goes once the render after a removal / a failed read is there (the button that had it was disabled or is gone).
  const focusAfterRemove = useRef<{ next: number | null } | null>(null);
  const focusRead = useRef(false);
  const pickerFocused = useRef(false);

  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  // The sheet opens with the focus on its title; when it closes the dialog hands it back to the button that opened it.
  useEffect(() => { title.current?.focus(); }, []);
  // The answer replaces what had the focus (the Read button): it goes to the answer's heading.
  useEffect(() => { if (result !== null) resultHead.current?.focus(); }, [result]);

  // ⚠️ THE FOCUS NEVER FALLS TO THE PAGE: after a removal it goes to the next photo's remove button, else to the gallery picker; after a
  // read that gave nothing (failed or empty) it goes back to «Read», which was disabled while the call was in the air.
  useEffect(() => {
    const moved = focusAfterRemove.current;
    if (moved === null) return;
    focusAfterRemove.current = null;
    (moved.next === null ? galleryInput.current : removeButtons.current.get(moved.next) ?? galleryInput.current)?.focus();
  }, [photos]);
  useEffect(() => {
    if (busy || !focusRead.current) return;
    focusRead.current = false;
    readButton.current?.focus();
  }, [busy]);

  const full = photos.length >= MAX_PHOTOS;
  const cannotAdd = busy || full;
  // The focused picker is disabled at the cap: the focus goes on to «Read» instead of falling to the page.
  useEffect(() => {
    if (!full || !pickerFocused.current) return;
    pickerFocused.current = false;
    setRing(null);
    if (!busy) readButton.current?.focus();
  }, [full, busy]);

  async function onChoose(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const chosen = Array.from(input.files ?? []);
    // The picker is reset at once so choosing the SAME file twice still fires.
    input.value = '';
    if (chosen.length === 0 || busyRef.current) return;

    // ⚠️ The room is counted from what is held or being prepared RIGHT NOW (a ref), never from the render this handler was made
    // in: a second pick while the first is still shrinking would otherwise go past the cap.
    const room = Math.max(0, MAX_PHOTOS - countRef.current);
    const quiet = pending.current === 0;
    if (chosen.length > room) setStatus({ key: 'sup.pack.err.tooMany', kind: 'bad' });
    else if (quiet) setStatus(null);

    const taken = chosen.slice(0, room);
    countRef.current += taken.length;
    pending.current += 1;
    try {
      for (const file of taken) {
        try {
          const dataUrl = await shrinkPhoto(file);
          // A late answer must not refill a closed sheet.
          if (!mounted.current) return;
          setPhotos(held => [...held, { id: ++nextPhotoId, dataUrl }]);
        } catch (error) {
          countRef.current -= 1;
          if (!mounted.current) return;
          const code = error instanceof PhotoImageError ? error.code : 'bad-image';
          setStatus({ key: asKey(packErrorKey({ details: { key: code } })), kind: 'bad' });
        }
      }
    } finally {
      pending.current -= 1;
    }
  }

  async function readIt() {
    if (busyRef.current || photos.length === 0) return;
    const images = photos.map(photo => ({ mediaType: mediaTypeOf(photo.dataUrl), data: base64Of(photo.dataUrl) }));
    // Checked here as well as on the server, so somebody on a slow connection is told in an instant.
    const local = payloadProblem(images);
    if (local) {
      setStatus({ key: asKey(packErrorKey({ details: { key: local } })), kind: 'bad' });
      return;
    }
    // ⚠️ Asked BEFORE the call, because `unavailable` from a callable is also what a broken function looks like — and this is the
    // one case where «check your connection» is the truth rather than a wrong guess.
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setStatus({ key: 'sup.pack.err.offline', kind: 'bad' });
      return;
    }

    busyRef.current = true;
    setBusy(true);
    setStatus({ key: 'sup.pack.working', kind: 'busy' });
    // ⚠️ HELD BY THE CALL, NOT BY THE SHEET: released when the call settles, whether or not the sheet is still here.
    const release = markBusy();
    let answer: unknown;
    let failure: unknown = null;
    let failed = false;
    try {
      answer = await read(images);
    } catch (error) {
      failed = true;
      failure = error;
    } finally {
      release();
      busyRef.current = false;
    }
    if (!mounted.current) return;
    setBusy(false);

    if (failed) {
      focusRead.current = true;
      setStatus({ key: asKey(packErrorKey(failure)), kind: 'bad' });
      return;
    }
    const parsed = readPackAnswer(answer);
    if (parsed.kind === 'nothing') {
      // ⚠️ NOT A FAILURE: the call worked; there was nothing to find.
      focusRead.current = true;
      setStatus({ key: asKey(parsed.key), kind: 'bad' });
      return;
    }
    const reading = parsed.reading;
    // A half the venue hides is not offered; with nothing left to offer the answer is «nothing found».
    const offerList = allergens && reading.text !== '';
    const offerNutrition = nutrition && reading.nutrition !== null;
    if (!offerList && !offerNutrition) {
      focusRead.current = true;
      setStatus({ key: 'sup.pack.err.nothingFound', kind: 'bad' });
      return;
    }
    // Ticked by default only where the card has nothing of its own; a table per 100 ml is never ticked by itself.
    setPickList(offerList && !hasText);
    setPickNutrition(offerNutrition && reading.nutrition?.per === 'g' && !hasNutrition && !reading.nutrition.doubtful);
    setStatus(null);
    setResult(reading);
  }

  function again() {
    setResult(null);
    countRef.current = 0;
    setPhotos([]);
    setStatus(null);
    title.current?.focus();
  }

  const statusText = status === null ? (result !== null ? t('sup.pack.readDone') : '') : t(status.key);
  const offerList = result !== null && allergens && result.text !== '';
  const nutritionRead = result !== null && nutrition ? result.nutrition : null;
  const offerNutrition = nutritionRead !== null && nutritionRead.per !== 'other';
  const nothingTicked = !(offerList && pickList) && !(offerNutrition && pickNutrition);

  function use() {
    if (result === null || nothingTicked) return;
    onUse({
      text: offerList && pickList ? result.text : null,
      values: offerNutrition && pickNutrition && nutritionRead !== null ? nutritionRead.values : null,
    });
  }

  // ⚠️ A TAP ON THE SCRIM (and Escape) CLOSES ONLY WHEN NOTHING WOULD BE LOST: not while a paid read is in the air, not while an answer
  // nobody has used is on screen. The × always does.
  return (
    <SheetDialog label={t('sup.pack.title')} dismissable={!busy && result === null} onClose={onClose}>
      <FormBar backLabel={t('sup.pack.close')} backIcon="close" onBack={onClose} title={t('sup.pack.title')} titleId={titleId} titleRef={title} />
      <div className={styles.body} aria-busy={busy ? true : undefined}>
        {result === null ? (
          <>
            {photos.length > 0 ? (
              <ul className={styles.thumbs}>
                {photos.map((photo, index) => (
                  <li key={photo.id} className={styles.thumb}>
                    <img src={photo.dataUrl} alt={t('sup.pack.thumbAlt', { n: index + 1 })} className={styles.image} />
                    <Button
                      variant="bare"
                      className={styles.remove}
                      ref={node => {
                        if (node) removeButtons.current.set(photo.id, node);
                        else removeButtons.current.delete(photo.id);
                      }}
                      aria-label={t('sup.pack.remove', { n: index + 1 })}
                      isDisabled={busy}
                      onPress={() => {
                        focusAfterRemove.current = { next: photos[index + 1]?.id ?? null };
                        countRef.current -= 1;
                        setPhotos(held => held.filter(candidate => candidate.id !== photo.id));
                      }}
                    >
                      <Trash2 aria-hidden="true" />
                    </Button>
                  </li>
                ))}
              </ul>
            ) : null}

            <div className={styles.actions}>
              {/* Two real file inputs, each inside a label that looks like a button: the camera (`capture`), and the gallery (no
                  `capture`, so the system lets the person choose photos already taken). */}
              <label className={styles.take} data-focus-visible={ring === 'camera' ? 'true' : undefined} data-disabled={cannotAdd ? 'true' : undefined}>
                <Camera aria-hidden="true" />
                <span aria-hidden="true">{t('sup.pack.take')}</span>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  capture="environment"
                  multiple
                  disabled={cannotAdd}
                  aria-label={t('sup.pack.take')}
                  className="visually-hidden"
                  onChange={event => { void onChoose(event); }}
                  onFocus={event => { pickerFocused.current = true; setRing(isFocusVisible(event.currentTarget) ? 'camera' : null); }}
                  onBlur={() => { pickerFocused.current = false; setRing(null); }}
                />
              </label>
              <label className={styles.take} data-focus-visible={ring === 'gallery' ? 'true' : undefined} data-disabled={cannotAdd ? 'true' : undefined}>
                <ImageIcon aria-hidden="true" />
                <span aria-hidden="true">{t('sup.pack.gallery')}</span>
                <input
                  ref={galleryInput}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  multiple
                  disabled={cannotAdd}
                  aria-label={t('sup.pack.gallery')}
                  className="visually-hidden"
                  onChange={event => { void onChoose(event); }}
                  onFocus={event => { pickerFocused.current = true; setRing(isFocusVisible(event.currentTarget) ? 'gallery' : null); }}
                  onBlur={() => { pickerFocused.current = false; setRing(null); }}
                />
              </label>
              <Button variant="primary" ref={readButton} className={styles.read} isDisabled={busy || photos.length === 0} onPress={() => { void readIt(); }}>
                {t(busy ? 'sup.pack.reading' : 'sup.pack.read')}
              </Button>
            </div>
          </>
        ) : (
          <div className={styles.result}>
            <h3 ref={resultHead} tabIndex={-1} className={styles.resultTitle}>{t('sup.pack.readTitle')}</h3>

            {offerList ? (
              <section className={styles.block} aria-labelledby={`${titleId}-list`}>
                <label className={styles.pick}>
                  <input type="checkbox" checked={pickList} onChange={event => { setPickList(event.target.checked); }} />
                  <span id={`${titleId}-list`} className={styles.pickName}>{t('sup.pack.listHeading')}</span>
                </label>
                {hasText ? <p className={styles.has}>{t('sup.pack.cardHas')}</p> : null}
                <p className={styles.packText} translate="no">{result.text}</p>
                {result.truncated ? <p className={styles.warn}>{t('sup.pack.truncated')}</p> : null}
              </section>
            ) : null}

            {nutritionRead !== null ? (
              <section className={styles.block} aria-labelledby={`${titleId}-nut`}>
                {offerNutrition ? (
                  <label className={styles.pick}>
                    <input type="checkbox" checked={pickNutrition} onChange={event => { setPickNutrition(event.target.checked); }} />
                    <span id={`${titleId}-nut`} className={styles.pickName}>
                      {t(nutritionRead.per === 'ml' ? 'sup.pack.nutHeading100ml' : 'sup.pack.nutHeading100g')}
                    </span>
                  </label>
                ) : (
                  <p id={`${titleId}-nut`} className={styles.pickName}>{t('sup.pack.nutHeading100g')}</p>
                )}
                {offerNutrition && hasNutrition ? <p className={styles.has}>{t('sup.pack.cardHas')}</p> : null}
                {offerNutrition && nutritionRead.per === 'ml' ? <p className={styles.has}>{t('sup.pack.perMlNote')}</p> : null}
                {offerNutrition && nutritionRead.doubtful ? <p className={styles.warn}>{t('sup.pack.doubtful')}</p> : null}
                {offerNutrition ? (
                  <dl className={styles.values}>
                    {NUTRIENTS.map(nutrient => {
                      const value = nutritionRead.values[nutrient.key];
                      return (
                        <div key={nutrient.key} className={styles.value}>
                          <dt>{`${nutrientName(nutrient, lang)} (${nutrient.unit})`}</dt>
                          <dd>{value === null ? '—' : localNumber(String(value), money, false)}</dd>
                        </div>
                      );
                    })}
                  </dl>
                ) : (
                  <p className={styles.has}>{t('sup.pack.nutOther')}</p>
                )}
              </section>
            ) : null}
          </div>
        )}

        {/* There before it speaks: the answer and the errors are announced politely. */}
        <p
          role="status"
          className={`${styles.status} ${status?.kind === 'bad' ? styles.statusBad : status?.kind === 'busy' ? styles.statusBusy : styles.statusQuiet}`}
        >
          {statusText}
        </p>

        {result !== null ? (
          <div className={styles.actions}>
            <Button variant="primary" className={styles.use} isDisabled={nothingTicked} onPress={use}>{t('sup.pack.use')}</Button>
            <Button variant="secondary" className={styles.again} onPress={again}>{t('sup.pack.again')}</Button>
          </div>
        ) : null}

        <p className={styles.note}>{t('sup.pack.check')}</p>
      </div>
    </SheetDialog>
  );
}

// Whether the browser would draw a focus ring on this element (a keyboard reached it, not a tap).
function isFocusVisible(node: HTMLElement): boolean {
  try {
    return node.matches(':focus-visible');
  } catch {
    return true;
  }
}
