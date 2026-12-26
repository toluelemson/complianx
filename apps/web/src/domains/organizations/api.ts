import api from '@/platform/api/client';

export type Company = {
  id: string;
  name: string;
  legalName?: string | null;
  registrationNumber?: string | null;
  country?: string | null;
  aiActRole?: 'PROVIDER' | 'DEPLOYER' | null;
  website?: string | null;
  industry?: string | null;
  address?: string | null;
  contactEmail?: string | null;
};

export type CompanyMember = {
  id: string;
  email: string;
  role: 'USER' | 'REVIEWER' | 'ADMIN';
  createdAt: string;
};

export type Invitation = {
  id: string;
  email: string;
  token: string;
  expiresAt: string;
  acceptedAt?: string | null;
};

export function getCompany() {
  return api
    .get<{ company: Company; members: CompanyMember[] }>('/company')
    .then((response) => response.data);
}

export function renameCompany(name: string) {
  return api.patch('/company', { name }).then((response) => response.data);
}

export function updateCompanyProfile(payload: Record<string, unknown>) {
  return api
    .patch<Company>('/company/profile', payload)
    .then((response) => response.data);
}

export function removeCompanyMember(memberId: string) {
  return api
    .patch(`/company/members/${memberId}/remove`)
    .then((response) => response.data);
}

export function leaveCompany() {
  return api.post('/company/leave').then((response) => response.data);
}

export function listInvitations() {
  return api
    .get<Invitation[]>('/invitations')
    .then((response) => response.data);
}

export function createInvitation(payload: { email: string }) {
  return api
    .post<Invitation>('/invitations', payload)
    .then((response) => response.data);
}

export function createCompany(name?: string) {
  return api
    .post<{
      companyId: string;
      company: Company;
    }>('/company/create', { name: name?.trim() || undefined })
    .then((response) => response.data);
}

export function listUsers() {
  return api.get<CompanyMember[]>('/users').then((response) => response.data);
}

export function updateUserRole(id: string, role: CompanyMember['role']) {
  return api
    .patch<CompanyMember>(`/users/${id}/role`, { role })
    .then((response) => response.data);
}
