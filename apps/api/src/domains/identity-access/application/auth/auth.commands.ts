export interface SignupCommand {
  email: string;
  password: string;
  companyName?: string;
  companyId?: string;
  invitationToken?: string;
  publicResultId?: string;
  accountType?: 'personal' | 'organization';
}

export interface LoginCommand {
  email: string;
  password: string;
}
