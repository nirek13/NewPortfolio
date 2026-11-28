'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { ThemeToggle } from '@/components/site/theme-toggle';
import { AsciiPasture } from '@/components/site/ascii';
import '@/app/home.css';

const NAV = [
  { label: 'books i love', href: '/books' },
  { label: 'github', href: 'https://github.com/nirek13' },
];

/** The frame every page shares: name and links up top, Toronto and SF in type behind it all. */
export function HomeShell({ children }: { children: ReactNode }) {
  const path = usePathname();

  return (
    <div className="home">
      <main className="home-col">
        <header className="home-head">
          <Link href="/" className="home-name">
            Nirek Shetty
          </Link>
          <nav className="home-nav" aria-label="Site">
            {NAV.map((item) =>
              item.href.startsWith('http') ? (
                <a key={item.label} href={item.href} target="_blank" rel="noopener noreferrer">
                  {item.label}
                </a>
              ) : (
                <Link key={item.label} href={item.href} aria-current={path === item.href ? 'page' : undefined}>
                  {item.label}
                </Link>
              )
            )}
            <ThemeToggle />
          </nav>
        </header>
        {children}
      </main>

      <div className="home-bg">
        <AsciiPasture />
      </div>
    </div>
  );
}
