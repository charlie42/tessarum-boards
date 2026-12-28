import { betterAuth } from 'better-auth';
import { getMigrations } from 'better-auth/db/migration';
import { fromNodeHeaders } from 'better-auth/node';
import type Database from 'better-sqlite3';
import type { Request } from 'express';

const DEFAULT_EMAIL_FROM = 'Tessarum Boards <hello@tessarum.com>';
const RESEND_ENDPOINT = 'https://api.resend.com/emails';
const RESEND_TIMEOUT_MS = 10_000;

export interface AuthConfig {
  db: Database.Database;
  baseURL: string;
  basePath?: string;
  secret: string;
  isProduction?: boolean;
  googleClientId?: string;
  googleClientSecret?: string;
  resendApiKey?: string;
  emailFrom?: string;
}

async function sendResendPasswordReset(params: {
  apiKey: string;
  from: string;
  to: string;
  url: string;
}): Promise<void> {
  const text = [
    'Use the link below to reset your Tessarum Boards password:',
    '',
    params.url,
    '',
    'This link expires in 1 hour. If you did not request a password reset, you can safely ignore this email.'
  ].join('\n');

  try {
    const res = await fetch(RESEND_ENDPOINT, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${params.apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        from: params.from,
        to: [params.to],
        subject: 'Reset your Tessarum Boards password',
        text
      }),
      signal: AbortSignal.timeout(RESEND_TIMEOUT_MS)
    });
    if (!res.ok) {
      console.error(`Password reset email delivery failed (Resend HTTP ${res.status}).`);
    }
  } catch (err) {
    const reason = err instanceof Error ? err.message : 'network error';
    console.error(`Password reset email delivery failed: ${reason}`);
  }
}

export function createAuth(config: AuthConfig) {
  const googleEnabled = Boolean(config.googleClientId && config.googleClientSecret);
  const resendApiKey = config.resendApiKey?.trim() || '';
  const passwordResetEnabled = Boolean(resendApiKey);
  const emailFrom = config.emailFrom?.trim() || DEFAULT_EMAIL_FROM;

  const trustedOrigins = config.isProduction
    ? [config.baseURL]
    : Array.from(
        new Set([
          config.baseURL,
          'http://127.0.0.1:5173',
          'http://localhost:5173',
          'http://127.0.0.1:3100',
          'http://localhost:3100'
        ])
      );

  const auth = betterAuth({
    database: config.db,
    baseURL: config.baseURL,
    basePath: config.basePath ?? '/boards/api/auth',
    secret: config.secret,
    trustedOrigins,
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 8,
      ...(passwordResetEnabled
        ? {
            sendResetPassword: async ({ user, url }) => {
              await sendResendPasswordReset({
                apiKey: resendApiKey,
                from: emailFrom,
                to: user.email,
                url
              });
            }
          }
        : {})
    },
    socialProviders: googleEnabled
      ? {
          google: {
            clientId: config.googleClientId!,
            clientSecret: config.googleClientSecret!
          }
        }
      : {}
  });

  async function migrate() {
    const { runMigrations } = await getMigrations(auth.options);
    await runMigrations();
  }

  async function getSession(req: Request) {
    try {
      return await auth.api.getSession({
        headers: fromNodeHeaders(req.headers)
      });
    } catch {
      return null;
    }
  }

  return { auth, migrate, getSession, googleEnabled, passwordResetEnabled };
}

export type AppAuth = ReturnType<typeof createAuth>;
