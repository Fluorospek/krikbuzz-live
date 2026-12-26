import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env';
import { AppError } from '../utils/errors';
import { AuthUser, UserRole } from '../types/express';

interface TokenPayload {
    sub?: string;
    email?: string;
    name?: string;
    role?: UserRole;
}

function extractBearerToken(req: Request): string | null {
    const header = req.headers.authorization;
    if (!header) return null;

    const [scheme, token] = header.split(' ');
    if (scheme !== 'Bearer' || !token) return null;
    return token;
}

function verifyToken(token: string): AuthUser {
    try {
        const decoded = jwt.verify(token, env.JWT_SECRET) as TokenPayload;
        if (
            !decoded.sub ||
            !decoded.email ||
            !decoded.name ||
            (decoded.role !== 'fan' && decoded.role !== 'admin')
        ) {
            throw new AppError(401, 'Invalid authentication token');
        }

        return {
            id: decoded.sub,
            email: decoded.email,
            name: decoded.name,
            role: decoded.role,
        };
    } catch (err) {
        if (err instanceof AppError) throw err;
        throw new AppError(401, 'Invalid or expired authentication token');
    }
}

export function optionalAuth(req: Request, _res: Response, next: NextFunction): void {
    const token = extractBearerToken(req);
    if (!token) {
        return next();
    }

    try {
        req.user = verifyToken(token);
    } catch {
        // Ignore invalid/expired tokens so public routes remain accessible
    }
    next();
}

export function requireAuth(req: Request, _res: Response, next: NextFunction): void {
    const token = extractBearerToken(req);
    if (!token) {
        return next(new AppError(401, 'Authorization header with Bearer token is required'));
    }

    try {
        req.user = verifyToken(token);
        next();
    } catch (err) {
        next(err);
    }
}

export function requireRole(...allowedRoles: UserRole[]) {
    return (req: Request, _res: Response, next: NextFunction): void => {
        if (!req.user) {
            return next(new AppError(401, 'Authentication required'));
        }
        if (!allowedRoles.includes(req.user.role)) {
            return next(new AppError(403, 'Forbidden: insufficient permissions'));
        }
        next();
    };
}