export type UserRole = 'fan' | 'admin';

export interface AuthUser {
    id: string;
    email: string;
    name: string;
    role: UserRole;
}

declare global {
    namespace Express {
        interface Request {
            user?: AuthUser;
        }
    }
}