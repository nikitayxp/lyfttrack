import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { parseSiteLanguage, SITE_LANGUAGE_HEADER } from '@/lib/site-language';

export function proxy(request: NextRequest) {
  const language = parseSiteLanguage(request.nextUrl.searchParams.get('lang'));
  const headers = new Headers(request.headers);

  if (language) {
    headers.set(SITE_LANGUAGE_HEADER, language);
  } else {
    headers.delete(SITE_LANGUAGE_HEADER);
  }

  return NextResponse.next({ request: { headers } });
}

export const config = {
  matcher: ['/', '/blog/:path*', '/termos', '/privacidade'],
};
