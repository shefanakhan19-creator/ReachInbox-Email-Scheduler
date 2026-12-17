import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { getErrorMessage } from '../api/client';
import { Logo } from './Logo';

export function Header({ bullBoardUrl }: { bullBoardUrl?: string }) {
  const { user, logout } = useAuth();
  const toast = useToast();
  if (!user) return null;

  const initials = user.name
    .split(' ')
    .map((p) => p[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();

  const onLogout = async () => {
    try {
      await logout();
    } catch (err) {
      toast.error(getErrorMessage(err));
    }
  };

  return (
    <header className="sticky top-0 z-30 border-b border-chalk-line bg-chalk-card/95 backdrop-blur">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
        <Logo />
        <div className="flex items-center gap-3">
          {bullBoardUrl && (
            <a href={bullBoardUrl} target="_blank" rel="noreferrer" className="hidden text-sm font-medium text-ink-soft hover:text-ink sm:inline">
              Queue dashboard
            </a>
          )}
          <div className="flex items-center gap-2.5">
            {user.picture ? (
              <img src={user.picture} alt="" referrerPolicy="no-referrer" className="h-9 w-9 rounded-full border border-chalk-line object-cover" />
            ) : (
              <span className="flex h-9 w-9 items-center justify-center rounded-full bg-signal-tint text-sm font-bold text-signal-dark">{initials}</span>
            )}
            <div className="hidden leading-tight sm:block">
              <p className="text-sm font-semibold">{user.name}</p>
              <p className="text-xs text-ink-faint">{user.email}</p>
            </div>
          </div>
          <button type="button" onClick={onLogout} className="btn-ghost px-3 py-1.5">
            Log out
          </button>
        </div>
      </div>
    </header>
  );
}
