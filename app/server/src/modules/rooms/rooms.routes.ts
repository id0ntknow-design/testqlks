import { Router } from 'express';
import { AppError } from '../../lib/errors.js';
import { requireAuth, requireRole } from '../../middlewares/auth.js';
import { validateBody, validateParams, validateQuery } from '../../middlewares/validate.js';
import {
  availableRoomsQuerySchema,
  createPolicySchema,
  createRoomSchema,
  createRoomTypeSchema,
  hotelIdSubParamSchema,
  inventoryQuerySchema,
  policyParamsSchema,
  roomParamsSchema,
  roomTypeHotelParamsSchema,
  roomTypeIdParamSchema,
  updatePolicySchema,
  updateRoomSchema,
  updateRoomTypeSchema,
  upsertInventorySchema,
} from './rooms.schema.js';
import {
  createHotelPolicy,
  createRoom,
  createRoomType,
  deleteRoom,
  listAvailableRoomsQ19,
  listHotelPolicies,
  listHotelRoomTypes,
  listRoomInventory,
  listRooms,
  updateHotelPolicy,
  updateRoom,
  updateRoomType,
  upsertRoomInventory,
} from './rooms.service.js';

export const roomsRouter = Router();

const partnerAuth = [requireAuth, requireRole('PARTNER')] as const;

roomsRouter.get(
  '/partner/hotels/:hotelId/policies',
  ...partnerAuth,
  validateParams(hotelIdSubParamSchema),
  async (req, res) => {
    if (!req.user) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication token is required');
    }
    const params = req.params as unknown as { hotelId: bigint };
    const items = await listHotelPolicies(req.user.id, params.hotelId);
    res.status(200).json({ items });
  },
);

roomsRouter.post(
  '/partner/hotels/:hotelId/policies',
  ...partnerAuth,
  validateParams(hotelIdSubParamSchema),
  validateBody(createPolicySchema),
  async (req, res) => {
    if (!req.user) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication token is required');
    }
    const params = req.params as unknown as { hotelId: bigint };
    const created = await createHotelPolicy(req.user.id, params.hotelId, req.body);
    res.status(201).json(created);
  },
);

roomsRouter.patch(
  '/partner/hotels/:hotelId/policies/:policyId',
  ...partnerAuth,
  validateParams(policyParamsSchema),
  validateBody(updatePolicySchema),
  async (req, res) => {
    if (!req.user) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication token is required');
    }
    const params = req.params as unknown as { hotelId: bigint; policyId: bigint };
    const updated = await updateHotelPolicy(req.user.id, params.hotelId, params.policyId, req.body);
    res.status(200).json(updated);
  },
);

roomsRouter.get(
  '/partner/hotels/:hotelId/room-types',
  ...partnerAuth,
  validateParams(hotelIdSubParamSchema),
  async (req, res) => {
    if (!req.user) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication token is required');
    }
    const params = req.params as unknown as { hotelId: bigint };
    const items = await listHotelRoomTypes(req.user.id, params.hotelId);
    res.status(200).json({ items });
  },
);

roomsRouter.post(
  '/partner/hotels/:hotelId/room-types',
  ...partnerAuth,
  validateParams(hotelIdSubParamSchema),
  validateBody(createRoomTypeSchema),
  async (req, res) => {
    if (!req.user) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication token is required');
    }
    const params = req.params as unknown as { hotelId: bigint };
    const created = await createRoomType(req.user.id, params.hotelId, req.body);
    res.status(201).json(created);
  },
);

roomsRouter.patch(
  '/partner/hotels/:hotelId/room-types/:roomTypeId',
  ...partnerAuth,
  validateParams(roomTypeHotelParamsSchema),
  validateBody(updateRoomTypeSchema),
  async (req, res) => {
    if (!req.user) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication token is required');
    }
    const params = req.params as unknown as { hotelId: bigint; roomTypeId: bigint };
    const updated = await updateRoomType(req.user.id, params.hotelId, params.roomTypeId, req.body);
    res.status(200).json(updated);
  },
);

roomsRouter.get(
  '/partner/room-types/:roomTypeId/rooms',
  ...partnerAuth,
  validateParams(roomTypeIdParamSchema),
  async (req, res) => {
    if (!req.user) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication token is required');
    }
    const params = req.params as unknown as { roomTypeId: bigint };
    const items = await listRooms(req.user.id, params.roomTypeId);
    res.status(200).json({ items });
  },
);

roomsRouter.post(
  '/partner/room-types/:roomTypeId/rooms',
  ...partnerAuth,
  validateParams(roomTypeIdParamSchema),
  validateBody(createRoomSchema),
  async (req, res) => {
    if (!req.user) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication token is required');
    }
    const params = req.params as unknown as { roomTypeId: bigint };
    const created = await createRoom(req.user.id, params.roomTypeId, req.body);
    res.status(201).json(created);
  },
);

roomsRouter.patch(
  '/partner/room-types/:roomTypeId/rooms/:roomId',
  ...partnerAuth,
  validateParams(roomParamsSchema),
  validateBody(updateRoomSchema),
  async (req, res) => {
    if (!req.user) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication token is required');
    }
    const params = req.params as unknown as { roomTypeId: bigint; roomId: bigint };
    const updated = await updateRoom(req.user.id, params.roomTypeId, params.roomId, req.body);
    res.status(200).json(updated);
  },
);

roomsRouter.delete(
  '/partner/room-types/:roomTypeId/rooms/:roomId',
  ...partnerAuth,
  validateParams(roomParamsSchema),
  async (req, res) => {
    if (!req.user) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication token is required');
    }
    const params = req.params as unknown as { roomTypeId: bigint; roomId: bigint };
    const result = await deleteRoom(req.user.id, params.roomTypeId, params.roomId);
    res.status(200).json(result);
  },
);

roomsRouter.get(
  '/partner/room-types/:roomTypeId/available-rooms',
  ...partnerAuth,
  validateParams(roomTypeIdParamSchema),
  validateQuery(availableRoomsQuerySchema),
  async (req, res) => {
    if (!req.user) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication token is required');
    }
    const params = req.params as unknown as { roomTypeId: bigint };
    const query = req.query as unknown as { checkIn: string; checkOut: string };
    const items = await listAvailableRoomsQ19(
      req.user.id,
      params.roomTypeId,
      query.checkIn,
      query.checkOut,
    );
    res.status(200).json({ items });
  },
);

roomsRouter.get(
  '/partner/room-types/:roomTypeId/inventory',
  ...partnerAuth,
  validateParams(roomTypeIdParamSchema),
  validateQuery(inventoryQuerySchema),
  async (req, res) => {
    if (!req.user) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication token is required');
    }
    const params = req.params as unknown as { roomTypeId: bigint };
    const query = req.query as unknown as { from: string; to: string };
    const items = await listRoomInventory(req.user.id, params.roomTypeId, query.from, query.to);
    res.status(200).json({ items });
  },
);

roomsRouter.put(
  '/partner/room-types/:roomTypeId/inventory',
  ...partnerAuth,
  validateParams(roomTypeIdParamSchema),
  validateBody(upsertInventorySchema),
  async (req, res) => {
    if (!req.user) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication token is required');
    }
    const params = req.params as unknown as { roomTypeId: bigint };
    const items = await upsertRoomInventory(req.user.id, params.roomTypeId, req.body);
    res.status(200).json({ items });
  },
);
