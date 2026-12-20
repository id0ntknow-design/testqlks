import { Router } from 'express';
import { AppError } from '../../lib/errors.js';
import { requireAuth } from '../../middlewares/auth.js';
import { validateBody } from '../../middlewares/validate.js';
import { loginSchema, registerSchema } from './auth.schema.js';
import { getCurrentUser, loginUser, registerUser } from './auth.service.js';

export const authRouter = Router();

authRouter.post('/register', validateBody(registerSchema), async (req, res) => {
  const result = await registerUser(req.body);
  res.status(201).json(result);
});

authRouter.post('/login', validateBody(loginSchema), async (req, res) => {
  const result = await loginUser(req.body);
  res.status(200).json(result);
});

authRouter.get('/me', requireAuth, async (req, res) => {
  if (!req.user) {
    throw new AppError(401, 'UNAUTHORIZED', 'Authentication token is required');
  }
  const profile = await getCurrentUser(req.user.id);
  res.status(200).json(profile);
});
