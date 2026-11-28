'use client';

import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import Image from 'next/image';
import { BOOKS } from '@/lib/books';
import './bookshelf.css';

/** The last book on the shelf rests against its neighbour. */
const LEAN_INDEX = BOOKS.length - 1;

const surname = (author: string) => author.trim().split(/\s+/).pop() ?? author;

export function Bookshelf() {
  const [activeId, setActiveId] = useState<string | null>(null);
  const [focusIndex, setFocusIndex] = useState(0);
  const rowRef = useRef<HTMLDivElement>(null);
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const lastPointer = useRef<string>('keyboard');
  const active = BOOKS.find((b) => b.id === activeId);

  // Tap anywhere off the shelf to put the book back.
  useEffect(() => {
    if (!activeId) return;
    const onDown = (e: PointerEvent) => {
      if (!rowRef.current?.contains(e.target as Node)) setActiveId(null);
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [activeId]);

  // On a narrow screen the shelf scrolls; keep the book that just came out in view.
  const revealInRow = (slot: HTMLElement) => {
    const row = rowRef.current;
    if (!row || row.scrollWidth <= row.clientWidth) return;
    const pad = 20;
    const left = slot.offsetLeft - row.scrollLeft;
    const right = left + slot.offsetWidth;
    const shift = left < pad ? left - pad : right > row.clientWidth - pad ? right - row.clientWidth + pad : 0;
    if (shift) row.scrollBy({ left: shift, behavior: 'smooth' });
  };

  useEffect(() => {
    if (!activeId) return;
    const slot = rowRef.current?.querySelector<HTMLElement>(`[data-book="${activeId}"]`);
    if (!slot) return;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const t = window.setTimeout(() => revealInRow(slot), still ? 0 : 640);
    return () => window.clearTimeout(t);
  }, [activeId]);

  const moveFocus = (next: number) => {
    const i = (next + BOOKS.length) % BOOKS.length;
    setFocusIndex(i);
    buttons.current[i]?.focus();
    // When a book is already out, browsing with the arrows swaps it for the next one.
    if (activeId) setActiveId(BOOKS[i].id);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    lastPointer.current = 'keyboard';
    const keys: Record<string, () => void> = {
      ArrowRight: () => moveFocus(focusIndex + 1),
      ArrowDown: () => moveFocus(focusIndex + 1),
      ArrowLeft: () => moveFocus(focusIndex - 1),
      ArrowUp: () => moveFocus(focusIndex - 1),
      Home: () => moveFocus(0),
      End: () => moveFocus(BOOKS.length - 1),
      Escape: () => setActiveId(null),
    };
    const run = keys[e.key];
    if (run) {
      e.preventDefault();
      run();
    }
  };

  return (
    <div className="shelf">
      <div
        ref={rowRef}
        className="shelf-row"
        role="list"
        aria-label="Bookshelf"
        onKeyDown={onKeyDown}
        onPointerLeave={(e) => {
          if (e.pointerType === 'mouse') setActiveId(null);
        }}
      >
        {BOOKS.map((book, i) => {
          const open = activeId === book.id;
          const style = {
            '--t': book.thickness,
            '--hr': book.height,
            '--ar': book.aspect,
            '--spine': book.spine,
            '--ink': book.ink,
          } as CSSProperties;

          return (
            <div
              key={book.id}
              data-book={book.id}
              role="listitem"
              className={`shelf-slot${open ? ' is-open' : ''}${i === LEAN_INDEX ? ' is-leaning' : ''}`}
              style={style}
              // Move, not enter: books slide as one opens, and a still cursor shouldn't chase them.
              onPointerMove={(e) => {
                if (e.pointerType !== 'mouse' || open) return;
                if (e.movementX === 0 && e.movementY === 0) return;
                setActiveId(book.id);
              }}

            >
              <button
                ref={(el) => {
                  buttons.current[i] = el;
                }}
                type="button"
                className={`shelf-book is-${book.binding}`}
                tabIndex={i === focusIndex ? 0 : -1}
                aria-expanded={open}
                aria-label={`${book.title} by ${book.author}`}
                onFocus={() => setFocusIndex(i)}
                onPointerDown={(e) => {
                  lastPointer.current = e.pointerType;
                }}
                onClick={() => {
                  if (lastPointer.current === 'mouse') setActiveId(book.id);
                  else setActiveId((id) => (id === book.id ? null : book.id));
                  lastPointer.current = 'keyboard';
                }}
              >
                <span className="shelf-spine" aria-hidden>
                  <span className="shelf-spine-title">{book.spineLabel}</span>
                  <span className="shelf-spine-author">{surname(book.author)}</span>
                </span>
                <span className="shelf-cover" aria-hidden>
                  <Image
                    src={book.cover}
                    alt=""
                    fill
                    sizes="160px"
                    draggable={false}
                    priority={i < 4}
                  />
                </span>
              </button>
            </div>
          );
        })}
      </div>
      <div className="shelf-plank" aria-hidden />

      <p className="shelf-caption" aria-live="polite">
        {active ? (
          <>
            <span className="shelf-caption-title">{active.title}</span>
            <span className="shelf-caption-author">{active.author}</span>
          </>
        ) : (
          <span className="shelf-caption-author">{BOOKS.length} books</span>
        )}
      </p>
    </div>
  );
}
