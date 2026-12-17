export type EmailStatus = 'scheduled' | 'sending' | 'sent' | 'failed' | 'unknown';

export interface AuthUser {
  id: number;
  googleId: string;
  email: string;
  name: string;
  picture: string | null;
}

export interface SenderRow {
  id: number;
  user_id: number;
  name: string;
  from_email: string;
  smtp_host: string;
  smtp_port: number;
  smtp_secure: number;
  smtp_user: string | null;
  smtp_pass_enc: string | null;
  is_ethereal: number;
  created_at: Date;
}

export interface SenderDTO {
  id: number;
  name: string;
  fromEmail: string;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  isEthereal: boolean;
}

/** Everything the worker needs to send one email (email + batch + sender joined). */
export interface SendableEmail {
  id: number;
  batch_id: number;
  user_id: number;
  sender_id: number;
  recipient: string;
  subject: string;
  status: EmailStatus;
  scheduled_at: Date;
  sending_at: Date | null;
  attempts: number;
  body: string;
  delay_ms: number;
  hourly_limit: number;
  sender_name: string;
  from_email: string;
  smtp_host: string;
  smtp_port: number;
  smtp_secure: number;
  smtp_user: string | null;
  smtp_pass_enc: string | null;
}

export interface EmailDTO {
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

export interface Paginated<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface EmailJobData {
  emailId: number;
  /** Hour-window this job already reserved capacity in (set after an hourly-limit reschedule). */
  reservedBucket?: number;
}

export type EmailView = 'scheduled' | 'sent';
