import { useEffect, useId, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { bookingNeeds } from '@mise/shared/booking-needs';
import type { UncountedReason } from '@mise/shared/booking-needs';
import { useT } from '../i18n/useT';
import { useMoney } from '../session/useMoney';
import { useOnline } from '../shell/useOnline';
import { useTodayKey } from '../shell/useTodayKey';
import { Button } from '../ui/Button';
import { FormBar } from '../ui/FormBar';
import { monthMayBeCut, monthOf } from './bookingModel';
import { useBookingSettings, useBookings, useReportFormDay } from './BookingsContext';
import { cameFromList, summaryDateOf } from './bookingsNav';
import { BOOKINGS_PATH } from './bookingsPath';
import { READ_LIMIT } from './bookingsSource';
import { spellDate } from './bookingWords';
import type { UnitWords } from './bookingWords';
import { printSlip } from './slipHost';
import { SummaryDates } from './SummaryDates';
import { SummarySections } from './SummarySections';
import { SummarySheet } from './SummarySheet';
import { summaryContent } from './summaryWords';
import type { SummaryRange } from './summaryWords';
import { usePriceList } from './usePriceList';
import { useSummaryRecipes } from './useSummaryRecipes';
import { venueExtras } from './bookingSettings';
import styles from './BookingsSummary.module.css';

// «Riepilogo ordinazioni» (28 Dec 2026): what was booked over some days and what the kitchen must weigh for it
// (@mise/shared/booking-needs), on screen and on A4. It edits nothing, so it marks nothing busy.
export function BookingsSummary() {
  const { t, locale } = useT();
  const navigate = useNavigate();
  const { state } = useLocation();
  const money = useMoney();
  const today = useTodayKey();
  const ids = useId();
  const online = useOnline();
  const title = useRef<HTMLHeadingElement>(null);
  const [range, setRange] = useState<SummaryRange>(() => {
    const day = summaryDateOf(state) || today;
    return { from: day, to: day };
  });
  useEffect(() => {
    if (cameFromList(state)) title.current?.focus();
  }, []);

  // The section's one listener follows these days, as it follows the form's.
  useReportFormDay(range.from, range.to);

  const { status, month, through, confirmed, items } = useBookings();
  // Not read yet: the defaults, so only bookings and pieces, and no word about the grams of an extra.
  const { settings, status: settingsStatus } = useBookingSettings();
  const { list, loaded: listLoaded, unavailable } = usePriceList();
  const recipes = useSummaryRecipes();
  const covered = month !== null && through !== null && month <= monthOf(range.from) && monthOf(range.to) <= through;
  const ready = status !== 'loading' && covered && listLoaded && recipes.loaded;

  // ⚠️ A SUMMARY THAT LOOKS COMPLETE AND IS NOT: said, never a block.
  const notices: string[] = [];
  // ⚠️ «confirmed» stays true once the server has answered, so a tablet that lost the signal since is asked about apart.
  if (status === 'error' || !online || (ready && !confirmed)) notices.push(t('bookings.summary.incomplete'));
  if (ready && monthMayBeCut(items.length, READ_LIMIT)) notices.push(t('bookings.monthCut'));
  if (ready && unavailable) notices.push(t('bookings.summary.noList'));
  if (ready && (recipes.failed || !recipes.confirmed)) notices.push(t('bookings.summary.noRecipes'));

  const worked = ready ? bookingNeeds(items.filter(b => b.date >= range.from && b.date <= range.to), list.items, recipes.byId, venueExtras(settings)) : null;
  // With the list not read, «no longer among the products» would be false of every one of them: the notice says it once.
  const said = (reason: UncountedReason): boolean => !(reason === 'not-listed' && unavailable) && !(reason === 'extra-no-grams' && settingsStatus !== 'ready');
  const needs = worked === null ? null : { ...worked, uncounted: worked.uncounted.filter(one => said(one.reason)) };
  const some = needs !== null && needs.bookings > 0;
  const units: UnitWords = {
    unit: unit => t(unit === 'kg' ? 'bookings.unit.kg' : 'bookings.unit.pcs'),
    packs: n => t('bookings.unit.packs', { n }),
  };

  // On paper as on screen: it stays in the kitchen, read by the people who read the screen (a slip goes to the customer).
  const content = needs === null ? null : summaryContent(needs, { t, locale, units, money, show: settings });
  function print() {
    if (content === null) return;
    const spell = (day: string) => spellDate(day, locale);
    printSlip(
      <SummarySheet
        content={content}
        words={{
          title: t('bookings.summary.title'),
          dates: range.from === range.to ? spell(range.from) : `${spell(range.from)} – ${spell(range.to)}`,
          notices,
          bookings: t('bookings.summary.bookings'),
          products: t('bookings.summary.products'),
          toPrepare: t('bookings.summary.toPrepare'),
          uncounted: t('bookings.summary.uncounted'),
          none: t('bookings.summary.none'),
        }}
      />,
      undefined,
      'summary',
    );
  }

  const back = () => {
    if (cameFromList(state)) void navigate(-1);
    else void navigate(BOOKINGS_PATH, { replace: true });
  };

  return (
    <section className={styles.screen} aria-labelledby={`${ids}-title`}>
      <FormBar
        backLabel={t('ui.back')}
        onBack={back}
        title={t('bookings.summary.title')}
        titleId={`${ids}-title`}
        titleRef={title}
        action={some ? <Button variant="primary" className={styles.print} onPress={print}>{t('bookings.summary.print')}</Button> : undefined}
      />
      <div className={styles.body}>
        {/* ⚠️ ON THE PAGE EVEN WHEN EMPTY: a live region inserted already filled is not announced reliably. */}
        <div role="status" className={styles.notices}>
          {notices.map(notice => <p key={notice} className={styles.broken}>{notice}</p>)}
        </div>
        <SummaryDates range={range} onRange={setRange} />
        {content === null ? <p className={styles.line}>{t('bookings.loading')}</p>
          : !some ? <p className={styles.line}>{t('bookings.summary.empty')}</p>
            : <SummarySections content={content} />}
      </div>
    </section>
  );
}
