/** Error with an HTTP status that the central error handler turns into a JSON response. */
export class AppError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly code?: string,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export const errorMessage = (err: unknown): string => (err instanceof Error ? err.message : String(err));
