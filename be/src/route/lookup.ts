import express from 'express';
import { requireActiveUser } from '../common/authorize.js';
import { validateQuery } from '../common/validate.js';
import { getDiscogsRelease, getMusicbrainzArtist, getMusicbrainzRelease, listLookupSources, searchDiscogs, searchMusicbrainz } from '../controller/lookup.js';

// Read-only lookups in outside catalogues (#16). They read none of a
// collection's data, so any active user may call them; applying a match goes
// through the album routes and their access rules.
export const lookupRoute = express.Router();

lookupRoute.use(requireActiveUser);

const searchQuery = validateQuery('labelId', 'catalogNumber', 'barcode', 'artist', 'title');

lookupRoute.get('/sources', validateQuery(), listLookupSources);
lookupRoute.get('/musicbrainz/search', searchQuery, searchMusicbrainz);
lookupRoute.get('/musicbrainz/release/:id', getMusicbrainzRelease);
lookupRoute.get('/musicbrainz/artist/:id', getMusicbrainzArtist);
// Both 404 on a server with no Discogs token (#169).
lookupRoute.get('/discogs/search', searchQuery, searchDiscogs);
lookupRoute.get('/discogs/release/:id', getDiscogsRelease);
