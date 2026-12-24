/** An expected failure. `code` is stable for clients; `message` is safe to show them. */
export class AppError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}
