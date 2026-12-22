import type { ElementCapture, LocatorCandidate } from './DOMCaptureEngine.js';
import type { ElementMatch, Locator, LocatorEngine } from './LocatorEngine.js';
import { AutoNavaValidationError } from '../errors/AutoNavaError.js';

export interface LocatorFingerprint {
  tagName: string;
  text?: string;
  role?: string;
  accessibleName?: string;
  attributes: Record<string, string>;
}

export interface LocatorHealingSnapshot {
  version: 1;
  originalLocator: Locator;
  fingerprint: LocatorFingerprint;
  candidates: Locator[];
}

export interface LocatorHealingAttempt {
  locator: Locator;
  count: number;
  status: 'unique' | 'not-found' | 'ambiguous' | 'identity-mismatch';
  confidence?: number;
}

export interface LocatorHealingOptions {
  /** Minimum fingerprint confidence required to accept a replacement. Defaults to 0.75. */
  minConfidence?: number;
}

export interface LocatorHealingResult {
  healed: boolean;
  originalFound: boolean;
  locator?: Locator;
  confidence: number;
  attempts: LocatorHealingAttempt[];
  reason: string;
}

const normalize = (value: string | undefined): string =>
  (value ?? '').replace(/\s+/g, ' ').trim().toLowerCase();

const DYNAMIC_ID = /(?:^|[-_])[0-9a-f]{8,}(?:$|[-_])|(?:^|[-_])\d{4,}(?:$|[-_])/i;
const ATTRIBUTE_KEYS = ['data-testid', 'data-test', 'data-qa', 'aria-label', 'name', 'placeholder', 'title', 'role'];

/**
 * Creates portable snapshots and safely recovers locators after DOM changes.
 * The engine never performs actions. It only returns a replacement after a
 * unique match passes a fingerprint identity check.
 */
export class LocatorSelfHealingEngine {
  createSnapshot(originalLocator: Locator, capture: ElementCapture): LocatorHealingSnapshot {
    const attributes: Record<string, string> = {};
    for (const key of ATTRIBUTE_KEYS) {
      const value = capture.attributes?.[key];
      if (value) attributes[key] = value;
    }

    const candidates: Array<{ locator: Locator; weight: number }> = [];
    const add = (locator: Locator, weight: number): void => {
      if (!candidates.some(item => JSON.stringify(item.locator) === JSON.stringify(locator))) {
        candidates.push({ locator, weight });
      }
    };

    // Prefer user-maintained semantic attributes. Generated IDs are excluded.
    for (const key of ['data-testid', 'data-test', 'data-qa']) {
      const value = capture.attributes?.[key];
      if (value) add({ type: 'testid', value }, 120);
    }
    if (capture.accessible?.role && capture.accessible?.name) {
      add({ type: 'role', role: capture.accessible.role, name: capture.accessible.name, exact: true }, 115);
    }
    if (capture.properties?.ariaLabel) add({ type: 'aria-label', value: capture.properties.ariaLabel }, 110);
    if (capture.properties?.name) add({ type: 'name', value: capture.properties.name }, 100);
    if (capture.properties?.placeholder) add({ type: 'placeholder', value: capture.properties.placeholder }, 90);

    for (const candidate of capture.locatorCandidates ?? []) {
      if (candidate.strategy === 'id' && DYNAMIC_ID.test(candidate.value)) continue;
      const weight = candidate.strategy === 'xpath' ? 30 : candidate.strategy === 'css' ? 60 : 80;
      add(this.toLocator(candidate), weight + candidate.score / 10);
    }

    if (capture.id && !DYNAMIC_ID.test(capture.id)) add({ type: 'id', value: capture.id }, 85);

    return {
      version: 1,
      originalLocator,
      fingerprint: {
        tagName: capture.tagName.toLowerCase(),
        ...(capture.text ? { text: capture.text.slice(0, 300) } : {}),
        ...(capture.accessible?.role ? { role: capture.accessible.role } : {}),
        ...(capture.accessible?.name ? { accessibleName: capture.accessible.name } : {}),
        attributes
      },
      candidates: candidates.sort((a, b) => b.weight - a.weight).map(item => item.locator)
    };
  }

