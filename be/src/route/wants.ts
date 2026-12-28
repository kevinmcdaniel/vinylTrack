import express, { type Request } from 'express';
import {
  listWantItems,
  getWantItem,
  createWantItem,
  updateWantItem,
  deleteWantItem,
  markWantItemFound,
} from '../controller/want.js';
import { requireActiveUser } from '../common/authorize.js';
import { collectionIdInBody, requireCollectionAccess, requireCollectionAccessForCreate } from '../common/policy.js';
import { routeParam } from '../common/utils.js';
import { prisma } from '../database.js';
import { validateBody, validateQuery } from '../common/validate.js';

const resolveByWantId = async (req: Request) => {
  const want = await prisma.want_item.findUnique({ where: { id: routeParam(req.params.id) }, select: { collectionId: true } });
  return want?.collectionId ?? null;
};

export const wantRoute = express.Router();

wantRoute.use(requireActiveUser);

wantRoute.get('/', validateQuery('collectionId', 'includeMatches'), listWantItems);
wantRoute.get('/:id', requireCollectionAccess(resolveByWantId), getWantItem);
wantRoute.post('/', validateBody({ collectionId: 'text', artistId: 'text?', albumId: 'text?', priority: 'text', notes: 'text?' }), requireCollectionAccessForCreate(collectionIdInBody), createWantItem);
wantRoute.patch('/:id', validateBody({ priority: 'text', notes: 'text?' }), requireCollectionAccess(resolveByWantId), updateWantItem);
wantRoute.delete('/:id', requireCollectionAccess(resolveByWantId), deleteWantItem);
wantRoute.post('/:id/found', validateBody({
  locationId: 'text', ownerId: 'text?', sourceId: 'text?', dateAcquired: 'parsed', price: 'parsed',
  condition: 'text?', matrixRunout: 'text?', notes: 'text?', albumId: 'text?', album: 'parsed',
}), requireCollectionAccess(resolveByWantId), markWantItemFound);
