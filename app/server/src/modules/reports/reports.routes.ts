import { Router } from 'express';
import { AppError } from '../../lib/errors.js';
import { requireAuth, requireRole } from '../../middlewares/auth.js';
import { validateQuery } from '../../middlewares/validate.js';
import {
  adminAuditLogsQuerySchema,
  partnerHotelReportQuerySchema,
  partnerOccupancyQuerySchema,
  type AdminAuditLogsQuery,
  type PartnerHotelReportQuery,
  type PartnerOccupancyQuery,
} from './reports.schema.js';
import {
  getPartnerOccupancyReport,
  getPartnerOverviewReport,
  getPartnerPaymentsReport,
  listAdminAuditLogs,
} from './reports.service.js';

export const reportsRouter = Router();

reportsRouter.get(
  '/partner/reports/occupancy',
  requireAuth,
  requireRole('PARTNER'),
  validateQuery(partnerOccupancyQuerySchema),
  async (req, res) => {
    if (!req.user) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication token is required');
    }
    const query = req.query as unknown as PartnerOccupancyQuery;
    const report = await getPartnerOccupancyReport(req.user.id, query);
    res.status(200).json(report);
  },
);

reportsRouter.get(
  '/partner/reports/payments',
  requireAuth,
  requireRole('PARTNER'),
  validateQuery(partnerHotelReportQuerySchema),
  async (req, res) => {
    if (!req.user) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication token is required');
    }
    const query = req.query as unknown as PartnerHotelReportQuery;
    const report = await getPartnerPaymentsReport(req.user.id, query);
    res.status(200).json(report);
  },
);

reportsRouter.get(
  '/partner/reports/overview',
  requireAuth,
  requireRole('PARTNER'),
  validateQuery(partnerHotelReportQuerySchema),
  async (req, res) => {
    if (!req.user) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication token is required');
    }
    const query = req.query as unknown as PartnerHotelReportQuery;
    const report = await getPartnerOverviewReport(req.user.id, query);
    res.status(200).json(report);
  },
);

reportsRouter.get(
  '/admin/audit-logs',
  requireAuth,
  requireRole('ADMIN'),
  validateQuery(adminAuditLogsQuerySchema),
  async (req, res) => {
    const query = req.query as unknown as AdminAuditLogsQuery;
    const logs = await listAdminAuditLogs(query);
    res.status(200).json(logs);
  },
);
