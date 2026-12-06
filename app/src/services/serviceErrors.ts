type SupabaseErrorMeta = {
  code: string | null;
  message: string;
  details: string | null;
  hint: string | null;
};

export function extractSupabaseErrorMeta(error: unknown): SupabaseErrorMeta {
  if (!error || typeof error !== 'object') {
    return {
      code: null,
      message: 'Unknown error',
      details: null,
      hint: null,
    };
  }

  const maybeError = error as {
    code?: unknown;
    message?: unknown;
    details?: unknown;
    hint?: unknown;
  };

  return {
    code: typeof maybeError.code === 'string' ? maybeError.code : null,
    message: typeof maybeError.message === 'string' ? maybeError.message : 'Unknown error',
    details: typeof maybeError.details === 'string' ? maybeError.details : null,
    hint: typeof maybeError.hint === 'string' ? maybeError.hint : null,
  };
}

export function getErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }

  return 'Unknown error';
}
