// Who may do what. Admins may do everything; members get what their groups grant.
import { MAX_NAME_LENGTH, MIN_PASSWORD_LENGTH } from '../constants.ts';
import { DomainError } from './errors.ts';

export type Role = 'admin' | 'member';
/** `mustChangePassword`: signed in with a temporary one, and may do nothing else yet. */
export type User = { id: string; username: string; passwordHash: string; role: Role; groupIds: string[]; mustChangePassword?: boolean };
/** What members of a group may do with its cameras. Seeing the video is implied. */
export type Permissions = { move: boolean; listen: boolean; talk: boolean };
export type Group = { id: string; name: string; cameraIds: string[]; permissions: Permissions };
export type Action = 'view' | keyof Permissions;

export const NO_PERMISSIONS: Permissions = { move: false, listen: false, talk: false };

/** The union of what the user's groups grant on this camera; null means no access. */
export function permissionsFor(user: User, groups: Group[], cameraId: string): Permissions | null {
  if (user.role === 'admin') return { move: true, listen: true, talk: true };
  const granting = groups.filter(group => user.groupIds.includes(group.id) && group.cameraIds.includes(cameraId));
  if (!granting.length) return null;
  return {
    move: granting.some(g => g.permissions.move),
    listen: granting.some(g => g.permissions.listen),
    talk: granting.some(g => g.permissions.talk),
  };
}

export function allows(permissions: Permissions | null, action: Action): boolean {
  return !!permissions && (action === 'view' || permissions[action]);
}

export function validUsername(value: unknown): string {
  const username = String(value ?? '').trim().toLowerCase();
  if (!/^[a-z0-9._-]{2,32}$/.test(username)) throw new DomainError('invalid', 'usuário: 2 a 32 letras, números, ponto, hífen ou _');
  return username;
}

export function validPassword(value: unknown): string {
  const password = String(value ?? '');
  if (password.length < MIN_PASSWORD_LENGTH) throw new DomainError('invalid', `a senha precisa de ${MIN_PASSWORD_LENGTH} caracteres ou mais`);
  return password;
}

export function validGroupName(value: unknown): string {
  const name = String(value ?? '').trim().slice(0, MAX_NAME_LENGTH);
  if (!name) throw new DomainError('invalid', 'dê um nome ao grupo');
  return name;
}
