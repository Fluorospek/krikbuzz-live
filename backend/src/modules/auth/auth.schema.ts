import { z } from 'zod';

export const signupSchema = z.object({
    email: z.string().trim().email('Valid email is required').max(254),
    password: z.string().min(6, 'Password must be at least 6 characters').max(128),
    name: z.string().trim().min(1, 'Name is required').max(100),
});

export const loginSchema = z.object({
    email: z.string().trim().email('Valid email is required'),
    password: z.string().min(1, 'Password is required'),
});

export type SignupInput = z.infer<typeof signupSchema>;
export type LoginInput = z.infer<typeof loginSchema>;