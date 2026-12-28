import express from 'express';
import { listArtists, getArtist, createArtist, updateArtist, deleteArtist } from '../controller/artist.js';
import { requireActiveUser, requireAdmin } from '../common/authorize.js';
import { validateBody, validateQuery } from '../common/validate.js';

export const artistRoute = express.Router();

artistRoute.use(requireActiveUser);

artistRoute.get('/', validateQuery(), listArtists);
artistRoute.get('/:id', getArtist);
const artistFields = { name: 'text', sortName: 'text?', notes: 'text?', musicbrainzId: 'parsed', discogsId: 'parsed', kind: 'parsed', members: 'parsed' } as const;
artistRoute.post('/', validateBody(artistFields), createArtist);
artistRoute.patch('/:id', validateBody(artistFields), updateArtist);
artistRoute.delete('/:id', requireAdmin, deleteArtist);
