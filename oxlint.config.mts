import cloudflare from '@cloudflare/oxlint-config';
import { defineConfig } from 'oxlint';

export default defineConfig({
  extends: [cloudflare],
  env: cloudflare.env,
  ignorePatterns: [
    ...(cloudflare.ignorePatterns ?? []),
    'app/dist/**',
    'app/expo-env.d.ts',
    'site/.next/**',
    'site/out/**',
    'site/build/**',
    'site/next-env.d.ts',
  ],
  overrides: [
    {
      files: ['app/**/*.{ts,tsx}'],
      rules: {
        'typescript/array-type': ['error', { default: 'array' }],
      },
    },
  ],
});