  async resolve(
    snapshot: LocatorHealingSnapshot,
    engine: Pick<LocatorEngine, 'find'>,
    options: LocatorHealingOptions = {}
  ): Promise<LocatorHealingResult> {
    if (!snapshot || snapshot.version !== 1 || !snapshot.fingerprint || !Array.isArray(snapshot.candidates)) {
      throw new AutoNavaValidationError('Invalid or unsupported locator healing snapshot', { details: { operation: 'resolveWithHealing', reason: 'INVALID_SNAPSHOT' } });
    }
    const minConfidence = options.minConfidence ?? 0.75;
    if (!Number.isFinite(minConfidence) || minConfidence < 0 || minConfidence > 1) {
      throw new AutoNavaValidationError('minConfidence must be between 0 and 1', { details: { operation: 'resolveWithHealing', minConfidence, reason: 'INVALID_CONFIDENCE' } });
    }

    const attempts: LocatorHealingAttempt[] = [];
    const originalMatches = await engine.find(snapshot.originalLocator);
    if (originalMatches.length === 1) {
      const confidence = this.identityConfidence(snapshot.fingerprint, originalMatches[0]!);
      if (confidence >= minConfidence) {
        return {
          healed: false,
          originalFound: true,
          locator: snapshot.originalLocator,
          confidence,
          attempts: [{ locator: snapshot.originalLocator, count: 1, status: 'unique', confidence }],
          reason: 'The original locator still resolves to the saved element; no healing was needed.'
        };
      }
      attempts.push({
        locator: snapshot.originalLocator,
        count: 1,
        status: 'identity-mismatch',
        confidence
      });
    } else {
      attempts.push({
        locator: snapshot.originalLocator,
        count: originalMatches.length,
        status: originalMatches.length === 0 ? 'not-found' : 'ambiguous'
      });
    }

    const seen = new Set<string>([JSON.stringify(snapshot.originalLocator)]);
    for (const locator of snapshot.candidates) {
      const key = JSON.stringify(locator);
      if (seen.has(key)) continue;
      seen.add(key);
      const matches = await engine.find(locator);
      if (matches.length === 0) {
        attempts.push({ locator, count: 0, status: 'not-found' });
        continue;
      }
      if (matches.length !== 1) {
        attempts.push({ locator, count: matches.length, status: 'ambiguous' });
        continue;
      }

      const confidence = this.identityConfidence(snapshot.fingerprint, matches[0]!);
      if (confidence < minConfidence) {
        attempts.push({ locator, count: 1, status: 'identity-mismatch', confidence });
        continue;
      }

      attempts.push({ locator, count: 1, status: 'unique', confidence });
      return {
        healed: true,
        originalFound: false,
        locator,
        confidence,
        attempts,
        reason: 'A unique replacement matched the saved element fingerprint.'
      };
    }

    return {
      healed: false,
      originalFound: false,
      confidence: 0,
      attempts,
      reason: 'No unique replacement passed the element identity threshold. No action should be performed.'
    };
  }

  private identityConfidence(fingerprint: LocatorFingerprint, match: ElementMatch): number {
    if (!match.tagName || match.tagName.toLowerCase() !== fingerprint.tagName) return 0;

    let score = 0.35; // A matching tag is necessary, but never sufficient by itself.
    let available = 0;
    let earned = 0;
    const expectedText = normalize(fingerprint.text);
    if (expectedText) {
      available += 0.25;
      const actualText = normalize(match.text);
      if (actualText === expectedText) earned += 0.25;
      else if (actualText && (actualText.includes(expectedText) || expectedText.includes(actualText))) earned += 0.12;
    }

    for (const [key, expected] of Object.entries(fingerprint.attributes)) {
      available += key.startsWith('data-') ? 0.3 : 0.15;
      if (match.attributes?.[key] === expected) earned += key.startsWith('data-') ? 0.3 : 0.15;
    }

    if (fingerprint.accessibleName) {
      available += 0.2;
      const actual = match.attributes?.['aria-label'] ?? match.attributes?.title ?? match.text;
      if (normalize(actual) === normalize(fingerprint.accessibleName)) earned += 0.2;
    }
    return Math.min(1, score + (available > 0 ? earned * (0.65 / available) : 0));
  }

  private toLocator(candidate: LocatorCandidate): Locator {
    switch (candidate.strategy) {
      case 'id':
      case 'testid':
      case 'name':
      case 'aria-label':
      case 'placeholder':
      case 'css':
      case 'xpath':
        return { type: candidate.strategy, value: candidate.value };
    }
  }
}
