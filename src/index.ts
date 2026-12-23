export { NovaBrowser, NovaBrowser as AutoNavaBrowser } from './browser/NovaBrowser.js';
export type { NovaLaunchOptions, NovaLaunchOptions as AutoNavaLaunchOptions, NavigationWaitOptions, NavigationWaitUntil, BrowserPageInfo, PopupWaitOptions } from './browser/NovaBrowser.js';
export type { Locator, ElementMatch, LocatorFallbackCandidate, LocatorAttempt, LocatorResolution } from './dom/LocatorEngine.js';
export type { ActionOptions } from './input/InputEngine.js';

export { DOMCaptureEngine } from './dom/DOMCaptureEngine.js';
export type { CaptureOptions, ElementCapture, LocatorCandidate, DomNodeSummary } from './dom/DOMCaptureEngine.js';

export { NovaRecorder } from './recorder/Recorder.js';
export type { RecorderOptions, RecordedStep, RecordedAction, RecordedLocator } from './recorder/Recorder.js';

export { WorkflowExecutor } from './executor/WorkflowExecutor.js';
export { validateWorkflow } from './executor/Workflow.js';
export { generateHtmlReport } from './reporting/HtmlReport.js';
export type { NovaWorkflow } from './executor/Workflow.js';
export type { ReplayOptions, ReplayResult, StepResult } from './executor/WorkflowExecutor.js';
export { LocatorReviewEngine } from './dom/LocatorReviewEngine.js';
export { LocatorSelfHealingEngine } from './dom/LocatorSelfHealingEngine.js';
export type { LocatorFingerprint, LocatorHealingSnapshot, LocatorHealingAttempt, LocatorHealingOptions, LocatorHealingResult } from './dom/LocatorSelfHealingEngine.js';
export type { LocatorReviewReport, LocatorReviewItem, LocatorReviewFinding, LocatorSuggestion, LocatorReviewSeverity } from './dom/LocatorReviewEngine.js';

export { AutoNavaError, AutoNavaTimeoutError, AutoNavaBrowserClosedError, AutoNavaTargetClosedError, AutoNavaStrictLocatorError, AutoNavaActionabilityError, AutoNavaNavigationError, AutoNavaProtocolError, AutoNavaEvaluationError, AutoNavaValidationError } from './errors/AutoNavaError.js';
export type { AutoNavaErrorCode, AutoNavaErrorDetails, AutoNavaErrorOptions } from './errors/AutoNavaError.js';

export { AiTestRunner } from './ai/AiTestRunner.js';
export type { AiTestAdapter, AiTestInput, AiTestOutput, AiTestCase, AiAssertion, AiAssertionResult, AiTestCaseResult, AiTestRunResult, AiToolCall, AiTokenUsage } from './ai/AiTestRunner.js';
