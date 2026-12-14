import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import type { ChangeEvent, FocusEvent, KeyboardEvent, PointerEvent, DragEvent } from 'react';
import { GripVertical, X } from 'lucide-react';
import { Button, DropIndicator, GridList, GridListItem, I18nProvider, useDragAndDrop } from 'react-aria-components';
import { useT } from '../i18n/useT';
import type { OverrideRow } from './labelOverrideDraft';
import styles from './OverrideRowsList.module.css';

// Where the focus is owed: a row's text box or its dots. An object, so asking twice for the same place asks twice.
export type RowFocus = { readonly key: number; readonly part: 'box' | 'grip' | 'remove' };

type Props = {
  rows: readonly OverrideRow[];
  label: string;
  onType: (key: number, text: string) => void;
  onRemove: (key: number) => void;
  onStep: (key: number, delta: -1 | 1) => void;
  onDrop: (key: number, target: number, position: 'before' | 'after' | 'on') => void;
  // Enter in a text box: on to the next row, or a new one after the last.
  onEnter: (key: number) => void;
  // Escape pressed inside the list (a row swallows it before the dialog could hear it).
  onEscape: () => void;
  focus: RowFocus | null;
};

// The ingredients of the hand-written line, one row each: the dots, a text box that grows with its text, and a quiet × (13 Dec 2026).
//
// ⚠️ ONE LIST, BUILT LIKE ReorderRows (React Aria's GridList and its drag), WITH TEXT BOXES INSIDE. `keyboardNavigationBehavior="tab"` makes a row
// let go of every key pressed in one of its children (typing, the arrows, Home, End, Space, Enter stay with the box). What that costs, and the
// capture handler below pays: (1) Tab out of a row's last button would jump past the whole list, so Tab is walked by hand through the dots, the
// boxes and the ×; (2) Escape never reaches the dialog from inside a row, so it is passed on; (3) ArrowUp / ArrowDown on the dots move the row one
// place, caught in the capture phase as in ReorderRows.
//
// ⚠️ A DRAG STARTS ONLY FROM THE DOTS. A row is draggable as a whole, which would take a long press on a text box (selecting a word) for a drag:
// the pointer's target is remembered, and a drag that did not start on the dots is cancelled.
export function OverrideRowsList({ rows, label, onType, onRemove, onStep, onDrop, onEnter, onEscape, focus }: Props) {
  const { t, lang } = useT();
  const nameOf = (row: OverrideRow, index: number): string => (row.text.trim() === '' ? t('label.edit.row', { n: index + 1 }) : row.text.trim());

  const { dragAndDropHooks } = useDragAndDrop({
    getItems: keys => [...keys].map(key => ({ 'text/plain': rows.find(row => row.key === key)?.text ?? '' })),
    onReorder: event => {
      const moved = [...event.keys][0];
      if (moved === undefined) return;
      onDrop(Number(moved), Number(event.target.key), event.target.dropPosition);
    },
    renderDropIndicator: target => <DropIndicator target={target} className={styles.indicator} />,
  });

  // The nodes by place, to hand the focus to. A node asked for before it exists is focused by its own ref as it arrives (the rows of a GridList are
  // built after the first layout).
  const nodes = useRef(new Map<string, HTMLElement>());
  const wanted = useRef<string | null>(null);
  const refs = useRef(new Map<string, (node: HTMLElement | null) => void>());
  const refFor = (key: number, part: 'box' | 'grip' | 'remove') => {
    const id = `${key}:${part}`;
    let ref = refs.current.get(id);
    if (!ref) {
      ref = node => {
        if (node === null) {
          nodes.current.delete(id);
          return;
        }
        nodes.current.set(id, node);
        if (wanted.current === id) {
          wanted.current = null;
          node.focus();
        }
      };
      refs.current.set(id, ref);
    }
    return ref;
  };
  const focusNow = useCallback((request: RowFocus) => {
    const id = `${request.key}:${request.part}`;
    const node = nodes.current.get(id);
    if (node) {
      wanted.current = null;
      node.focus();
    } else {
      wanted.current = id;
    }
  }, []);
  useEffect(() => {
    if (focus === null) return undefined;
    focusNow(focus);
    const frame = requestAnimationFrame(() => { focusNow(focus); });
    return () => { cancelAnimationFrame(frame); };
  }, [focus, focusNow]);


  const keyOfGrip = (target: EventTarget): number | undefined => {
    for (const [id, node] of nodes.current) if (id.endsWith(':grip') && node === target) return Number(id.slice(0, -5));
    return undefined;
  };

  const fromGrip = useRef(false);
  const onPointerDownCapture = (event: PointerEvent<HTMLDivElement>) => {
    fromGrip.current = [...nodes.current].some(([id, node]) => id.endsWith(':grip') && node.contains(event.target as Node));
  };
  const onDragStartCapture = (event: DragEvent<HTMLDivElement>) => {
    if (fromGrip.current) return;
    event.preventDefault();
    event.stopPropagation();
  };

  const onKeyCapture = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    const inside = [...nodes.current.values()].includes(target);
    if (!inside) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onEscape();
      return;
    }
    if (event.key === 'Tab' && !event.altKey && !event.ctrlKey && !event.metaKey) {
      // The dots, the boxes and the × of every row, in the order they are on the page.
      const stops = [...nodes.current.values()].sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
      const next = stops[stops.indexOf(target) + (event.shiftKey ? -1 : 1)];
      if (!next) return;
      event.preventDefault();
      event.stopPropagation();
      next.focus();
      return;
    }
    const key = keyOfGrip(target);
    if (key === undefined) return;
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    event.stopPropagation();
    onStep(key, event.key === 'ArrowUp' ? -1 : 1);
  };

  // A focus that lands on a ROW (Tab back into the list, a click, the focus restored after a drop) is handed to that row's dots.
  //
  // ⚠️ UNLESS SOMETHING INSIDE A ROW ASKED FOR IT. React Aria's list answers the first focus that enters it by focusing its first row: a text box
  // focused from script, which is what a screen reader does, ended on the dots of row 1. What was asked for is remembered for a moment (the list
  // moves the focus in its handler and again when it redraws) and the focus goes back there. ⚠️ Never stop the event instead: the questions above
  // the dialog listen for it on the document, and without it they give the focus back to the page and Escape goes nowhere.
  const asked = useRef<HTMLElement | null>(null);
  const forget = useRef<ReturnType<typeof setTimeout>>(undefined);
  const onFocusIn = (event: FocusEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (target.getAttribute('role') !== 'row') {
      if (![...nodes.current.values()].includes(target)) return;
      asked.current = target;
      clearTimeout(forget.current);
      forget.current = setTimeout(() => { asked.current = null; }, 100);
      return;
    }
    if (asked.current !== null && asked.current.isConnected) {
      asked.current.focus();
      return;
    }
    const key = rows.find(row => String(row.key) === target.getAttribute('data-key'))?.key;
    if (key !== undefined) nodes.current.get(`${key}:grip`)?.focus();
  };

  return (
    <I18nProvider locale={lang}>
      <div onKeyDownCapture={onKeyCapture} onFocusCapture={onFocusIn} onPointerDownCapture={onPointerDownCapture} onDragStartCapture={onDragStartCapture}>
        <GridList
          aria-label={label}
          className={styles.list}
          items={rows}
          // ⚠️ React Aria caches each row's drawing by its item object: a typed row is a NEW object, a moved one is not, and the index in a name is not
          // part of the item. Without this a moved row keeps the name it had in its old place.
          dependencies={[rows]}
          dragAndDropHooks={dragAndDropHooks}
          keyboardNavigationBehavior="tab"
        >
          {item => {
            const index = rows.findIndex(row => row.key === item.key);
            const name = nameOf(item, index);
            return (
              <GridListItem id={item.key} textValue={name} className={styles.row}>
                <Button
                  slot="drag"
                  ref={refFor(item.key, 'grip')}
                  className={styles.grip}
                  aria-label={t('cat.moveRow', { name })}
                >
                  <GripVertical aria-hidden="true" />
                </Button>
                <RowBox
                  value={item.text}
                  label={t('label.edit.row', { n: index + 1 })}
                  boxRef={refFor(item.key, 'box')}
                  onChange={text => { onType(item.key, text); }}
                  onEnter={() => { onEnter(item.key); }}
                />
                <button
                  type="button"
                  ref={refFor(item.key, 'remove')}
                  className={styles.remove}
                  aria-label={t('label.edit.removeRow', { name })}
                  onClick={() => { onRemove(item.key); }}
                >
                  <X aria-hidden="true" />
                </button>
              </GridListItem>
            );
          }}
        </GridList>
      </div>
    </I18nProvider>
  );
}

