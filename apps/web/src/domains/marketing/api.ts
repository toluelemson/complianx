import api from '@/platform/api/client';

export function submitContactRequest(payload: { name: string; email: string; company?: string; message: string }) {
  return api.post('/contact', payload).then((response) => response.data);
}
