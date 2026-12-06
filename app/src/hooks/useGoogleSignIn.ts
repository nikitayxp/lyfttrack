import { useRef, useState } from 'react';
import { markTermsAcceptedForOAuth, startGoogleOAuth } from '@/services/authService';

type GoogleFeedback = { message: string; type: 'error' } | null;
type GoogleMessages = { insecureContext: string; cancelled: string; failed: string };

export function useGoogleSignIn(
  formLoading: boolean,
  setFeedback: (feedback: GoogleFeedback) => void,
  messages: GoogleMessages,
) {
  const [googleLoading, setGoogleLoading] = useState(false);
  const pending = useRef(false);
  const isBusy = formLoading || googleLoading;

  async function handleGooglePress() {
    if (isBusy || pending.current) {
      return;
    }
    pending.current = true;
    setGoogleLoading(true);
    setFeedback(null);

    try {
      await markTermsAcceptedForOAuth();
      await startGoogleOAuth();
    } catch (error) {
      const code = error instanceof Error ? error.message : null;
      const message = code === 'oauth-insecure-context'
        ? messages.insecureContext
        : code === 'oauth-cancelled' ? messages.cancelled : messages.failed;
      setFeedback({ message, type: 'error' });
    } finally {
      pending.current = false;
      setGoogleLoading(false);
    }
  }

  return { googleLoading, isBusy, handleGooglePress };
}
