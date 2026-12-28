import { useEffect, useId, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { bookingNeeds } from '@mise/shared/booking-needs';
import { useT } from '../i18n/useT';
import { useSession } from '../session/SessionContext';
import { useMoney } from '../session/useMoney';
import { useTodayKey } from '../shell/useTodayKey';
import { Button } from '../ui/Button';
import { FormBar } from '../ui/FormBar';
import { monthMayBeCut, monthOf } from './bookingModel';
import { useBookings, useReportFormDay } from './BookingsContext';
import { cameFromList, summaryDateOf } from './bookingsNav';
import { BOOKINGS_PATH } from './bookingsPath';
import { READ_LIMIT } from './bookingsSource';
import { slipLocale, slipUnitWords, spellDate } from './bookingWords';
import type { UnitWords } from './bookingWords';
import { printSlip } from './slipHost';
import { SummaryDates } from './SummaryDates';
import { SummarySections } from './SummarySections';
import { SummarySheet } from './SummarySheet';
import { summaryContent } from './summaryWords';
import type { SummaryRange } from './summaryWords';
import { usePriceList } from './usePriceList';
import { useSummaryRecipes } from './useSummaryRecipes';
import styles from './BookingsSummary.module.css';

// «Riepilogo ordinazioni» (28 Dec 2026): what was booked over some days and what the kitchen must weigh for it
// (@mise/shared/booking-needs), on screen and on A4. It edits nothing, so it marks nothing busy.
export function BookingsSummary() {
  const { t, locale } = useT();
  const navigate = useNavigate();
  const { state } = useLocation();
  const { location } = useSession();
  const money = useMoney();
  const today = useTodayKey();
  const ids = useId();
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
  const { list, loaded: listLoaded, unavailable } = usePriceList();
  const recipes = useSummaryRecipes();
  const covered = month !== null && through !== null && month <= monthOf(range.from) && monthOf(range.to) <= through;
  const ready = status !== 'loading' && covered && listLoaded && recipes.loaded;

  // ⚠️ A SUMMARY THAT LOOKS COMPLETE AND IS NOT: said, never a block.
  const notices: string[] = [];
  if (status === 'error' || (ready && (!confirmed || monthMayBeCut(items.length, READ_LIMIT)))) notices.push(t('bookings.summary.incomplete'));
  if (ready && (unavailable || recipes.failed || !recipes.confirmed)) notices.push(t('bookings.summary.noRecipes'));

  const needs = ready ? bookingNeeds(items.filter(b => b.date >= range.from && b.date <= range.to), list.items, recipes.byId) : null;
  const some = needs !== null && needs.bookings > 0;
  const screenUnits: UnitWords = {
    unit: unit => t(unit === 'kg' ? 'bookings.unit.kg' : 'bookings.unit.pcs'),
    packs: n => t('bookings.unit.packs', { n }),
  };

  // ⚠️ On paper, numbers, dates and unit words follow the venue's country, the other words the interface: as the slot's slips.
  function print() {
    if (needs === null) return;
    const paperLocale = slipLocale(location, locale);
    const spell = (day: string) => spellDate(day, paperLocale);
    printSlip(
      <SummarySheet
        content={summaryContent(needs, { t, locale: paperLocale, units: slipUnitWords(location), money })}
        words={{
          title: t('bookings.summary.title'),
          dates: range.from === range.to ? spell(range.from) : `${spell(range.from)} – ${spell(range.to)}`,
          notices,
          bookings: t('bookings.summary.bookings'),
          byType: t('bookings.summary.byType'),
          preparations: t('bookings.summary.preparations'),
          ingredients: t('bookings.summary.ingredients'),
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
        {needs === null ? <p className={styles.line}>{t('bookings.loading')}</p>
          : !some ? <p className={styles.line}>{t('bookings.summary.empty')}</p>
            : <SummarySections content={summaryContent(needs, { t, locale, units: screenUnits, money })} />}
      </div>
    </section>
  );
}
