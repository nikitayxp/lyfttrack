import { useRef, useState } from 'react';
import { supabase } from '@/services/supabase';

type EmailCodeFlow = 'signup' | 'email_change' | 'recovery';

type VerificationFeedback = 'missing' | 'invalid';

export function useEmailCodeVerification(flow: EmailCodeFlow) {
  const pending = useRef(false);
  const [verifying, setVerifying] = useState(false);

  async function verifyEmailCode(
    email: string,
    code: string,
    onFeedback: (reason: VerificationFeedback) => void,
    onVerified: (userId: string | null) => void | Promise<void>,
  ) {
    if (pending.current) {
      return;
    }
    const normalizedEmail = email.trim().toLowerCase();
    const token = code.trim();
    if (!normalizedEmail || !token) {
      onFeedback('missing');
      return;
    }

    pending.current = true;
    setVerifying(true);
    try {
      const result = await supabase.auth.verifyOtp({ email: normalizedEmail, token, type: flow }).catch(() => null);
      const userId = result?.data.session?.user.id ?? null;
      if (!result || result.error || (flow === 'recovery' && !userId)) {
        onFeedback('invalid');
        return;
      }
      await onVerified(userId);
    } finally {
      pending.current = false;
      setVerifying(false);
    }
  }

  return { verifying, verifyEmailCode };
}
