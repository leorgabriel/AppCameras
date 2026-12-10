// Use cases over cameras, people and groups. Every one checks who is asking.
import { allows, permissionsFor, validGroupName, validPassword, validUsername, type Action, type Group, type Permissions, type User } from '../domain/access.ts';
import { newCamera, type Camera } from '../domain/camera.ts';
import { DomainError } from '../domain/errors.ts';
import type { Auth } from './auth.ts';
import type { Ids, PasswordHasher, Repositories } from './ports.ts';

export type CameraView = Omit<Camera, 'password' | 'host' | 'user'> & { host?: string; permissions: Permissions };
export type UserView = Omit<User, 'passwordHash'>;

const publicUser = ({ passwordHash: _hidden, ...user }: User): UserView => user;

function requireAdmin(actor: User): void {
  if (actor.role !== 'admin') throw new DomainError('forbidden', 'só um administrador pode fazer isso');
}

export function createHome(
  repositories: Repositories,
  auth: Auth,
  hasher: PasswordHasher,
  ids: Ids,
  onAccessChange: () => void = () => {},
  onRecordingChange: (removedCameraId?: string) => void = () => {},
) {
  const { cameras, users, groups } = repositories;
  const findUser = (id: string) => {
    const user = users.list().find(u => u.id === id);
    if (!user) throw new DomainError('not-found', 'pessoa não encontrada');
    return user;
  };
  const known = <T extends { id: string }>(list: T[], wanted: unknown) =>
    (Array.isArray(wanted) ? wanted : []).map(String).filter(id => list.some(item => item.id === id));

  return {
    /** Members see only their cameras, and not where they are on the network. */
    listCameras(actor: User): CameraView[] {
      return cameras.list().flatMap(camera => {
        const permissions = permissionsFor(actor, groups.list(), camera.id);
        if (!permissions) return [];
        const { password: _password, user: _user, host, ...visible } = camera;
        return [{ ...visible, ...(actor.role === 'admin' ? { host } : {}), permissions }];
      });
    },

    /** The camera with its credentials, only if the actor may do `action` on it. */
    cameraFor(actor: User, id: string, action: Action): Camera {
      const camera = cameras.list().find(c => c.id === id);
      const permissions = camera ? permissionsFor(actor, groups.list(), id) : null;
      // An unknown camera and someone else's camera look the same.
      if (!camera || !permissions) throw new DomainError('not-found', 'câmera não encontrada');
      if (!allows(permissions, action)) throw new DomainError('forbidden', 'sem permissão para isso nesta câmera');
      return camera;
    },

    addCamera(actor: User, input: Record<string, unknown>): { id: string } {
      requireAdmin(actor);
      const camera = newCamera(ids.id(), input);
      cameras.save(camera);
      return { id: camera.id };
    },

    removeCamera(actor: User, id: string): void {
      requireAdmin(actor);
      cameras.remove(id);
      for (const group of groups.list()) {
        if (group.cameraIds.includes(id)) groups.save({ ...group, cameraIds: group.cameraIds.filter(c => c !== id) });
      }
      onRecordingChange(id);
      onAccessChange();
    },

    /** History shows when people come and go: only an administrator turns it on or sees it. */
    recordingCamera(actor: User, id: string): Camera {
      requireAdmin(actor);
      const camera = cameras.list().find(c => c.id === id);
      if (!camera) throw new DomainError('not-found', 'câmera não encontrada');
      return camera;
    },

    setRecording(actor: User, id: string, record: unknown): void {
      const camera = this.recordingCamera(actor, id);
      if (typeof record !== 'boolean') throw new DomainError('invalid', 'informe se deve gravar');
      cameras.save({ ...camera, record });
      onRecordingChange();
    },

    requireAdmin,

    listUsers(actor: User): UserView[] {
      requireAdmin(actor);
      return users.list().map(publicUser);
    },

    addUser(actor: User, input: Record<string, unknown>): UserView {
      requireAdmin(actor);
      const username = validUsername(input.username);
      if (users.list().some(u => u.username === username)) throw new DomainError('conflict', 'esse usuário já existe');
      const user: User = {
        id: ids.id(),
        username,
        passwordHash: hasher.hash(validPassword(input.password)),
        role: input.role === 'admin' ? 'admin' : 'member',
        groupIds: known(groups.list(), input.groupIds),
      };
      users.save(user);
      return publicUser(user);
    },

    updateUser(actor: User, id: string, input: Record<string, unknown>): UserView {
      requireAdmin(actor);
      const user = findUser(id);
      const role = input.role === undefined ? user.role : input.role === 'admin' ? 'admin' : 'member';
      // Nobody removes their own administration: someone must always be able to manage.
      if (user.id === actor.id && role !== 'admin') throw new DomainError('conflict', 'você não pode tirar o próprio acesso de administrador');
      const next: User = {
        ...user,
        role,
        groupIds: input.groupIds === undefined ? user.groupIds : known(groups.list(), input.groupIds),
        passwordHash: input.password ? hasher.hash(validPassword(input.password)) : user.passwordHash,
      };
      users.save(next);
      if (input.password && user.id !== actor.id) auth.revoke(user.id);
      onAccessChange();
      return publicUser(next);
    },

    removeUser(actor: User, id: string): void {
      requireAdmin(actor);
      if (findUser(id).id === actor.id) throw new DomainError('conflict', 'você não pode apagar a si mesmo');
      users.remove(id);
      auth.revoke(id);
      onAccessChange();
    },

    changeOwnPassword(actor: User, current: unknown, next: unknown): void {
      if (!hasher.verify(String(current ?? ''), actor.passwordHash)) throw new DomainError('forbidden', 'senha atual incorreta');
      const password = validPassword(next);
      if (password === String(current)) throw new DomainError('invalid', 'a nova senha precisa ser diferente da atual');
      users.save({ ...actor, passwordHash: hasher.hash(password), mustChangePassword: false });
    },

    listGroups(actor: User): Group[] {
      requireAdmin(actor);
      return groups.list();
    },

    /** Creates, or replaces when `id` is given. */
    saveGroup(actor: User, input: Record<string, unknown>, id?: string): Group {
      requireAdmin(actor);
      if (id && !groups.list().some(g => g.id === id)) throw new DomainError('not-found', 'grupo não encontrado');
      const name = validGroupName(input.name);
      if (groups.list().some(g => g.id !== id && g.name.toLowerCase() === name.toLowerCase())) {
        throw new DomainError('conflict', 'já existe um grupo com esse nome');
      }
      const wanted = (input.permissions ?? {}) as Partial<Permissions>;
      const group: Group = {
        id: id ?? ids.id(),
        name,
        cameraIds: known(cameras.list(), input.cameraIds),
        permissions: { move: wanted.move === true, listen: wanted.listen === true, talk: wanted.talk === true },
      };
      groups.save(group);
      onAccessChange();
      return group;
    },

    removeGroup(actor: User, id: string): void {
      requireAdmin(actor);
      groups.remove(id);
      for (const user of users.list()) {
        if (user.groupIds.includes(id)) users.save({ ...user, groupIds: user.groupIds.filter(g => g !== id) });
      }
      onAccessChange();
    },
  };
}
export type Home = ReturnType<typeof createHome>;
