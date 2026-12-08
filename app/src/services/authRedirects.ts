import { createURL } from 'expo-linking';
import { Platform } from 'react-native';

const AUTH_WEB_APP_URL_FALLBACK = 'https://lyfttrack-app.vercel.app';
const PASSWORD_RESET_PATH = '/reset-password';
const SIGN_IN_PATH = '/sign-in';
const GOOGLE_OAUTH_CALLBACK_PATH = '/callback';

function normalizeUrlValue(value: unknown): string | null {
  return typeof value === 'string' ? value.trim() || null : null;
}

function isLocalhostUrl(value: string): boolean {
  return /(^|[/:])(localhost|127\.0\.0\.1)([:/]|$)/i.test(value);
}

function removeTrailingSlashes(value: string): string {
  return value.replace(/\/+$/, '');
}

function resolveAuthWebBaseUrl(): string {
  const explicitAuthWebUrl = normalizeUrlValue(process.env.EXPO_PUBLIC_AUTH_WEB_URL);

  if (explicitAuthWebUrl && !isLocalhostUrl(explicitAuthWebUrl)) {
    return removeTrailingSlashes(explicitAuthWebUrl);
  }

  const siteUrl = normalizeUrlValue(process.env.EXPO_PUBLIC_SITE_URL);

  if (siteUrl && !isLocalhostUrl(siteUrl)) {
    return removeTrailingSlashes(siteUrl);
  }

  return AUTH_WEB_APP_URL_FALLBACK;
}

export function getPasswordResetRedirectTo(): string {
  if (__DEV__ && Platform.OS === 'web') {
    return `http://localhost:8081${PASSWORD_RESET_PATH}`;
  }

  if (Platform.OS === 'web' && typeof window !== 'undefined' && window.location?.origin) {
    return `${removeTrailingSlashes(window.location.origin)}${PASSWORD_RESET_PATH}`;
  }

  const explicitRedirect = normalizeUrlValue(process.env.EXPO_PUBLIC_PASSWORD_RESET_REDIRECT);

  if (explicitRedirect && !isLocalhostUrl(explicitRedirect)) {
    return explicitRedirect;
  }

  return `${resolveAuthWebBaseUrl()}${PASSWORD_RESET_PATH}`;
}

export function getEmailChangeRedirectTo(): string {
  const explicitRedirect = normalizeUrlValue(process.env.EXPO_PUBLIC_EMAIL_CHANGE_REDIRECT);

  if (explicitRedirect && !isLocalhostUrl(explicitRedirect)) {
    return explicitRedirect;
  }

  return `${resolveAuthWebBaseUrl()}${SIGN_IN_PATH}`;
}

export function getGoogleOAuthRedirectTo(): string {
  if (Platform.OS !== 'web') {
    return createURL('callback');
  }

  if (typeof window !== 'undefined' && window.location?.origin) {
    return `${removeTrailingSlashes(window.location.origin)}${GOOGLE_OAUTH_CALLBACK_PATH}`;
  }

  const base = __DEV__ ? 'http://localhost:8081' : resolveAuthWebBaseUrl();
  return `${base}${GOOGLE_OAUTH_CALLBACK_PATH}`;
}
