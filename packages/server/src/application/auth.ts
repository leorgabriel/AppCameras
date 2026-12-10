// Login with rate limiting, and in-memory sessions.
import { ADMIN_USERNAME, LOGIN_ATTEMPTS, LOGIN_WINDOW_MS, SESSION_SECONDS } from '../constants.ts';
import type { User } from '../domain/access.ts';
import { DomainError } from '../domain/errors.ts';
import type { Clock, Ids, PasswordHasher, Repositories } from './ports.ts';

export function createAuth(repositories: Repositories, hasher: PasswordHasher, ids: Ids, now: Clock = Date.now) {
  const sessions = new Map<string, { userId: string; expires: number }>();
  let failures: number[] = [];
  // Verified even for unknown users, so timing does not tell which names exist.
  const decoy = hasher.hash(ids.token());

  return {
    login(username: unknown, password: unknown): string {
      failures = failures.filter(time => time > now() - LOGIN_WINDOW_MS);
      if (failures.length >= LOGIN_ATTEMPTS) throw new DomainError('too-many', 'muitas tentativas; espere um minuto');
      const name = String(username || ADMIN_USERNAME).trim().toLowerCase();
      const user = repositories.users.list().find(u => u.username === name);
      const matches = hasher.verify(String(password ?? ''), user?.passwordHash ?? decoy);
      if (!user || !matches) {
        failures.push(now());
        throw new DomainError('unauthenticated', 'usuário ou senha incorretos');
      }
      const token = ids.token();
      sessions.set(token, { userId: user.id, expires: now() + SESSION_SECONDS * 1000 });
      return token;
    },

    /** The user behind a session, read fresh so that role and groups are current. */
    userOf(token: string | undefined): User {
      const session = token ? sessions.get(token) : undefined;
      const user = session && session.expires > now() ? repositories.users.list().find(u => u.id === session.userId) : undefined;
      if (!user) throw new DomainError('unauthenticated', 'entre novamente');
      return user;
    },

    /** The user behind a session, once they have a password of their own. */
    readyUserOf(token: string | undefined): User {
      const user = this.userOf(token);
      if (user.mustChangePassword) throw new DomainError('forbidden', 'defina uma nova senha antes de continuar');
      return user;
    },

    logout(token: string | undefined): void {
      if (token) sessions.delete(token);
    },

    revoke(userId: string): void {
      for (const [token, session] of sessions) if (session.userId === userId) sessions.delete(token);
    },
  };
}
export type Auth = ReturnType<typeof createAuth>;
