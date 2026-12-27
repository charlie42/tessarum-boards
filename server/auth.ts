import { betterAuth } from 'better-auth';
import { getMigrations } from 'better-auth/db/migration';
import { fromNodeHeaders } from 'better-auth/node';
import type Database from 'better-sqlite3';
import type { Request } from 'express';

export interface AuthConfig {
  db: Database.Database;
  baseURL: string;
  basePath?: string;
  secret: string;
  isProduction?: boolean;
  googleClientId?: string;
  googleClientSecret?: string;
}

export function createAuth(config: AuthConfig) {
  const googleEnabled = Boolean(config.googleClientId && config.googleClientSecret);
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
      minPasswordLength: 8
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

  return { auth, migrate, getSession, googleEnabled };
}

export type AppAuth = ReturnType<typeof createAuth>;
