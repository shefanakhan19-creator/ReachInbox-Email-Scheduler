import { API_URL, http } from './client';
import type { AppConfig, CustomSenderInput, Email, EmailView, Page, ScheduleResult, Sender, SlackStatus, Summary, User } from './types';

export const authApi = {
  me: () => http.get<User>('/api/me').then((r) => r.data),
  logout: () => http.post('/auth/logout').then(() => undefined),
  googleLoginUrl: `${API_URL}/auth/google`,
};

export const configApi = {
  get: () => http.get<AppConfig>('/api/config').then((r) => r.data),
};

export const emailApi = {
  list: (view: EmailView, page: number, pageSize: number) =>
    http.get<Page<Email>>(`/api/emails/${view}`, { params: { page, pageSize } }).then((r) => r.data),
  search: (q: string, view: EmailView, page: number, pageSize: number) =>
    http.get<Page<Email>>('/api/search', { params: { q, view, page, pageSize } }).then((r) => r.data),
  summary: () => http.get<Summary>('/api/emails/summary').then((r) => r.data),
  schedule: (form: FormData, idempotencyKey: string) =>
    http.post<ScheduleResult>('/api/emails/schedule', form, { headers: { 'Idempotency-Key': idempotencyKey } }).then((r) => r.data),
};

export const senderApi = {
  list: () => http.get<Sender[]>('/api/senders').then((r) => r.data),
  createEthereal: () => http.post<Sender>('/api/senders/ethereal').then((r) => r.data),
  createCustom: (input: CustomSenderInput) => http.post<Sender>('/api/senders', input).then((r) => r.data),
  remove: (id: number) => http.delete(`/api/senders/${id}`).then(() => undefined),
};

export const slackApi = {
  status: () => http.get<SlackStatus>('/api/slack/status').then((r) => r.data),
  connectUrl: `${API_URL}/auth/slack`,
  disconnect: () => http.delete('/api/slack').then(() => undefined),
  test: () => http.post('/api/slack/test').then(() => undefined),
};
