'use client';

import type { ReactNode } from 'react';
import { HomeShell } from '@/components/site/home-shell';
import { YCMark } from '@/components/site/yc-card';
import { YC_COMPANY_URL } from '@/lib/site';

function A({ href, children }: { href: string; children: ReactNode }) {
  const external = href.startsWith('http');
  return (
    <a
      href={href}
      className="ink-link"
      target={external ? '_blank' : undefined}
      rel={external ? 'noopener noreferrer' : undefined}
    >
      {children}
    </a>
  );
}

/** A company named in the text, its logo in front (logos taken from each company's own site). */
function Org({
  href,
  logo,
  tile = false,
  children,
}: {
  href: string;
  logo: ReactNode;
  /** A dark, filled app-icon tile: gets a hairline edge so it holds its shape on a dark page. */
  tile?: boolean;
  children: ReactNode;
}) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="org">
      <span className={tile ? 'org-logo org-logo--tile' : 'org-logo'} aria-hidden>
        {logo}
      </span>
      <span className="ink-link">{children}</span>
    </a>
  );
}

// eslint-disable-next-line @next/next/no-img-element
const logo = (src: string) => <img src={src} alt="" width={16} height={16} />;

export default function Home() {
  return (
    <HomeShell>
      <section className="home-intro">
        <p>
          I’m the co-founder and CTO of{' '}
          <Org href="https://plyxl.com" logo={logo('/logos/plyxl.png')} tile>
            Plyxl
          </Org>
          , turning every company into an AI‑native company. We’re in{' '}
          <Org href={YC_COMPANY_URL} logo={<YCMark className="h-full w-full" />}>
            Y Combinator
          </Org>
          ’s W27 batch and raised $500k from YC.
        </p>
        <p>
          Before that I was a product engineer at{' '}
          <Org href="https://penseum.com" logo={logo('/logos/penseum.png')}>
            Penseum
          </Org>
          , shipping to 2M+ learners, and started{' '}
          <Org href="https://hna.dev" logo={logo('/logos/hna.svg')}>
            Hackathons North America
          </Org>
          , now 6k members.
        </p>
        <p>
          I scored 75/75 on the CCC in 2026 and 71/75 in 2025, and got a 1580 on the SAT{' '}
          <span className="aside">(can’t read too good)</span>.
        </p>
        <p className="home-small">
          You can find me on <A href="https://x.com/nirekshetty/">X</A>, <A href="https://github.com/nirek13">GitHub</A>{' '}
          and <A href="https://www.linkedin.com/in/nirekshetty/">LinkedIn</A>, or reach me via{' '}
          <A href="mailto:shettynirek@gmail.com">email</A>.
        </p>
      </section>
    </HomeShell>
  );
}
