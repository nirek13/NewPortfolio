export const SITE_URL = 'https://www.nirekshetty.com';
export const SITE_NAME = 'Nirek Shetty';
export const SITE_TITLE = 'Co-founder & CTO of Plyxl (YC W27)';
export const SITE_DESCRIPTION =
  'Co-founder and CTO of Plyxl (YC W27), turning every company into an AI-native company. Previously a product engineer at Penseum (2M+ learners) and founder of Hackathons North America (6k members).';

/** Update on each birthday: the about page and search descriptions read from here. */
export const AGE = 17;

/** The search-result snippet for the home page. Link previews keep SITE_DESCRIPTION. */
export const SEARCH_DESCRIPTION = `${SITE_NAME} is a ${AGE}-year-old tech founder from Toronto: co-founder and CTO of Plyxl (YC W27), and founder of Hackathons North America (6k members).`;

export const YC_FOUNDER_URL = 'https://www.ycombinator.com/founders/nirek-shetty';
export const YC_COMPANY_URL = 'https://www.ycombinator.com/companies/plyxl';

export const SAME_AS = [
  YC_FOUNDER_URL,
  'https://x.com/nirekshetty',
  'https://github.com/nirek13',
  'https://www.linkedin.com/in/nirekshetty/',
];

export const PERSON_JSON_LD = {
  '@context': 'https://schema.org',
  '@type': 'Person',
  name: SITE_NAME,
  url: SITE_URL,
  image: `${SITE_URL}/icon.jpg`,
  jobTitle: 'Co-founder & CTO',
  description: SITE_DESCRIPTION,
  address: { '@type': 'PostalAddress', addressLocality: 'Toronto', addressRegion: 'ON', addressCountry: 'CA' },
  worksFor: [
    {
      '@type': 'Organization',
      name: 'Plyxl',
      url: 'https://plyxl.com',
      sameAs: [YC_COMPANY_URL, 'https://x.com/plyxlapp'],
      founder: { '@type': 'Person', name: SITE_NAME, url: SITE_URL },
    },
    { '@type': 'Organization', name: 'Hackathons North America', url: 'https://hna.dev' },
    { '@type': 'Organization', name: 'Contractual', url: 'https://contractual.ca' },
  ],
  memberOf: { '@type': 'Organization', name: 'Y Combinator', url: 'https://www.ycombinator.com' },
  alumniOf: { '@type': 'Organization', name: 'Penseum', url: 'https://penseum.com' },
  sameAs: SAME_AS,
};
