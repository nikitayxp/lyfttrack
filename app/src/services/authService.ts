import AsyncStorage from '@react-native-async-storage/async-storage';
import * as WebBrowser from 'expo-web-browser';
import { Platform } from 'react-native';
import { getGoogleOAuthRedirectTo } from '@/services/authRedirects';
import { beginOAuthSignIn, supabase } from '@/services/supabase';
import { getAuthenticatedUserOrThrow } from '@/services/authUserService';
import { completeGoogleOAuthReturn } from '@/services/oauthReturn';

/**
 * OAuth leaves the app before a session exists, so the acceptance recorded on
 * the sign-up screen cannot be written to user metadata at the moment it is
 * given. It is parked here and applied once the callback establishes a session.
 */
const PENDING_TERMS_ACCEPTANCE_KEY = 'lyfttrack.auth.pendingTermsAcceptedAt';

export async function markTermsAcceptedForOAuth(): Promise<void> {
  try {
    await AsyncStorage.setItem(PENDING_TERMS_ACCEPTANCE_KEY, new Date().toISOString());
  } catch (error) {
    console.warn('[authService] Unable to park terms acceptance before OAuth', error);
  }
}

/**
 * Applies a parked acceptance after the OAuth callback. Only writes when the
 * user does not already have one, so signing in again never overwrites the
 * original acceptance date.
 */
export async function applyPendingTermsAcceptance(): Promise<void> {
  let pendingAcceptedAt: string | null = null;

  try {
    pendingAcceptedAt = await AsyncStorage.getItem(PENDING_TERMS_ACCEPTANCE_KEY);
  } catch (error) {
    console.warn('[authService] Unable to read parked terms acceptance', error);
    return;
  }

  if (!pendingAcceptedAt) {
    return;
  }

  try {
    const user = await getAuthenticatedUserOrThrow();
    const existingAcceptedAt = (user.user_metadata as { terms_accepted_at?: unknown } | undefined)
      ?.terms_accepted_at;

    if (typeof existingAcceptedAt !== 'string' || existingAcceptedAt.trim().length === 0) {
      const { error } = await supabase.auth.updateUser({
        data: { terms_accepted_at: pendingAcceptedAt },
      });

      if (error) {
        throw error;
      }
    }
  } catch (error) {
    // Not fatal to the login itself; the gate in the UI already blocked
    // account creation without acceptance.
    console.warn('[authService] Unable to persist terms acceptance after OAuth', error);
    return;
  }

  try {
    await AsyncStorage.removeItem(PENDING_TERMS_ACCEPTANCE_KEY);
  } catch (error) {
    console.warn('[authService] Unable to clear parked terms acceptance', error);
  }
}

let pendingGoogleOAuth: Promise<void> | null = null;

export async function startGoogleOAuth(): Promise<void> {
  if (pendingGoogleOAuth) return pendingGoogleOAuth;
  pendingGoogleOAuth = performGoogleOAuth();
  try {
    await pendingGoogleOAuth;
  } finally {
    pendingGoogleOAuth = null;
  }
}

async function performGoogleOAuth(): Promise<void> {
  if (Platform.OS === 'web' && (typeof window === 'undefined' || !window.isSecureContext || !globalThis.crypto?.subtle)) {
    throw new Error('oauth-insecure-context');
  }

  const redirectTo = getGoogleOAuthRedirectTo();

  const { data, error } = await beginOAuthSignIn({
    provider: 'google',
    options: {
      redirectTo,
      skipBrowserRedirect: true,
      queryParams: {
        prompt: 'select_account',
      },
    },
  });

  if (error || !data?.url) {
    throw new Error('oauth-start-failed');
  }

  if (Platform.OS === 'web') {
    if (typeof window === 'undefined') {
      throw new Error('oauth-start-failed');
    }

    window.location.assign(data.url);
    return;
  }

  const result = await WebBrowser.openAuthSessionAsync(data.url, redirectTo);

  if (result.type !== 'success') {
    throw new Error('oauth-cancelled');
  }

  await completeGoogleOAuthReturn(result.url);
}
