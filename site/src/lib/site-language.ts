export type SiteLanguage = 'pt' | 'en';

export const DEFAULT_SITE_LANGUAGE: SiteLanguage = 'pt';
export const SITE_LANGUAGE_HEADER = 'x-lyfttrack-site-language';

export function parseSiteLanguage(value: unknown): SiteLanguage | null {
  return value === 'pt' || value === 'en' ? value : null;
}

export function getDocumentLanguage(language: SiteLanguage) {
  return language === 'pt' ? 'pt-PT' : 'en';
}

export function siteLanguageHref(path: string, language: SiteLanguage) {
  const url = new URL(path, 'https://lyfttrack.invalid');
  url.searchParams.set('lang', language);
  return url.pathname + url.search + url.hash;
}
