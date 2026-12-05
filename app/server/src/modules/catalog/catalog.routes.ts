import { Router } from 'express';
import { requireAuth, requireRole } from '../../middlewares/auth.js';
import { validateBody, validateParams } from '../../middlewares/validate.js';
import {
  catalogIdParamSchema,
  createAmenitySchema,
  createLocationSchema,
  updateAmenitySchema,
  updateLocationSchema,
} from './catalog.schema.js';
import {
  createAmenity,
  createLocation,
  getLocationTree,
  listAmenities,
  updateAmenity,
  updateLocation,
} from './catalog.service.js';

export const catalogRouter = Router();

catalogRouter.get('/locations/tree', async (_req, res) => {
  const result = await getLocationTree();
  res.status(200).json(result);
});

catalogRouter.post(
  '/admin/locations',
  requireAuth,
  requireRole('ADMIN'),
  validateBody(createLocationSchema),
  async (req, res) => {
    const location = await createLocation(req.body);
    res.status(201).json(location);
  },
);

catalogRouter.patch(
  '/admin/locations/:id',
  requireAuth,
  requireRole('ADMIN'),
  validateParams(catalogIdParamSchema),
  validateBody(updateLocationSchema),
  async (req, res) => {
    const params = req.params as unknown as { id: bigint };
    const location = await updateLocation(params.id, req.body);
    res.status(200).json(location);
  },
);

catalogRouter.get('/amenities', async (_req, res) => {
  const result = await listAmenities();
  res.status(200).json(result);
});

catalogRouter.post(
  '/admin/amenities',
  requireAuth,
  requireRole('ADMIN'),
  validateBody(createAmenitySchema),
  async (req, res) => {
    const amenity = await createAmenity(req.body);
    res.status(201).json(amenity);
  },
);

catalogRouter.patch(
  '/admin/amenities/:id',
  requireAuth,
  requireRole('ADMIN'),
  validateParams(catalogIdParamSchema),
  validateBody(updateAmenitySchema),
  async (req, res) => {
    const params = req.params as unknown as { id: bigint };
    const amenity = await updateAmenity(params.id, req.body);
    res.status(200).json(amenity);
  },
);
