import {
    createContext,
    useCallback,
    useContext,
    useEffect,
    useMemo,
    useState,
} from 'react';
import type { ReactNode } from 'react';
import {
    ApiError,
    apiRequest,
    getStoredToken,
    setStoredToken,
} from '../lib/api';
import type { AuthResponse, AuthUser } from '../types/api';

export type AuthModalMode = 'login' | 'signup';

interface AuthContextValue {
    user: AuthUser | null;
    token: string | null;
    isHydrating: boolean;
    isAuthenticated: boolean;
    authModalOpen: boolean;
    authModalMode: AuthModalMode;
    openAuthModal: (mode?: AuthModalMode) => void;
    closeAuthModal: () => void;
    login: (email: string, password: string) => Promise<AuthUser>;
    signup: (name: string, email: string, password: string) => Promise<AuthUser>;
    logout: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
    const [token, setToken] = useState<string | null>(() => getStoredToken());
    const [user, setUser] = useState<AuthUser | null>(null);
    const [isHydrating, setIsHydrating] = useState<boolean>(() =>
        Boolean(getStoredToken())
    );
    const [authModalOpen, setAuthModalOpen] = useState(false);
    const [authModalMode, setAuthModalMode] = useState<AuthModalMode>('login');

    useEffect(() => {
        const stored = getStoredToken();
        if (!stored) {
            setIsHydrating(false);
            return;
        }

        const controller = new AbortController();
        let cancelled = false;

        apiRequest<{ user: AuthUser }>('/api/auth/me', {
            token: stored,
            signal: controller.signal,
        })
            .then((res) => {
                if (cancelled) return;
                setUser(res.user);
                setToken(stored);
            })
            .catch((err: unknown) => {
                if (cancelled) return;
                // Clear invalid or expired JWTs; keep stored token on transient network blips
                if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
                    setStoredToken(null);
                    setToken(null);
                    setUser(null);
                }
            })
            .finally(() => {
                if (!cancelled) {
                    setIsHydrating(false);
                }
            });

        return () => {
            cancelled = true;
            controller.abort();
        };
    }, []);

    const openAuthModal = useCallback((mode: AuthModalMode = 'login') => {
        setAuthModalMode(mode);
        setAuthModalOpen(true);
    }, []);

    const closeAuthModal = useCallback(() => {
        setAuthModalOpen(false);
    }, []);

    const login = useCallback(async (email: string, password: string) => {
        const res = await apiRequest<AuthResponse>('/api/auth/login', {
            method: 'POST',
            token: null,
            body: { email: email.trim(), password },
        });
        setStoredToken(res.token);
        setToken(res.token);
        setUser(res.user);
        setAuthModalOpen(false);
        return res.user;
    }, []);

    const signup = useCallback(
        async (name: string, email: string, password: string) => {
            const res = await apiRequest<AuthResponse>('/api/auth/signup', {
                method: 'POST',
                token: null,
                body: { name: name.trim(), email: email.trim(), password },
            });
            setStoredToken(res.token);
            setToken(res.token);
            setUser(res.user);
            setAuthModalOpen(false);
            return res.user;
        },
        []
    );

    const logout = useCallback(() => {
        setStoredToken(null);
        setToken(null);
        setUser(null);
    }, []);

    const value = useMemo<AuthContextValue>(
        () => ({
            user,
            token,
            isHydrating,
            isAuthenticated: Boolean(user && token),
            authModalOpen,
            authModalMode,
            openAuthModal,
            closeAuthModal,
            login,
            signup,
            logout,
        }),
        [
            user,
            token,
            isHydrating,
            authModalOpen,
            authModalMode,
            openAuthModal,
            closeAuthModal,
            login,
            signup,
            logout,
        ]
    );

    return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
    const ctx = useContext(AuthContext);
    if (!ctx) {
        throw new Error('useAuth must be used inside <AuthProvider>');
    }
    return ctx;
}