import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { env } from '../../config/env.js';
import { AppError } from '../../lib/errors.js';
import { prisma } from '../../lib/prisma.js';
import type { UserRole } from '../../middlewares/auth.js';
import type { LoginInput, RegisterInput } from './auth.schema.js';

const BCRYPT_ROUNDS = 10;

interface PublicUserSummary {
  id: string;
  email: string;
  fullName: string;
  phone: string | null;
  role: UserRole;
}

export interface AuthResponsePayload {
  user: PublicUserSummary;
  accessToken: string;
}

export interface CurrentUserProfile {
  id: string;
  email: string;
  fullName: string;
  phone: string | null;
  role: UserRole;
  isActive: boolean;
  createdAt: string;
  partnerProfile: {
    businessName: string;
    taxCode: string;
    contactPhone: string;
    kycStatus: string;
    rejectionReason: string | null;
  } | null;
}

function signAccessToken(user: { id: bigint; role: string; email: string }): string {
  return jwt.sign(
    {
      sub: user.id.toString(),
      role: user.role as UserRole,
      email: user.email,
    },
    env.JWT_SECRET,
    { expiresIn: env.JWT_EXPIRES_IN as jwt.SignOptions['expiresIn'] },
  );
}

function toPublicUserSummary(user: {
  id: bigint;
  email: string;
  full_name: string;
  phone: string | null;
  role: string;
}): PublicUserSummary {
  return {
    id: user.id.toString(),
    email: user.email,
    fullName: user.full_name,
    phone: user.phone,
    role: user.role as UserRole,
  };
}

/** Registers a CUSTOMER or PARTNER account (BR02 forbids self-registering ADMIN) and returns JWT. */
export async function registerUser(input: RegisterInput): Promise<AuthResponsePayload> {
  if ((input.role as string) === 'ADMIN') {
    throw new AppError(400, 'ADMIN_SELF_REGISTRATION_FORBIDDEN', 'Cannot self-register as ADMIN');
  }

  const existing = await prisma.users.findUnique({
    where: { email: input.email },
    select: { id: true },
  });
  if (existing) {
    throw new AppError(409, 'EMAIL_ALREADY_EXISTS', 'Email is already registered');
  }

  const passwordHash = await bcrypt.hash(input.password, BCRYPT_ROUNDS);
  const created = await prisma.users.create({
    data: {
      email: input.email,
      password_hash: passwordHash,
      full_name: input.fullName,
      phone: input.phone ?? null,
      role: input.role,
    },
    select: {
      id: true,
      email: true,
      full_name: true,
      phone: true,
      role: true,
    },
  });

  return {
    user: toPublicUserSummary(created),
    accessToken: signAccessToken(created),
  };
}

/** Authenticates an active user by email and password and issues a signed JWT. */
export async function loginUser(input: LoginInput): Promise<AuthResponsePayload> {
  const user = await prisma.users.findUnique({
    where: { email: input.email },
    select: {
      id: true,
      email: true,
      password_hash: true,
      full_name: true,
      phone: true,
      role: true,
      is_active: true,
    },
  });

  if (!user) {
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
  }

  if (!user.is_active) {
    throw new AppError(403, 'USER_INACTIVE', 'Account is deactivated');
  }

  const isDemoPlaceholderHash = user.password_hash.startsWith('$2b$10$demoHash');
  const passwordMatches =
    env.ALLOW_DEMO_SEED_LOGIN && isDemoPlaceholderHash
      ? input.password === env.DEMO_SEED_PASSWORD
      : await bcrypt.compare(input.password, user.password_hash);
  if (!passwordMatches) {
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
  }

  return {
    user: toPublicUserSummary(user),
    accessToken: signAccessToken(user),
  };
}

/** Fetches the authenticated user's profile and partner KYC status if applicable. */
export async function getCurrentUser(userId: bigint): Promise<CurrentUserProfile> {
  const user = await prisma.users.findUnique({
    where: { id: userId },
    select: {
      id: true,
      email: true,
      full_name: true,
      phone: true,
      role: true,
      is_active: true,
      created_at: true,
      partner_profiles_partner_profiles_user_idTousers: {
        select: {
          business_name: true,
          tax_code: true,
          contact_phone: true,
          kyc_status: true,
          rejection_reason: true,
        },
      },
    },
  });

  if (!user) {
    throw new AppError(404, 'USER_NOT_FOUND', 'User not found');
  }

  if (!user.is_active) {
    throw new AppError(403, 'USER_INACTIVE', 'Account is deactivated');
  }

  const profile = user.partner_profiles_partner_profiles_user_idTousers;
  return {
    id: user.id.toString(),
    email: user.email,
    fullName: user.full_name,
    phone: user.phone,
    role: user.role as UserRole,
    isActive: user.is_active,
    createdAt: user.created_at.toISOString(),
    partnerProfile: profile
      ? {
          businessName: profile.business_name,
          taxCode: profile.tax_code,
          contactPhone: profile.contact_phone,
          kycStatus: profile.kyc_status,
          rejectionReason: profile.rejection_reason,
        }
      : null,
  };
}
