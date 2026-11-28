import Link from 'next/link'
import type { Metadata } from 'next'
import { HomeShell } from '@/components/site/home-shell'

// Next already marks this page noindex
export const metadata: Metadata = { title: 'Not found' }

export default function NotFound() {
  return (
    <HomeShell>
      <section className="home-intro">
        <p>This page wandered off. It might be somewhere out on the water.</p>
        <p className="home-small">
          <Link href="/" className="ink-link">
            Head home
          </Link>
          <span className="aside"> · 404</span>
        </p>
      </section>
    </HomeShell>
  )
}
