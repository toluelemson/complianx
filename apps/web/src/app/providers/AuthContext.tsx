import type { ReactNode } from 'react';
import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import {
  AUTH_EXPIRED_EVENT,
  setAuthToken,
  setCompanyId,
} from '../../platform/api/client';
import {
  readBrowserStorage,
  removeBrowserStorage,
  writeBrowserStorage,
} from '../../platform/browser-storage';

export interface CompanyMembership {
  companyId: string;
  companyName?: string;
  company?: { name: string };
  role?: string;
}

export interface User {
  id: string;
  email: string;
  createdAt: string;
  updatedAt: string;
  role: 'USER' | 'REVIEWER' | 'ADMIN' | 'COMPANY_ADMIN';
  emailVerified?: boolean;
  companyId?: string | null;
  defaultCompanyId?: string | null;
  companies?: CompanyMembership[];
  firstName?: string | null;
  lastName?: string | null;
  jobTitle?: string | null;
  phone?: string | null;
  timezone?: string | null;
}

interface AuthContextValue {
  user?: User;
  token?: string;
  activeCompanyId?: string;
  setActiveCompany: (companyId: string | undefined) => void;
  updateUser: (user: User, companyId?: string) => void;
  initializing: boolean;
  login: (user: User, token: string, companyId?: string) => void;
  logout: () => void;
}

export const AuthContext = createContext<AuthContextValue | undefined>(
  undefined,
);

interface StoredAuth {
  user: User;
  token: string;
  activeCompanyId?: string;
}

function readStoredAuth() {
  if (typeof window === 'undefined') {
    return undefined;
  }
  const stored = readBrowserStorage('aicd_auth');
  if (!stored) {
    return undefined;
  }
  try {
    const saved = JSON.parse(stored) as StoredAuth;
    return { ...saved, user: normalizeUser(saved.user) };
  } catch {
    removeBrowserStorage('aicd_auth');
    return undefined;
  }
}

function normalizeUser(user: User) {
  return {
    ...user,
    companies: user.companies?.map(membership => ({
      companyId: membership.companyId,
      companyName: membership.companyName ?? membership.company?.name,
      role: membership.role,
    })),
  };
}

function getDefaultCompanyId(user?: User, override?: string | undefined) {
  if (!user) {
    return undefined;
  }
  const memberships = user.companies ?? [];
  const membershipIds = new Set(memberships.map((m) => m.companyId));
  const allowLegacy = membershipIds.size === 0;
  const isValid = (value?: string | null) =>
    Boolean(value) &&
    (membershipIds.has(value as string) || (allowLegacy && Boolean(value)));

  if (isValid(override)) {
    return override as string;
  }
  if (isValid(user.defaultCompanyId)) {
    return user.defaultCompanyId ?? undefined;
  }
  if (isValid(user.companyId)) {
    return user.companyId ?? undefined;
  }
  return memberships[0]?.companyId ?? undefined;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const initialAuth = useMemo(() => readStoredAuth(), []);
  const [user, setUser] = useState<User | undefined>(initialAuth?.user);
  const [token, setToken] = useState<string | undefined>(initialAuth?.token);
  const [activeCompanyId, setActiveCompanyId] = useState<string | undefined>(
    getDefaultCompanyId(initialAuth?.user, initialAuth?.activeCompanyId),
  );
  const initializing = false;

  useEffect(() => {
    if (initialAuth?.token) {
      setAuthToken(initialAuth.token);
    }
  }, [initialAuth]);

  useEffect(() => {
    setCompanyId(activeCompanyId);
  }, [activeCompanyId]);

  useEffect(() => {
    const handleExpiredSession = () => {
      setUser(undefined);
      setToken(undefined);
      setActiveCompanyId(undefined);
      setAuthToken(undefined);
      setCompanyId(undefined);
      removeBrowserStorage('aicd_auth');
    };

    window.addEventListener(AUTH_EXPIRED_EVENT, handleExpiredSession);
    return () =>
      window.removeEventListener(AUTH_EXPIRED_EVENT, handleExpiredSession);
  }, []);

  const persistAuth = (
    nextUser?: User,
    nextToken?: string,
    nextCompanyId?: string,
  ) => {
    if (!nextUser || !nextToken) {
      removeBrowserStorage('aicd_auth');
      return;
    }
    writeBrowserStorage(
      'aicd_auth',
      JSON.stringify({
        user: nextUser,
        token: nextToken,
        activeCompanyId: nextCompanyId,
      }),
    );
  };

  const changeActiveCompany = (
    companyId: string | undefined,
    nextUser?: User,
    nextToken?: string,
  ) => {
    if (companyId === undefined) {
      setActiveCompanyId(undefined);
      setCompanyId(undefined);
      persistAuth(nextUser ?? user, nextToken ?? token);
      return;
    }
    const storedUser = nextUser ?? user;
    const validatedCompanyId = getDefaultCompanyId(storedUser, companyId);
    setActiveCompanyId(validatedCompanyId);
    setCompanyId(validatedCompanyId);
    const storedToken = nextToken ?? token;
    persistAuth(storedUser, storedToken, validatedCompanyId);
  };

  const setActiveCompany = (companyId: string | undefined) => {
    changeActiveCompany(companyId);
  };

  const updateUser = (nextUser: User, companyId = activeCompanyId) => {
    if (!token || !user || nextUser.id !== user.id) return;
    const normalized = normalizeUser(nextUser);
    setUser(normalized);
    const preferred = normalized.companies?.some(m => m.companyId === companyId) ? companyId : undefined;
    changeActiveCompany(getDefaultCompanyId(normalized, preferred), normalized, token);
  };

  const login = (nextUser: User, nextToken: string, companyId?: string) => {
    const normalized = normalizeUser(nextUser);
    const defaultCompanyId = getDefaultCompanyId(normalized, companyId);
    setUser(normalized);
    setToken(nextToken);
    setAuthToken(nextToken);
    changeActiveCompany(defaultCompanyId, normalized, nextToken);
  };

  const logout = () => {
    setUser(undefined);
    setToken(undefined);
    setAuthToken(undefined);
    removeBrowserStorage('aicd_auth');
    setCompanyId(undefined);
  };

  const value = {
    user,
    token,
    activeCompanyId,
    setActiveCompany,
    updateUser,
    initializing,
    login,
    logout,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within AuthProvider');
  }
  return ctx;
}
