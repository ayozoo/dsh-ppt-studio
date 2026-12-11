import { z } from 'zod';

export const HostResourceIdSchema = z.string().regex(/^[a-zA-Z0-9_-]{8,64}$/);
export const TurnIdSchema = HostResourceIdSchema.uuid();

export const DeckContentIdSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[a-zA-Z0-9._:-]+$/)
  .refine((id) => !id.includes('..'), 'ID cannot contain ".."');
