import express from 'express';
import { listSources, getSource, createSource, updateSource, deleteSource } from '../controller/source.js';
import { requireActiveUser, requireAdmin } from '../common/authorize.js';
import { validateQuery } from '../common/validate.js';

export const sourceRoute = express.Router();

sourceRoute.use(requireActiveUser);

sourceRoute.get('/', validateQuery(), listSources);
sourceRoute.get('/:id', getSource);
sourceRoute.post('/', createSource);
sourceRoute.patch('/:id', updateSource);
// Same rule as artist (#26): the list is shared, so one person can't remove
// a store the rest of the family picks from.
sourceRoute.delete('/:id', requireAdmin, deleteSource);
