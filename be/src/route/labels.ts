import express from 'express';
import {
  listLabels, getLabel, createLabel, updateLabel, deleteLabel, addAbbreviation, removeAbbreviation,
} from '../controller/label.js';
import { requireActiveUser, requireAdmin } from '../common/authorize.js';
import { validateBody, validateQuery } from '../common/validate.js';

// Name only: abbreviations are never in a label's body (#164).
const labelFields = { name: 'text?' } as const;

export const labelRoute = express.Router();

labelRoute.use(requireActiveUser);

// ?catalogNumber= narrows the list to the labels it suggests (#164).
labelRoute.get('/', validateQuery('catalogNumber'), listLabels);
labelRoute.get('/:id', getLabel);
labelRoute.post('/', validateBody(labelFields), createLabel);
labelRoute.patch('/:id', validateBody(labelFields), updateLabel);
// Same rule as artist and source (#26): the list is shared, so one person
// can't remove a label the rest of the family's albums are on.
labelRoute.delete('/:id', requireAdmin, deleteLabel);

// Abbreviations have their own routes (#164): one row per call, add or remove.
// No PATCH: fixing a typo is remove + add. Same access as editing the label.
labelRoute.post('/:id/abbreviation', validateBody({ abbreviation: 'text' }), addAbbreviation);
labelRoute.delete('/:id/abbreviation/:abbreviationId', removeAbbreviation);
