'use client';

import { HomeShell } from '@/components/site/home-shell';
import { Bookshelf } from '@/components/site/bookshelf';

export default function BooksPage() {
  return (
    <HomeShell>
      <section className="home-intro">
        <p>Books I&apos;ve read. Hover or tap a spine to pull it off the shelf.</p>
      </section>
      <section className="home-books" aria-label="Books">
        <Bookshelf />
      </section>
    </HomeShell>
  );
}
