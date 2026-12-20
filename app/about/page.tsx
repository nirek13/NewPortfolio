import type { Metadata } from 'next'
import { HomeShell } from '@/components/site/home-shell'
import { AGE, PERSON_JSON_LD, SITE_NAME, SITE_URL, YC_COMPANY_URL } from '@/lib/site'

const title = `${SITE_NAME}, ${AGE}-Year-Old Tech Founder (YC W27)`
const description = `${SITE_NAME} is a ${AGE}-year-old tech founder from Toronto. Co-founder and CTO of Plyxl, backed by Y Combinator, and founder of Hackathons North America.`

export const metadata: Metadata = {
  title: { absolute: title },
  description,
  alternates: { canonical: '/about' },
  openGraph: { type: 'profile', url: `${SITE_URL}/about`, siteName: SITE_NAME, title, description, locale: 'en_CA' },
  twitter: { card: 'summary_large_image', creator: '@nirekshetty', title, description },
}

const { '@context': context, ...person } = PERSON_JSON_LD
const PROFILE_JSON_LD = {
  '@context': context,
  '@type': 'ProfilePage',
  url: `${SITE_URL}/about`,
  name: title,
  mainEntity: { ...person, description },
}

function A({ href, children }: { href: string; children: string }) {
  return (
    <a href={href} className="ink-link" target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  )
}

export default function About() {
  return (
    <HomeShell>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(PROFILE_JSON_LD) }} />
      <section className="home-intro">
        <h1>
          {SITE_NAME} is a {AGE}-year-old tech founder from Toronto.
        </h1>
        <p>
          I’m the co-founder and CTO of <A href="https://plyxl.com">Plyxl</A>, turning every company into an AI‑native
          company. We’re in <A href={YC_COMPANY_URL}>Y Combinator</A>’s W27 batch and raised $500k from YC.
        </p>
        <p>
          I started coding around age 7 and have been to more than 30 hackathons. I also started{' '}
          <A href="https://hna.dev">Hackathons North America</A>, now 6k members.
        </p>
        <p>
          Before Plyxl I was a product engineer at <A href="https://penseum.com">Penseum</A>, shipping to 2M+ learners.
          I also won silver at IOAI Canada and scored 75/75 on the 2026 CCC.
        </p>
      </section>
    </HomeShell>
  )
}
