import type { Metadata } from 'next'
import type { ReactNode } from 'react'
import { SITE_NAME, SITE_URL } from '@/lib/site'

const description = `Books ${SITE_NAME} loves, on a shelf you can pull them from.`

export const metadata: Metadata = {
  title: 'Books I love',
  description,
  alternates: { canonical: '/books' },
  openGraph: {
    type: 'website',
    url: `${SITE_URL}/books`,
    siteName: SITE_NAME,
    title: `Books I love — ${SITE_NAME}`,
    description,
    locale: 'en_CA',
  },
  twitter: { card: 'summary_large_image', creator: '@nirekshetty', title: `Books I love — ${SITE_NAME}`, description },
}

export default function BooksLayout({ children }: { children: ReactNode }) {
  return children
}
