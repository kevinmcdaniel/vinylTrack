import express from 'express';
import { requireActiveUser } from '../common/authorize.js';
import { validateQuery } from '../common/validate.js';
import { getMusicbrainzArtist, getMusicbrainzRelease, searchMusicbrainz } from '../controller/lookup.js';

// Read-only lookups in outside catalogues (#16). They read none of a
// collection's data, so any active user may call them; applying a match goes
// through the album routes and their access rules.
export const lookupRoute = express.Router();

lookupRoute.use(requireActiveUser);

lookupRoute.get('/musicbrainz/search', validateQuery('labelId', 'catalogNumber', 'barcode', 'artist', 'title'), searchMusicbrainz);
lookupRoute.get('/musicbrainz/release/:id', getMusicbrainzRelease);
lookupRoute.get('/musicbrainz/artist/:id', getMusicbrainzArtist);
