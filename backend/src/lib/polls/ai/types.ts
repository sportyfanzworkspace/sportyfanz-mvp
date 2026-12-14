import type { PollImageSelection } from "./image-subject-service";

import type {
  POLL_AUTOMATION_CATEGORIES,
  POLL_AUTOMATION_SPORTS,
} from "./config";

export type PollAutomationCategory =
  (typeof POLL_AUTOMATION_CATEGORIES)[number];

export type PollAutomationSport =
  (typeof POLL_AUTOMATION_SPORTS)[number];

export type PollAutomationSource =
  | "AI"
  | "TEMPLATE";

export type PollAutomationJobStatus =
  | "PENDING"
  | "RUNNING"
  | "RETRY"
  | "COMPLETED"
  | "FAILED"
  | "CANCELLED";

export type PollAutomationStage =
  | "PENDING"
  | "GENERATING"
  | "VALIDATING"
  | "VERIFYING"
  | "GENERATING_IMAGE"
  | "READY"
  | "PUBLISHING"
  | "PUBLISHED";

export type PollMatchStatus =
  | "SCHEDULED"
  | "LIVE"
  | "HALF_TIME"
  | "FINISHED"
  | "POSTPONED"
  | "CANCELLED"
  | "UNKNOWN";

export interface PollAutomationSettingsSnapshot {
  enabled: boolean;

  scheduledPollsPerDay: number;
  breakingPollsPerDay: number;
  preMatchPollsPerDay: number;
  liveMatchPollsPerDay: number;
  postMatchPollsPerDay: number;

  publicationHours: number;
  pointsReward: number;

  generateImages: boolean;
  footballPriority: boolean;
  liveMatchPriority: boolean;

  sports: PollAutomationSport[];
  timezone: string;

  maxTextRequestsPerDay: number;
  maxImageRequestsPerDay: number;

  revision: number;
}

export interface PollFixtureReference {
  sport: PollAutomationSport;
  fixtureProvider: string;
  fixtureId: string;
  competitionId?: string;
}

export interface PollMatchEvidence
  extends PollFixtureReference {
  homeTeam: string;
  awayTeam: string;
  competitionName?: string;
  status: PollMatchStatus;
  providerStatus?: string;
  homeScore?: number | null;
  awayScore?: number | null;
  kickoffAt: string;
  observedAt: string;
}

export interface PollEvidenceSource {
  publishedAt?: string;
  url: string;
  title: string;
  retrievedAt: string;
  excerpt: string;
}

export interface GeneratedPollContent {
  source: PollAutomationSource;
  category: PollAutomationCategory;
  sport: PollAutomationSport;
  question: string;
  description?: string;
  options: string[];
  imagePrompt?: string;
  imageSelection?: PollImageSelection;
  fixture?: PollFixtureReference;
  sources: PollEvidenceSource[];
}

export interface PollContentVerificationResult {
  verified: boolean;
  contentFingerprint: string;
  verificationMethod: string;
  evidenceData: string;
  verificationData: string;
  rejectionCode?: string;
  verifierModel?: string;
}

export interface PollImageManifest {
  imageUrl: string;
  imageAttribution?: string;
  source:
    | "INTERNAL_GRAPHIC"
    | "GENERATIVE_IMAGE"
    | "REAL_IMAGE";
  realImageEvidence?: {
    selection: PollImageSelection;
    provenance: import(
      "./wikimedia-image-service"
    ).LicensedPollImage[];
    visualVerification: import(
      "./real-image-verifier"
    ).PollRealImageVerification;
    source: "REAL_IMAGE";
    model: "wikimedia-commons";
    mode: "SINGLE" | "COMPARISON";
  };
  width: number;
  height: number;
  bytes: number;
  verified: boolean;
}

export interface PollGenerationRequest {
  scheduledEditorial?: import(
    "./scheduled-editorial-policy"
  ).PollScheduledEditorialAssignment;

  category: PollAutomationCategory;
  sports: PollAutomationSport[];
  excludedQuestions: string[];
  matchEvidence?: PollMatchEvidence;
  sources: PollEvidenceSource[];
}

export type PollUsageKind = "TEXT" | "IMAGE";
