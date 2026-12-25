import api from '@/platform/api/client';
import type { User } from '@/app/providers/AuthContext';

interface Invitation {
  email: string;
  companyId: string;
  company: { name: string };
}

interface Session {
  token: string;
  user: User;
}

export function getInvitation(token: string) {
  return api.get<Invitation>(`/invitations/${encodeURIComponent(token)}`).then((response) => response.data);
}

export function acceptInvitation(token: string) {
  return api.post<Session>('/auth/accept-invitation', { token }).then((response) => response.data);
}

export function signUp(payload: {
  email: string;
  password: string;
  accountType: 'personal' | 'organization';
  invitationToken?: string;
  publicResultId?: string;
}) {
  return api.post('/auth/signup', payload).then((response) => response.data);
}

export function logIn(payload: { email: string; password: string }) {
  return api.post<Session>('/auth/login', payload).then((response) => response.data);
}

export function verifyEmail(token: string) {
  return api.post('/auth/verify-email', { token });
}

export function resendVerification(payload: { email: string; publicResultId?: string }) {
  return api.post('/auth/resend-verification', payload);
}

export function requestPasswordReset(payload: { email: string }) {
  return api.post('/auth/request-password-reset', payload);
}

export function resetPassword(token: string, password: string) {
  return api.post('/auth/reset-password', { token, password });
}

export function getCurrentUser() {
  return api.get<User & { preferredLocale?: string }>('/users/me').then((response) => response.data);
}

export function updateCurrentUser(payload: object) {
  return api.patch('/users/me', payload).then((response) => response.data);
}
