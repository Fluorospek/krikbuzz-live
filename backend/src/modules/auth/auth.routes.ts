import { Router } from 'express';
import { asyncHandler } from '../../utils/asyncHandler';
import { requireAuth } from '../../middleware/auth';
import { loginSchema, signupSchema } from './auth.schema';
import * as authService from './auth.service';

export const authRouter = Router();

authRouter.post('/signup', asyncHandler(
    async (req, res) => {
        const input = signupSchema.parse(req.body);
        const result = await authService.signup(input);
        res.status(201).json(result);
    })
);

authRouter.post('/login', asyncHandler(
    async (req, res) => {
        const input = loginSchema.parse(req.body);
        const result = await authService.login(input);
        res.status(200).json(result);
    })
);

authRouter.get('/me', requireAuth, asyncHandler(
    async (req, res) => {
        const user = await authService.getUserById(req.user!.id);
        res.status(200).json({ user });
    })
);