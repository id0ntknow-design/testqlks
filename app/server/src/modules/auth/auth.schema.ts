import { z } from 'zod';

/** Request schema for public account registration (CUSTOMER or PARTNER only; BR02 blocks ADMIN). */
export const registerSchema = z.object({
  email: z
    .string()
    .trim()
    .email()
    .max(255)
    .transform((value) => value.toLowerCase()),
  password: z.string().min(8, 'Password must be at least 8 characters').max(128),
  fullName: z.string().trim().min(2).max(150),
  phone: z.string().trim().min(8).max(20).optional(),
  role: z.enum(['CUSTOMER', 'PARTNER']).default('CUSTOMER'),
});

/** Request schema for email/password login. */
export const loginSchema = z.object({
  email: z
    .string()
    .trim()
    .email()
    .max(255)
    .transform((value) => value.toLowerCase()),
  password: z.string().min(1).max(128),
});

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
