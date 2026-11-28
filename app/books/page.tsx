'use client';

import { HomeShell } from '@/components/site/home-shell';
import { Bookshelf } from '@/components/site/bookshelf';

export default function BooksPage() {
  return (
    <HomeShell>
      <section className="home-intro">
        <p>Books I love. Pull one off the shelf to see its cover.</p>
      </section>
      <section className="home-books" aria-label="Books">
        <Bookshelf />
      </section>
    </HomeShell>
  );
}
