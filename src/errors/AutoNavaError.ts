export type AutoNavaErrorCode =
  | 'AUTONAVA_TIMEOUT'
  | 'AUTONAVA_BROWSER_CLOSED'
  | 'AUTONAVA_TARGET_CLOSED'
  | 'AUTONAVA_STRICT_LOCATOR'
  | 'AUTONAVA_ACTIONABILITY'
  | 'AUTONAVA_NAVIGATION'
  | 'AUTONAVA_PROTOCOL'
  | 'AUTONAVA_EVALUATION'
  | 'AUTONAVA_VALIDATION';

export interface AutoNavaErrorDetails {
  operation?: string;
  locator?: unknown;
  url?: string;
  elapsedMs?: number;
  timeoutMs?: number;
  targetId?: string;
  sessionId?: string;
  generation?: number;
  cdpMethod?: string;
  lastActionabilityState?: string;
  actionabilityReason?: string;
  recoveryAttempts?: number;
  reason?: string;
  minConfidence?: number;
}

export interface AutoNavaErrorOptions {
  cause?: unknown;
  details?: AutoNavaErrorDetails;
}

/** Base error with a stable machine-readable code and safe diagnostic metadata. */
export class AutoNavaError extends Error {
  readonly code: AutoNavaErrorCode;
  readonly details: Readonly<AutoNavaErrorDetails>;

  constructor(message: string, code: AutoNavaErrorCode, options: AutoNavaErrorOptions = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = new.target.name;
    this.code = code;
    this.details = Object.freeze({ ...(options.details ?? {}) });
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export class AutoNavaTimeoutError extends AutoNavaError {
  constructor(message: string, options: AutoNavaErrorOptions = {}) {
    super(message, 'AUTONAVA_TIMEOUT', options);
  }
}

export class AutoNavaBrowserClosedError extends AutoNavaError {
  constructor(message = 'AutoNava browser is closed', options: AutoNavaErrorOptions = {}) {
    super(message, 'AUTONAVA_BROWSER_CLOSED', options);
  }
}

export class AutoNavaTargetClosedError extends AutoNavaError {
  constructor(message: string, options: AutoNavaErrorOptions = {}) {
    super(message, 'AUTONAVA_TARGET_CLOSED', options);
  }
}

export class AutoNavaStrictLocatorError extends AutoNavaError {
  constructor(message: string, options: AutoNavaErrorOptions = {}) {
    super(message, 'AUTONAVA_STRICT_LOCATOR', options);
  }
}

export class AutoNavaActionabilityError extends AutoNavaError {
  constructor(message: string, options: AutoNavaErrorOptions = {}) {
    super(message, 'AUTONAVA_ACTIONABILITY', options);
  }
}

export class AutoNavaNavigationError extends AutoNavaError {
  constructor(message: string, options: AutoNavaErrorOptions = {}) {
    super(message, 'AUTONAVA_NAVIGATION', options);
  }
}

export class AutoNavaProtocolError extends AutoNavaError {
  constructor(message: string, options: AutoNavaErrorOptions = {}) {
    super(message, 'AUTONAVA_PROTOCOL', options);
  }
}

export class AutoNavaValidationError extends AutoNavaError {
  constructor(message: string, options: AutoNavaErrorOptions = {}) {
    super(message, 'AUTONAVA_VALIDATION', options);
  }
}

export class AutoNavaEvaluationError extends AutoNavaError {
  constructor(message: string, options: AutoNavaErrorOptions = {}) {
    super(message, 'AUTONAVA_EVALUATION', options);
  }
}
