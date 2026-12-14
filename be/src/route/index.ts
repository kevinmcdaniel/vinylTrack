import { Router } from 'express';
import { healthRoute } from './health.js';
import { collectionRoute } from './collections.js';
import { artistRoute } from './artists.js';
import { albumRoute } from './albums.js';
import { locationRoute } from './locations.js';
import { ownerRoute } from './owners.js';
import { sourceRoute } from './sources.js';
import { copyRoute } from './copies.js';
import { wantRoute } from './wants.js';
import { authRoute } from './auth.js';
import { userRoute } from './users.js';
import { adminRoute } from './admin.js';

export const indexRoute = Router();

indexRoute.use('/health', healthRoute);
indexRoute.use('/collection', collectionRoute);
indexRoute.use('/artist', artistRoute);
indexRoute.use('/album', albumRoute);
indexRoute.use('/location', locationRoute);
indexRoute.use('/owner', ownerRoute);
indexRoute.use('/source', sourceRoute);
indexRoute.use('/copy', copyRoute);
indexRoute.use('/want', wantRoute);
indexRoute.use('/auth', authRoute);
indexRoute.use('/user', userRoute);
indexRoute.use('/admin', adminRoute);
