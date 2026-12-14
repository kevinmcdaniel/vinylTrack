import express from 'express';
import { listArtists, getArtist, createArtist, updateArtist, deleteArtist } from '../controller/artist.js';
import { requireActiveUser, requireAdmin } from '../common/authorize.js';
import { validateBody, validateQuery } from '../common/validate.js';

export const artistRoute = express.Router();

artistRoute.use(requireActiveUser);

artistRoute.get('/', validateQuery(), listArtists);
artistRoute.get('/:id', getArtist);
artistRoute.post('/', validateBody({ name: 'text', sortName: 'text?', notes: 'text?' }), createArtist);
artistRoute.patch('/:id', validateBody({ name: 'text', sortName: 'text?', notes: 'text?' }), updateArtist);
artistRoute.delete('/:id', requireAdmin, deleteArtist);
