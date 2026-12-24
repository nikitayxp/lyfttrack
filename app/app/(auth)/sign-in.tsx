import { useState } from 'react';
import { AntDesign, Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import {
  ActivityIndicator,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import { Colors } from '@/constants/Colors';
import { Radius, Spacing } from '@/constants/Styles';
import type { AuthFeedbackValue } from '@/components/auth/AuthFeedback';
import { AuthFeedback } from '@/components/auth/AuthFeedback';
import { AuthFormFrame } from '@/components/auth/AuthFormFrame';
import { AppButton } from '@/components/ui/AppButton';
import { useAuthFormSwitch } from '@/hooks/useAuthFormSwitch';
import { useGoogleSignIn } from '@/hooks/useGoogleSignIn';
import { getPasswordResetRedirectTo } from '@/services/authRedirects';
import { signInWithPassword, supabase } from '@/services/supabase';

const palette = Colors.dark;

export default function SignInScreen() {
  const { t } = useTranslation();
  const switchForm = useAuthFormSwitch('sign-up');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [feedback, setFeedback] = useState<AuthFeedbackValue | null>(null);
  const { googleLoading, isBusy, handleGooglePress } = useGoogleSignIn(loading, setFeedback, {
    insecureContext: t('auth.googleSecureContext'),
    cancelled: t('auth.signIn.googleCancelled'),
    failed: t('auth.signIn.googleError'),
  });

  async function handleSignIn() {
    setFeedback(null);
    const normalizedEmail = email.trim().toLowerCase();

    if (!normalizedEmail || !password.trim()) {
      setFeedback({ message: t('auth.signIn.missingCredentials'), type: 'error' });
      return;
    }

    setLoading(true);

    try {
      const { error } = await signInWithPassword({
        email: normalizedEmail,
        password,
      });

      if (error) {
        setFeedback({ message: error.message, type: 'error' });
        return;
      }

      router.replace('/(tabs)/workout' as any);
    } catch {
      setFeedback({ message: t('common.unknownError'), type: 'error' });
    } finally {
      setLoading(false);
    }
  }

  async function handleForgotPassword() {
    setFeedback(null);
    const normalizedEmail = email.trim().toLowerCase();

    if (!normalizedEmail) {
      setFeedback({ message: t('auth.signIn.missingEmail'), type: 'error' });
      return;
    }

    setLoading(true);

    try {
      const { error } = await supabase.auth.resetPasswordForEmail(normalizedEmail, {
        redirectTo: getPasswordResetRedirectTo(),
      });

      if (error) {
        setFeedback({ message: error.message, type: 'error' });
        return;
      }

      setFeedback({ message: t('auth.signIn.resetSent'), type: 'success' });

      router.push({
        pathname: '/(auth)/reset-password',
        params: { email: normalizedEmail }
      });
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthFormFrame title={t('auth.signIn.title')} subtitle={t('auth.signIn.subtitle')}>
      <AuthFeedback feedback={feedback} animated={false} />

      <Text style={styles.label}>{t('auth.signIn.emailLabel')}</Text>
      <View style={styles.inputLine}>
        <TextInput
          accessibilityLabel={t('auth.signIn.emailLabel')}
          value={email}
          onChangeText={setEmail}
          placeholder={t('auth.signIn.emailPlaceholder')}
          placeholderTextColor={palette.textMuted}
          keyboardType="email-address"
          autoCapitalize="none"
          autoCorrect={false}
          style={styles.inputField}
        />
      </View>

      <Text style={styles.label}>{t('auth.signIn.passwordLabel')}</Text>
      <View style={styles.inputLine}>
        <TextInput
          accessibilityLabel={t('auth.signIn.passwordLabel')}
          value={password}
          onChangeText={setPassword}
          placeholder={t('auth.signIn.passwordPlaceholder')}
          placeholderTextColor={palette.textMuted}
          secureTextEntry={!showPassword}
          autoCapitalize="none"
          style={styles.inputField}
        />
        <TouchableOpacity
          onPress={() => setShowPassword((current) => !current)}
          style={styles.eyeButton}
          disabled={isBusy}
          accessibilityRole="button"
          accessibilityLabel={showPassword ? t('accessibility.hidePassword', { defaultValue: 'Hide password' }) : t('accessibility.showPassword', { defaultValue: 'Show password' })}
        >
          <Ionicons name={showPassword ? 'eye-off' : 'eye'} size={19} color={palette.icon} />
        </TouchableOpacity>
      </View>

      <AppButton
        label={t('auth.signIn.signInAction')}
        onPress={() => void handleSignIn()}
        disabled={isBusy}
        loading={loading}
        style={styles.submitButton}
      />

      <View style={styles.dividerRow}>
        <View style={styles.dividerLine} />
        <Text style={styles.dividerText}>{t('auth.signIn.dividerText')}</Text>
        <View style={styles.dividerLine} />
      </View>

      <TouchableOpacity
        style={styles.googleButton}
        onPress={handleGooglePress}
        disabled={isBusy}
        accessibilityRole="button"
        accessibilityLabel={t('auth.signIn.continueWithGoogle')}
        accessibilityState={{ busy: googleLoading, disabled: isBusy }}
      >
        {googleLoading ? <ActivityIndicator size="small" color={palette.textPrimary} /> : <AntDesign name="google" size={16} color={palette.textPrimary} />}
        <Text style={styles.googleButtonText}>{t('auth.signIn.continueWithGoogle')}</Text>
      </TouchableOpacity>

      <Text style={styles.googleLegalNote}>
        {t('auth.googleLegal.prefix')}
        <Text style={styles.googleLegalLink} onPress={() => router.push('/legal/terms' as any)}>
          {t('auth.googleLegal.terms')}
        </Text>
        {t('auth.googleLegal.conjunction')}
        <Text style={styles.googleLegalLink} onPress={() => router.push('/legal/privacy' as any)}>
          {t('auth.googleLegal.privacy')}
        </Text>
        {t('auth.googleLegal.suffix')}
      </Text>

      <TouchableOpacity
        style={styles.secondaryAction}
        onPress={() => void handleForgotPassword()}
        disabled={isBusy}
        accessibilityRole="button"
        accessibilityLabel={t('auth.signIn.forgotPassword')}
      >
        <Text style={styles.secondaryActionText}>{t('auth.signIn.forgotPassword')}</Text>
      </TouchableOpacity>

      <TouchableOpacity
        style={styles.switchAction}
        onPress={switchForm}
        disabled={isBusy}
        accessibilityRole="button"
        accessibilityLabel={t('auth.signIn.createAccountPrompt')}
      >
        <Text style={styles.switchActionText}>{t('auth.signIn.createAccountPrompt')}</Text>
      </TouchableOpacity>
    </AuthFormFrame>
  );
}

const styles = StyleSheet.create({
  label: {
    color: palette.textMuted,
    fontSize: 11,
    lineHeight: 14,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  inputLine: {
    minHeight: 46,
    borderBottomWidth: 1,
    borderBottomColor: palette.border,
    backgroundColor: 'rgba(17, 17, 17, 0.55)',
    paddingHorizontal: Spacing.sm,
    flexDirection: 'row',
    alignItems: 'center',
  },
  inputField: {
    flex: 1,
    color: palette.textPrimary,
    fontSize: 15,
    fontWeight: '600',
    paddingVertical: Spacing.md,
  },
  eyeButton: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  submitButton: {
    marginTop: Spacing.md,
  },
  dividerRow: {
    marginTop: Spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    columnGap: Spacing.sm,
  },
  dividerLine: {
    flex: 1,
    height: 1,
    backgroundColor: palette.border,
  },
  dividerText: {
    color: palette.textSecondary,
    fontSize: 12,
    fontWeight: '600',
  },
  googleButton: {
    marginTop: Spacing.sm,
    minHeight: 50,
    borderRadius: Radius.md,
    borderWidth: 1,
    borderColor: palette.border,
    backgroundColor: palette.surface,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    columnGap: 10,
  },
  googleButtonText: {
    color: palette.textPrimary,
    fontSize: 15,
    fontWeight: '700',
  },
  googleLegalNote: {
    marginTop: Spacing.sm,
    color: palette.textMuted,
    fontSize: 12,
    lineHeight: 17,
    fontWeight: '600',
    textAlign: 'center',
  },
  googleLegalLink: {
    color: palette.accent,
    fontWeight: '700',
  },
  secondaryAction: {
    marginTop: Spacing.md,
    alignItems: 'center',
    paddingVertical: Spacing.sm,
  },
  secondaryActionText: {
    color: palette.textSecondary,
    fontSize: 14,
    fontWeight: '700',
  },
  switchAction: {
    marginTop: Spacing.sm,
    alignItems: 'center',
  },
  switchActionText: {
    color: palette.textMuted,
    fontSize: 14,
    fontWeight: '600',
  },
});
