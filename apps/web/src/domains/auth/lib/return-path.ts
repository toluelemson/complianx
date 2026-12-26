export function checkerResultId(params: URLSearchParams) {
  const result = params.get('result');
  return result && /^public_[a-f0-9]{20}$/.test(result) ? result : undefined;
}

export function checkerResultPath(result: string) {
  return `/eu-ai-act-checker/results/${encodeURIComponent(result)}`;
}

export function loginReturnPath(params: URLSearchParams) {
  const result = checkerResultId(params);
  return result ? `/login?result=${encodeURIComponent(result)}` : '/login';
}

export function authReturnPath(params: URLSearchParams) {
  const invitation = params.get('invitation');
  const result = checkerResultId(params);
  if (invitation) return `/signup?invitation=${encodeURIComponent(invitation)}`;
  if (result) return checkerResultPath(result);
  if (params.get('demo') === 'report') return '/demo/eu-ai-act-report';
  return '/dashboard';
}
