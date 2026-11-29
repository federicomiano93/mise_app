import { useId } from 'react';
import type { ReactNode } from 'react';
import { HelpHead } from '../ui/HelpToggle';
import styles from './CardSection.module.css';

// A card's content that takes the card's whole width (the card centres nothing: its other children sit at their own size).
export function CardStack({ children }: { children: ReactNode }) {
  return <div className={styles.stack}>{children}</div>;
}

// One section of the product's screen (Product, Made of, Baking, Packaging, Work, Price), in the order they are filled in: a card of
// its own, its title with a «?» that opens what the section is for (11 Nov 2026). The title names the region, so a screen reader
// can jump between sections.
// `invalid`: the section holds a required answer that is missing (the form refused to save): the same red as an empty name box.
export function CardSection({ title, help, invalid = false, children }: { title: string; help: string; invalid?: boolean; children: ReactNode }) {
  const titleId = useId();
  return (
    <section className={styles.card} aria-labelledby={titleId} data-invalid={invalid ? 'true' : undefined}>
      <HelpHead title={title} help={help} titleId={titleId} />
      {children}
    </section>
  );
}
