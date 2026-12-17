export type EmailStatus = 'scheduled' | 'sending' | 'sent' | 'failed' | 'unknown';
export type EmailView = 'scheduled' | 'sent';

export interface User {
  id: number;
  email: string;
  name: string;
  picture: string | null;
}

export interface Email {
  id: number;
  recipient: string;
  subject: string;
  status: EmailStatus;
  scheduledAt: string;
  sentAt: string | null;
  error: string | null;
  previewUrl: string | null;
  senderEmail: string;
}

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface Sender {
  id: number;
  name: string;
  fromEmail: string;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  isEthereal: boolean;
}

export interface CustomSenderInput {
  name: string;
  fromEmail: string;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUser?: string;
  smtpPass?: string;
}

export interface SlackStatus {
  configured: boolean;
  connected: boolean;
  teamName: string | null;
  channel: string | null;
  connectedAt: string | null;
}

export interface AppConfig {
  defaults: { delaySeconds: number; hourlyLimit: number };
  maxRecipients: number;
  googleConfigured: boolean;
  slackConfigured: boolean;
  searchEnabled: boolean;
  bullBoardUrl: string;
}

export interface Summary {
  scheduled: number;
  sent: number;
  failed: number;
  unknown: number;
  total: number;
}

export interface ScheduleResult {
  batchId: number;
  total: number;
  firstScheduledAt: string;
  lastScheduledAt: string;
  duplicate: boolean;
  enqueued: boolean;
  invalidCount: number;
  duplicateCount: number;
}
