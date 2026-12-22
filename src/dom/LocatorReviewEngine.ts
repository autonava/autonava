import type { ElementCapture, LocatorCandidate } from './DOMCaptureEngine.js';
import type { Locator } from './LocatorEngine.js';
import { AutoNavaValidationError } from '../errors/AutoNavaError.js';

export type LocatorReviewSeverity = 'error' | 'warning' | 'info';

export interface LocatorSuggestion {
  locator: Locator;
  strategy: LocatorCandidate['strategy'];
  score: number;
  reason: string;
}

export interface LocatorReviewFinding {
  code: 'NO_UNIQUE_LOCATOR' | 'WEAK_FALLBACK_ONLY' | 'AMBIGUOUS_CANDIDATE' | 'DYNAMIC_IDENTIFIER';
  severity: LocatorReviewSeverity;
  message: string;
  recommendation: string;
}

export interface LocatorReviewItem {
  element: { tagName: string; id?: string; text: string };
  recommended?: LocatorSuggestion;
  alternatives: LocatorSuggestion[];
  findings: LocatorReviewFinding[];
}

export interface LocatorReviewReport {
  reviewedElements: number;
  elementsWithRecommendations: number;
  issueCount: number;
  qualityScore: number;
  items: LocatorReviewItem[];
}

const STRATEGY_WEIGHT: Record<LocatorCandidate['strategy'], number> = {
  testid: 100,
  'aria-label': 98,
  id: 95,
  name: 90,
  placeholder: 85,
  css: 65,
  xpath: 40
};

const toLocator = (candidate: LocatorCandidate): Locator => {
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
};

const dynamicIdentifier = (value: string): boolean =>
  /(?:^|[-_])[0-9a-f]{8,}(?:$|[-_])|(?:^|[-_])\d{4,}(?:$|[-_])/i.test(value);

const reasonFor = (candidate: LocatorCandidate): string => {
  if (candidate.strategy === 'testid') return 'A unique test ID is usually the most resilient automation contract.';
  if (candidate.strategy === 'aria-label') return 'A unique accessible label aligns the locator with the user-facing accessibility contract.';
  if (candidate.strategy === 'id') return 'A unique element ID is direct and efficient.';
  if (candidate.strategy === 'name') return 'A unique name attribute is generally stable for form controls.';
  if (candidate.strategy === 'placeholder') return 'A unique placeholder is useful, but can change with copy or localization.';
  if (candidate.strategy === 'css') return 'The CSS selector is unique; prefer a dedicated test ID or semantic attribute when available.';
  return 'XPath is unique, but positional or hierarchy-based paths can break when the DOM structure changes.';
};

/**
 * Deterministic locator reviewer. It consumes DOM captures, ranks unique
 * locator candidates, and reports ambiguity and selector-stability risks.
 * It never changes application code or silently rewrites a locator.
 */
export class LocatorReviewEngine {
  review(captures: ElementCapture[]): LocatorReviewReport {
    if (!Array.isArray(captures)) throw new AutoNavaValidationError('Locator review input must be an array of DOM captures', { details: { operation: 'reviewLocators' } });

    const items = captures.map(capture => this.reviewElement(capture));
    const elementsWithRecommendations = items.filter(item => item.recommended).length;
    const issueCount = items.reduce((total, item) => total + item.findings.length, 0);
    const qualityScore = items.length === 0 ? 100 : Math.round(
      items.reduce((total, item) => total + (item.recommended?.score ?? 0), 0) / items.length
    );

    return {
      reviewedElements: items.length,
      elementsWithRecommendations,
      issueCount,
      qualityScore,
      items
    };
  }

  private reviewElement(capture: ElementCapture): LocatorReviewItem {
    const candidates = capture.locatorCandidates ?? [];
    const findings: LocatorReviewFinding[] = [];
    const ranked = candidates
      .filter(candidate => candidate.unique && candidate.count === 1)
      .map(candidate => {
        const dynamic = candidate.strategy === 'id' && dynamicIdentifier(candidate.value);
        const baseScore = Math.max(0, Math.min(100,
          Math.round((STRATEGY_WEIGHT[candidate.strategy] ?? 50) * 0.8 + candidate.score * 0.2)
        ));
        // Generated-looking IDs are unstable across builds/sessions. Keep them
        // visible as alternatives, but never let them outrank semantic locators
        // or a structural fallback solely because their raw score is high.
        const score = dynamic ? Math.min(25, baseScore) : baseScore;
        return {
          locator: toLocator(candidate),
          strategy: candidate.strategy,
          score,
          reason: dynamic
            ? 'This ID looks generated and may change between page loads.'
            : reasonFor(candidate),
          dynamic
        };
      })
      .sort((a, b) => b.score - a.score);

    const recommended = ranked[0];
    const alternatives = ranked.slice(1, 4).map(({ dynamic: _dynamic, ...suggestion }) => suggestion);

    if (!recommended) {
      findings.push({
        code: 'NO_UNIQUE_LOCATOR',
        severity: 'error',
        message: 'No unique locator candidate was found for this element.',
        recommendation: 'Add a stable data-testid or accessible label, or refine the selector until it matches exactly one element.'
      });
    } else {
      if (recommended.strategy === 'xpath') {
        findings.push({
          code: 'WEAK_FALLBACK_ONLY',
          severity: 'warning',
          message: 'The best available unique locator is XPath.',
          recommendation: 'Prefer a stable test ID, accessible label, ID, name, or other semantic attribute.'
        });
      }
      if (ranked.some(candidate => candidate.dynamic)) {
        findings.push({
          code: 'DYNAMIC_IDENTIFIER',
          severity: 'warning',
          message: 'A candidate ID appears to contain a generated token or numeric suffix.',
          recommendation: 'Avoid relying on generated IDs; add a stable test ID or use a semantic locator.'
        });
      }
    }

    if (candidates.some(candidate => !candidate.unique && candidate.count > 1)) {
      findings.push({
        code: 'AMBIGUOUS_CANDIDATE',
        severity: 'warning',
        message: 'One or more locator candidates match multiple elements.',
        recommendation: 'Narrow the locator with a stable attribute or accessible name. Do not select the first match just to suppress ambiguity.'
      });
    }

    const publicRecommendation = recommended ? {
      locator: recommended.locator,
      strategy: recommended.strategy,
      score: recommended.score,
      reason: recommended.reason
    } : undefined;
    return {
      element: {
        tagName: capture.tagName,
        ...(capture.id ? { id: capture.id } : {}),
        text: (capture.text ?? '').slice(0, 160)
      },
      ...(publicRecommendation ? { recommended: publicRecommendation } : {}),
      alternatives,
      findings
    };
  }
}
