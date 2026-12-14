import express from 'express';
import { listOwners, getOwner, createOwner, updateOwner, deleteOwner, requireAdminToLink } from '../controller/owner.js';
import { requireActiveUser, requireAdmin } from '../common/authorize.js';
import { validateBody, validateQuery } from '../common/validate.js';

const ownerFields = { name: 'text', userId: 'text?' } as const;

export const ownerRoute = express.Router();

ownerRoute.use(requireActiveUser);

ownerRoute.get('/', validateQuery(), listOwners);
ownerRoute.get('/:id', getOwner);
ownerRoute.post('/', requireAdminToLink, validateBody(ownerFields), createOwner);
ownerRoute.patch('/:id', requireAdminToLink, validateBody(ownerFields), updateOwner);
// Same rule as artist (#26): deleting an owner strips attribution from copies
// other family members depend on, so it is admin-only.
ownerRoute.delete('/:id', requireAdmin, deleteOwner);