// The nearest ancestor that scrolls.
function scrollParent(node: HTMLElement): HTMLElement | null {
  for (let parent = node.parentElement; parent !== null; parent = parent.parentElement) {
    const overflow = getComputedStyle(parent).overflowY;
    if ((overflow === 'auto' || overflow === 'scroll') && parent.scrollHeight > parent.clientHeight) return parent;
  }
  return null;
}

// A text box that grows with its text and never scrolls. ⚠️ `field-sizing` does not exist in Chrome 101 (the lab tablet's ceiling): the height is
// taken from the content on every input, on open, when the width changes (a rotated tablet, a resized window) and when the fonts have arrived.
function RowBox({ value, label, boxRef, onChange, onEnter }: {
  value: string;
  label: string;
  boxRef: (node: HTMLElement | null) => void;
  onChange: (text: string) => void;
  onEnter: () => void;
}) {
  const own = useRef<HTMLTextAreaElement | null>(null);
  const width = useRef(0);
  const fit = useCallback(() => {
    const node = own.current;
    if (node === null) return;
    // ⚠️ `height: auto` shrinks the page for a moment, and the scrolling sheet jumps: its position is put back.
    const scroller = scrollParent(node);
    const top = scroller?.scrollTop ?? 0;
    node.style.height = 'auto';
    if (node.scrollHeight > 0) node.style.height = `${node.scrollHeight + (node.offsetHeight - node.clientHeight)}px`;
    if (scroller !== null && scroller.scrollTop !== top) scroller.scrollTop = top;
  }, []);
  useLayoutEffect(fit, [value, fit]);
  useEffect(() => {
    const node = own.current;
    if (node === null) return undefined;
    let alive = true;
    void document.fonts?.ready.then(() => { if (alive) fit(); });
    if (typeof ResizeObserver === 'undefined') return () => { alive = false; };
    const observer = new ResizeObserver(() => {
      const now = node.clientWidth;
      if (now === width.current) return;
      width.current = now;
      fit();
    });
    observer.observe(node);
    return () => { alive = false; observer.disconnect(); };
  }, [fit]);

  return (
    <textarea
      ref={node => {
        own.current = node;
        boxRef(node);
      }}
      className={styles.box}
      rows={1}
      value={value}
      aria-label={label}
      spellCheck={false}
      onChange={(event: ChangeEvent<HTMLTextAreaElement>) => { onChange(event.target.value); }}
      onKeyDown={event => {
        if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
        event.preventDefault();
        onEnter();
      }}
    />
  );
}
