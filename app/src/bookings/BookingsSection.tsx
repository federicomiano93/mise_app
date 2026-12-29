import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Navigate, useLocation, useNavigate, useParams } from 'react-router';
import { PartBoundary } from '../errors/PartBoundary';
import { useT } from '../i18n/useT';
import { KEEP_FOCUS, Page } from '../shell/Page';
import { SettingsGear } from '../shell/SettingsGear';
import { useOwnScrollArea } from '../shell/scrollArea';
import { useTodayKey } from '../shell/useTodayKey';
import { StatusMessageProvider, useStatusMessage } from '../ui/StatusMessage';
import { SPLIT_QUERY } from '../ui/split';
import { useMediaQuery } from '../ui/useMediaQuery';
import { BookingDetail } from './BookingDetail';
import { BookingEditor } from './BookingEditor';
import { PrinterScreen } from './PrinterScreen';
import { BookingSettingsScreen } from './BookingSettingsScreen';
import { BookingsList } from './BookingsList';
import { SlotSheetButton, useSheetBookings } from './SlotSheetButton';
import { SlotSheetDialog } from './SlotSheetDialog';
import { BookingsSummary } from './BookingsSummary';
import { DeletedBookings } from './DeletedBookings';
import { monthOf } from './bookingModel';
import { BookingsProvider, FormDayContext, useBookings, useBookingsStore } from './BookingsContext';
import { useDataServices } from '../data/DataContext';
import { useSession } from '../session/SessionContext';
import { FROM_LIST, dayOfState, savedDateOf } from './bookingsNav';
import { BOOKINGS_PATH, parseBookingsPath, settingsPath } from './bookingsPath';
import type { BookingsView } from './bookingsPath';
import styles from './BookingsSection.module.css';

// «Bookings» / «Prenotazioni» (18 Nov 2026, NEW IN MISE 2, no original in the current app): the customers' orders taken at the
// counter, for pickup or delivery, with the two slips they print. Loaded only when somebody opens it (shell/sectionScreens.ts),
// and only for a person the venue shows it to (SectionRoute, session/visibility.ts).
//
// A phone shows the list OR one booking (its editor). From 1000px (the tablet, 19 Nov 2026) the list is the whole screen: «New
// booking», the calendar and the printer door on the left (the settings are the gear beside the title), the picked day's card on the right, and a booking OPENS
// IN THAT CARD, in place of its row (BookingsList.tsx); the form, the printer and the settings take the whole width.
// Its data lives exactly as long as it is on screen: BookingsProvider starts the one listener on mount and stops it on unmount (P14).
// How long a failed read of a booking's day waits before it is tried again (it also tries when the connection comes back).
const LOOKUP_RETRY_MS = 5000;

export default function BookingsSection() {
  return (
    <BookingsProvider>
      <StatusMessageProvider>
        <StoreMessages />
        <BookingsScreen />
      </StatusMessageProvider>
    </BookingsProvider>
  );
}

// What the store reports (a refused or failed write) goes to the status message, seen wherever the person has gone since.
function StoreMessages() {
  const { t } = useT();
  const store = useBookingsStore();
  const say = useStatusMessage();
  useEffect(() => store.onMessage(message => {
    // A one-tap Collected / Undo the server refused: the row is already back as it was, and the words say so.
    if (message.status) say(message.kind === 'no-access' ? t('bookings.err.statusNoAccess') : t('bookings.err.statusNotSaved'), 6000);
    else say(message.kind === 'no-access' ? t('bookings.err.noAccess') : t('bookings.err.notSaved'), 5000);
  }), [store, say, t]);
  return null;
}

