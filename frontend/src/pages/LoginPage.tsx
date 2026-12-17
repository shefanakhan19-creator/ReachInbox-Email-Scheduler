import { Navigate, useSearchParams } from 'react-router-dom';
import { authApi } from '../api/endpoints';
import { FullPageSpinner } from '../components/Spinner';
import { Logo } from '../components/Logo';
import { useAuth } from '../context/AuthContext';

function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.5 5.4 2.6 13.2l7.9 6.1C12.4 13.6 17.7 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.6 5.9c4.4-4.1 7-10.1 7-17.6z" />
      <path fill="#FBBC05" d="M10.5 28.7a14.5 14.5 0 0 1 0-9.4l-7.9-6.1a24 24 0 0 0 0 21.6l7.9-6.1z" />
      <path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.6-5.9c-2.1 1.4-4.9 2.3-8.3 2.3-6.3 0-11.6-4.1-13.5-9.8l-7.9 6.1C6.5 42.6 14.6 48 24 48z" />
    </svg>
  );
}

export function LoginPage() {
  const { user, loading } = useAuth();
  const [params] = useSearchParams();
  const error = params.get('error');

  if (loading) return <FullPageSpinner />;
  if (user) return <Navigate to="/dashboard" replace />;

  return (
    <main className="grid min-h-screen lg:grid-cols-[1.05fr_1fr]">
      <section className="flex flex-col justify-between bg-ink p-8 text-white sm:p-12">
        <Logo light />
        <div className="my-16 max-w-md">
          <h1 className="text-4xl font-bold leading-[1.1] sm:text-5xl">Send every email at the right moment.</h1>
          <p className="mt-5 text-base text-white/75">
            Upload a list, set the pace, and let the scheduler spread your emails across the hour. Hourly limits, delays and restarts are handled for you.
          </p>
        </div>
        <ul className="space-y-1 text-sm text-white/60">
          <li>Per-sender hourly limits that hold across every worker</li>
          <li>Unsent emails survive server restarts</li>
          <li>Slack alert when a sender hits its limit</li>
        </ul>
      </section>

      <section className="flex items-center justify-center p-8">
        <div className="w-full max-w-sm">
          <h2 className="text-2xl font-bold">Sign in</h2>
          <p className="mt-2 text-sm text-ink-soft">Use your Google account to open your dashboard.</p>
          {error && (
            <p role="alert" className="mt-5 rounded-lg bg-bad-tint px-4 py-3 text-sm font-medium text-bad">
              {error}
            </p>
          )}
          <a href={authApi.googleLoginUrl} className="btn-ghost mt-6 w-full gap-3 py-3 text-base">
            <GoogleMark />
            Continue with Google
          </a>
          <p className="mt-6 text-xs text-ink-faint">We only read your name, email address and profile picture.</p>
        </div>
      </section>
    </main>
  );
}
