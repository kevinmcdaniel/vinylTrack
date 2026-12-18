import express from 'express';
import { listLabels, getLabel, createLabel, updateLabel, deleteLabel } from '../controller/label.js';
import { requireActiveUser, requireAdmin } from '../common/authorize.js';
import { validateBody, validateQuery } from '../common/validate.js';

// Name only: abbreviations are never in a label's body (#164).
const labelFields = { name: 'text?' } as const;

export const labelRoute = express.Router();

labelRoute.use(requireActiveUser);

labelRoute.get('/', validateQuery(), listLabels);
labelRoute.get('/:id', getLabel);
labelRoute.post('/', validateBody(labelFields), createLabel);
labelRoute.patch('/:id', validateBody(labelFields), updateLabel);
// Same rule as artist and source (#26): the list is shared, so one person
// can't remove a label the rest of the family's albums are on.
labelRoute.delete('/:id', requireAdmin, deleteLabel);
