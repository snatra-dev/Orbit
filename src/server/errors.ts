/** Typed errors thrown by services and auth; adapters translate them. */
export class UnauthorizedError extends Error {
  readonly code = "unauthorized";
  constructor(message = "Not signed in") {
    super(message);
    this.name = "UnauthorizedError";
  }
}

export class NotFoundError extends Error {
  readonly code = "not_found";
  constructor(message = "Not found") {
    super(message);
    this.name = "NotFoundError";
  }
}

export class ValidationError extends Error {
  readonly code = "validation";
  constructor(message = "Invalid input") {
    super(message);
    this.name = "ValidationError";
  }
}
