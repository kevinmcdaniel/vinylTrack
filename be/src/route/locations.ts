import express, { type Request } from 'express';
import { listLocations, getLocation, createLocation, updateLocation, deleteLocation } from '../controller/location.js';
import { requireActiveUser } from '../common/authorize.js';
import { collectionIdInBody, requireCollectionAccess, requireCollectionAccessForCreate } from '../common/policy.js';
import { routeParam } from '../common/utils.js';
import { prisma } from '../database.js';
import { validateBody, validateQuery } from '../common/validate.js';

// A location is a child of a collection (#53), so it is scoped exactly like
// album/copy/want_item — no more owner special case.
const resolveByLocationId = async (req: Request) => {
  const location = await prisma.location.findUnique({
    where: { id: routeParam(req.params.id) },
    select: { collectionId: true },
  });
  return location?.collectionId ?? null;
};

// collectionId is set on create only: a location never changes collection (#53).
const locationFields = { name: 'text', kind: 'text', parentLocationId: 'text?', notes: 'text?' } as const;

export const locationRoute = express.Router();

locationRoute.use(requireActiveUser);

locationRoute.get('/', validateQuery('collectionId'), listLocations);
locationRoute.get('/:id', requireCollectionAccess(resolveByLocationId), getLocation);
locationRoute.post('/', validateBody({ collectionId: 'text', ...locationFields }), requireCollectionAccessForCreate(collectionIdInBody), createLocation);
locationRoute.patch('/:id', validateBody(locationFields), requireCollectionAccess(resolveByLocationId), updateLocation);
locationRoute.delete('/:id', requireCollectionAccess(resolveByLocationId), deleteLocation);