function BookingsScreen() {
  const { t } = useT();
  const { pathname, state, key } = useLocation();
  const navigate = useNavigate();
  const view = parseBookingsPath(useParams()['*']);
  const today = useTodayKey();
  // Which day the list shows (the day picked on the calendar, bookings rebuild step 3) is the section's own state, not the
  // address: picking a day is lateral, and Back must not walk through every day that was looked at. Kept while the section is
  // open, across a booking opened and closed. It opens on the day the move is about (a booking reloaded, one just saved), else today.
  const [day, setDay] = useState<string>(() => dayOfState(state) ?? today);
  // After a save the list opens on the booking's day (the editor hands it over in the navigation's state).
  const saved = savedDateOf(state);
  // Once per entry of the history: Back to it, from the summary or the form, keeps the day picked since.
  const savedApplied = useRef<string | null>(null);
  useEffect(() => {
    if (saved === null || savedApplied.current === key) return;
    savedApplied.current = key;
    setDay(saved);
  }, [saved, key]);
  // ⚠️ A TABLET LEFT OPEN ACROSS MIDNIGHT: a list that was showing today moves to the new today; a day picked on purpose stays.
  const todayBefore = useRef(today);
  useEffect(() => {
    if (todayBefore.current === today) return;
    const was = todayBefore.current;
    todayBefore.current = today;
    setDay(current => (current === was ? today : current));
  }, [today]);

  // ⚠️ THE ONE LISTENER READS ONE MONTH (bookingsSource.ts): the picked day's — or, while a form is open, its own day's, so the
  // free places of a slot and the next short number are counted on the month the booking is for. The summary reports its range alike.
  const store = useBookingsStore();
  const [formDays, setFormDays] = useState<readonly string[]>([]);
  const reportFormDays = useCallback((value: readonly string[]) => { setFormDays(value); }, []);
  const formOpenNow = view.kind === 'new' || view.kind === 'edit' || view.kind === 'summary';
  const months = (formOpenNow && formDays.length > 0 ? formDays : [day]).map(monthOf).sort();
  const first = months[0] ?? monthOf(day);
  const last = months[months.length - 1] ?? first;
  useEffect(() => { store.watchMonth(first, last); }, [store, first, last]);

  // ⚠️ A BOOKING OPENED BY ITS ADDRESS IN A MONTH THE LISTENER DOES NOT HOLD (a typed, bookmarked or shared link; a history entry
  // from before the calendar): once the server has answered for the month held without it, its day is read once and the section
  // opens that month. A booking that is gone stays «no longer here».
  const services = useDataServices();
  const { locationId, canManage } = useSession();
  const { status: heldStatus, confirmed, items } = useBookings();
  const openId = view.kind === 'booking' || view.kind === 'edit' ? view.id : null;
  const openNow = useRef(openId);
  openNow.current = openId;
  const missing = openId !== null && heldStatus === 'ready' && confirmed && !items.some(b => b.id === openId);
  // What the one-time day lookup has said about the booking open now: its day (null: it does not exist). A failed lookup (offline)
  // is tried again — after a few seconds, and when the connection comes back — never given up for good.
  const [answer, setAnswer] = useState<{ readonly id: string; readonly day: string | null } | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!missing || openId === null || !locationId || answer?.id === openId) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const retry = () => { if (live) setAttempt(n => n + 1); };
    services.bookings(locationId).dayOf(openId).then(found => {
      // Applied only while that booking is still the one open (the section unmounted, or another opened, drops it).
      if (!live || openNow.current !== openId) return;
      setAnswer({ id: openId, day: found });
      if (found !== null) setDay(found);
    }, () => {
      if (!live) return;
      timer = setTimeout(retry, LOOKUP_RETRY_MS);
      window.addEventListener('online', retry, { once: true });
    });
    return () => {
      live = false;
      if (timer !== undefined) clearTimeout(timer);
      window.removeEventListener('online', retry);
    };
  }, [missing, openId, services, locationId, answer, attempt]);
  // ⚠️ The booking page says «no longer here» only once the lookup has answered that there is no such booking (or that its day is
  // the one already read): until then — also while it keeps failing offline — it keeps its loading line.
  const answered = answer !== null && answer.id === openId && (answer.day === null || answer.day === day);
  const lookingUp = missing && !answered;

  // ⚠️ BOOKINGS OWN THE SCROLL for the moves inside the section (architecture rule 9, shell/scrollArea.tsx): the list and a booking
  // are separate addresses, and the shell's reset to the top at every address would throw the list back to its top at every booking
  // opened on the split, and bring Back on a phone to the top of the list.
  //  - On the split the list keeps its place; the right-hand side scrolls on its own and starts at its own top.
  //  - On a phone the list's place is noted while the list is on screen, and Back to the list restores it; every other move is a
  //    new screen and starts at the top.
  const split = useMediaQuery(SPLIT_QUERY);
  const scrollArea = useOwnScrollArea();
  const listTop = useRef(0);
  const kind = view.kind;
  // The booking form (bookings rebuild step 2), the printer, the settings, the summary and the deleted bookings take the WHOLE width, on the split too: the list is
  // hidden while they are open, and Back brings it back where it was. A booking does NOT: on the split it opens in the list.
  const formOpen = fullScreenOnSplit(kind);
  // Where the list is on screen: alone on a phone; on the split behind everything but a full-width screen.
  const listShown = split ? !formOpen : kind === 'list';
  // ⚠️ SET IN THE LAYOUT EFFECT BELOW, before any scroll the move causes: the reset to the top, and the browser clamping the area
  // when the list is hidden, fire `scroll` events that may land before the listener is removed (a slow tablet), and must not be
  // taken for the list's place (review).
  const listShownNow = useRef(listShown);
  useEffect(() => {
    const area = scrollArea();
    if (area === null || !listShown) return undefined;
    const note = () => { if (listShownNow.current) listTop.current = area.scrollTop; };
    area.addEventListener('scroll', note, { passive: true });
    return () => { area.removeEventListener('scroll', note); };
  }, [scrollArea, listShown]);
  const shown = useRef<{ pathname: string; kind: string } | null>(null);
  const detail = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const before = shown.current;
    shown.current = { pathname, kind };
    listShownNow.current = listShown;
    if (detail.current) detail.current.scrollTop = 0;
    const area = scrollArea();
    // The first render (the shell reset the area as the section opened) and StrictMode's second run are not moves.
    if (before === null || before.pathname === pathname || area === null) return;
    const wasForm = fullScreenOnSplit(before.kind);
    // ⚠️ ON THE SPLIT the list keeps its place, except across the full-width form: hidden, the list let the area shrink to the
    // form's height (its place was lost), so it is put back as the form closes, and the form opens at the top.
    if (split) {
      if (formOpen && !wasForm) area.scrollTop = 0;
      else if (!formOpen && wasForm) area.scrollTop = listTop.current;
      return;
    }
    area.scrollTop = kind === 'list' && before.kind !== 'list' ? listTop.current : 0;
  }, [pathname]);

  // ⚠️ BACK FROM THE SETTINGS HANDS THE FOCUS TO THE GEAR that opened them, as in the other sections (their hand-back): the gear is
  // owed the focus from the press, so the browser's own Back gives it too. It is drawn only on the list and a booking, so the focus is
  // given once the list is the view again, and only then.
  const gearRef = useRef<HTMLButtonElement>(null);
  const gearOwed = useRef(false);
  const openSettings = () => {
    gearOwed.current = true;
    void navigate(settingsPath(), { state: FROM_LIST });
  };
  useLayoutEffect(() => {
    if (kind !== 'list' || !gearOwed.current) return;
    gearOwed.current = false;
    gearRef.current?.focus();
  }, [kind]);

  // ⚠️ A BOOKING OPEN IN THE LIST (the split) IS CLOSED BY REPLACING THE ADDRESS, never by Back: a Back could land on an older entry
  // carrying another day (a saved booking's), and the day being looked at would jump. The browser's own Back still pops to the list.
  const closeBooking = useCallback(() => {
    void navigate(BOOKINGS_PATH, { replace: true, state: KEEP_FOCUS });
  }, [navigate]);
  const openBooking = view.kind === 'booking' ? items.find(item => item.id === view.id) : undefined;
  // Changing the day closes the open booking, unless it is on the day picked. ⚠️ A REPLACE, never Back: a Back could land on an
  // entry that carries another day (a saved booking's), and the day just picked would be put back with it.
  const pickDay = (picked: string) => {
    setDay(picked);
    if (split && view.kind === 'booking' && openBooking?.date !== picked) void navigate(BOOKINGS_PATH, { replace: true, state: KEEP_FOCUS });
  };
  // ⚠️ A BOOKING OPENED BY ITS ADDRESS (a deep link, a reload) CHOOSES ITS OWN DAY on the calendar, once per booking opened, so a
  // day picked afterwards (which closes it) is never fought.
  const dayChosenFor = useRef<string | null>(null);
  useEffect(() => {
    if (view.kind !== 'booking') {
      dayChosenFor.current = null;
      return;
    }
    if (!split || openBooking === undefined || dayChosenFor.current === view.id) return;
    dayChosenFor.current = view.id;
    setDay(openBooking.date);
  });

  // «Stampa fascia»: its dialog, open for one day only (a new day, or the day's last booking handed over, closes it).
  const forSheet = useSheetBookings(day);
  const [sheetDay, setSheetDay] = useState<string | null>(null);
  // ⚠️ CLOSED, not only hidden: left set, it came back by itself with the day's next booking, over a form being filled in.
  if (sheetDay !== null && (sheetDay !== day || forSheet.length === 0)) setSheetDay(null);

  if (view.kind === 'unknown') return <Navigate to={BOOKINGS_PATH} replace state={KEEP_FOCUS} />;
  const selectedId = view.kind === 'booking' || view.kind === 'edit' ? view.id : null;

  return (
    // A booking's page on a phone draws its own h1, the customer's name (bookings rebuild step 3); the tab keeps the section's name,
    // never a customer's. On the tablet the card is in the list: the page keeps its own h1 and the name is the card's h2.
    // The settings gear beside the title (21 Nov 2026), only for whoever manages bookings (the rules' managesBookings), and only on the
    // list and an open booking (`null`, not `undefined`, keeps the title row the same white band without it): the form holds unsaved edits and the printer and settings are already a screen of their own.
    <Page
      title={t('section.bookings')}
      ownHeading={view.kind === 'booking' && !split}
      gear={view.kind === 'list' || view.kind === 'booking' ? (
        <>
          {canManage ? <SettingsGear ref={gearRef} onPress={openSettings} /> : null}
          {/* For everybody at the counter, and only on a day with something still to hand over. */}
          {forSheet.length > 0 ? <SlotSheetButton onPress={() => { setSheetDay(day); }} /> : null}
        </>
      ) : null}
    >
      {sheetDay !== null ? (
        <PartBoundary>
          <SlotSheetDialog day={day} today={today} bookings={forSheet} onClose={() => { setSheetDay(null); }} />
        </PartBoundary>
      ) : null}
      <FormDayContext.Provider value={reportFormDays}>
        <div className={formOpen ? `${styles.layout} ${styles.fullForm}` : styles.layout} data-view={view.kind}>
          <div className={styles.list}>
            <PartBoundary>
              <BookingsList day={day} onDay={pickDay} today={today} selectedId={selectedId} shown={listShown} split={split} open={split && view.kind === 'booking' ? (
                // The card opened in place of its row: a part of its own, so a booking that breaks leaves the list standing.
                <PartBoundary resetKey={pathname} title={t('section.bookings')}>
                  <BookingDetail key={view.id} id={view.id} lookingUp={lookingUp} inPlace onClose={closeBooking} />
                </PartBoundary>
              ) : null} />
            </PartBoundary>
          </div>
          <div ref={detail} className={styles.detail}>
            {/* A booking's page has no h1 from the page: a broken one still gets one, through the boundary's own title. */}
            <PartBoundary resetKey={pathname} title={view.kind === 'booking' ? t('section.bookings') : undefined}>
              <Detail view={view} lookingUp={lookingUp} split={split} />
            </PartBoundary>
          </div>
        </div>
      </FormDayContext.Provider>
    </Page>
  );
}

// The screens that take the whole width on the split, the list hidden behind them.
function fullScreenOnSplit(kind: string): boolean {
  return kind === 'new' || kind === 'edit' || kind === 'printer' || kind === 'settings' || kind === 'summary' || kind === 'deleted';
}

function Detail({ view, lookingUp, split }: { view: Exclude<BookingsView, { kind: 'unknown' }>; lookingUp: boolean; split: boolean }) {
  switch (view.kind) {
    case 'list':
      return null;
    case 'booking':
      // On the split the booking is a card in the list, not a pane.
      if (split) return null;
      return <BookingDetail key={view.id} id={view.id} lookingUp={lookingUp} />;
    // Keyed: another booking's editor is a fresh working copy, never the old one renamed.
    case 'new':
      return <BookingEditor key="new" id={null} />;
    case 'edit':
      return <BookingEditor key={view.id} id={view.id} />;
    case 'printer':
      return <PrinterScreen />;
    case 'settings':
      return <BookingSettingsScreen />;
    case 'summary':
      return <BookingsSummary />;
    case 'deleted':
      return <DeletedBookings />;
  }
}
