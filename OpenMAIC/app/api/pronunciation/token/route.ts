import {
  isPronunciationConfigured,
  isPronunciationDisabled,
  issuePronunciationToken,
  resolvePronunciationAzureConfig,
} from '@/lib/server/pronunciation-config';
import { apiError, apiSuccess } from '@/lib/server/api-response';
import { createLogger } from '@/lib/logger';

const log = createLogger('PronunciationToken');

export const maxDuration = 30;

/**
 * Mint a short-lived Azure Speech authorization token for the browser SDK.
 * The subscription key never leaves the server; the client receives only a
 * ~10-minute token and the region it is scoped to.
 */
export async function POST() {
  if (isPronunciationDisabled()) {
    return apiError('PROVIDER_DISABLED', 403, 'Pronunciation assessment is disabled by the server');
  }

  const config = resolvePronunciationAzureConfig();
  if (!config || !isPronunciationConfigured()) {
    return apiError(
      'MISSING_PROVIDER',
      400,
      'Pronunciation assessment is not configured (set PRONUNCIATION_AZURE_KEY/REGION)',
    );
  }

  try {
    const { token, region } = await issuePronunciationToken(config);
    return apiSuccess({ token, region });
  } catch (error) {
    log.error('Failed to issue pronunciation token:', error);
    return apiError(
      'UPSTREAM_ERROR',
      502,
      'Failed to obtain a pronunciation token',
      error instanceof Error ? error.message : 'Unknown error',
    );
  }
}
