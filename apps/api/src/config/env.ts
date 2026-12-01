import { z } from 'zod';
import { loadEnvironment } from './load-environment';

loadEnvironment();

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  WEB_ORIGIN: z.string().url().default('http://localhost:5173'),
  DATABASE_URL: z.string().min(1),
  JWT_ACCESS_SECRET: z.string().min(32),
  JWT_REFRESH_SECRET: z.string().min(32),
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(30).default(7),
  /**
   * Seconds after a rotation during which the token just rotated, presented again from the same
   * browser (same user agent and IP as its successor), is answered as a concurrent tab
   * (REFRESH_CONFLICT, no credentials issued) instead of as theft. 0 disables the window.
   */
  REFRESH_ROTATION_GRACE_SECONDS: z.coerce.number().int().min(0).max(60).default(10),
  INVITATION_TTL_HOURS: z.coerce.number().int().min(1).max(168).default(48),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  DOCUMENT_STORAGE_PATH: z.string().min(1).default('.data/documents'),
  AI_SERVICE_URL: z.string().url().default('http://localhost:8000'),
  AI_SERVICE_TIMEOUT_MS: z.coerce.number().int().min(500).max(60_000).default(10_000),
  /**
   * Express `trust proxy`. Default `false`: X-Forwarded-For is ignored and `request.ip` is the
   * socket peer, so clients cannot spoof their IP to evade rate limits or forge audit IPs.
   * Set it only to match the real topology: a hop count ("1") or the proxy addresses/subnets
   * ("loopback", "10.0.0.0/8,172.16.0.0/12").
   */
  TRUST_PROXY: z
    .string()
    .trim()
    .default('false')
    .transform((value, context): boolean | number | string => {
      const normalized = value.toLowerCase();
      if (normalized === '' || normalized === 'false' || normalized === '0') return false;
      if (normalized === 'true') {
        context.addIssue({
          code: 'custom',
          message:
            'TRUST_PROXY=true confía en cualquier cliente; use un número de saltos o subredes.',
        });
        return z.NEVER;
      }
      if (/^\d+$/.test(normalized)) return Number(normalized);
      return value;
    }),
});

const result = envSchema.safeParse(process.env);
if (!result.success) {
  const names = result.error.issues.map((issue) => issue.path.join('.')).join(', ');
  throw new Error(`Configuración inválida o ausente: ${names}`);
}

export const env = result.data;
