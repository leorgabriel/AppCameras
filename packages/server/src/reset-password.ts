// Operator's command, on the server's machine:
//
//   npm run reset-password -w @camapp/server -- [username]
//
// Prints a temporary password. Restart the server afterwards: it keeps users in memory.
import path from 'node:path';

import { resetPassword } from './application/reset.ts';
import { ADMIN_USERNAME } from './constants.ts';
import { forgetInitialPassword, openRepositories } from './infrastructure/json-repositories.ts';
import { randomIds, scryptHasher } from './infrastructure/security.ts';

const data = path.resolve(process.env.CAMAPP_DATA || 'data');
const username = process.argv[2] || ADMIN_USERNAME;
const { password, created } = resetPassword(openRepositories(data), scryptHasher, randomIds, username);
if (username === ADMIN_USERNAME) forgetInitialPassword(data);
console.log(`${created ? 'administrador criado' : 'senha redefinida'}: ${username}`);
console.log(`senha temporária: ${password}`);
console.log('reinicie o servidor; no primeiro acesso será pedida uma nova senha');
